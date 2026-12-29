const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');

const testDb = path.join(os.tmpdir(), `restaurant-test-${Date.now()}.db`);
const port = 3099;
const baseUrl = `http://127.0.0.1:${port}`;

async function waitForServer(timeoutMs = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(`${baseUrl}/api/settings`);
      if (r.ok) return;
    } catch {
      // wait
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('Server failed to start in time');
}

async function api(method, pathUrl, body, token = '') {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['x-staff-token'] = token;
  const opts = { method, headers };
  if (body !== undefined) opts.body = JSON.stringify(body);
  const res = await fetch(`${baseUrl}${pathUrl}`, opts);
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

async function run() {
  const child = spawn(process.execPath, [path.join(__dirname, 'index.js')], {
    env: { ...process.env, PORT: String(port), DB_PATH: testDb },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  try {
    await waitForServer();

    // 0. Security checks: customer cannot access Owner or Kitchen endpoints without PIN
    assert.equal((await api('GET', '/api/owner/overview')).status, 401);
    assert.equal((await api('GET', '/api/orders?scope=kitchen')).status, 401);
    assert.equal((await api('PATCH', '/api/settings', { tax_rate: '99' })).status, 401);
    assert.equal((await api('POST', '/api/menu', { name: 'Hack', price: 1 })).status, 401);

    // Wrong PIN rejected
    const badAuth = await api('POST', '/api/auth/verify', { role: 'owner', pin: '9999' });
    assert.equal(badAuth.status, 401);

    // Owner PIN ('1234') MUST NOT unlock Kitchen login, and Kitchen PIN ('0000') MUST NOT unlock Owner login
    const ownerPinOnKitchen = await api('POST', '/api/auth/verify', { role: 'kitchen', pin: '1234' });
    assert.equal(ownerPinOnKitchen.status, 401);
    const kitchenPinOnOwner = await api('POST', '/api/auth/verify', { role: 'owner', pin: '0000' });
    assert.equal(kitchenPinOnOwner.status, 401);

    // Kitchen PIN unlocks Kitchen, blocked from Owner
    const kitchenAuth = await api('POST', '/api/auth/verify', { role: 'kitchen', pin: '0000' });
    assert.equal(kitchenAuth.status, 200);
    assert.equal(kitchenAuth.data.role, 'kitchen');
    const kitchenToken = kitchenAuth.data.token;
    assert.equal((await api('GET', '/api/orders?scope=kitchen', undefined, kitchenToken)).status, 200);
    assert.equal((await api('GET', '/api/owner/overview', undefined, kitchenToken)).status, 403);

    // Owner PIN unlocks Owner (ONLY when requested as owner)
    const ownerAuth = await api('POST', '/api/auth/verify', { role: 'owner', pin: '1234' });
    assert.equal(ownerAuth.status, 200);
    assert.equal(ownerAuth.data.role, 'owner');
    const ownerToken = ownerAuth.data.token;
    assert.equal((await api('GET', '/api/owner/overview', undefined, ownerToken)).status, 200);

    // Owner & Kitchen PIN collision rejected
    assert.equal((await api('PATCH', '/api/settings', { kitchen_pin: '1234' }, ownerToken)).status, 400);

    // Private WhatsApp Auto-Send tokens must NEVER leak publicly
    await api(
      'PATCH',
      '/api/settings',
      { wa_meta_access_token: 'SECRET_META_TOKEN', wa_ultramsg_token: 'SECRET_ULTRA_TOKEN' },
      ownerToken
    );
    const pubSettingsRes = await api('GET', '/api/settings');
    assert.equal(pubSettingsRes.data.wa_meta_access_token, undefined);
    assert.equal(pubSettingsRes.data.wa_ultramsg_token, undefined);
    await api('PATCH', '/api/settings', { wa_meta_access_token: '', wa_ultramsg_token: '' }, ownerToken);

    // 1. Check tables & unique QR generation (public view hides active_session_id)
    const tablesRes = await api('GET', '/api/tables');
    assert.equal(tablesRes.status, 200);
    assert.ok(tablesRes.data.length >= 6);
    assert.equal(tablesRes.data[0].active_session_id, undefined);
    const qrRes = await api('GET', '/api/tables/T08/qr?format=dataurl');
    assert.equal(qrRes.status, 200);
    assert.ok(qrRes.data.dataUrl.startsWith('data:image/png;base64,'));
    assert.ok(qrRes.data.url.endsWith('/table/T08'));

    // 2. Check customer table state does NOT leak PINs & has Mayur Restaurant 400m geofence active
    const t8State = await api('GET', '/api/tables/T08/state');
    assert.equal(t8State.status, 200);
    assert.equal(t8State.data.settings.owner_pin, undefined);
    assert.equal(t8State.data.settings.kitchen_pin, undefined);
    assert.equal(t8State.data.settings.restaurant_lat, '23.083374');
    assert.equal(t8State.data.settings.restaurant_lng, '72.657089');
    assert.equal(t8State.data.settings.geofence_radius_m, '400');
    assert.equal(t8State.data.settings.geofence_enabled, '1');
    const MAYUR_LOC = { lat: 23.083374, lng: 72.657089 };
    assert.ok(t8State.data.menu.length >= 10);
    const burger = t8State.data.menu.find((m) => m.name === 'Beef Burger');
    const lemonade = t8State.data.menu.find((m) => m.name === 'Mint Lemonade');
    assert.ok(burger && lemonade);

    // 2b. Guest check-in validation + owner-only privacy guarantees
    assert.equal((await api('GET', '/api/owner/customers')).status, 401);
    assert.equal((await api('GET', '/api/owner/customers', undefined, kitchenToken)).status, 403);

    // Reject half name, numbers in name, non-numeric phone, or != 10 digit phone
    for (const invalidPayload of [
      { tableCode: 'T08', fullName: 'Karan', phone: '9876543210' },
      { tableCode: 'T08', fullName: 'Karan123 Shah', phone: '9876543210' },
      { tableCode: 'T08', fullName: 'Karan@Shah', phone: '9876543210' },
      { tableCode: 'T08', fullName: 'Karan Shah', phone: '12345' },
      { tableCode: 'T08', fullName: 'Karan Shah', phone: '+919876543210' },
      { tableCode: 'T08', fullName: 'Karan Shah', phone: '98765abc10' },
    ]) {
      const badCheckin = await api('POST', '/api/customers/checkin', invalidPayload);
      assert.equal(badCheckin.status, 400);
    }

    const checkinRes = await api('POST', '/api/customers/checkin', {
      tableCode: 'T08',
      fullName: 'Karan Shah',
      phone: '9876543210',
    });
    assert.equal(checkinRes.status, 201);
    assert.equal(checkinRes.data.checkedIn, true);
    const customerId = checkinRes.data.customerId;
    assert.ok(customerId > 0);

    // Public table state must NOT expose guest phone/name
    const t8AfterCheckin = await api('GET', '/api/tables/T08/state');
    assert.equal(JSON.stringify(t8AfterCheckin.data).includes('9876543210'), false);
    assert.equal(JSON.stringify(t8AfterCheckin.data).includes('Karan Shah'), false);

    // 3. Place direct order on T08 linked to customerId (within Mayur Restaurant 400m range)
    const orderRes = await api('POST', '/api/orders', {
      tableCode: 'T08',
      customerId,
      customerLocation: MAYUR_LOC,
      notes: 'Less ice please',
      items: [
        { menuItemId: burger.id, quantity: 2 },
        { menuItemId: lemonade.id, quantity: 1 },
      ],
    });
    assert.equal(orderRes.status, 201);
    assert.equal(orderRes.data.table_code, 'T08');
    assert.equal(orderRes.data.status, 'received');
    assert.equal(orderRes.data.subtotal, burger.price * 2 + lemonade.price);
    const orderId = orderRes.data.id;

    // 4. Verify Kitchen Display sees order but NEVER receives customer name or phone number
    const kds1 = await api('GET', '/api/orders?scope=kitchen', undefined, kitchenToken);
    assert.ok(kds1.data.some((o) => o.id === orderId && o.status === 'received'));
    assert.equal(JSON.stringify(kds1.data).includes('9876543210'), false);
    assert.equal(JSON.stringify(kds1.data).includes('Karan Shah'), false);

    // Verify Owner Customer Details directory sees guest details + order spend + 6-month retention metadata
    const ownerCustomers = await api('GET', '/api/owner/customers', undefined, ownerToken);
    assert.equal(ownerCustomers.status, 200);
    const karan = ownerCustomers.data.find((c) => c.id === customerId);
    assert.ok(karan);
    assert.equal(karan.full_name, 'Karan Shah');
    assert.equal(karan.phone, '9876543210');
    assert.equal(karan.table_code, 'T08');
    assert.equal(karan.orders_count, 1);
    assert.equal(karan.total_spent, orderRes.data.total_amount);
    assert.equal(karan.retention_days, 180);
    assert.ok(karan.retained_until);

    // 6-month (180-day) Customer Retention & Owner Backup Import tests
    assert.equal((await api('POST', '/api/owner/customers/import', { customers: [] })).status, 401);
    assert.equal((await api('POST', '/api/owner/customers/import', { customers: [] }, kitchenToken)).status, 403);
    const within150DaysIso = new Date(Date.now() - 150 * 86400000).toISOString();
    const expired200DaysIso = new Date(Date.now() - 200 * 86400000).toISOString();
    const importRes = await api(
      'POST',
      '/api/owner/customers/import',
      {
        customers: [
          {
            full_name: 'Old Guest Kept',
            phone: '9811223344',
            table_code: 'T02',
            session_id: 'arch-150d',
            last_visited_at: within150DaysIso,
            created_at: within150DaysIso,
          },
          {
            full_name: 'Expired Guest Dropped',
            phone: '9899887766',
            table_code: 'T03',
            session_id: 'arch-200d',
            last_visited_at: expired200DaysIso,
            created_at: expired200DaysIso,
          },
        ],
      },
      ownerToken
    );
    assert.equal(importRes.status, 200);
    assert.equal(importRes.data.imported, 1);
    const custAfterImport = await api('GET', '/api/owner/customers?days=180', undefined, ownerToken);
    assert.ok(custAfterImport.data.some((c) => c.full_name === 'Old Guest Kept'));
    assert.equal(custAfterImport.data.some((c) => c.full_name === 'Expired Guest Dropped'), false);
    // Re-importing same 150d customer deduplicates cleanly
    const reimportRes = await api(
      'POST',
      '/api/owner/customers/import',
      {
        customers: [
          {
            full_name: 'Old Guest Kept',
            phone: '9811223344',
            table_code: 'T02',
            session_id: 'arch-150d',
            last_visited_at: within150DaysIso,
            created_at: within150DaysIso,
          },
        ],
      },
      ownerToken
    );
    assert.equal(reimportRes.data.imported, 0);

    const prepRes = await api('PATCH', `/api/orders/${orderId}/status`, { status: 'preparing' }, kitchenToken);
    assert.equal(prepRes.status, 200);
    assert.equal(prepRes.data.status, 'preparing');

    const readyRes = await api('PATCH', `/api/orders/${orderId}/status`, { status: 'ready' }, kitchenToken);
    assert.equal(readyRes.status, 200);
    assert.equal(readyRes.data.status, 'ready');

    const servedRes = await api('PATCH', `/api/orders/${orderId}/status`, { status: 'served' }, kitchenToken);
    assert.equal(servedRes.status, 200);
    assert.equal(servedRes.data.status, 'served');

    // 5. Call a waiter (public) & attend (kitchenToken)
    const callRes = await api('POST', '/api/waiter-calls', { tableCode: 'T08', reason: 'Water' });
    assert.equal(callRes.status, 201);
    const attendRes = await api('PATCH', `/api/waiter-calls/${callRes.data.id}/attend`, {}, kitchenToken);
    assert.equal(attendRes.status, 200);
    assert.equal(attendRes.data.status, 'attended');

    // 6. Customer bill + Online Owner QR + Owner confirm
    const billState = await api('GET', '/api/tables/T08/state');
    assert.equal(billState.data.bill.hasOrders, true);
    assert.ok(billState.data.bill.upiUri.startsWith('upi://pay?'));
    const upiQr = await api('GET', `/api/qr/generate?text=${encodeURIComponent(billState.data.bill.upiUri)}`);
    assert.equal(upiQr.status, 200);
    assert.ok(upiQr.data.dataUrl.startsWith('data:image/png;base64,'));

    const payOnline = await api('POST', '/api/tables/T08/pay', { method: 'online', ref: '8842' });
    assert.equal(payOnline.status, 200);
    assert.equal(payOnline.data.status, 'pending_verification');

    // Immediately scanning the QR right after customer pays must start fresh (empty orders & new active_session_id)
    const freshScanAfterPay = await api('GET', '/api/tables/T08/state');
    assert.notEqual(freshScanAfterPay.data.table.active_session_id, orderRes.data.session_id);
    assert.equal(freshScanAfterPay.data.orders.length, 0);
    assert.equal(freshScanAfterPay.data.bill.hasOrders, false);

    // Owner still sees pending bill confirmation & can confirm it paid (with automatic Customer WhatsApp E-Bill)
    const confirmPay = await api('POST', '/api/tables/T08/confirm-payment', {}, ownerToken);
    assert.equal(confirmPay.status, 200);
    assert.equal(confirmPay.data.customerName, 'Karan Shah');
    assert.equal(confirmPay.data.customerPhone, '9876543210');
    assert.ok(confirmPay.data.customerBillWhatsappUrl.startsWith('https://wa.me/919876543210?text='));
    assert.ok(confirmPay.data.customerBillText.includes('Beef Burger'));
    assert.ok(confirmPay.data.customerBillText.includes('PAID'));

    // Owner-only customer WhatsApp bill endpoints
    assert.equal((await api('GET', `/api/owner/customers/${customerId}/bill`)).status, 401);
    assert.equal((await api('GET', `/api/owner/customers/${customerId}/bill`, undefined, kitchenToken)).status, 403);
    const custBillRes = await api('POST', `/api/owner/customers/${customerId}/send-bill`, {}, ownerToken);
    assert.equal(custBillRes.status, 200);
    assert.ok(custBillRes.data.whatsappUrl.startsWith('https://wa.me/919876543210?text='));
    assert.equal(custBillRes.data.log.event_type, 'customer_bill');
    assert.equal(custBillRes.data.log.whatsapp_url, custBillRes.data.whatsappUrl);

    // 6b. Placing a new order on T08 AFTER Bill #1 is paid must start a separate Bill #2
    const bill2Order = await api('POST', '/api/orders', {
      tableCode: 'T08',
      customerId,
      customerLocation: MAYUR_LOC,
      items: [{ menuItemId: lemonade.id, quantity: 1 }],
    });
    assert.equal(bill2Order.status, 201);
    assert.notEqual(bill2Order.data.session_id, orderRes.data.session_id);

    const bill2State = await api('GET', '/api/tables/T08/state');
    assert.equal(bill2State.data.bill.hasOrders, true);
    assert.equal(bill2State.data.bill.allPaid, false);
    assert.equal(bill2State.data.bill.paymentStatus, 'unpaid');
    assert.deepEqual(bill2State.data.bill.orderNumbers, [`#${bill2Order.data.order_number}`]);
    assert.equal(bill2State.data.bill.totalAmount, bill2Order.data.total_amount);

    // Even if Bill #2 is marked pending_verification (Online pay submitted), Bill #3 starts separately without losing Owner's pending alert
    const payBill2 = await api('POST', '/api/tables/T08/pay', { method: 'online', ref: '7711' });
    assert.equal(payBill2.status, 200);
    const bill3Order = await api('POST', '/api/orders', {
      tableCode: 'T08',
      customerId,
      customerLocation: MAYUR_LOC,
      items: [{ menuItemId: lemonade.id, quantity: 2 }],
    });
    assert.equal(bill3Order.status, 201);
    assert.notEqual(bill3Order.data.session_id, bill2Order.data.session_id);
    const bill3State = await api('GET', '/api/tables/T08/state');
    assert.equal(bill3State.data.bill.totalAmount, bill3Order.data.total_amount);
    assert.deepEqual(bill3State.data.bill.orderNumbers, [`#${bill3Order.data.order_number}`]);
    const ownerTablesBeforeConfirm = await api('GET', '/api/tables', undefined, ownerToken);
    const t8OwnerRow = ownerTablesBeforeConfirm.data.find((t) => t.code === 'T08');
    assert.equal(t8OwnerRow.hasPendingPay, true);
    assert.equal(t8OwnerRow.unpaidTotal, bill2Order.data.total_amount);

    // Owner confirming pending Bill #2 must NOT mark unpaid Bill #3 as paid
    assert.equal((await api('POST', '/api/tables/T08/confirm-payment', {}, ownerToken)).status, 200);
    const bill3AfterConfirm = await api('GET', '/api/tables/T08/state');
    assert.equal(bill3AfterConfirm.data.bill.paymentStatus, 'unpaid');
    assert.equal((await api('POST', '/api/tables/T08/confirm-payment', {}, ownerToken)).status, 200);

    // 6c. Strict Auto-Send Rules: Cash payment MUST ONLY send customer E-Bill after Owner confirms;
    // Online payment auto-sends directly via configured WhatsApp API webhook.
    const webhookEvents = [];
    const mockWebhookServer = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => {
        body += c;
      });
      req.on('end', () => {
        try {
          webhookEvents.push(JSON.parse(body));
        } catch {
          // ignore
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
      });
    });
    await new Promise((resolve) => mockWebhookServer.listen(0, '127.0.0.1', resolve));
    const hookPort = mockWebhookServer.address().port;
    const hookUrl = `http://127.0.0.1:${hookPort}/wa-hook`;

    try {
      const enableHook = await api(
        'PATCH',
        '/api/settings',
        { wa_provider: 'webhook', whatsapp_webhook_url: hookUrl },
        ownerToken
      );
      assert.equal(enableHook.status, 200);

      // Test API endpoint
      const testWa = await api('POST', '/api/owner/test-whatsapp-api', {}, ownerToken);
      assert.equal(testWa.status, 200);
      assert.equal(testWa.data.status, 'auto_sent');
      assert.ok(webhookEvents.some((e) => e.eventType === 'api_test'));

      // Cash order on T08: customer choosing Cash MUST NOT dispatch customer E-Bill
      const billCashOrder = await api('POST', '/api/orders', {
        tableCode: 'T08',
        customerId,
        customerLocation: MAYUR_LOC,
        items: [{ menuItemId: burger.id, quantity: 1 }],
      });
      assert.equal(billCashOrder.status, 201);
      const countBeforeCashPay = webhookEvents.filter((e) => e.eventType === 'customer_bill').length;

      const payCash3 = await api('POST', '/api/tables/T08/pay', { method: 'cash' });
      assert.equal(payCash3.status, 200);
      assert.equal(payCash3.data.customerBillStatus, 'awaiting_owner_cash_confirm');
      assert.equal(webhookEvents.filter((e) => e.eventType === 'customer_bill').length, countBeforeCashPay);

      // Only Owner confirming Cash triggers Auto-Send to customer phone
      const ownerConfirmCash = await api('POST', '/api/tables/T08/confirm-payment', {}, ownerToken);
      assert.equal(ownerConfirmCash.status, 200);
      assert.equal(ownerConfirmCash.data.deliveryStatus, 'auto_sent');
      const custBillsAfterConfirm = webhookEvents.filter((e) => e.eventType === 'customer_bill');
      assert.equal(custBillsAfterConfirm.length, countBeforeCashPay + 1);
      const latestHook = custBillsAfterConfirm[custBillsAfterConfirm.length - 1];
      assert.equal(latestHook.toDigits, '919876543210');
      for (const expectedPart of [
        'CUSTOMER E-RECEIPT',
        'Bill No.',
        'Guest Name',
        'Karan Shah',
        '+91 9876543210',
        'Table No.',
        '08',
        'ORDER DETAILS',
        '1 × Beef Burger',
        'Subtotal',
        'Tax (5%, rounded)',
        'GRAND TOTAL',
        'Payment Method',
        'CASH',
        'Payment Status',
        '✅ PAID',
        'Thank you for dining',
        'welcoming you again.',
      ]) {
        assert.ok(
          latestHook.messageBody.includes(expectedPart),
          `Expected receipt to include "${expectedPart}"`
        );
      }

      // Online payment auto-sends immediately without waiting
      const bill4Online = await api('POST', '/api/orders', {
        tableCode: 'T08',
        customerId,
        customerLocation: MAYUR_LOC,
        items: [{ menuItemId: burger.id, quantity: 1 }],
      });
      assert.equal(bill4Online.status, 201);
      const payOnline4 = await api('POST', '/api/tables/T08/pay', { method: 'online', ref: '9911' });
      assert.equal(payOnline4.status, 200);
      assert.equal(payOnline4.data.customerBillStatus, 'auto_sent');
      assert.equal(
        webhookEvents.filter((e) => e.eventType === 'customer_bill').length,
        countBeforeCashPay + 2
      );
      await api('POST', '/api/tables/T08/confirm-payment', {}, ownerToken);
    } finally {
      mockWebhookServer.close();
      await api('PATCH', '/api/settings', { wa_provider: 'none', whatsapp_webhook_url: '' }, ownerToken);
    }

    // 7. Stock control toggle (ownerToken)
    const toggleOff = await api('PATCH', `/api/menu/${burger.id}`, { in_stock: 0 }, ownerToken);
    assert.equal(toggleOff.data.in_stock, 0);
    const blockedOrder = await api('POST', '/api/orders', {
      tableCode: 'T08',
      customerLocation: MAYUR_LOC,
      items: [{ menuItemId: burger.id, quantity: 1 }],
    });
    assert.equal(blockedOrder.status, 400);
    await api('PATCH', `/api/menu/${burger.id}`, { in_stock: 1 }, ownerToken);

    // 8. Owner overview & WhatsApp daily sales report + PDF Invoice data (ownerToken)
    const ov = await api('GET', '/api/owner/overview', undefined, ownerToken);
    assert.equal(ov.status, 200);
    assert.ok(ov.data.kpis.ordersToday >= 1);
    assert.equal(ov.data.settings.owner_whatsapp, '+918160987756');
    assert.ok(ov.data.sales.whatsappUrl.includes('wa.me/918160987756'));
    assert.ok(ov.data.sales.reportDate);
    assert.ok(Array.isArray(ov.data.sales.todayOrdersList) && ov.data.sales.todayOrdersList.length >= 1);
    assert.equal(
      ov.data.sales.todaySubtotal + ov.data.sales.todayTax,
      ov.data.sales.todayRevenue
    );

    const { pathToFileURL } = require('node:url');
    const pdfMod = await import(pathToFileURL(path.join(__dirname, '..', 'src', 'utils', 'invoicePdf.mjs')).href);
    const pdfBytes = pdfMod.buildDailySalesInvoicePdfBytes({
      settings: ov.data.settings,
      sales: ov.data.sales,
    });
    const pdfText = Buffer.from(pdfBytes).toString('latin1');
    assert.ok(pdfText.startsWith('%PDF-1.4\n'));
    assert.ok(pdfText.endsWith('%%EOF\n'));
    assert.ok(pdfText.includes('DAILY SALES INVOICE'));
    assert.ok(pdfText.includes('Gusto Fine Dining'));
    const startxrefMatch = pdfText.match(/startxref\n(\d+)\n%%EOF/);
    assert.ok(startxrefMatch);
    assert.ok(pdfText.slice(Number(startxrefMatch[1])).startsWith('xref\n'));

    const waReport = await api('POST', '/api/owner/send-daily-report', {}, ownerToken);
    assert.equal(waReport.status, 200);
    assert.ok(waReport.data.dailyReportText.includes('Daily Sales Report'));

    // 9. Post-meal review (public) + Standalone Google Review Page endpoints
    const revRes = await api('POST', '/api/reviews', {
      tableCode: 'T08',
      rating: 5,
      tags: ['Tasty food', 'Fast service'],
      comment: 'Loved the QR ordering!',
      clickedGoogle: true,
    });
    assert.equal(revRes.status, 201);
    assert.equal(revRes.data.rating, 5);

    const revPageRes = await api('POST', '/api/reviews', {
      tableCode: 'GENERAL',
      reviewerName: 'Aarav Patel',
      source: 'review_page',
      rating: 5,
      tags: ['Great ambience', 'Friendly staff'],
      comment: 'Best dining experience!',
      clickedGoogle: true,
    });
    assert.equal(revPageRes.status, 201);
    assert.equal(revPageRes.data.reviewer_name, 'Aarav Patel');
    assert.equal(revPageRes.data.source, 'review_page');

    const lowRevRes = await api('POST', '/api/reviews', {
      tableCode: 'GENERAL',
      reviewerName: 'Priya',
      source: 'review_page',
      rating: 2,
      tags: ['Wait time'],
      comment: 'Food took 35 mins',
      clickedGoogle: false,
    });
    assert.equal(lowRevRes.status, 201);

    const revSummary = await api('GET', '/api/reviews/summary');
    assert.equal(revSummary.status, 200);
    assert.equal(revSummary.data.totalReviews, 3);
    assert.equal(revSummary.data.fiveStarCount, 2);
    assert.ok(revSummary.data.recentHighlights.some((h) => h.reviewer_name === 'Aarav Patel'));
    assert.equal(revSummary.data.recentHighlights.some((h) => h.rating <= 3), false);

    const revQr = await api('GET', '/api/review/qr?format=dataurl');
    assert.equal(revQr.status, 200);
    assert.ok(revQr.data.dataUrl.startsWith('data:image/png;base64,'));
    assert.ok(revQr.data.url.endsWith('/review'));

    const revQrTable = await api('GET', '/api/review/qr?table=T05&format=dataurl');
    assert.equal(revQrTable.status, 200);
    assert.ok(revQrTable.data.url.endsWith('/review/T05'));

    const ovAfterRev = await api('GET', '/api/owner/overview', undefined, ownerToken);
    assert.equal(ovAfterRev.status, 200);
    assert.ok(ovAfterRev.data.whatsappLogs.some((l) => l.event_type === 'review_alert'));

    // 10. 400m Geofencing verification around Mayur Restaurant & Banquet (23.083374, 72.657089)
    // Missing location blocked (403)
    const noLocOrder = await api('POST', '/api/orders', {
      tableCode: 'T08',
      items: [{ menuItemId: burger.id, quantity: 1 }],
    });
    assert.equal(noLocOrder.status, 403);
    assert.equal(noLocOrder.data.code, 'LOCATION_REQUIRED');

    // Outside 400m (~3.55km away at Bing start point) blocked (403)
    const farOrder = await api('POST', '/api/orders', {
      tableCode: 'T08',
      customerLocation: { lat: 23.053545, lng: 72.669693 },
      items: [{ menuItemId: burger.id, quantity: 1 }],
    });
    assert.equal(farOrder.status, 403);
    assert.equal(farOrder.data.code, 'OUT_OF_RANGE');
    assert.ok(farOrder.data.distanceMeters > 400);

    // Inside 400m (~125m away) allowed (201)
    const nearOrder = await api('POST', '/api/orders', {
      tableCode: 'T08',
      customerLocation: { lat: 23.0845, lng: 72.6571 },
      items: [{ menuItemId: burger.id, quantity: 1 }],
    });
    assert.equal(nearOrder.status, 201);

    // 10b. Verify Owner can edit geofence range (tighten to 50m -> blocks 125m; reject <10m; expand to 750m -> allows 125m; restore 400m)
    const badRange = await api('PATCH', '/api/settings', { geofence_radius_m: '5' }, ownerToken);
    assert.equal(badRange.status, 400);

    const tightRange = await api('PATCH', '/api/settings', { geofence_radius_m: '50' }, ownerToken);
    assert.equal(tightRange.status, 200);
    assert.equal(tightRange.data.geofence_radius_m, '50');
    const blockedBy50 = await api('POST', '/api/orders', {
      tableCode: 'T08',
      customerLocation: { lat: 23.0845, lng: 72.6571 },
      items: [{ menuItemId: burger.id, quantity: 1 }],
    });
    assert.equal(blockedBy50.status, 403);
    assert.equal(blockedBy50.data.code, 'OUT_OF_RANGE');

    const wideRange = await api('PATCH', '/api/settings', { geofence_radius_m: '750' }, ownerToken);
    assert.equal(wideRange.status, 200);
    assert.equal(wideRange.data.geofence_radius_m, '750');
    const allowedAt750 = await api('POST', '/api/orders', {
      tableCode: 'T08',
      customerLocation: { lat: 23.0845, lng: 72.6571 },
      items: [{ menuItemId: burger.id, quantity: 1 }],
    });
    assert.equal(allowedAt750.status, 201);

    const resetRange = await api('PATCH', '/api/settings', { geofence_radius_m: '400' }, ownerToken);
    assert.equal(resetRange.status, 200);
    assert.equal(resetRange.data.geofence_radius_m, '400');

    // 10c. Verify Owner location link/coordinates resolver & address persistence
    assert.equal((await api('POST', '/api/owner/resolve-location', { input: '23.083374, 72.657089' })).status, 401);
    assert.equal((await api('POST', '/api/owner/resolve-location', { input: 'http://127.0.0.1:9000/secret' }, ownerToken)).status, 400);

    const bingResolve = await api(
      'POST',
      '/api/owner/resolve-location',
      {
        input:
          'https://www.bing.com/maps/directions?rtp=pos.23.053545_72.669693~pos.23.083374_72.657089_Mayur_Restaurant',
      },
      ownerToken
    );
    assert.equal(bingResolve.status, 200);
    assert.equal(bingResolve.data.resolved.lat, '23.083374');
    assert.equal(bingResolve.data.resolved.lng, '72.657089');

    const gmapResolve = await api(
      'POST',
      '/api/owner/resolve-location',
      { input: 'https://www.google.com/maps/place/Gusto+Bistro/@23.040120,72.528910,17z/data=!3d23.041234!4d72.529876' },
      ownerToken
    );
    assert.equal(gmapResolve.status, 200);
    assert.equal(gmapResolve.data.resolved.lat, '23.041234');
    assert.equal(gmapResolve.data.resolved.lng, '72.529876');

    const saveAddr = await api(
      'PATCH',
      '/api/settings',
      { restaurant_address: 'Sindhu Bhavan Road, Ahmedabad' },
      ownerToken
    );
    assert.equal(saveAddr.status, 200);
    assert.equal(saveAddr.data.restaurant_address, 'Sindhu Bhavan Road, Ahmedabad');
    await api('PATCH', '/api/settings', { restaurant_address: 'Mayur Restaurant & Banquet, Ahmedabad, GJ' }, ownerToken);

    // 11. Clear table for next guest (ownerToken)
    const clr = await api('POST', '/api/tables/T08/clear', {}, ownerToken);
    assert.equal(clr.status, 200);
    const postClear = await api('GET', '/api/tables/T08/state');
    assert.equal(postClear.data.orders.length, 0);

    // 11. HTML fallback serves built dist/index.html
    for (const p of ['/table/T05', '/review', '/review/T05']) {
      const htmlRes = await fetch(`${baseUrl}${p}`);
      assert.equal(htmlRes.status, 200);
      const html = await htmlRes.text();
      assert.ok(html.includes('<div id="root"></div>'));
    }

    console.log('ALL END-TO-END SECURITY & WORKFLOW ASSERTIONS PASSED!');
  } finally {
    child.kill();
    try {
      for (const ext of ['', '-wal', '-shm']) {
        if (fs.existsSync(testDb + ext)) fs.unlinkSync(testDb + ext);
      }
    } catch {
      // ignore cleanup lock
    }
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
