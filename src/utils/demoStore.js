import QRCode from 'qrcode';
import { haversineMeters } from './geo';
import { parseLocationInput } from './locationParser.mjs';
import { buildCustomerBillText, buildCustomerBillWaUrl, normalizeCustomerWaDigits } from './customerBill.mjs';

const STORAGE_KEY = 'smartqr_restaurant_state_v1';
const CHANNEL_NAME = 'smartqr_restaurant_events';

const localListeners = new Set();
let bc = null;

if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
  try {
    bc = new BroadcastChannel(CHANNEL_NAME);
    bc.onmessage = (e) => {
      const { event, payload } = e.data || {};
      for (const fn of localListeners) fn(event, payload);
    };
  } catch {
    bc = null;
  }
}

export function subscribeStaticEvents(fn) {
  localListeners.add(fn);
  return () => localListeners.delete(fn);
}

function emitStaticEvent(event, payload = {}) {
  for (const fn of localListeners) fn(event, payload);
  try {
    bc?.postMessage({ event, payload });
  } catch {
    // ignore
  }
}

function randId() {
  return Math.random().toString(16).slice(2, 10) + Math.random().toString(16).slice(2, 6);
}

function formatMoney(amount, currency = 'Rs') {
  const num = Math.round(Number(amount) || 0);
  const formatted = num.toLocaleString('en-IN');
  return currency === '₹' ? `₹${formatted}` : `${currency} ${formatted}`;
}

function buildWaLink(phone, message) {
  const digits = String(phone || '').replace(/[^\d]/g, '');
  const encoded = encodeURIComponent(message);
  return digits ? `https://wa.me/${digits}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}

function getStaticBaseUrl() {
  if (typeof window === 'undefined') return 'http://localhost:3000/#';
  const cleanPath = window.location.pathname
    .replace(/\/index\.html$/i, '')
    .replace(/\/$/, '');
  return `${window.location.origin}${cleanPath}/#`;
}

function createInitialState() {
  const now = Date.now();
  const iso = (offset) => new Date(now + offset).toISOString();

  const tables = [
    ['T01', 'Table 01', 4, 'Main Hall'],
    ['T02', 'Table 02', 4, 'Main Hall'],
    ['T03', 'Table 03', 2, 'Window'],
    ['T04', 'Table 04', 4, 'Main Hall'],
    ['T05', 'Table 05', 4, 'Lounge'],
    ['T06', 'Table 06', 6, 'Family Booth'],
    ['T07', 'Table 07', 4, 'Patio'],
    ['T08', 'Table 08', 6, 'Patio'],
  ].map(([code, label, seats, zone], idx) => ({
    id: idx + 1,
    code,
    label,
    seats,
    zone,
    active_session_id: randId(),
    created_at: iso(-86400000),
  }));

  const menu = [
    ['Beef Burger', 'Smash patty, cheddar, house sauce', 'Burgers & Rolls', 890, '🍔', 0, 15, 1, 24],
    ['Crispy Paneer Burger', 'Spiced cottage cheese, herb mayo, brioche', 'Burgers & Rolls', 340, '🍔', 1, 14, 1, 30],
    ['Seekh Roll', 'Chutney, crisp onions, flaky paratha', 'Burgers & Rolls', 590, '🌯', 0, 12, 1, 20],
    ['Paneer Tikka Roll', 'Charred paneer, mint chutney, onions', 'Burgers & Rolls', 290, '🌯', 1, 12, 1, 28],
    ['Chicken Karahi', 'Half portion · tomato, ginger, fresh coriander', 'Mains & Curries', 1450, '🥘', 0, 22, 1, 14],
    ['Royal Paneer Handi', 'Rich cashew gravy, roasted spices', 'Mains & Curries', 480, '🥘', 1, 18, 1, 22],
    ['Dum Biryani', 'Fragrant basmati rice, saffron, raita', 'Mains & Curries', 650, '🍛', 0, 18, 1, 18],
    ['Veg Hyderabadi Biryani', 'Slow-cooked aromatics, paneer & herbs', 'Mains & Curries', 420, '🍛', 1, 16, 1, 25],
    ['Wood-Fired Pizza', 'San Marzano tomato, fresh mozzarella, basil', 'Pizzas', 780, '🍕', 1, 16, 1, 16],
    ['Peri-Peri Paneer Pizza', 'Charred peppers, jalapenos, cheddar', 'Pizzas', 840, '🍕', 1, 17, 1, 15],
    ['Mint Lemonade', 'Fresh and chilled with crushed mint', 'Drinks', 290, '🍹', 1, 5, 1, 4],
    ['Mango Lassi', 'Thick churned yogurt, kesar mango pulp', 'Drinks', 220, '🥤', 1, 5, 1, 26],
    ['Berry Cooler', 'Sparkling wild berry & lime fizz', 'Drinks', 260, '🧊', 1, 5, 1, 19],
    ['Masala Chaas', 'Roasted cumin, coriander, chilled buttermilk', 'Drinks', 140, '🥛', 1, 4, 1, 35],
    ['Sizzling Brownie', 'Warm dark chocolate fudge, vanilla scoop', 'Desserts', 360, '🍫', 1, 10, 1, 14],
  ].map(([name, description, category, price, emoji, is_veg, prep_minutes, in_stock, stock_count], idx) => ({
    id: idx + 1,
    name,
    description,
    category,
    price,
    emoji,
    is_veg,
    prep_minutes,
    in_stock,
    stock_count,
    sort_order: idx + 1,
    created_at: iso(-86400000),
  }));

  const findSession = (code) => tables.find((t) => t.code === code)?.active_session_id || randId();
  const findMenu = (name) => menu.find((m) => m.name === name);

  let nextItemId = 1;
  const makeOrder = (id, order_number, table_code, session_id, status, offset, rawItems, payMethod = null, payStatus = 'unpaid') => {
    const items = rawItems.map(([name, unit_price, quantity]) => ({
      id: nextItemId++,
      order_id: id,
      menu_item_id: findMenu(name)?.id || null,
      item_name: name,
      unit_price,
      quantity,
      line_total: unit_price * quantity,
    }));
    const subtotal = items.reduce((s, i) => s + i.line_total, 0);
    const tax_amount = Math.round(subtotal * 0.05);
    return {
      id,
      order_number,
      table_code,
      session_id,
      status,
      notes: '',
      subtotal,
      tax_amount,
      total_amount: subtotal + tax_amount,
      estimated_minutes: 18,
      payment_method: payMethod,
      payment_status: payStatus,
      payment_ref: '',
      created_at: iso(offset),
      received_at: iso(offset + 5000),
      preparing_at: ['preparing', 'ready', 'served'].includes(status) ? iso(offset + 90000) : null,
      ready_at: ['ready', 'served'].includes(status) ? iso(offset + 540000) : null,
      served_at: status === 'served' ? iso(offset + 720000) : null,
      paid_at: payStatus === 'paid' ? iso(offset + 1200000) : null,
      items,
    };
  };

  const orders = [
    makeOrder(1, 121, 'T03', 'hist-121', 'served', -3 * 3600 * 1000, [['Wood-Fired Pizza', 780, 1], ['Mint Lemonade', 290, 2]], 'online', 'paid'),
    makeOrder(2, 122, 'T04', 'hist-122', 'served', -2 * 3600 * 1000, [['Chicken Karahi', 1450, 1], ['Seekh Roll', 590, 2], ['Mango Lassi', 220, 2]], 'cash', 'paid'),
    makeOrder(3, 124, 'T01', findSession('T01'), 'ready', -11 * 60 * 1000, [['Wood-Fired Pizza', 780, 1], ['Berry Cooler', 260, 1]]),
    makeOrder(4, 126, 'T02', findSession('T02'), 'preparing', -6 * 60 * 1000, [['Dum Biryani', 650, 2], ['Mango Lassi', 220, 1]]),
    makeOrder(5, 128, 'T05', findSession('T05'), 'received', -90 * 1000, [['Beef Burger', 890, 2], ['Mint Lemonade', 290, 1]]),
    makeOrder(6, 129, 'T07', findSession('T07'), 'received', -30 * 1000, [['Chicken Karahi', 1450, 1], ['Seekh Roll', 590, 1], ['Mint Lemonade', 290, 1]]),
  ];

  return {
    settings: {
      restaurant_name: 'Gusto Fine Dining & Bistro',
      tagline: 'Est. 2026 · Scan · Order · Enjoy',
      currency: 'Rs',
      tax_rate: '5',
      staff_on_shift: '12',
      wifi_ssid: 'Guest_Dining',
      wifi_password: 'welcome2table',
      owner_whatsapp: '+918160987756',
      owner_upi_id: 'gustobistro@okaxis',
      owner_upi_name: 'Gusto Fine Dining & Bistro',
      owner_qr_image: '',
      google_review_url: 'https://www.google.com/maps',
      whatsapp_webhook_url: '',
      wa_provider: 'none',
      wa_meta_phone_number_id: '',
      wa_meta_access_token: '',
      wa_meta_template_name: '',
      wa_meta_template_lang: 'en',
      wa_ultramsg_instance_id: '',
      wa_ultramsg_token: '',
      low_stock_threshold: '5',
      geofence_enabled: '1',
      geofence_radius_m: '400',
      restaurant_address: 'Mayur Restaurant & Banquet, Ahmedabad, GJ',
      restaurant_lat: '23.083374',
      restaurant_lng: '72.657089',
      owner_pin: '1234',
      kitchen_pin: '0000',
    },
    tables,
    menu,
    orders,
    waiter_calls: [],
    whatsapp_logs: [
      {
        id: 1,
        event_type: 'new_order',
        title: 'New order #129 · Table 07',
        subtitle: '1× Chicken Karahi, 1× Seekh Roll, 1× Mint Lemonade',
        amount_text: 'Rs 2,447',
        message_body: '🍽️ *New Order #129* (Table 07)\n• 1× Chicken Karahi\n• 1× Seekh Roll\n• 1× Mint Lemonade\nTotal: Rs 2,447',
        delivery_status: 'ready',
        created_at: iso(-30 * 1000),
      },
      {
        id: 2,
        event_type: 'low_stock',
        title: 'Low stock: Mint Lemonade',
        subtitle: '4 portions left',
        amount_text: 'LOW STOCK',
        message_body: '⚠️ *Low Stock Alert*: Mint Lemonade has only 4 portions left!',
        delivery_status: 'ready',
        created_at: iso(-120 * 1000),
      },
    ],
    reviews: [],
    customers: [],
    seq: {
      tableId: tables.length + 1,
      menuId: menu.length + 1,
      orderId: orders.length + 1,
      orderNumber: 130,
      orderItemId: nextItemId,
      callId: 1,
      waId: 3,
      reviewId: 1,
      customerId: 1,
    },
  };
}

function pruneOldCustomersStatic(st, days = 180) {
  const cutoffIso = new Date(Date.now() - days * 86400000).toISOString();
  st.customers = (st.customers || []).filter((c) => String(c.last_visited_at || c.created_at || '') >= cutoffIso);
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      let changed = false;
      if (parsed?.settings?.restaurant_name === 'Amber Hearth Kitchen') {
        parsed.settings.restaurant_name = 'Gusto Fine Dining & Bistro';
        parsed.settings.tagline = 'Est. 2026 · Scan · Order · Enjoy';
        parsed.settings.owner_upi_name = 'Gusto Fine Dining & Bistro';
        parsed.settings.owner_upi_id = 'gustobistro@okaxis';
        changed = true;
      }
      if (parsed?.settings?.owner_whatsapp === '+919876543210') {
        parsed.settings.owner_whatsapp = '+918160987756';
        changed = true;
      }
      if (!parsed?.settings?.restaurant_lat || !parsed?.settings?.restaurant_lng) {
        parsed.settings = parsed.settings || {};
        parsed.settings.restaurant_lat = '23.083374';
        parsed.settings.restaurant_lng = '72.657089';
        parsed.settings.geofence_enabled = '1';
        parsed.settings.geofence_radius_m = '400';
        changed = true;
      }
      if (!Array.isArray(parsed.customers)) {
        parsed.customers = [];
        changed = true;
      }
      const prevLen = parsed.customers.length;
      pruneOldCustomersStatic(parsed, 180);
      if (parsed.customers.length !== prevLen) changed = true;
      if (!parsed.seq) parsed.seq = {};
      if (!parsed.seq.customerId) {
        parsed.seq.customerId = parsed.customers.length + 1;
        changed = true;
      }
      if (changed) saveState(parsed);
      return parsed;
    }
  } catch {
    // ignore
  }
  const init = createInitialState();
  saveState(init);
  return init;
}

function saveState(st) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(st));
  } catch {
    // ignore quota errors
  }
}

function computeSales(st) {
  const currency = st.settings.currency || 'Rs';
  const todayStr = new Date().toISOString().slice(0, 10);
  const todayOrders = st.orders
    .filter((o) => o.created_at.slice(0, 10) === todayStr && o.status !== 'cancelled')
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  const ordersToday = todayOrders.length;
  const todaySubtotal = todayOrders.reduce((s, o) => s + Number(o.subtotal || 0), 0);
  const todayTax = todayOrders.reduce((s, o) => s + Number(o.tax_amount || 0), 0);
  const todayRevenue = todayOrders.reduce((s, o) => s + Number(o.total_amount || 0), 0);
  const onlineRevenue = todayOrders
    .filter((o) => o.payment_method === 'online' && o.payment_status === 'paid')
    .reduce((s, o) => s + Number(o.total_amount || 0), 0);
  const cashRevenue = todayOrders
    .filter((o) => (o.payment_method === 'cash' || o.payment_method === 'counter') && o.payment_status === 'paid')
    .reduce((s, o) => s + Number(o.total_amount || 0), 0);
  const unpaidRevenue = todayOrders
    .filter((o) => o.payment_status !== 'paid')
    .reduce((s, o) => s + Number(o.total_amount || 0), 0);

  const itemStats = new Map();
  for (const o of todayOrders) {
    for (const it of o.items) {
      const prev = itemStats.get(it.item_name) || { item_name: it.item_name, qty: 0, revenue: 0 };
      prev.qty += it.quantity;
      prev.revenue += it.line_total;
      itemStats.set(it.item_name, prev);
    }
  }
  const topItems = Array.from(itemStats.values()).sort((a, b) => b.qty - a.qty).slice(0, 5);

  const sevenDaySales = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86400000);
    const key = d.toISOString().slice(0, 10);
    const label = d.toLocaleDateString('en-US', { weekday: 'short' });
    const dayOrds = st.orders.filter((o) => o.created_at.slice(0, 10) === key && o.status !== 'cancelled');
    sevenDaySales.push({
      date: key,
      label,
      total: dayOrds.reduce((s, o) => s + Number(o.total_amount || 0), 0),
      orders: dayOrds.length,
      isToday: i === 0,
    });
  }

  const avgOrder = ordersToday > 0 ? Math.round(todayRevenue / ordersToday) : 0;
  const topLine = topItems.length
    ? topItems.map((t, idx) => `${idx + 1}. ${t.item_name} (${t.qty}×)`).join('\n')
    : 'No items sold yet today';

  const dailyReportText = [
    `📊 *${st.settings.restaurant_name} — Daily Sales Report*`,
    `📅 Date: ${todayStr}`,
    `🧾 Total Orders: ${ordersToday}`,
    `💰 Total Sales: ${formatMoney(todayRevenue, currency)}`,
    `💳 Online Paid: ${formatMoney(onlineRevenue, currency)}`,
    `💵 Cash/Counter Paid: ${formatMoney(cashRevenue, currency)}`,
    `📈 Avg Order Value: ${formatMoney(avgOrder, currency)}`,
    ``,
    `🔥 *Top Selling Items:*`,
    topLine,
  ].join('\n');

  return {
    reportDate: todayStr,
    ordersToday,
    todaySubtotal,
    todayTax,
    todayRevenue,
    onlineRevenue,
    cashRevenue,
    unpaidRevenue,
    avgOrder,
    topItems,
    todayOrdersList: todayOrders,
    sevenDaySales,
    dailyReportText,
    whatsappUrl: buildWaLink(st.settings.owner_whatsapp, dailyReportText),
  };
}

function stripPrivateSettings(settings = {}) {
  const {
    owner_pin: _op,
    kitchen_pin: _kp,
    whatsapp_webhook_url: _wh,
    owner_whatsapp: _wa,
    wa_provider: _wp,
    wa_meta_phone_number_id: _mpid,
    wa_meta_access_token: _mtok,
    wa_meta_template_name: _mtn,
    wa_meta_template_lang: _mtl,
    wa_ultramsg_instance_id: _uid,
    wa_ultramsg_token: _utok,
    ...pub
  } = settings;
  return pub;
}

function getStaticRole(headers = {}, st) {
  const token = headers['x-staff-token'] || '';
  if (!token) return null;
  if (token === `static-owner-${st.settings.owner_pin || '1234'}`) return 'owner';
  if (token === `static-kitchen-${st.settings.kitchen_pin || '0000'}`) return 'kitchen';
  return null;
}

function assertRole(requiredRole, headers, st) {
  const role = getStaticRole(headers, st);
  if (!role) {
    const err = new Error('Staff PIN authentication required.');
    err.status = 401;
    throw err;
  }
  if (requiredRole === 'owner' && role !== 'owner') {
    const err = new Error('Owner PIN required.');
    err.status = 403;
    throw err;
  }
  return role;
}

export async function handleStaticRequest(method, rawUrl, body = {}, headers = {}) {
  const urlObj = new URL(rawUrl, 'http://localhost');
  const pathname = urlObj.pathname;
  const st = loadState();
  const baseQrRoot = getStaticBaseUrl();

  // --- Auth ---
  if (pathname === '/api/auth/verify' && method === 'POST') {
    const pin = String(body.pin || '').trim();
    const role = String(body.role || 'owner').trim().toLowerCase();
    const ownerPin = String(st.settings.owner_pin || '1234');
    const kitchenPin = String(st.settings.kitchen_pin || '0000');
    if (role === 'kitchen') {
      if (pin && pin === kitchenPin) {
        return { ok: true, role: 'kitchen', token: `static-kitchen-${kitchenPin}` };
      }
      const err = new Error('Incorrect Kitchen PIN. Please enter the Kitchen Display PIN.');
      err.status = 401;
      throw err;
    }
    if (role === 'owner') {
      if (pin && pin === ownerPin) {
        return { ok: true, role: 'owner', token: `static-owner-${ownerPin}` };
      }
      const err = new Error('Incorrect Owner PIN. Please enter the Owner Dashboard PIN.');
      err.status = 401;
      throw err;
    }
    const err = new Error('Invalid staff role specified.');
    err.status = 400;
    throw err;
  }
  if (pathname === '/api/auth/check' && method === 'GET') {
    const role = getStaticRole(headers, st);
    if (!role) {
      const err = new Error('Not authenticated');
      err.status = 401;
      throw err;
    }
    return { authenticated: true, role };
  }

  // --- Settings ---
  if (pathname === '/api/settings' && method === 'GET') {
    const role = getStaticRole(headers, st);
    return role === 'owner' ? st.settings : stripPrivateSettings(st.settings);
  }
  if (pathname === '/api/settings' && method === 'PATCH') {
    assertRole('owner', headers, st);
    const nextOwnerPin =
      'owner_pin' in body ? String(body.owner_pin || '').trim() : String(st.settings.owner_pin || '1234');
    const nextKitchenPin =
      'kitchen_pin' in body ? String(body.kitchen_pin || '').trim() : String(st.settings.kitchen_pin || '0000');
    if (nextOwnerPin.length < 4 || nextKitchenPin.length < 4) {
      const err = new Error('Owner PIN and Kitchen PIN must each be at least 4 characters.');
      err.status = 400;
      throw err;
    }
    if (nextOwnerPin === nextKitchenPin) {
      const err = new Error('Owner PIN and Kitchen PIN must be different for security.');
      err.status = 400;
      throw err;
    }
    st.settings = { ...st.settings, ...body };
    saveState(st);
    emitStaticEvent('settings_updated', stripPrivateSettings(st.settings));
    return st.settings;
  }

  // --- QR generate ---
  if (pathname === '/api/qr/generate' && method === 'GET') {
    const text = urlObj.searchParams.get('text') || '';
    const dataUrl = await QRCode.toDataURL(text, {
      width: 420,
      margin: 2,
      color: { dark: '#141210', light: '#FFFFFF' },
    });
    return { dataUrl, text };
  }

  // --- Menu ---
  if (pathname === '/api/menu' && method === 'GET') {
    return [...st.menu].sort((a, b) => a.sort_order - b.sort_order || a.id - b.id);
  }
  if (pathname === '/api/menu' && method === 'POST') {
    assertRole('owner', headers, st);
    const item = {
      id: st.seq.menuId++,
      name: String(body.name || '').trim(),
      description: String(body.description || '').trim(),
      category: String(body.category || 'Mains').trim(),
      price: Number(body.price),
      emoji: body.emoji || '🍽️',
      is_veg: body.is_veg ? 1 : 0,
      prep_minutes: Math.max(1, Number(body.prep_minutes) || 15),
      in_stock: body.in_stock === 0 ? 0 : 1,
      stock_count: Math.max(0, Number(body.stock_count) || 20),
      sort_order: st.menu.length + 1,
      created_at: new Date().toISOString(),
    };
    st.menu.push(item);
    saveState(st);
    emitStaticEvent('menu_updated', item);
    return item;
  }
  const menuMatch = pathname.match(/^\/api\/menu\/(\d+)$/);
  if (menuMatch && method === 'PATCH') {
    assertRole('owner', headers, st);
    const id = Number(menuMatch[1]);
    const item = st.menu.find((m) => m.id === id);
    if (!item) throw new Error('Menu item not found');
    Object.assign(item, body);
    saveState(st);
    emitStaticEvent('menu_updated', item);
    return item;
  }
  if (menuMatch && method === 'DELETE') {
    assertRole('owner', headers, st);
    const id = Number(menuMatch[1]);
    st.menu = st.menu.filter((m) => m.id !== id);
    saveState(st);
    emitStaticEvent('menu_updated', { id, deleted: true });
    return { ok: true };
  }

  // --- Tables ---
  if (pathname === '/api/tables' && method === 'GET') {
    const role = getStaticRole(headers, st);
    return st.tables.map((t) => {
      const pub = { id: t.id, code: t.code, label: t.label, seats: t.seats, zone: t.zone, qrUrl: `${baseQrRoot}/table/${t.code}` };
      if (!role) return pub;
      const orders = st.orders
        .filter((o) => o.table_code === t.code && o.session_id === t.active_session_id && o.status !== 'cancelled')
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
      const pendingCalls = st.waiter_calls.filter((c) => c.table_code === t.code && c.status === 'pending').length;
      const pendingApproval = st.orders
        .filter((o) => o.table_code === t.code && o.status !== 'cancelled' && (o.payment_status === 'pending_verification' || o.payment_status === 'requested_cash'))
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
      const pendingTotal = pendingApproval.reduce((s, o) => s + o.total_amount, 0);
      const sessionUnpaid = orders.filter((o) => o.payment_status !== 'paid').reduce((s, o) => s + o.total_amount, 0);
      const unpaidTotal = pendingApproval.length > 0 ? pendingTotal : sessionUnpaid;
      const sessionBillTotal = orders.reduce((s, o) => s + o.total_amount, 0);
      const latest = orders[0] || null;
      const hasPendingPay = pendingApproval.length > 0;
      const totalSessionBill = sessionBillTotal > 0 ? sessionBillTotal : pendingTotal;
      return {
        ...pub,
        active_session_id: t.active_session_id,
        ordersCount: orders.length,
        activeOrdersCount: orders.filter((o) => o.status !== 'served').length,
        latestStatus: latest ? latest.status : hasPendingPay ? 'pay pending' : 'idle',
        latestOrderNumber: latest ? latest.order_number : null,
        paymentStatus: hasPendingPay ? pendingApproval[0].payment_status : latest ? latest.payment_status : 'unpaid',
        paymentMethod: hasPendingPay ? pendingApproval[0].payment_method : latest ? latest.payment_method : null,
        allPaid: orders.length > 0 && orders.every((o) => o.payment_status === 'paid'),
        hasPendingPay,
        unpaidTotal,
        totalSessionBill,
        pendingWaiterCalls: pendingCalls,
      };
    });
  }
  if (pathname === '/api/tables' && method === 'POST') {
    assertRole('owner', headers, st);
    const code = String(body.code || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    if (!code) throw new Error('Table code required');
    if (st.tables.some((t) => t.code === code)) throw new Error(`Table ${code} already exists`);
    const created = {
      id: st.seq.tableId++,
      code,
      label: body.label || `Table ${code.replace(/^T/, '')}`,
      seats: Number(body.seats) || 4,
      zone: body.zone || 'Main Hall',
      active_session_id: randId(),
      created_at: new Date().toISOString(),
    };
    st.tables.push(created);
    saveState(st);
    emitStaticEvent('table_updated', created);
    return created;
  }

  const tableActionMatch = pathname.match(/^\/api\/tables\/([^/]+)\/(state|clear|pay|confirm-payment)$/);
  if (tableActionMatch) {
    const code = decodeURIComponent(tableActionMatch[1]).toUpperCase();
    const action = tableActionMatch[2];
    const table = st.tables.find((t) => t.code === code);
    if (!table) throw new Error(`Table ${code} not found`);

    if (action === 'state' && method === 'GET') {
      const orders = st.orders
        .filter((o) => o.table_code === code && o.session_id === table.active_session_id && o.status !== 'cancelled')
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
      const pendingWaiterCall = st.waiter_calls.find((c) => c.table_code === code && c.status === 'pending') || null;
      const review = st.reviews.find((r) => r.table_code === code && r.session_id === table.active_session_id) || null;

      const itemMap = new Map();
      let subtotal = 0;
      let taxAmount = 0;
      let totalAmount = 0;
      for (const ord of orders) {
        subtotal += ord.subtotal;
        taxAmount += ord.tax_amount;
        totalAmount += ord.total_amount;
        for (const it of ord.items) {
          const key = `${it.item_name}::${it.unit_price}`;
          const prev = itemMap.get(key) || { item_name: it.item_name, unit_price: it.unit_price, quantity: 0, line_total: 0 };
          prev.quantity += it.quantity;
          prev.line_total += it.line_total;
          itemMap.set(key, prev);
        }
      }
      const allPaid = orders.length > 0 && orders.every((o) => o.payment_status === 'paid');
      const latest = orders[0];
      const orderNums = orders.map((o) => `#${o.order_number}`).reverse();
      const upiId = (st.settings.owner_upi_id || '').trim();
      const upiUri = upiId
        ? `upi://pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent(st.settings.owner_upi_name || st.settings.restaurant_name)}&am=${totalAmount.toFixed(2)}&cu=INR&tn=${encodeURIComponent(`${table.label} ${orderNums.join(',')}`.trim())}`
        : '';

      return {
        table: { ...table, qrUrl: `${baseQrRoot}/table/${table.code}` },
        settings: stripPrivateSettings(st.settings),
        menu: st.menu,
        orders,
        pendingWaiterCall,
        reviewed: Boolean(review),
        review,
        bill: {
          orderNumbers: orderNums,
          items: Array.from(itemMap.values()),
          subtotal,
          taxRate: Number(st.settings.tax_rate || 5),
          taxAmount,
          totalAmount,
          allPaid,
          hasOrders: orders.length > 0,
          paymentMethod: latest?.payment_method || null,
          paymentStatus: allPaid ? 'paid' : latest?.payment_status || 'unpaid',
          paymentRef: latest?.payment_ref || '',
          upiUri,
        },
      };
    }

    if (action === 'clear' && method === 'POST') {
      assertRole('owner', headers, st);
      table.active_session_id = randId();
      st.waiter_calls.forEach((c) => {
        if (c.table_code === code && c.status === 'pending') {
          c.status = 'attended';
          c.attended_at = new Date().toISOString();
        }
      });
      saveState(st);
      emitStaticEvent('table_updated', table);
      return table;
    }

    if (action === 'pay' && method === 'POST') {
      const { method: payMethod, ref = '' } = body;
      const unpaid = st.orders.filter(
        (o) => o.table_code === code && o.session_id === table.active_session_id && o.payment_status !== 'paid'
      );
      const totalBill = unpaid.reduce((s, o) => s + o.total_amount, 0);
      const nextStatus = payMethod === 'online' ? 'pending_verification' : 'requested_cash';
      unpaid.forEach((o) => {
        o.payment_method = payMethod;
        o.payment_status = nextStatus;
        o.payment_ref = ref;
      });
      const nextSession = randId();
      table.active_session_id = nextSession;
      if (payMethod === 'cash') {
        st.waiter_calls.unshift({
          id: st.seq.callId++,
          table_code: code,
          reason: `Collect Cash (${formatMoney(totalBill, st.settings.currency)})`,
          status: 'pending',
          created_at: new Date().toISOString(),
          attended_at: null,
        });
      }
      st.whatsapp_logs.unshift({
        id: st.seq.waId++,
        event_type: 'payment',
        title: `${payMethod === 'online' ? 'Online UPI Payment' : payMethod === 'cash' ? 'Cash Payment' : 'Counter Pay'} · ${table.label}`,
        subtitle: ref ? `Ref: ${ref}` : payMethod === 'online' ? 'Awaiting verification' : 'Staff notified (Only Owner sends Cash bill)',
        amount_text: formatMoney(totalBill, st.settings.currency),
        message_body: `💳 Payment (${table.label}): ${payMethod.toUpperCase()} · ${formatMoney(totalBill, st.settings.currency)}`,
        delivery_status: 'ready',
        created_at: new Date().toISOString(),
      });

      let customerBillStatus = payMethod === 'online' ? 'api_not_configured' : 'awaiting_owner_cash_confirm';
      if (payMethod === 'online' && unpaid.length > 0) {
        const custId = unpaid.find((o) => Number(o.customer_id) > 0)?.customer_id;
        const cust =
          (custId ? st.customers.find((c) => c.id === custId) : null) ||
          st.customers.find((c) => c.table_code === code && c.session_id === unpaid[0].session_id);
        if (cust?.phone) {
          const itemMap = new Map();
          unpaid.forEach((ord) =>
            (ord.items || []).forEach((it) => {
              const k = `${it.item_name}__${it.unit_price}`;
              const cur = itemMap.get(k);
              if (cur) {
                cur.quantity += Number(it.quantity || 0);
                cur.line_total += Number(it.line_total || 0);
              } else {
                itemMap.set(k, { item_name: it.item_name, quantity: Number(it.quantity || 0), line_total: Number(it.line_total || 0) });
              }
            })
          );
          const billText = buildCustomerBillText({
            restaurantName: st.settings.restaurant_name,
            restaurantAddress: st.settings.restaurant_address,
            tableLabel: table.label,
            customerName: cust.full_name,
            customerPhone: cust.phone,
            orderNumbers: unpaid.map((o) => `#${o.order_number}`),
            items: Array.from(itemMap.values()),
            subtotal: unpaid.reduce((s, o) => s + Number(o.subtotal || 0), 0),
            taxRate: Number(st.settings.tax_rate || 5),
            taxAmount: unpaid.reduce((s, o) => s + Number(o.tax_amount || 0), 0),
            totalAmount: totalBill,
            paymentStatus: nextStatus,
            paymentMethod: payMethod,
            currency: st.settings.currency || 'Rs',
          });
          st.whatsapp_logs.unshift({
            id: st.seq.waId++,
            event_type: 'customer_bill',
            title: `Customer E-Bill · ${cust.full_name} (${table.label})`,
            subtitle: `Online payment → +${normalizeCustomerWaDigits(cust.phone)}`,
            amount_text: formatMoney(totalBill, st.settings.currency),
            message_body: billText,
            whatsapp_url: buildCustomerBillWaUrl(cust.phone, billText),
            delivery_status: customerBillStatus,
            created_at: new Date().toISOString(),
          });
        } else {
          customerBillStatus = 'no_customer_phone';
        }
      }

      saveState(st);
      emitStaticEvent('payment_updated', { tableCode: code });
      return {
        ok: true,
        method: payMethod,
        status: nextStatus,
        totalBill,
        nextSessionId: nextSession,
        customerBillStatus,
      };
    }

    if (action === 'confirm-payment' && method === 'POST') {
      assertRole('owner', headers, st);
      const now = new Date().toISOString();
      const pendingApproval = st.orders.filter(
        (o) =>
          o.table_code === code &&
          o.status !== 'cancelled' &&
          (o.payment_status === 'pending_verification' || o.payment_status === 'requested_cash')
      );
      const targets =
        pendingApproval.length > 0
          ? pendingApproval
          : st.orders.filter(
              (o) =>
                o.table_code === code &&
                o.session_id === table.active_session_id &&
                o.status !== 'cancelled' &&
                o.payment_status !== 'paid'
            );
      const shouldRotate = targets.some((o) => o.session_id === table.active_session_id);
      targets.forEach((o) => {
        o.payment_method = o.payment_method || 'cash';
        o.payment_status = 'paid';
        o.paid_at = now;
      });
      if (shouldRotate) {
        table.active_session_id = randId();
      }
      const totalPaid = targets.reduce((s, o) => s + Number(o.total_amount || 0), 0);
      const custId = targets.find((o) => Number(o.customer_id) > 0)?.customer_id;
      const cust =
        (custId ? st.customers.find((c) => c.id === custId) : null) ||
        st.customers.find((c) => c.table_code === code && targets[0] && c.session_id === targets[0].session_id);
      let customerBillText = '';
      let customerBillWhatsappUrl = '';
      if (cust && targets.length > 0) {
        const itemMap = new Map();
        targets.forEach((ord) =>
          (ord.items || []).forEach((it) => {
            const k = `${it.item_name}__${it.unit_price}`;
            const cur = itemMap.get(k);
            if (cur) {
              cur.quantity += Number(it.quantity || 0);
              cur.line_total += Number(it.line_total || 0);
            } else {
              itemMap.set(k, { item_name: it.item_name, quantity: Number(it.quantity || 0), line_total: Number(it.line_total || 0) });
            }
          })
        );
        customerBillText = buildCustomerBillText({
          restaurantName: st.settings.restaurant_name,
          restaurantAddress: st.settings.restaurant_address,
          tableLabel: table.label,
          customerName: cust.full_name,
          customerPhone: cust.phone,
          orderNumbers: targets.map((o) => `#${o.order_number}`),
          items: Array.from(itemMap.values()),
          subtotal: targets.reduce((s, o) => s + Number(o.subtotal || 0), 0),
          taxRate: Number(st.settings.tax_rate || 5),
          taxAmount: targets.reduce((s, o) => s + Number(o.tax_amount || 0), 0),
          totalAmount: totalPaid,
          paymentStatus: 'paid',
          paymentMethod: targets[0]?.payment_method || 'cash',
          currency: st.settings.currency || 'Rs',
        });
        customerBillWhatsappUrl = buildCustomerBillWaUrl(cust.phone, customerBillText);
        st.whatsapp_logs.unshift({
          id: st.seq.waId++,
          event_type: 'customer_bill',
          title: `Customer E-Bill · ${cust.full_name} (${table.label})`,
          subtitle: `PAID → +${normalizeCustomerWaDigits(cust.phone)}`,
          amount_text: formatMoney(totalPaid, st.settings.currency),
          message_body: customerBillText,
          whatsapp_url: customerBillWhatsappUrl,
          delivery_status: 'ready',
          created_at: now,
        });
      }
      saveState(st);
      emitStaticEvent('payment_updated', { tableCode: code, status: 'paid' });
      return {
        ok: true,
        totalPaid,
        customerName: cust?.full_name || '',
        customerPhone: cust?.phone || '',
        deliveryStatus: 'api_not_configured',
        deliveryDetail: 'Static browser mode requires a live backend server for WhatsApp API auto-send.',
        autoSendConfigured: false,
        customerBillText,
        customerBillWhatsappUrl,
      };
    }
  }

  const tableDelMatch = pathname.match(/^\/api\/tables\/([^/]+)$/);
  if (tableDelMatch && method === 'DELETE') {
    assertRole('owner', headers, st);
    const code = decodeURIComponent(tableDelMatch[1]).toUpperCase();
    st.tables = st.tables.filter((t) => t.code !== code);
    saveState(st);
    emitStaticEvent('table_updated', { code, deleted: true });
    return { ok: true };
  }

  // --- Customer Check-In ---
  if (pathname === '/api/customers/checkin' && method === 'POST') {
    const cleanCode = String(body.tableCode || '').trim().toUpperCase();
    const table = st.tables.find((t) => t.code === cleanCode);
    if (!table) throw new Error(`Table ${cleanCode} not found`);
    const cleanName = String(body.fullName || '').trim().replace(/\s+/g, ' ');
    const cleanPhone = String(body.phone || '').trim();
    const nameWords = cleanName ? cleanName.split(' ').filter(Boolean) : [];
    if (!cleanName || /\d/.test(cleanName) || !/^[\p{L}\s]+$/u.test(cleanName)) {
      throw new Error('Full name must contain letters only (no numbers or symbols).');
    }
    if (nameWords.length < 2 || cleanName.length > 80) {
      throw new Error('Please enter your complete full name (first and last name, not half name).');
    }
    if (!/^\d{10}$/.test(cleanPhone)) {
      throw new Error('Mobile number must be exactly 10 digits (numbers only, no characters).');
    }
    const normalized = cleanPhone;
    const now = new Date().toISOString();
    let cust = st.customers.find((c) => c.session_id === table.active_session_id && c.phone_normalized === normalized);
    if (cust) {
      cust.full_name = cleanName;
      cust.phone = cleanPhone;
      cust.table_code = table.code;
      cust.last_visited_at = now;
    } else {
      cust = {
        id: st.seq.customerId++,
        full_name: cleanName,
        phone: cleanPhone,
        phone_normalized: normalized,
        table_code: table.code,
        session_id: table.active_session_id,
        last_visited_at: now,
        created_at: now,
      };
      st.customers.unshift(cust);
    }
    saveState(st);
    emitStaticEvent('customer_registered', { tableCode: table.code });
    return {
      checkedIn: true,
      customerId: cust.id,
      fullName: cust.full_name,
      tableCode: table.code,
      sessionId: table.active_session_id,
    };
  }

  // --- Orders ---
  if (pathname === '/api/orders' && method === 'GET') {
    assertRole('kitchen', headers, st);
    const scope = urlObj.searchParams.get('scope') || 'kitchen';
    if (scope === 'kitchen') {
      return st.orders
        .filter((o) => ['placed', 'received', 'preparing', 'ready'].includes(o.status))
        .sort((a, b) => a.created_at.localeCompare(b.created_at));
    }
    return [...st.orders].sort((a, b) => b.created_at.localeCompare(a.created_at));
  }

  if (pathname === '/api/orders' && method === 'POST') {
    const cleanCode = String(body.tableCode || '').toUpperCase();
    const table = st.tables.find((t) => t.code === cleanCode);
    if (!table) throw new Error(`Table ${cleanCode} not found`);

    const geofenceOn = st.settings.geofence_enabled !== '0';
    const restLat = Number(st.settings.restaurant_lat);
    const restLng = Number(st.settings.restaurant_lng);
    const maxRadius = Math.max(10, Number(st.settings.geofence_radius_m || 400));
    if (
      geofenceOn &&
      Number.isFinite(restLat) &&
      Number.isFinite(restLng) &&
      st.settings.restaurant_lat !== '' &&
      st.settings.restaurant_lng !== ''
    ) {
      const loc = body.customerLocation;
      const cLat = Number(loc?.lat);
      const cLng = Number(loc?.lng);
      if (!loc || !Number.isFinite(cLat) || !Number.isFinite(cLng)) {
        const err = new Error(`Please allow GPS location to place an order within ${maxRadius}m of the restaurant.`);
        err.status = 403;
        throw err;
      }
      const dist = Math.round(haversineMeters(restLat, restLng, cLat, cLng));
      if (dist > maxRadius) {
        const err = new Error(`Orders are only allowed within ${maxRadius}m of the restaurant. You are ${dist}m away.`);
        err.status = 403;
        throw err;
      }
    }

    const taxRate = Number(st.settings.tax_rate || 5);
    const currency = st.settings.currency || 'Rs';
    const orderId = st.seq.orderId++;
    const orderNumber = st.seq.orderNumber++;
    let subtotal = 0;
    let maxPrep = 10;
    const orderItems = [];

    for (const reqIt of body.items || []) {
      const m = st.menu.find((item) => item.id === Number(reqIt.menuItemId));
      if (!m) throw new Error('Menu item not found');
      if (!m.in_stock) throw new Error(`${m.name} is out of stock`);
      const qty = Math.max(1, Number(reqIt.quantity) || 1);
      const lineTotal = m.price * qty;
      subtotal += lineTotal;
      if (m.prep_minutes > maxPrep) maxPrep = m.prep_minutes;
      m.stock_count = Math.max(0, m.stock_count - qty);
      if (m.stock_count === 0) m.in_stock = 0;
      orderItems.push({
        id: st.seq.orderItemId++,
        order_id: orderId,
        menu_item_id: m.id,
        item_name: m.name,
        unit_price: m.price,
        quantity: qty,
        line_total: lineTotal,
      });
    }

    const taxAmount = Math.round((subtotal * taxRate) / 100);
    const totalAmount = subtotal + taxAmount;
    const now = new Date().toISOString();
    const existingBillOrders = st.orders.filter(
      (o) => o.table_code === cleanCode && o.session_id === table.active_session_id && o.status !== 'cancelled'
    );
    const prevSettled =
      existingBillOrders.length > 0 &&
      existingBillOrders.every((o) =>
        ['paid', 'pending_verification', 'requested_cash'].includes(o.payment_status)
      );
    if (prevSettled) {
      table.active_session_id = randId();
    }
    let resolvedCustomerId = body.customerId ? Number(body.customerId) : null;
    if (!resolvedCustomerId) {
      const matchCust = st.customers.find((c) => c.table_code === cleanCode && c.session_id === table.active_session_id);
      if (matchCust) resolvedCustomerId = matchCust.id;
    }
    if (resolvedCustomerId) {
      const custObj = st.customers.find((c) => c.id === resolvedCustomerId);
      if (custObj) custObj.last_visited_at = now;
    }
    const order = {
      id: orderId,
      order_number: orderNumber,
      table_code: cleanCode,
      session_id: table.active_session_id,
      customer_id: resolvedCustomerId,
      status: 'received',
      notes: String(body.notes || ''),
      subtotal,
      tax_amount: taxAmount,
      total_amount: totalAmount,
      estimated_minutes: maxPrep + 3,
      payment_method: null,
      payment_status: 'unpaid',
      payment_ref: '',
      created_at: now,
      received_at: now,
      preparing_at: null,
      ready_at: null,
      served_at: null,
      paid_at: null,
      items: orderItems,
    };
    st.orders.push(order);

    const summary = orderItems.map((i) => `${i.quantity}× ${i.item_name}`).join(', ');
    st.whatsapp_logs.unshift({
      id: st.seq.waId++,
      event_type: 'new_order',
      title: `New order #${orderNumber} · ${table.label}`,
      subtitle: summary,
      amount_text: formatMoney(totalAmount, currency),
      message_body: `🍽️ *New Order #${orderNumber} · ${table.label}*\n${summary}\nTotal: ${formatMoney(totalAmount, currency)}`,
      delivery_status: 'ready',
      created_at: now,
    });

    saveState(st);
    emitStaticEvent('order_created', order);
    return order;
  }

  const orderStatusMatch = pathname.match(/^\/api\/orders\/(\d+)\/status$/);
  if (orderStatusMatch && method === 'PATCH') {
    assertRole('kitchen', headers, st);
    const id = Number(orderStatusMatch[1]);
    const ord = st.orders.find((o) => o.id === id);
    if (!ord) throw new Error('Order not found');
    ord.status = body.status;
    const now = new Date().toISOString();
    if (body.status === 'preparing') ord.preparing_at = ord.preparing_at || now;
    if (body.status === 'ready') ord.ready_at = ord.ready_at || now;
    if (body.status === 'served') ord.served_at = ord.served_at || now;
    saveState(st);
    emitStaticEvent('order_updated', ord);
    return ord;
  }

  // --- Waiter Calls ---
  if (pathname === '/api/waiter-calls' && method === 'GET') {
    assertRole('kitchen', headers, st);
    return st.waiter_calls;
  }
  if (pathname === '/api/waiter-calls' && method === 'POST') {
    const code = String(body.tableCode || '').toUpperCase();
    const call = {
      id: st.seq.callId++,
      table_code: code,
      reason: body.reason || 'Assistance requested',
      status: 'pending',
      created_at: new Date().toISOString(),
      attended_at: null,
    };
    st.waiter_calls.unshift(call);
    saveState(st);
    emitStaticEvent('waiter_call', call);
    return call;
  }
  const attendMatch = pathname.match(/^\/api\/waiter-calls\/(\d+)\/attend$/);
  if (attendMatch && method === 'PATCH') {
    assertRole('kitchen', headers, st);
    const id = Number(attendMatch[1]);
    const call = st.waiter_calls.find((c) => c.id === id);
    if (call) {
      call.status = 'attended';
      call.attended_at = new Date().toISOString();
      saveState(st);
      emitStaticEvent('waiter_call', call);
    }
    return call || { ok: true };
  }

  // --- Reviews ---
  if (pathname === '/api/reviews/summary' && method === 'GET') {
    const rows = st.reviews || [];
    const totalReviews = rows.length;
    const sumRating = rows.reduce((s, r) => s + Number(r.rating || 0), 0);
    const averageRating = totalReviews > 0 ? Number((sumRating / totalReviews).toFixed(1)) : 5.0;
    const fiveStarCount = rows.filter((r) => Number(r.rating) === 5).length;
    const googleClickCount = rows.filter((r) => Number(r.clicked_google) === 1).length;
    const tagCounts = new Map();
    for (const r of rows) {
      for (const t of r.tags || []) {
        tagCounts.set(t, (tagCounts.get(t) || 0) + 1);
      }
    }
    const topTags = Array.from(tagCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([tag, count]) => ({ tag, count }));
    const recentHighlights = rows
      .filter((r) => Number(r.rating) >= 4 && (r.comment || (r.tags && r.tags.length > 0)))
      .slice(0, 6)
      .map((r) => ({
        id: r.id,
        table_code: r.table_code,
        reviewer_name: r.reviewer_name || '',
        rating: Number(r.rating || 5),
        tags: r.tags || [],
        comment: r.comment || '',
        created_at: r.created_at,
      }));
    return {
      totalReviews,
      averageRating,
      fiveStarCount,
      googleClickCount,
      topTags,
      recentHighlights,
    };
  }
  if (pathname === '/api/reviews' && method === 'GET') {
    assertRole('owner', headers, st);
    return st.reviews;
  }
  if (pathname === '/api/reviews' && method === 'POST') {
    const code =
      String(body.tableCode || 'GENERAL')
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9_-]/g, '') || 'GENERAL';
    const table = code !== 'GENERAL' ? st.tables.find((t) => t.code === code) : null;
    const numericRating = Math.min(5, Math.max(1, Number(body.rating) || 5));
    const cleanTags = Array.isArray(body.tags)
      ? body.tags.map((t) => String(t || '').trim()).filter(Boolean).slice(0, 10)
      : [];
    const cleanComment = String(body.comment || '').trim().slice(0, 600);
    const cleanReviewer = String(body.reviewerName || '').trim().replace(/\s+/g, ' ').slice(0, 60);
    const cleanSource = body.source === 'review_page' ? 'review_page' : 'table';
    const now = new Date().toISOString();
    const rev = {
      id: st.seq.reviewId++,
      table_code: code,
      session_id: table?.active_session_id || null,
      reviewer_name: cleanReviewer,
      source: cleanSource,
      rating: numericRating,
      tags: cleanTags,
      comment: cleanComment,
      clicked_google: body.clickedGoogle ? 1 : 0,
      created_at: now,
    };
    st.reviews.unshift(rev);
    if (numericRating <= 3) {
      const who = cleanReviewer ? `${cleanReviewer} (${code})` : code;
      st.whatsapp_logs.unshift({
        id: st.seq.waId++,
        event_type: 'review_alert',
        title: `Guest feedback alert · ${numericRating}★ (${who})`,
        subtitle: cleanTags.join(', ') || 'Needs attention',
        amount_text: `${numericRating}★`,
        message_body: `⭐ *Guest Feedback Alert (${numericRating}★)*\nSource: ${who}\nTags: ${cleanTags.join(', ') || 'None'}\nComment: ${cleanComment || 'No comment'}`,
        delivery_status: 'ready',
        created_at: now,
      });
    }
    saveState(st);
    emitStaticEvent('review_added', rev);
    return rev;
  }

  // --- Owner Resolve Location (static fallback + Nominatim) ---
  if (pathname === '/api/owner/resolve-location' && method === 'POST') {
    assertRole('owner', headers, st);
    const q = String(body?.input || '').trim();
    const direct = parseLocationInput(q);
    if (direct) {
      return { resolved: direct, results: [{ label: direct.label || `${direct.lat}, ${direct.lng}`, ...direct }] };
    }
    const resp = await fetch(
      `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&q=${encodeURIComponent(q)}`
    );
    const data = resp.ok ? await resp.json() : [];
    const results = (Array.isArray(data) ? data : []).map((item) => ({
      label: String(item.display_name || q).slice(0, 140),
      lat: Number(item.lat).toFixed(6),
      lng: Number(item.lon).toFixed(6),
    }));
    if (results.length === 0) {
      const err = new Error('No matching location found. Paste a Google Maps link or lat, lng.');
      err.status = 404;
      throw err;
    }
    return { results };
  }

  // --- Owner Overview & Daily Report ---
  if (pathname === '/api/owner/overview' && method === 'GET') {
    assertRole('owner', headers, st);
    const sales = computeSales(st);
    const activeTableSet = new Set(
      st.orders
        .filter((o) => ['placed', 'received', 'preparing', 'ready'].includes(o.status) || ['pending_verification', 'requested_cash'].includes(o.payment_status))
        .map((o) => o.table_code)
    );
    const todayStr = new Date().toISOString().slice(0, 10);
    return {
      kpis: {
        ordersToday: sales.ordersToday,
        tablesBusy: activeTableSet.size,
        staffOnShift: Number(st.settings.staff_on_shift || 12),
        menuItemsCount: st.menu.length,
        outOfStockCount: st.menu.filter((m) => !m.in_stock).length,
        customersCount: st.customers.length,
        todayCustomersCount: st.customers.filter((c) => String(c.last_visited_at).slice(0, 10) === todayStr).length,
        todayRevenue: sales.todayRevenue,
        onlineRevenue: sales.onlineRevenue,
        cashRevenue: sales.cashRevenue,
        avgOrder: sales.avgOrder,
      },
      sales,
      pendingWaiterCalls: st.waiter_calls.filter((c) => c.status === 'pending'),
      lowStockItems: st.menu.filter((m) => m.stock_count <= Number(st.settings.low_stock_threshold || 5) || !m.in_stock),
      whatsappLogs: st.whatsapp_logs.slice(0, 25),
      recentReviews: st.reviews.slice(0, 12),
      settings: st.settings,
    };
  }

  if (pathname === '/api/owner/customers' && method === 'GET') {
    assertRole('owner', headers, st);
    pruneOldCustomersStatic(st, 180);
    saveState(st);
    const rawDays = String(urlObj.searchParams.get('days') || '180').toLowerCase();
    const daysNum = rawDays === 'all' ? 180 : Math.min(180, Math.max(1, Number(rawDays) || 180));
    const sinceIso = new Date(Date.now() - daysNum * 86400000).toISOString();

    const visits = new Map();
    for (const c of st.customers) {
      visits.set(c.phone_normalized, (visits.get(c.phone_normalized) || 0) + 1);
    }
    return [...st.customers]
      .filter((c) => String(c.last_visited_at || c.created_at || '') >= sinceIso)
      .sort((a, b) => b.last_visited_at.localeCompare(a.last_visited_at))
      .map((c) => {
        const table = st.tables.find((t) => t.code === c.table_code);
        let custOrders = st.orders.filter((o) => o.customer_id === c.id && o.status !== 'cancelled');
        if (custOrders.length === 0) {
          custOrders = st.orders.filter(
            (o) => o.table_code === c.table_code && o.session_id === c.session_id && !o.customer_id && o.status !== 'cancelled'
          );
        }
        const totalSpent = custOrders.reduce((s, o) => s + Number(o.total_amount || 0), 0);
        const latest = custOrders[0] || null;
        const allPaid = custOrders.length > 0 && custOrders.every((o) => o.payment_status === 'paid');
        const lastMs = Date.parse(c.last_visited_at) || Date.now();
        return {
          id: c.id,
          full_name: c.full_name,
          phone: c.phone,
          table_code: c.table_code,
          session_id: c.session_id,
          last_visited_at: c.last_visited_at,
          created_at: c.created_at,
          retained_until: new Date(lastMs + 180 * 86400000).toISOString(),
          retention_days: 180,
          total_visits: visits.get(c.phone_normalized) || 1,
          orders_count: custOrders.length,
          total_spent: totalSpent,
          latest_order_number: latest ? latest.order_number : null,
          latest_order_status: latest ? latest.status : 'browsing',
          payment_status: allPaid ? 'paid' : latest ? latest.payment_status : 'none',
          is_active_session: table?.active_session_id === c.session_id,
        };
      });
  }

  if (pathname === '/api/owner/customers/import' && method === 'POST') {
    assertRole('owner', headers, st);
    pruneOldCustomersStatic(st, 180);
    const incoming = Array.isArray(body?.customers) ? body.customers : [];
    const cutoffMs = Date.now() - 180 * 86400000;
    let imported = 0;
    for (const item of incoming.slice(0, 5000)) {
      const cleanName = String(item?.full_name || '').trim().replace(/\s+/g, ' ');
      const cleanPhone = String(item?.phone || '').trim();
      const nameWords = cleanName ? cleanName.split(' ').filter(Boolean) : [];
      if (!cleanName || /\d/.test(cleanName) || !/^[\p{L}\s]+$/u.test(cleanName) || nameWords.length < 2) continue;
      if (!/^\d{10}$/.test(cleanPhone)) continue;
      const lastMs = Date.parse(item?.last_visited_at || item?.created_at || '');
      if (!Number.isFinite(lastMs) || lastMs < cutoffMs) continue;
      const createdAt = Number.isFinite(Date.parse(item?.created_at || ''))
        ? new Date(item.created_at).toISOString()
        : new Date(lastMs).toISOString();
      const sessionId = String(item?.session_id || `arch-${lastMs}-${cleanPhone.slice(-4)}`);
      const dup = st.customers.some(
        (c) => c.phone_normalized === cleanPhone && (c.session_id === sessionId || String(c.created_at).slice(0, 19) === createdAt.slice(0, 19))
      );
      if (dup) continue;
      st.customers.push({
        id: st.seq.customerId++,
        full_name: cleanName,
        phone: cleanPhone,
        phone_normalized: cleanPhone,
        table_code: String(item?.table_code || 'T01').toUpperCase(),
        session_id: sessionId,
        last_visited_at: new Date(lastMs).toISOString(),
        created_at: createdAt,
      });
      imported++;
    }
    saveState(st);
    return { ok: true, imported, retentionDays: 180 };
  }

  const custBillMatch = pathname.match(/^\/api\/owner\/customers\/(\d+)\/(bill|send-bill)$/);
  if (custBillMatch) {
    assertRole('owner', headers, st);
    const custId = Number(custBillMatch[1]);
    const cust = st.customers.find((c) => c.id === custId);
    if (!cust) {
      const err = new Error('Customer not found.');
      err.status = 404;
      throw err;
    }
    let custOrders = st.orders.filter((o) => o.customer_id === cust.id && o.status !== 'cancelled');
    if (custOrders.length === 0) {
      custOrders = st.orders.filter(
        (o) => o.table_code === cust.table_code && o.session_id === cust.session_id && !o.customer_id && o.status !== 'cancelled'
      );
    }
    if (custOrders.length === 0) {
      const err = new Error('No orders found for this customer yet.');
      err.status = 400;
      throw err;
    }
    const table = st.tables.find((t) => t.code === cust.table_code);
    const itemMap = new Map();
    custOrders.forEach((ord) =>
      (ord.items || []).forEach((it) => {
        const k = `${it.item_name}__${it.unit_price}`;
        const cur = itemMap.get(k);
        if (cur) {
          cur.quantity += Number(it.quantity || 0);
          cur.line_total += Number(it.line_total || 0);
        } else {
          itemMap.set(k, { item_name: it.item_name, quantity: Number(it.quantity || 0), line_total: Number(it.line_total || 0) });
        }
      })
    );
    const totalAmount = custOrders.reduce((s, o) => s + Number(o.total_amount || 0), 0);
    const latest = custOrders[0] || {};
    const allPaid = custOrders.every((o) => o.payment_status === 'paid');
    const billText = buildCustomerBillText({
      restaurantName: st.settings.restaurant_name,
      restaurantAddress: st.settings.restaurant_address,
      tableLabel: table?.label || cust.table_code,
      customerName: cust.full_name,
      customerPhone: cust.phone,
      orderNumbers: custOrders.map((o) => `#${o.order_number}`),
      items: Array.from(itemMap.values()),
      subtotal: custOrders.reduce((s, o) => s + Number(o.subtotal || 0), 0),
      taxRate: Number(st.settings.tax_rate || 5),
      taxAmount: custOrders.reduce((s, o) => s + Number(o.tax_amount || 0), 0),
      totalAmount,
      paymentStatus: allPaid ? 'paid' : latest.payment_status || 'unpaid',
      paymentMethod: latest.payment_method || '',
      currency: st.settings.currency || 'Rs',
    });
    const whatsappUrl = buildCustomerBillWaUrl(cust.phone, billText);
    if (custBillMatch[2] === 'send-bill' && method === 'POST') {
      const log = {
        id: st.seq.waId++,
        event_type: 'customer_bill',
        title: `Customer E-Bill · ${cust.full_name} (${table?.label || cust.table_code})`,
        subtitle: `Sent to +${normalizeCustomerWaDigits(cust.phone)}`,
        amount_text: formatMoney(totalAmount, st.settings.currency),
        message_body: billText,
        whatsapp_url: whatsappUrl,
        delivery_status: 'api_not_configured',
        created_at: new Date().toISOString(),
      };
      st.whatsapp_logs.unshift(log);
      saveState(st);
      emitStaticEvent('whatsapp_alert', log);
      return {
        ok: true,
        log,
        customerId: cust.id,
        customerName: cust.full_name,
        customerPhone: cust.phone,
        tableCode: cust.table_code,
        totalAmount,
        deliveryStatus: 'api_not_configured',
        deliveryDetail: 'Static browser mode requires a live backend server for WhatsApp API auto-send.',
        autoSendConfigured: false,
        billText,
        whatsappUrl,
      };
    }
    return { customerId: cust.id, customerName: cust.full_name, customerPhone: cust.phone, tableCode: cust.table_code, totalAmount, billText, whatsappUrl };
  }

  if (pathname === '/api/owner/test-whatsapp-api' && method === 'POST') {
    assertRole('owner', headers, st);
    const err = new Error('WhatsApp Auto-Send API requires a live backend server (Static browser mode cannot push external WhatsApp APIs).');
    err.status = 400;
    throw err;
  }

  if (pathname === '/api/owner/send-daily-report' && method === 'POST') {
    assertRole('owner', headers, st);
    const sales = computeSales(st);
    const log = {
      id: st.seq.waId++,
      event_type: 'daily_report',
      title: 'Daily sales report',
      subtitle: `${sales.ordersToday} orders · Sent to Owner WhatsApp`,
      amount_text: formatMoney(sales.todayRevenue, st.settings.currency),
      message_body: sales.dailyReportText,
      delivery_status: 'ready',
      created_at: new Date().toISOString(),
    };
    st.whatsapp_logs.unshift(log);
    saveState(st);
    emitStaticEvent('whatsapp_alert', log);
    return { log, whatsappUrl: sales.whatsappUrl, dailyReportText: sales.dailyReportText };
  }

  throw new Error(`Unsupported static endpoint: ${method} ${pathname}`);
}
