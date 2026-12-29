const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const crypto = require('node:crypto');
const express = require('express');
const QRCode = require('qrcode');
const {
  db,
  CUSTOMER_RETENTION_DAYS,
  pruneExpiredCustomers,
  newSessionId,
  getAllSettings,
  getPublicSettings,
  upsertSetting,
} = require('./db');
const {
  getEffectiveWaProvider,
  isWaAutoConfigured,
  dispatchWhatsAppAutoMessage,
} = require('./whatsappGateway');

const app = express();
const PORT = Number(process.env.PORT || 3000);

app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-staff-token, Authorization');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

app.use(express.json({ limit: '5mb' }));

// --- Auth / Staff PIN Tokens ---
function getAuthSecret() {
  const settings = getAllSettings();
  if (!settings._auth_secret) {
    const sec = crypto.randomBytes(32).toString('hex');
    upsertSetting('_auth_secret', sec);
    return sec;
  }
  return settings._auth_secret;
}

function signStaffToken(role) {
  const payload = Buffer.from(JSON.stringify({ role, iat: Date.now() })).toString('base64url');
  const sig = crypto.createHmac('sha256', getAuthSecret()).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyStaffToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [payload, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', getAuthSecret()).update(payload).digest('base64url');
  if (sig.length !== expected.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!['owner', 'kitchen'].includes(decoded.role)) return null;
    return decoded;
  } catch {
    return null;
  }
}

function extractStaffRole(req) {
  const raw = req.headers['x-staff-token'] || req.headers.authorization?.replace(/^Bearer\s+/i, '') || req.query.token;
  const verified = verifyStaffToken(raw);
  return verified ? verified.role : null;
}

function requireRole(requiredRole) {
  return (req, res, next) => {
    const role = extractStaffRole(req);
    if (!role) {
      return res.status(401).json({ error: 'Staff PIN authentication required.' });
    }
    if (requiredRole === 'owner' && role !== 'owner') {
      return res.status(403).json({ error: 'Owner PIN required.' });
    }
    req.staffRole = role;
    next();
  };
}

// --- Real-time SSE Hub ---
const sseClients = new Set();

function broadcast(event, payload = {}) {
  const data = JSON.stringify({ event, payload, timestamp: new Date().toISOString() });
  for (const client of sseClients) {
    // Do not leak owner WhatsApp logs, customer PII events, or other tables' orders
    if (event === 'customer_registered' && client.staffRole !== 'owner') continue;
    if (!client.staffRole) {
      if (event === 'whatsapp_alert' || event === 'review_added') continue;
      if (client.tableCode) {
        const evTable = payload?.table_code || payload?.tableCode || payload?.code;
        if (
          ['order_created', 'order_updated', 'waiter_call', 'payment_updated', 'table_updated'].includes(event) &&
          evTable &&
          String(evTable).toUpperCase() !== client.tableCode
        ) {
          continue;
        }
      } else if (['order_created', 'order_updated', 'waiter_call', 'payment_updated'].includes(event)) {
        continue;
      }
    }
    try {
      client.res.write(`event: ${event}\n`);
      client.res.write(`data: ${data}\n\n`);
    } catch {
      sseClients.delete(client);
    }
  }
}

app.get('/health', (_req, res) => {
  res.json({ ok: true, status: 'up', timestamp: new Date().toISOString() });
});

app.get('/api/stream', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  res.write(`event: connected\ndata: ${JSON.stringify({ ok: true })}\n\n`);
  const client = {
    res,
    staffRole: extractStaffRole(req),
    tableCode: req.query.table ? String(req.query.table).trim().toUpperCase() : null,
  };
  sseClients.add(client);

  const heartbeat = setInterval(() => {
    try {
      res.write(': ping\n\n');
    } catch {
      clearInterval(heartbeat);
      sseClients.delete(client);
    }
  }, 25000);

  req.on('close', () => {
    clearInterval(heartbeat);
    sseClients.delete(client);
  });
});

app.post('/api/auth/verify', (req, res) => {
  const { role = 'owner', pin = '' } = req.body || {};
  const cleanPin = String(pin).trim();
  const targetRole = String(role || '').trim().toLowerCase();
  const settings = getAllSettings();
  const ownerPin = String(settings.owner_pin || '1234');
  const kitchenPin = String(settings.kitchen_pin || '0000');

  if (!cleanPin) {
    return res.status(401).json({ error: 'PIN is required.' });
  }
  if (targetRole === 'kitchen') {
    if (cleanPin === kitchenPin) {
      return res.json({ ok: true, role: 'kitchen', token: signStaffToken('kitchen') });
    }
    return res.status(401).json({ error: 'Incorrect Kitchen PIN. Please enter the Kitchen Display PIN.' });
  }
  if (targetRole === 'owner') {
    if (cleanPin === ownerPin) {
      return res.json({ ok: true, role: 'owner', token: signStaffToken('owner') });
    }
    return res.status(401).json({ error: 'Incorrect Owner PIN. Please enter the Owner Dashboard PIN.' });
  }
  return res.status(400).json({ error: 'Invalid staff role specified.' });
});

app.get('/api/auth/check', (req, res) => {
  const role = extractStaffRole(req);
  if (!role) return res.status(401).json({ authenticated: false });
  return res.json({ authenticated: true, role });
});

// --- Helpers ---
function getLanIp() {
  const nets = os.networkInterfaces();
  const candidates = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) {
        candidates.push({ name, address: net.address });
      }
    }
  }
  const preferred = candidates.find(
    (c) => !/virtual|vmware|vbox|hyper-v|wsl|loopback/i.test(c.name) && (c.address.startsWith('192.168.') || c.address.startsWith('10.') || c.address.startsWith('172.'))
  );
  return preferred ? preferred.address : candidates[0]?.address || null;
}

function getBaseUrl(req) {
  const protoHeader = req.headers['x-forwarded-proto'];
  const proto = protoHeader ? String(protoHeader).split(',')[0].trim() : req.protocol || 'http';
  let host = req.headers['x-forwarded-host'] || req.headers.host || `localhost:${PORT}`;
  if (/^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(host)) {
    const lanIp = getLanIp();
    if (lanIp) {
      host = `${lanIp}:${PORT}`;
    }
  }
  return `${proto}://${host}`;
}

function haversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function attachItemsToOrders(orderRows) {
  if (!orderRows.length) return [];
  const getItems = db.prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY id ASC');
  return orderRows.map((o) => ({
    ...o,
    items: getItems.all(o.id),
  }));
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

async function logWhatsAppAlert({
  eventType,
  title,
  subtitle,
  amountText = '',
  messageBody,
  whatsappUrl = '',
  targetDigits = '',
  skipAutoDispatch = false,
  extraWebhookPayload = {},
}) {
  const settings = getAllSettings();
  let deliveryStatus = 'ready';
  let deliveryDetail = '';

  const shouldDispatchDirectly =
    eventType === 'customer_bill' || Boolean((settings.whatsapp_webhook_url || '').trim());

  if (!skipAutoDispatch && shouldDispatchDirectly) {
    const destDigits =
      targetDigits ||
      (eventType === 'customer_bill'
        ? ''
        : String(settings.owner_whatsapp || '').replace(/[^\d]/g, ''));

    if (eventType === 'customer_bill') {
      const dispatchRes = await dispatchWhatsAppAutoMessage({
        toDigits: destDigits,
        messageBody,
        settings,
        metadata: {
          eventType,
          title,
          subtitle,
          amountText,
          whatsappUrl,
          ...extraWebhookPayload,
        },
      });
      deliveryStatus = dispatchRes.status;
      deliveryDetail = dispatchRes.detail;
    } else if ((settings.whatsapp_webhook_url || '').trim()) {
      const dispatchRes = await dispatchWhatsAppAutoMessage({
        toDigits: destDigits,
        messageBody,
        settings: { ...settings, wa_provider: 'webhook' },
        metadata: {
          eventType,
          title,
          subtitle,
          amountText,
          whatsappUrl,
          ...extraWebhookPayload,
        },
      });
      deliveryStatus = dispatchRes.status === 'auto_sent' ? 'sent_webhook' : 'webhook_error';
      deliveryDetail = dispatchRes.detail;
    }
  }

  const now = new Date().toISOString();
  const info = db
    .prepare(
      'INSERT INTO whatsapp_logs (event_type, title, subtitle, amount_text, message_body, whatsapp_url, delivery_status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    )
    .run(eventType, title, subtitle, amountText, messageBody, whatsappUrl, deliveryStatus, now);

  const row = db.prepare('SELECT * FROM whatsapp_logs WHERE id = ?').get(info.lastInsertRowid);
  row.delivery_detail = deliveryDetail;
  broadcast('whatsapp_alert', row);
  return row;
}

function findCustomerForOrders(orderRows = [], fallbackTableCode = '') {
  const linkedId = orderRows.find((o) => Number(o.customer_id) > 0)?.customer_id;
  if (linkedId) {
    const byId = db.prepare('SELECT * FROM customers WHERE id = ?').get(linkedId);
    if (byId) return byId;
  }
  const latestOrder = orderRows[0];
  if (latestOrder?.table_code && latestOrder?.session_id) {
    const bySession = db
      .prepare('SELECT * FROM customers WHERE table_code = ? AND session_id = ? ORDER BY id DESC LIMIT 1')
      .get(latestOrder.table_code, latestOrder.session_id);
    if (bySession) return bySession;
  }
  if (fallbackTableCode && latestOrder?.session_id) {
    const byFb = db
      .prepare('SELECT * FROM customers WHERE table_code = ? AND session_id = ? ORDER BY id DESC LIMIT 1')
      .get(fallbackTableCode, latestOrder.session_id);
    if (byFb) return byFb;
  }
  return null;
}

async function buildOrderBillBundle(orderRows = [], tableLabel = '', settings = getAllSettings(), explicitCustomer = null, statusOverride = '', methodOverride = '') {
  const { buildCustomerBillText, buildCustomerBillWaUrl, normalizeCustomerWaDigits } = await import('../src/utils/customerBill.mjs');
  const fullOrders = attachItemsToOrders(orderRows);
  const itemMap = new Map();
  let subtotal = 0;
  let taxAmount = 0;
  let totalAmount = 0;
  const orderNumbers = [];

  for (const ord of fullOrders) {
    orderNumbers.push(`#${ord.order_number}`);
    subtotal += Number(ord.subtotal || 0);
    taxAmount += Number(ord.tax_amount || 0);
    totalAmount += Number(ord.total_amount || 0);
    for (const it of ord.items || []) {
      const key = `${it.item_name}__${it.unit_price}`;
      const existing = itemMap.get(key);
      if (existing) {
        existing.quantity += Number(it.quantity || 0);
        existing.line_total += Number(it.line_total || 0);
      } else {
        itemMap.set(key, {
          item_name: it.item_name,
          quantity: Number(it.quantity || 0),
          line_total: Number(it.line_total || 0),
        });
      }
    }
  }

  const customer = explicitCustomer || findCustomerForOrders(orderRows, fullOrders[0]?.table_code || '');
  const latest = fullOrders[0] || {};
  const paymentStatus = statusOverride || (fullOrders.length && fullOrders.every((o) => o.payment_status === 'paid') ? 'paid' : latest.payment_status || 'unpaid');
  const paymentMethod = methodOverride || latest.payment_method || '';
  const billText = buildCustomerBillText({
    restaurantName: settings.restaurant_name || 'Gusto Fine Dining & Bistro',
    restaurantAddress: settings.restaurant_address || '',
    tableLabel: tableLabel || latest.table_code || '',
    customerName: customer?.full_name || '',
    customerPhone: customer?.phone || '',
    orderNumbers,
    items: Array.from(itemMap.values()),
    subtotal,
    taxRate: Number(settings.tax_rate || 5),
    taxAmount,
    totalAmount,
    paymentStatus,
    paymentMethod,
    currency: settings.currency || 'Rs',
  });
  const whatsappUrl = customer?.phone ? buildCustomerBillWaUrl(customer.phone, billText) : '';
  return {
    customer,
    customerWaDigits: customer?.phone ? normalizeCustomerWaDigits(customer.phone) : '',
    orderNumbers,
    items: Array.from(itemMap.values()),
    subtotal,
    taxAmount,
    totalAmount,
    paymentStatus,
    paymentMethod,
    billText,
    whatsappUrl,
  };
}

function computeDailySalesData() {
  const settings = getAllSettings();
  const currency = settings.currency || 'Rs';
  const todayStr = new Date().toISOString().slice(0, 10);

  const todayOrders = db
    .prepare("SELECT * FROM orders WHERE substr(created_at, 1, 10) = ? AND status != 'cancelled' ORDER BY created_at DESC")
    .all(todayStr);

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
  const todayOrdersList = attachItemsToOrders(todayOrders);

  const topItems = db
    .prepare(`
      SELECT oi.item_name, SUM(oi.quantity) AS qty, SUM(oi.line_total) AS revenue
      FROM order_items oi
      JOIN orders o ON o.id = oi.order_id
      WHERE substr(o.created_at, 1, 10) = ? AND o.status != 'cancelled'
      GROUP BY oi.item_name
      ORDER BY qty DESC
      LIMIT 5
    `)
    .all(todayStr);

  // Build 7-day sales array ending today
  const sevenDaySales = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86400000);
    const key = d.toISOString().slice(0, 10);
    const label = d.toLocaleDateString('en-US', { weekday: 'short' });
    const row = db
      .prepare("SELECT COALESCE(SUM(total_amount), 0) AS total, COUNT(*) AS cnt FROM orders WHERE substr(created_at, 1, 10) = ? AND status != 'cancelled'")
      .get(key);
    sevenDaySales.push({
      date: key,
      label,
      total: Number(row.total || 0),
      orders: Number(row.cnt || 0),
      isToday: i === 0,
    });
  }

  const avgOrder = ordersToday > 0 ? Math.round(todayRevenue / ordersToday) : 0;
  const topLine = topItems.length
    ? topItems.map((t, idx) => `${idx + 1}. ${t.item_name} (${t.qty}×)`).join('\n')
    : 'No items sold yet today';

  const dailyReportText = [
    `📊 *${settings.restaurant_name} — Daily Sales Report*`,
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
    todayOrdersList,
    sevenDaySales,
    dailyReportText,
    whatsappUrl: buildWaLink(settings.owner_whatsapp, dailyReportText),
  };
}

// --- Settings Endpoints ---
app.get('/api/settings', (req, res) => {
  const role = extractStaffRole(req);
  if (role === 'owner') {
    const all = getAllSettings();
    const { _auth_secret: _sec, ...ownerSettings } = all;
    return res.json(ownerSettings);
  }
  res.json(getPublicSettings());
});

app.patch('/api/settings', requireRole('owner'), (req, res) => {
  const allowed = [
    'restaurant_name',
    'restaurant_address',
    'tagline',
    'currency',
    'tax_rate',
    'staff_on_shift',
    'wifi_ssid',
    'wifi_password',
    'owner_whatsapp',
    'owner_upi_id',
    'owner_upi_name',
    'owner_qr_image',
    'google_review_url',
    'whatsapp_webhook_url',
    'wa_provider',
    'wa_meta_phone_number_id',
    'wa_meta_access_token',
    'wa_meta_template_name',
    'wa_meta_template_lang',
    'wa_ultramsg_instance_id',
    'wa_ultramsg_token',
    'low_stock_threshold',
    'geofence_enabled',
    'geofence_radius_m',
    'restaurant_lat',
    'restaurant_lng',
    'owner_pin',
    'kitchen_pin',
  ];
  const body = req.body || {};
  const existingSettings = getAllSettings();
  const nextOwnerPin =
    'owner_pin' in body ? String(body.owner_pin || '').trim() : String(existingSettings.owner_pin || '1234');
  const nextKitchenPin =
    'kitchen_pin' in body ? String(body.kitchen_pin || '').trim() : String(existingSettings.kitchen_pin || '0000');
  if (nextOwnerPin.length < 4 || nextKitchenPin.length < 4) {
    return res.status(400).json({ error: 'Owner PIN and Kitchen PIN must each be at least 4 characters.' });
  }
  if (nextOwnerPin === nextKitchenPin) {
    return res.status(400).json({ error: 'Owner PIN and Kitchen PIN must be different for security.' });
  }

  for (const key of allowed) {
    if (key in body) {
      if ((key === 'owner_pin' || key === 'kitchen_pin') && String(body[key] || '').trim().length < 4) {
        return res.status(400).json({ error: `${key} must be at least 4 characters.` });
      }
      if (key === 'geofence_radius_m') {
        const parsed = Number(body[key]);
        if (!Number.isFinite(parsed) || parsed < 10) {
          return res.status(400).json({ error: 'geofence_radius_m must be at least 10 meters.' });
        }
        upsertSetting(key, String(Math.round(parsed)));
        continue;
      }
      if (key === 'restaurant_lat' && String(body[key] ?? '').trim() !== '') {
        const lat = Number(body[key]);
        if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
          return res.status(400).json({ error: 'Invalid restaurant latitude (-90 to 90).' });
        }
      }
      if (key === 'restaurant_lng' && String(body[key] ?? '').trim() !== '') {
        const lng = Number(body[key]);
        if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
          return res.status(400).json({ error: 'Invalid restaurant longitude (-180 to 180).' });
        }
      }
      upsertSetting(key, body[key]);
    }
  }
  const updated = getAllSettings();
  const { _auth_secret: _sec, ...ownerSettings } = updated;
  broadcast('settings_updated', getPublicSettings());
  res.json(ownerSettings);
});

const TRUSTED_MAP_HOSTS = new Set([
  'maps.app.goo.gl',
  'goo.gl',
  'g.co',
  'www.google.com',
  'google.com',
  'maps.google.com',
  'www.bing.com',
  'bing.com',
  'binged.it',
  'maps.apple.com',
  'www.openstreetmap.org',
  'openstreetmap.org',
  'osm.org',
]);

function isTrustedMapUrl(raw) {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && TRUSTED_MAP_HOSTS.has(u.hostname.toLowerCase());
  } catch {
    return false;
  }
}

app.post('/api/owner/resolve-location', requireRole('owner'), async (req, res) => {
  const query = String(req.body?.input || '').trim();
  if (!query) {
    return res.status(400).json({ error: 'Enter a restaurant name, address, Google Maps link, or coordinates.' });
  }

  const { parseLocationInput } = await import('../src/utils/locationParser.mjs');

  // 1. Direct parse from full Maps/Bing URL or plain coordinates
  const direct = parseLocationInput(query);
  if (direct) {
    return res.json({ resolved: direct, results: [{ label: direct.label || `${direct.lat}, ${direct.lng}`, ...direct }] });
  }

  // 2. Reject untrusted non-map URLs cleanly (SSRF protection)
  if (/^https?:\/\//i.test(query)) {
    if (!isTrustedMapUrl(query)) {
      return res.status(400).json({
        error: 'Unsupported URL. Paste a Google Maps, Bing Maps, Apple Maps, or OpenStreetMap link, or type lat, lng.',
      });
    }
    let currentUrl = query;
    for (let hop = 0; hop < 4; hop += 1) {
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 5000);
        const resp = await fetch(currentUrl, { method: 'GET', redirect: 'manual', signal: ctrl.signal });
        clearTimeout(timer);
        const locHeader = resp.headers.get('location');
        if (locHeader && resp.status >= 300 && resp.status < 400) {
          const nextUrl = new URL(locHeader, currentUrl).toString();
          const hit = parseLocationInput(nextUrl);
          if (hit) {
            return res.json({
              resolved: hit,
              results: [{ label: hit.label || `${hit.lat}, ${hit.lng}`, ...hit }],
            });
          }
          if (!isTrustedMapUrl(nextUrl)) break;
          currentUrl = nextUrl;
        } else {
          break;
        }
      } catch {
        break;
      }
    }
    return res.status(404).json({
      error: 'Could not extract coordinates from that short link. Open it in browser and copy the URL containing @lat,lng, or search by name.',
    });
  }

  // 3. Search address / restaurant name via OpenStreetMap Nominatim
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 6000);
    const nomUrl = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&q=${encodeURIComponent(query)}`;
    const resp = await fetch(nomUrl, {
      headers: { 'User-Agent': 'GustoSmartQR/1.0 (Restaurant Location Setup)' },
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    if (!resp.ok) {
      return res.status(502).json({ error: 'Location search temporarily unavailable. Paste a Maps link or coordinates.' });
    }
    const data = await resp.json();
    const results = (Array.isArray(data) ? data : [])
      .map((item) => ({
        label: String(item.display_name || query).slice(0, 140),
        lat: Number(item.lat).toFixed(6),
        lng: Number(item.lon).toFixed(6),
      }))
      .filter((r) => Number.isFinite(Number(r.lat)) && Number.isFinite(Number(r.lng)));

    if (results.length === 0) {
      return res.status(404).json({
        error: 'No place matched that search. Try adding city name or paste a Google Maps link / lat, lng.',
      });
    }
    return res.json({ results });
  } catch {
    return res.status(502).json({
      error: 'Location search could not connect. Paste a Google Maps link or enter lat, lng coordinates directly.',
    });
  }
});

// --- Menu Endpoints ---
app.get('/api/menu', (_req, res) => {
  const items = db.prepare('SELECT * FROM menu_items ORDER BY sort_order ASC, id ASC').all();
  res.json(items);
});

app.post('/api/menu', requireRole('owner'), (req, res) => {
  const { name, description = '', category = 'Mains', price, emoji = '🍽️', is_veg = 1, prep_minutes = 15, in_stock = 1, stock_count = 25 } = req.body || {};
  if (!name || Number(price) <= 0 || Number.isNaN(Number(price))) {
    return res.status(400).json({ error: 'Valid item name and positive price are required.' });
  }
  const maxSort = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM menu_items').get().m;
  const now = new Date().toISOString();
  const info = db
    .prepare(
      `INSERT INTO menu_items (name, description, category, price, emoji, is_veg, prep_minutes, in_stock, stock_count, sort_order, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      String(name).trim(),
      String(description).trim(),
      String(category).trim(),
      Number(price),
      String(emoji || '🍽️'),
      is_veg ? 1 : 0,
      Math.max(1, Number(prep_minutes) || 15),
      in_stock ? 1 : 0,
      Math.max(0, Number(stock_count) || 0),
      maxSort + 1,
      now
    );
  const created = db.prepare('SELECT * FROM menu_items WHERE id = ?').get(info.lastInsertRowid);
  broadcast('menu_updated', created);
  res.status(201).json(created);
});

app.patch('/api/menu/:id', requireRole('owner'), async (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM menu_items WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Menu item not found.' });

  const b = req.body || {};
  const next = {
    name: b.name !== undefined ? String(b.name).trim() : existing.name,
    description: b.description !== undefined ? String(b.description).trim() : existing.description,
    category: b.category !== undefined ? String(b.category).trim() : existing.category,
    price: b.price !== undefined ? Math.max(1, Number(b.price)) : existing.price,
    emoji: b.emoji !== undefined ? String(b.emoji) : existing.emoji,
    is_veg: b.is_veg !== undefined ? (b.is_veg ? 1 : 0) : existing.is_veg,
    prep_minutes: b.prep_minutes !== undefined ? Math.max(1, Number(b.prep_minutes)) : existing.prep_minutes,
    in_stock: b.in_stock !== undefined ? (b.in_stock ? 1 : 0) : existing.in_stock,
    stock_count: b.stock_count !== undefined ? Math.max(0, Number(b.stock_count)) : existing.stock_count,
  };

  // Auto-mark in_stock if stock_count was raised above 0 from 0 when in_stock wasn't explicitly set false
  if (b.stock_count !== undefined && b.in_stock === undefined && next.stock_count > 0 && existing.stock_count === 0) {
    next.in_stock = 1;
  }

  db.prepare(
    `UPDATE menu_items
     SET name = ?, description = ?, category = ?, price = ?, emoji = ?, is_veg = ?, prep_minutes = ?, in_stock = ?, stock_count = ?
     WHERE id = ?`
  ).run(
    next.name,
    next.description,
    next.category,
    next.price,
    next.emoji,
    next.is_veg,
    next.prep_minutes,
    next.in_stock,
    next.stock_count,
    id
  );

  const updated = db.prepare('SELECT * FROM menu_items WHERE id = ?').get(id);
  broadcast('menu_updated', updated);

  const threshold = Number(getAllSettings().low_stock_threshold || 5);
  if (b.stock_count !== undefined && updated.stock_count <= threshold && existing.stock_count > threshold) {
    await logWhatsAppAlert({
      eventType: 'low_stock',
      title: `Low stock: ${updated.name}`,
      subtitle: `${updated.stock_count} portions left`,
      amountText: 'LOW STOCK',
      messageBody: `⚠️ *Low Stock Alert*: ${updated.name} has only ${updated.stock_count} portions remaining.`,
    });
  }

  res.json(updated);
});

app.delete('/api/menu/:id', requireRole('owner'), (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM menu_items WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Menu item not found.' });
  db.prepare('DELETE FROM menu_items WHERE id = ?').run(id);
  broadcast('menu_updated', { id, deleted: true });
  res.json({ ok: true });
});

// --- Tables & QR Code Endpoints ---
app.get('/api/tables', (req, res) => {
  const baseUrl = getBaseUrl(req);
  const role = extractStaffRole(req);
  const tables = db.prepare('SELECT * FROM dining_tables ORDER BY code ASC').all();
  const enriched = tables.map((t) => {
    const publicInfo = {
      id: t.id,
      code: t.code,
      label: t.label,
      seats: t.seats,
      zone: t.zone,
      qrUrl: `${baseUrl}/table/${t.code}`,
    };
    if (!role) return publicInfo;

    const orders = db
      .prepare("SELECT * FROM orders WHERE table_code = ? AND session_id = ? AND status != 'cancelled' ORDER BY created_at DESC")
      .all(t.code, t.active_session_id);
    const pendingCalls = db
      .prepare("SELECT COUNT(*) AS c FROM waiter_calls WHERE table_code = ? AND status = 'pending'")
      .get(t.code).c;
    const pendingApprovalOrders = db
      .prepare(
        "SELECT * FROM orders WHERE table_code = ? AND status != 'cancelled' AND payment_status IN ('pending_verification', 'requested_cash') ORDER BY created_at DESC"
      )
      .all(t.code);
    const pendingApprovalTotal = pendingApprovalOrders.reduce((s, o) => s + Number(o.total_amount || 0), 0);
    const sessionUnpaidTotal = orders
      .filter((o) => o.payment_status !== 'paid')
      .reduce((s, o) => s + Number(o.total_amount || 0), 0);
    const unpaidTotal = pendingApprovalOrders.length > 0 ? pendingApprovalTotal : sessionUnpaidTotal;
    const sessionBillTotal = orders.reduce((s, o) => s + Number(o.total_amount || 0), 0);
    const hasPendingPay = pendingApprovalOrders.length > 0;
    const totalSessionBill = sessionBillTotal > 0 ? sessionBillTotal : pendingApprovalTotal;
    const activeOrdersCount = orders.filter((o) => o.status !== 'served').length;
    const latestOrder = orders[0] || null;
    const allPaid = orders.length > 0 && orders.every((o) => o.payment_status === 'paid');

    return {
      ...publicInfo,
      active_session_id: t.active_session_id,
      ordersCount: orders.length,
      activeOrdersCount,
      latestStatus: latestOrder ? latestOrder.status : hasPendingPay ? 'pay pending' : 'idle',
      latestOrderNumber: latestOrder ? latestOrder.order_number : null,
      paymentStatus: hasPendingPay
        ? pendingApprovalOrders[0].payment_status
        : latestOrder
        ? latestOrder.payment_status
        : 'unpaid',
      paymentMethod: hasPendingPay
        ? pendingApprovalOrders[0].payment_method
        : latestOrder
        ? latestOrder.payment_method
        : null,
      allPaid,
      hasPendingPay,
      unpaidTotal,
      totalSessionBill,
      pendingWaiterCalls: pendingCalls,
    };
  });
  res.json(enriched);
});

app.post('/api/tables', requireRole('owner'), (req, res) => {
  const { code, label, seats = 4, zone = 'Main Hall' } = req.body || {};
  const cleanCode = String(code || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '');
  if (!cleanCode) return res.status(400).json({ error: 'Table code (e.g. T09) is required.' });
  const exists = db.prepare('SELECT id FROM dining_tables WHERE code = ?').get(cleanCode);
  if (exists) return res.status(409).json({ error: `Table ${cleanCode} already exists.` });

  const now = new Date().toISOString();
  const tableLabel = String(label || `Table ${cleanCode.replace(/^T/, '')}`).trim();
  db.prepare(
    'INSERT INTO dining_tables (code, label, seats, zone, active_session_id, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(cleanCode, tableLabel, Math.max(1, Number(seats) || 4), String(zone || 'Main Hall'), newSessionId(), now);

  const created = db.prepare('SELECT * FROM dining_tables WHERE code = ?').get(cleanCode);
  broadcast('table_updated', created);
  res.status(201).json(created);
});

app.delete('/api/tables/:code', requireRole('owner'), (req, res) => {
  const code = req.params.code.toUpperCase();
  const existing = db.prepare('SELECT * FROM dining_tables WHERE code = ?').get(code);
  if (!existing) return res.status(404).json({ error: 'Table not found.' });
  db.prepare('DELETE FROM dining_tables WHERE code = ?').run(code);
  broadcast('table_updated', { code, deleted: true });
  res.json({ ok: true });
});

app.post('/api/tables/:code/clear', requireRole('owner'), (req, res) => {
  const code = req.params.code.toUpperCase();
  const table = db.prepare('SELECT * FROM dining_tables WHERE code = ?').get(code);
  if (!table) return res.status(404).json({ error: 'Table not found.' });

  // Mark any pending waiter calls for this table attended
  db.prepare("UPDATE waiter_calls SET status = 'attended', attended_at = ? WHERE table_code = ? AND status = 'pending'")
    .run(new Date().toISOString(), code);

  const nextSession = newSessionId();
  db.prepare('UPDATE dining_tables SET active_session_id = ? WHERE code = ?').run(nextSession, code);
  const updated = db.prepare('SELECT * FROM dining_tables WHERE code = ?').get(code);
  broadcast('table_updated', updated);
  broadcast('waiter_call', { tableCode: code, cleared: true });
  res.json(updated);
});

app.get('/api/tables/:code/qr', async (req, res) => {
  const code = req.params.code.toUpperCase();
  const table = db.prepare('SELECT * FROM dining_tables WHERE code = ?').get(code);
  if (!table) return res.status(404).json({ error: 'Table not found.' });

  const targetUrl = `${getBaseUrl(req)}/table/${table.code}`;
  if (req.query.format === 'dataurl') {
    const dataUrl = await QRCode.toDataURL(targetUrl, {
      width: 480,
      margin: 2,
      color: { dark: '#0F172A', light: '#FFFFFF' },
    });
    return res.json({ code: table.code, url: targetUrl, dataUrl });
  }

  const pngBuffer = await QRCode.toBuffer(targetUrl, {
    width: 480,
    margin: 2,
    color: { dark: '#0F172A', light: '#FFFFFF' },
  });
  res.setHeader('Content-Type', 'image/png');
  if (req.query.download === '1') {
    res.setHeader('Content-Disposition', `attachment; filename="QR-${table.code}.png"`);
  }
  res.send(pngBuffer);
});

app.get('/api/qr/generate', async (req, res) => {
  const text = String(req.query.text || '').trim();
  if (!text) return res.status(400).json({ error: 'text query param is required' });
  const dataUrl = await QRCode.toDataURL(text, {
    width: 420,
    margin: 2,
    color: { dark: '#141210', light: '#FFFFFF' },
  });
  res.json({ dataUrl, text });
});

app.get('/api/tables/:code/state', (req, res) => {
  const code = req.params.code.toUpperCase();
  const table = db.prepare('SELECT * FROM dining_tables WHERE code = ?').get(code);
  if (!table) return res.status(404).json({ error: `Table ${code} not found.` });

  const settings = getPublicSettings();
  const menu = db.prepare('SELECT * FROM menu_items ORDER BY sort_order ASC, id ASC').all();
  const sessionOrdersRaw = db
    .prepare("SELECT * FROM orders WHERE table_code = ? AND session_id = ? AND status != 'cancelled' ORDER BY created_at DESC")
    .all(code, table.active_session_id);
  const orders = attachItemsToOrders(sessionOrdersRaw);

  const pendingWaiterCall = db
    .prepare("SELECT * FROM waiter_calls WHERE table_code = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 1")
    .get(code);

  const review = db
    .prepare('SELECT * FROM reviews WHERE table_code = ? AND session_id = ? ORDER BY created_at DESC LIMIT 1')
    .get(code, table.active_session_id);

  // Aggregate bill across all orders in this table's active session
  const itemMap = new Map();
  let subtotal = 0;
  let taxTotal = 0;
  let grandTotal = 0;

  for (const ord of orders) {
    subtotal += Number(ord.subtotal || 0);
    taxTotal += Number(ord.tax_amount || 0);
    grandTotal += Number(ord.total_amount || 0);
    for (const it of ord.items) {
      const key = `${it.item_name}::${it.unit_price}`;
      if (!itemMap.has(key)) {
        itemMap.set(key, {
          item_name: it.item_name,
          unit_price: it.unit_price,
          quantity: 0,
          line_total: 0,
        });
      }
      const entry = itemMap.get(key);
      entry.quantity += it.quantity;
      entry.line_total += it.line_total;
    }
  }

  const unpaidOrders = orders.filter((o) => o.payment_status !== 'paid');
  const latestPayment = orders[0]
    ? {
        payment_method: orders[0].payment_method,
        payment_status: orders[0].payment_status,
        payment_ref: orders[0].payment_ref,
      }
    : { payment_method: null, payment_status: 'unpaid', payment_ref: '' };

  const allPaid = orders.length > 0 && unpaidOrders.length === 0;
  const orderNums = orders.map((o) => `#${o.order_number}`).reverse();

  const upiId = (settings.owner_upi_id || '').trim();
  const upiName = encodeURIComponent(settings.owner_upi_name || settings.restaurant_name || 'Restaurant');
  const upiNote = encodeURIComponent(`${table.label} ${orderNums.join(',')}`.trim());
  const upiUri = upiId
    ? `upi://pay?pa=${encodeURIComponent(upiId)}&pn=${upiName}&am=${grandTotal.toFixed(2)}&cu=INR&tn=${upiNote}`
    : '';

  res.json({
    table,
    settings,
    menu,
    orders,
    pendingWaiterCall: pendingWaiterCall || null,
    reviewed: Boolean(review),
    review: review || null,
    bill: {
      orderNumbers: orderNums,
      items: Array.from(itemMap.values()),
      subtotal,
      taxRate: Number(settings.tax_rate || 5),
      taxAmount: taxTotal,
      totalAmount: grandTotal,
      allPaid,
      hasOrders: orders.length > 0,
      paymentMethod: latestPayment.payment_method,
      paymentStatus: allPaid ? 'paid' : latestPayment.payment_status,
      paymentRef: latestPayment.payment_ref,
      upiUri,
    },
  });
});

function normalizePhoneDigits(phone) {
  return String(phone || '').replace(/[^\d]/g, '').slice(-10);
}

function upsertCustomerCheckIn({ table, fullName, phone }) {
  const cleanName = String(fullName || '').trim().replace(/\s+/g, ' ');
  const rawPhone = String(phone || '').trim();
  const nameWords = cleanName ? cleanName.split(' ').filter(Boolean) : [];
  if (!cleanName || /\d/.test(cleanName) || !/^[\p{L}\s]+$/u.test(cleanName)) {
    const err = new Error('Full name must contain letters only (no numbers or symbols).');
    err.status = 400;
    throw err;
  }
  if (nameWords.length < 2 || cleanName.length > 80) {
    const err = new Error('Please enter your complete full name (first and last name, not half name).');
    err.status = 400;
    throw err;
  }
  if (!/^\d{10}$/.test(rawPhone)) {
    const err = new Error('Mobile number must be exactly 10 digits (numbers only, no characters).');
    err.status = 400;
    throw err;
  }

  const cleanPhone = rawPhone;
  const normalized = cleanPhone;
  const now = new Date().toISOString();
  const existing = db
    .prepare('SELECT * FROM customers WHERE session_id = ? AND phone_normalized = ? LIMIT 1')
    .get(table.active_session_id, normalized);

  if (existing) {
    db.prepare('UPDATE customers SET full_name = ?, phone = ?, table_code = ?, last_visited_at = ? WHERE id = ?')
      .run(cleanName, cleanPhone, table.code, now, existing.id);
    return db.prepare('SELECT * FROM customers WHERE id = ?').get(existing.id);
  }

  const info = db
    .prepare(
      `INSERT INTO customers (full_name, phone, phone_normalized, table_code, session_id, last_visited_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(cleanName, cleanPhone, normalized, table.code, table.active_session_id, now, now);

  pruneExpiredCustomers(CUSTOMER_RETENTION_DAYS);
  return db.prepare('SELECT * FROM customers WHERE id = ?').get(info.lastInsertRowid);
}

app.post('/api/customers/checkin', (req, res) => {
  const { tableCode, fullName, phone } = req.body || {};
  const cleanCode = String(tableCode || '').trim().toUpperCase();
  const table = db.prepare('SELECT * FROM dining_tables WHERE code = ?').get(cleanCode);
  if (!table) return res.status(404).json({ error: `Table ${cleanCode} not found.` });

  try {
    const customer = upsertCustomerCheckIn({ table, fullName, phone });
    broadcast('customer_registered', { tableCode: table.code });
    res.status(201).json({
      checkedIn: true,
      customerId: customer.id,
      fullName: customer.full_name,
      tableCode: table.code,
      sessionId: table.active_session_id,
    });
  } catch (err) {
    res.status(err.status || 400).json({ error: err.message || 'Invalid guest details.' });
  }
});

// --- Orders & Kitchen Display Endpoints ---
app.get('/api/orders', requireRole('kitchen'), (req, res) => {
  const scope = req.query.scope || 'kitchen';
  const table = req.query.table ? String(req.query.table).toUpperCase() : null;
  let rows;

  if (table) {
    rows = db.prepare('SELECT * FROM orders WHERE table_code = ? ORDER BY created_at DESC LIMIT 50').all(table);
  } else if (scope === 'kitchen') {
    rows = db
      .prepare("SELECT * FROM orders WHERE status IN ('placed', 'received', 'preparing', 'ready') ORDER BY created_at ASC")
      .all();
  } else {
    rows = db.prepare('SELECT * FROM orders ORDER BY created_at DESC LIMIT 100').all();
  }

  res.json(attachItemsToOrders(rows));
});

app.post('/api/orders', async (req, res) => {
  const { tableCode, items, notes = '', customerLocation = null, customerId = null, customerName = '', customerPhone = '' } = req.body || {};
  const cleanCode = String(tableCode || '').trim().toUpperCase();
  const table = db.prepare('SELECT * FROM dining_tables WHERE code = ?').get(cleanCode);
  if (!table) return res.status(404).json({ error: `Table ${cleanCode} not found.` });

  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: 'Select at least one menu item to place an order.' });
  }

  const settings = getAllSettings();
  const geofenceOn = settings.geofence_enabled !== '0';
  const restLat = Number(settings.restaurant_lat);
  const restLng = Number(settings.restaurant_lng);
  const maxRadius = Math.max(10, Number(settings.geofence_radius_m || 400));

  if (geofenceOn && Number.isFinite(restLat) && Number.isFinite(restLng) && settings.restaurant_lat !== '' && settings.restaurant_lng !== '') {
    const custLat = Number(customerLocation?.lat);
    const custLng = Number(customerLocation?.lng);
    if (!customerLocation || !Number.isFinite(custLat) || !Number.isFinite(custLng)) {
      return res.status(403).json({
        error: `Please allow GPS location to place an order within ${maxRadius}m of the restaurant.`,
        code: 'LOCATION_REQUIRED',
      });
    }
    const distanceMeters = Math.round(haversineMeters(restLat, restLng, custLat, custLng));
    if (distanceMeters > maxRadius) {
      return res.status(403).json({
        error: `Orders are only allowed within ${maxRadius}m of the restaurant. You are ${distanceMeters}m away.`,
        code: 'OUT_OF_RANGE',
        distanceMeters,
        maxRadiusMeters: maxRadius,
      });
    }
  }
  const taxRate = Number(settings.tax_rate || 5);
  const currency = settings.currency || 'Rs';
  const lowThreshold = Number(settings.low_stock_threshold || 5);

  const resolvedItems = [];
  let subtotal = 0;
  let maxPrep = 10;

  for (const reqItem of items) {
    const qty = Math.max(1, Math.floor(Number(reqItem.quantity) || 0));
    const menuItem = db.prepare('SELECT * FROM menu_items WHERE id = ?').get(Number(reqItem.menuItemId));
    if (!menuItem) {
      return res.status(400).json({ error: `Menu item #${reqItem.menuItemId} does not exist.` });
    }
    if (!menuItem.in_stock) {
      return res.status(400).json({ error: `${menuItem.name} is currently out of stock.` });
    }
    const lineTotal = Number(menuItem.price) * qty;
    subtotal += lineTotal;
    if (menuItem.prep_minutes > maxPrep) maxPrep = menuItem.prep_minutes;
    resolvedItems.push({ menuItem, qty, lineTotal });
  }

  const activeKitchenCount = db
    .prepare("SELECT COUNT(*) AS c FROM orders WHERE status IN ('placed', 'received', 'preparing')")
    .get().c;
  const estimatedMinutes = maxPrep + Math.min(12, activeKitchenCount * 2);
  const taxAmount = Math.round((subtotal * taxRate) / 100);
  const totalAmount = subtotal + taxAmount;

  const maxOrderNum = db.prepare('SELECT COALESCE(MAX(order_number), 127) AS m FROM orders').get().m;
  const orderNumber = maxOrderNum + 1;
  const now = new Date().toISOString();

  // If the current table bill is already paid or checkout-submitted, start a brand-new bill session
  const existingBillOrders = db
    .prepare("SELECT payment_status FROM orders WHERE table_code = ? AND session_id = ? AND status != 'cancelled'")
    .all(table.code, table.active_session_id);
  const previousBillSettled =
    existingBillOrders.length > 0 &&
    existingBillOrders.every((o) =>
      ['paid', 'pending_verification', 'requested_cash'].includes(o.payment_status)
    );
  if (previousBillSettled) {
    const nextSession = newSessionId();
    db.prepare('UPDATE dining_tables SET active_session_id = ? WHERE code = ?').run(nextSession, table.code);
    table.active_session_id = nextSession;
  }

  let resolvedCustomerId = null;
  if (customerId) {
    const cust = db.prepare('SELECT id FROM customers WHERE id = ?').get(Number(customerId));
    if (cust) {
      resolvedCustomerId = cust.id;
      db.prepare('UPDATE customers SET last_visited_at = ? WHERE id = ?').run(now, cust.id);
    }
  }
  if (!resolvedCustomerId && customerName && customerPhone) {
    try {
      const cust = upsertCustomerCheckIn({ table, fullName: customerName, phone: customerPhone });
      resolvedCustomerId = cust.id;
      broadcast('customer_registered', { tableCode: table.code });
    } catch {
      // Optional fallback on direct API calls
    }
  }
  if (!resolvedCustomerId) {
    const sessionCust = db
      .prepare('SELECT id FROM customers WHERE table_code = ? AND session_id = ? ORDER BY last_visited_at DESC LIMIT 1')
      .get(table.code, table.active_session_id);
    if (sessionCust) resolvedCustomerId = sessionCust.id;
  }

  const orderInfo = db
    .prepare(
      `INSERT INTO orders (
        order_number, table_code, session_id, customer_id, status, notes,
        subtotal, tax_amount, total_amount, estimated_minutes,
        payment_method, payment_status, created_at, received_at
      ) VALUES (?, ?, ?, ?, 'received', ?, ?, ?, ?, ?, NULL, 'unpaid', ?, ?)`
    )
    .run(orderNumber, table.code, table.active_session_id, resolvedCustomerId, String(notes || '').trim(), subtotal, taxAmount, totalAmount, estimatedMinutes, now, now);

  const orderId = orderInfo.lastInsertRowid;
  const insertLine = db.prepare(
    'INSERT INTO order_items (order_id, menu_item_id, item_name, unit_price, quantity, line_total) VALUES (?, ?, ?, ?, ?, ?)'
  );

  const lowStockItems = [];
  for (const { menuItem, qty, lineTotal } of resolvedItems) {
    insertLine.run(orderId, menuItem.id, menuItem.name, menuItem.price, qty, lineTotal);
    const newStock = Math.max(0, Number(menuItem.stock_count) - qty);
    const nextInStock = newStock === 0 ? 0 : menuItem.in_stock;
    db.prepare('UPDATE menu_items SET stock_count = ?, in_stock = ? WHERE id = ?').run(newStock, nextInStock, menuItem.id);
    if (newStock <= lowThreshold) {
      lowStockItems.push({ name: menuItem.name, remaining: newStock });
    }
  }

  const createdOrder = attachItemsToOrders([db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId)])[0];
  broadcast('order_created', createdOrder);
  broadcast('menu_updated', { refreshed: true });
  broadcast('table_updated', { code: table.code });

  const itemSummary = resolvedItems.map((r) => `${r.qty}× ${r.menuItem.name}`).join(', ');
  const waBody = [
    `🍽️ *New Order #${orderNumber} · ${table.label}*`,
    ...resolvedItems.map((r) => `• ${r.qty}× ${r.menuItem.name} (${formatMoney(r.lineTotal, currency)})`),
    notes ? `📝 Note: ${notes}` : '',
    `💰 Total (incl. tax): *${formatMoney(totalAmount, currency)}*`,
    `⏱️ Est. Prep: ${estimatedMinutes} min`,
  ]
    .filter(Boolean)
    .join('\n');

  await logWhatsAppAlert({
    eventType: 'new_order',
    title: `New order #${orderNumber} · ${table.label}`,
    subtitle: itemSummary,
    amountText: formatMoney(totalAmount, currency),
    messageBody: waBody,
  });

  for (const ls of lowStockItems) {
    await logWhatsAppAlert({
      eventType: 'low_stock',
      title: `Low stock: ${ls.name}`,
      subtitle: ls.remaining === 0 ? 'Out of stock (0 left)' : `${ls.remaining} portions left`,
      amountText: ls.remaining === 0 ? 'SOLD OUT' : 'LOW STOCK',
      messageBody: `⚠️ *Stock Alert*: ${ls.name} has ${ls.remaining} portions remaining.`,
    });
  }

  res.status(201).json(createdOrder);
});

app.patch('/api/orders/:id/status', requireRole('kitchen'), (req, res) => {
  const id = Number(req.params.id);
  const { status } = req.body || {};
  const valid = ['placed', 'received', 'preparing', 'ready', 'served', 'cancelled'];
  if (!valid.includes(status)) {
    return res.status(400).json({ error: `Invalid status. Allowed: ${valid.join(', ')}` });
  }
  const existing = db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Order not found.' });

  const now = new Date().toISOString();
  const colMap = {
    received: 'received_at',
    preparing: 'preparing_at',
    ready: 'ready_at',
    served: 'served_at',
  };
  const tsCol = colMap[status];

  if (tsCol) {
    db.prepare(`UPDATE orders SET status = ?, ${tsCol} = COALESCE(${tsCol}, ?) WHERE id = ?`).run(status, now, id);
  } else {
    db.prepare('UPDATE orders SET status = ? WHERE id = ?').run(status, id);
  }

  const updated = attachItemsToOrders([db.prepare('SELECT * FROM orders WHERE id = ?').get(id)])[0];
  broadcast('order_updated', updated);
  broadcast('table_updated', { code: updated.table_code });
  res.json(updated);
});

// --- Waiter Call Endpoints ---
app.get('/api/waiter-calls', requireRole('kitchen'), (_req, res) => {
  const calls = db.prepare('SELECT * FROM waiter_calls ORDER BY created_at DESC LIMIT 40').all();
  res.json(calls);
});

app.post('/api/waiter-calls', async (req, res) => {
  const { tableCode, reason = 'Assistance requested' } = req.body || {};
  const cleanCode = String(tableCode || '').trim().toUpperCase();
  const table = db.prepare('SELECT * FROM dining_tables WHERE code = ?').get(cleanCode);
  if (!table) return res.status(404).json({ error: `Table ${cleanCode} not found.` });

  const now = new Date().toISOString();
  const info = db
    .prepare("INSERT INTO waiter_calls (table_code, reason, status, created_at) VALUES (?, ?, 'pending', ?)")
    .run(cleanCode, String(reason || 'Assistance requested'), now);

  const created = db.prepare('SELECT * FROM waiter_calls WHERE id = ?').get(info.lastInsertRowid);
  broadcast('waiter_call', created);
  broadcast('table_updated', { code: cleanCode });

  await logWhatsAppAlert({
    eventType: 'waiter_call',
    title: `Waiter called · ${table.label}`,
    subtitle: created.reason,
    amountText: table.code,
    messageBody: `🔔 *Waiter Call*: ${table.label} (${created.reason})`,
  });

  res.status(201).json(created);
});

app.patch('/api/waiter-calls/:id/attend', requireRole('kitchen'), (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM waiter_calls WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Waiter call not found.' });

  const now = new Date().toISOString();
  db.prepare("UPDATE waiter_calls SET status = 'attended', attended_at = ? WHERE id = ?").run(now, id);
  const updated = db.prepare('SELECT * FROM waiter_calls WHERE id = ?').get(id);
  broadcast('waiter_call', updated);
  broadcast('table_updated', { code: updated.table_code });
  res.json(updated);
});

// --- Bill & Payment Endpoints ---
app.post('/api/tables/:code/pay', async (req, res) => {
  const code = req.params.code.toUpperCase();
  const { method, ref = '' } = req.body || {};
  if (!['online', 'cash', 'counter'].includes(method)) {
    return res.status(400).json({ error: 'Payment method must be online, cash, or counter.' });
  }
  const table = db.prepare('SELECT * FROM dining_tables WHERE code = ?').get(code);
  if (!table) return res.status(404).json({ error: 'Table not found.' });

  const settings = getAllSettings();
  const currency = settings.currency || 'Rs';
  const sessionOrders = db
    .prepare("SELECT * FROM orders WHERE table_code = ? AND session_id = ? AND status != 'cancelled' AND payment_status != 'paid'")
    .all(code, table.active_session_id);

  if (!sessionOrders.length) {
    return res.status(400).json({ error: 'No unpaid orders found for this table.' });
  }

  const totalBill = sessionOrders.reduce((s, o) => s + Number(o.total_amount || 0), 0);
  const nextStatus = method === 'online' ? 'pending_verification' : 'requested_cash';

  db.prepare(
    "UPDATE orders SET payment_method = ?, payment_status = ?, payment_ref = ? WHERE table_code = ? AND session_id = ? AND status != 'cancelled' AND payment_status != 'paid'"
  ).run(method, nextStatus, String(ref || '').trim(), code, table.active_session_id);

  // Rotate table session immediately after customer pays so scanning the QR again starts completely fresh
  const nextSession = newSessionId();
  db.prepare('UPDATE dining_tables SET active_session_id = ? WHERE code = ?').run(nextSession, code);

  if (method === 'cash') {
    db.prepare("INSERT INTO waiter_calls (table_code, reason, status, created_at) VALUES (?, ?, 'pending', ?)")
      .run(code, `Collect Cash (${formatMoney(totalBill, currency)})`, new Date().toISOString());
    broadcast('waiter_call', { tableCode: code, reason: 'Collect Cash' });
  }

  broadcast('payment_updated', { tableCode: code, method, status: nextStatus });
  broadcast('table_updated', { code });

  const billBundle = await buildOrderBillBundle(
    sessionOrders,
    table.label,
    settings,
    null,
    nextStatus,
    method
  );

  await logWhatsAppAlert({
    eventType: 'payment',
    title: `${method === 'online' ? 'Online UPI Payment' : method === 'cash' ? 'Cash Payment' : 'Counter Pay'} · ${table.label}`,
    subtitle: ref ? `Ref: ${ref}` : method === 'online' ? 'Awaiting owner verification' : 'Staff notified to collect cash (Owner confirms & sends bill)',
    amountText: formatMoney(totalBill, currency),
    messageBody: `💳 *Payment Update (${table.label})*\nMethod: ${method.toUpperCase()}\nAmount: ${formatMoney(totalBill, currency)}${ref ? `\nRef: ${ref}` : ''}`,
    whatsappUrl: buildWaLink(
      settings.owner_whatsapp,
      `💳 *Payment Update (${table.label})*\nMethod: ${method.toUpperCase()}\nAmount: ${formatMoney(totalBill, currency)}${ref ? `\nRef: ${ref}` : ''}`
    ),
  });

  // Strict rule: for Cash/Counter payment ONLY Owner can confirm & send bill to customer!
  // For Online payment, automatically send direct E-Bill via configured WhatsApp API.
  let customerBillLog = null;
  if (method === 'online' && billBundle.customer && billBundle.whatsappUrl) {
    customerBillLog = await logWhatsAppAlert({
      eventType: 'customer_bill',
      title: `Customer E-Bill · ${billBundle.customer.full_name} (${table.label})`,
      subtitle: `Online payment → +${billBundle.customerWaDigits}`,
      amountText: formatMoney(totalBill, currency),
      messageBody: billBundle.billText,
      whatsappUrl: billBundle.whatsappUrl,
      targetDigits: billBundle.customerWaDigits,
      extraWebhookPayload: {
        recipientType: 'customer',
        customerName: billBundle.customer.full_name,
        customerPhone: billBundle.customerWaDigits,
        tableCode: code,
        amountText: formatMoney(totalBill, currency),
      },
    });
  }

  res.json({
    ok: true,
    method,
    status: nextStatus,
    totalBill,
    nextSessionId: nextSession,
    customerBillStatus: customerBillLog?.delivery_status || (method === 'online' ? 'no_customer_phone' : 'awaiting_owner_cash_confirm'),
  });
});

app.post('/api/tables/:code/confirm-payment', requireRole('owner'), async (req, res) => {
  const code = req.params.code.toUpperCase();
  const { method } = req.body || {};
  const table = db.prepare('SELECT * FROM dining_tables WHERE code = ?').get(code);
  if (!table) return res.status(404).json({ error: 'Table not found.' });

  const now = new Date().toISOString();
  const pendingApproval = db
    .prepare(
      "SELECT * FROM orders WHERE table_code = ? AND status != 'cancelled' AND payment_status IN ('pending_verification', 'requested_cash')"
    )
    .all(code);

  let settledOrders = [];
  let totalPaid = 0;
  let shouldRotateSession = false;
  if (pendingApproval.length > 0) {
    settledOrders = pendingApproval;
    totalPaid = pendingApproval.reduce((s, o) => s + Number(o.total_amount || 0), 0);
    shouldRotateSession = pendingApproval.some((o) => o.session_id === table.active_session_id);
    db.prepare(
      "UPDATE orders SET payment_method = COALESCE(?, payment_method, 'cash'), payment_status = 'paid', paid_at = ? WHERE table_code = ? AND status != 'cancelled' AND payment_status IN ('pending_verification', 'requested_cash')"
    ).run(method || null, now, code);
  } else {
    const unpaid = db
      .prepare("SELECT * FROM orders WHERE table_code = ? AND session_id = ? AND status != 'cancelled' AND payment_status != 'paid'")
      .all(code, table.active_session_id);
    settledOrders = unpaid;
    totalPaid = unpaid.reduce((s, o) => s + Number(o.total_amount || 0), 0);
    shouldRotateSession = unpaid.length > 0;
    db.prepare(
      "UPDATE orders SET payment_method = COALESCE(?, payment_method, 'cash'), payment_status = 'paid', paid_at = ? WHERE table_code = ? AND session_id = ? AND status != 'cancelled' AND payment_status != 'paid'"
    ).run(method || null, now, code, table.active_session_id);
  }

  if (shouldRotateSession) {
    db.prepare('UPDATE dining_tables SET active_session_id = ? WHERE code = ?').run(newSessionId(), code);
  }

  db.prepare("UPDATE waiter_calls SET status = 'attended', attended_at = ? WHERE table_code = ? AND status = 'pending'")
    .run(now, code);

  broadcast('payment_updated', { tableCode: code, status: 'paid' });
  broadcast('table_updated', { code });

  const settings = getAllSettings();
  const currency = settings.currency || 'Rs';
  const resolvedMethod = method || settledOrders[0]?.payment_method || 'cash';
  const billBundle =
    settledOrders.length > 0
      ? await buildOrderBillBundle(settledOrders, table.label, settings, null, 'paid', resolvedMethod)
      : null;

  if (totalPaid > 0) {
    await logWhatsAppAlert({
      eventType: 'payment',
      title: `Payment confirmed · ${table.label}`,
      subtitle: 'Bill settled in full',
      amountText: formatMoney(totalPaid, currency),
      messageBody: `✅ *Payment Confirmed*: ${table.label} paid ${formatMoney(totalPaid, currency)}.`,
    });
  }

  let customerBillLog = null;
  if (billBundle?.customer && billBundle?.whatsappUrl) {
    customerBillLog = await logWhatsAppAlert({
      eventType: 'customer_bill',
      title: `Customer E-Bill · ${billBundle.customer.full_name} (${table.label})`,
      subtitle: `PAID → +${billBundle.customerWaDigits}`,
      amountText: formatMoney(totalPaid, currency),
      messageBody: billBundle.billText,
      whatsappUrl: billBundle.whatsappUrl,
      targetDigits: billBundle.customerWaDigits,
      extraWebhookPayload: {
        recipientType: 'customer',
        customerName: billBundle.customer.full_name,
        customerPhone: billBundle.customerWaDigits,
        tableCode: code,
        amountText: formatMoney(totalPaid, currency),
      },
    });
  }

  res.json({
    ok: true,
    totalPaid,
    customerName: billBundle?.customer?.full_name || '',
    customerPhone: billBundle?.customer?.phone || '',
    deliveryStatus: customerBillLog?.delivery_status || 'api_not_configured',
    deliveryDetail: customerBillLog?.delivery_detail || '',
    autoSendConfigured: isWaAutoConfigured(settings),
    customerBillText: billBundle?.billText || '',
    customerBillWhatsappUrl: billBundle?.whatsappUrl || '',
  });
});

// --- Reviews Endpoints ---
function buildReviewSummary(rows) {
  const totalReviews = rows.length;
  const sumRating = rows.reduce((s, r) => s + Number(r.rating || 0), 0);
  const averageRating = totalReviews > 0 ? Number((sumRating / totalReviews).toFixed(1)) : 5.0;
  const fiveStarCount = rows.filter((r) => Number(r.rating) === 5).length;
  const googleClickCount = rows.filter((r) => Number(r.clicked_google) === 1).length;

  const tagCounts = new Map();
  for (const r of rows) {
    const parsedTags = Array.isArray(r.tags) ? r.tags : JSON.parse(r.tags || '[]');
    for (const t of parsedTags) {
      tagCounts.set(t, (tagCounts.get(t) || 0) + 1);
    }
  }
  const topTags = Array.from(tagCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([tag, count]) => ({ tag, count }));

  const recentHighlights = rows
    .map((r) => ({
      id: r.id,
      table_code: r.table_code,
      reviewer_name: r.reviewer_name || '',
      rating: Number(r.rating || 5),
      tags: Array.isArray(r.tags) ? r.tags : JSON.parse(r.tags || '[]'),
      comment: r.comment || '',
      created_at: r.created_at,
    }))
    .filter((r) => r.rating >= 4 && (r.comment || r.tags.length > 0))
    .slice(0, 6);

  return {
    totalReviews,
    averageRating,
    fiveStarCount,
    googleClickCount,
    topTags,
    recentHighlights,
  };
}

app.get('/api/review/qr', async (req, res) => {
  const tableCode = String(req.query.table || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '');
  const targetUrl = tableCode ? `${getBaseUrl(req)}/review/${tableCode}` : `${getBaseUrl(req)}/review`;

  if (req.query.format === 'dataurl') {
    const dataUrl = await QRCode.toDataURL(targetUrl, {
      width: 480,
      margin: 2,
      color: { dark: '#0F172A', light: '#FFFFFF' },
    });
    return res.json({ tableCode: tableCode || null, url: targetUrl, dataUrl });
  }

  const pngBuffer = await QRCode.toBuffer(targetUrl, {
    width: 480,
    margin: 2,
    color: { dark: '#0F172A', light: '#FFFFFF' },
  });
  res.setHeader('Content-Type', 'image/png');
  if (req.query.download === '1') {
    const fname = tableCode ? `Google-Review-QR-${tableCode}.png` : 'Google-Review-QR.png';
    res.setHeader('Content-Disposition', `attachment; filename="${fname}"`);
  }
  res.send(pngBuffer);
});

app.get('/api/reviews/summary', (_req, res) => {
  const rows = db
    .prepare(
      'SELECT id, table_code, reviewer_name, source, rating, tags, comment, clicked_google, created_at FROM reviews ORDER BY created_at DESC LIMIT 200'
    )
    .all();
  res.json(buildReviewSummary(rows));
});

app.get('/api/reviews', requireRole('owner'), (_req, res) => {
  const rows = db.prepare('SELECT * FROM reviews ORDER BY created_at DESC LIMIT 50').all();
  res.json(
    rows.map((r) => ({
      ...r,
      tags: JSON.parse(r.tags || '[]'),
    }))
  );
});

app.post('/api/reviews', async (req, res) => {
  const {
    tableCode = 'GENERAL',
    rating,
    tags = [],
    comment = '',
    reviewerName = '',
    source = 'table',
    clickedGoogle = false,
  } = req.body || {};
  const cleanCode = String(tableCode || 'GENERAL')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '') || 'GENERAL';
  const cleanReviewer = String(reviewerName || '').trim().replace(/\s+/g, ' ').slice(0, 60);
  const cleanSource = source === 'review_page' ? 'review_page' : 'table';
  const cleanTags = Array.isArray(tags)
    ? tags.map((t) => String(t || '').trim()).filter(Boolean).slice(0, 10)
    : [];
  const cleanComment = String(comment || '').trim().slice(0, 600);
  const table = cleanCode !== 'GENERAL' ? db.prepare('SELECT * FROM dining_tables WHERE code = ?').get(cleanCode) : null;
  const sessionId = table ? table.active_session_id : null;
  const numericRating = Math.min(5, Math.max(1, Number(rating) || 5));
  const now = new Date().toISOString();

  const info = db
    .prepare(
      'INSERT INTO reviews (table_code, session_id, reviewer_name, source, rating, tags, comment, clicked_google, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    )
    .run(
      cleanCode,
      sessionId,
      cleanReviewer,
      cleanSource,
      numericRating,
      JSON.stringify(cleanTags),
      cleanComment,
      clickedGoogle ? 1 : 0,
      now
    );

  const created = db.prepare('SELECT * FROM reviews WHERE id = ?').get(info.lastInsertRowid);
  const parsed = { ...created, tags: JSON.parse(created.tags || '[]') };
  broadcast('review_added', parsed);

  if (numericRating <= 3) {
    const who = cleanReviewer ? `${cleanReviewer} (${cleanCode})` : cleanCode;
    await logWhatsAppAlert({
      eventType: 'review_alert',
      title: `Guest feedback alert · ${numericRating}★ (${who})`,
      subtitle: cleanTags.join(', ') || 'Needs attention',
      amountText: `${numericRating}★`,
      messageBody: `⭐ *Guest Feedback Alert (${numericRating}★)*\nSource: ${who}\nTags: ${cleanTags.join(', ') || 'None'}\nComment: ${cleanComment || 'No comment'}`,
    });
  }

  res.status(201).json(parsed);
});

// --- Owner Overview & Daily Sales Report Endpoints ---
app.get('/api/owner/overview', requireRole('owner'), (_req, res) => {
  const allSettings = getAllSettings();
  const { _auth_secret: _sec, ...settings } = allSettings;
  const sales = computeDailySalesData();
  const tablesBusy = db
    .prepare("SELECT COUNT(DISTINCT table_code) AS c FROM orders WHERE status IN ('placed', 'received', 'preparing', 'ready') OR payment_status IN ('pending_verification', 'requested_cash')")
    .get().c;
  const menuItemsCount = db.prepare('SELECT COUNT(*) AS c FROM menu_items').get().c;
  const outOfStockCount = db.prepare('SELECT COUNT(*) AS c FROM menu_items WHERE in_stock = 0').get().c;
  const pendingWaiterCalls = db.prepare("SELECT * FROM waiter_calls WHERE status = 'pending' ORDER BY created_at DESC").all();
  const whatsappLogs = db.prepare('SELECT * FROM whatsapp_logs ORDER BY created_at DESC LIMIT 25').all();
  const recentReviews = db
    .prepare('SELECT * FROM reviews ORDER BY created_at DESC LIMIT 12')
    .all()
    .map((r) => ({ ...r, tags: JSON.parse(r.tags || '[]') }));

  const lowStockItems = db
    .prepare('SELECT * FROM menu_items WHERE stock_count <= ? OR in_stock = 0 ORDER BY stock_count ASC')
    .all(Number(settings.low_stock_threshold || 5));

  const todayStr = new Date().toISOString().slice(0, 10);
  const customersCount = db.prepare('SELECT COUNT(*) AS c FROM customers').get().c;
  const todayCustomersCount = db
    .prepare('SELECT COUNT(*) AS c FROM customers WHERE substr(last_visited_at, 1, 10) = ?')
    .get(todayStr).c;

  res.json({
    kpis: {
      ordersToday: sales.ordersToday,
      tablesBusy,
      staffOnShift: Number(settings.staff_on_shift || 12),
      menuItemsCount,
      outOfStockCount,
      customersCount,
      todayCustomersCount,
      todayRevenue: sales.todayRevenue,
      onlineRevenue: sales.onlineRevenue,
      cashRevenue: sales.cashRevenue,
      avgOrder: sales.avgOrder,
    },
    sales,
    pendingWaiterCalls,
    lowStockItems,
    whatsappLogs,
    recentReviews,
    settings,
  });
});

// --- Owner-Only Customer Details Directory (6-Month / 180-Day Retention) ---
app.get('/api/owner/customers', requireRole('owner'), (req, res) => {
  pruneExpiredCustomers(CUSTOMER_RETENTION_DAYS);
  const rawDays = String(req.query.days || CUSTOMER_RETENTION_DAYS).toLowerCase();
  const daysNum = rawDays === 'all' ? CUSTOMER_RETENTION_DAYS : Math.min(CUSTOMER_RETENTION_DAYS, Math.max(1, Number(rawDays) || CUSTOMER_RETENTION_DAYS));
  const sinceIso = new Date(Date.now() - daysNum * 86400000).toISOString();

  const allSixMonthRows = db
    .prepare('SELECT phone_normalized FROM customers WHERE last_visited_at >= ?')
    .all(new Date(Date.now() - CUSTOMER_RETENTION_DAYS * 86400000).toISOString());
  const visitCounts = new Map();
  for (const row of allSixMonthRows) {
    visitCounts.set(row.phone_normalized, (visitCounts.get(row.phone_normalized) || 0) + 1);
  }

  const rows = db
    .prepare('SELECT * FROM customers WHERE last_visited_at >= ? ORDER BY last_visited_at DESC, id DESC LIMIT 10000')
    .all(sinceIso);

  const activeTableRows = db.prepare('SELECT code, active_session_id FROM dining_tables').all();
  const activeSessionByTable = new Map(activeTableRows.map((t) => [t.code, t.active_session_id]));

  const detailed = rows.map((c) => {
    let custOrders = db
      .prepare("SELECT * FROM orders WHERE customer_id = ? AND status != 'cancelled' ORDER BY created_at DESC")
      .all(c.id);
    if (custOrders.length === 0) {
      custOrders = db
        .prepare(
          "SELECT * FROM orders WHERE table_code = ? AND session_id = ? AND customer_id IS NULL AND status != 'cancelled' ORDER BY created_at DESC"
        )
        .all(c.table_code, c.session_id);
    }

    const totalSpent = custOrders.reduce((s, o) => s + Number(o.total_amount || 0), 0);
    const latest = custOrders[0] || null;
    const allPaid = custOrders.length > 0 && custOrders.every((o) => o.payment_status === 'paid');
    const lastMs = Date.parse(c.last_visited_at) || Date.now();
    const retainedUntil = new Date(lastMs + CUSTOMER_RETENTION_DAYS * 86400000).toISOString();

    return {
      id: c.id,
      full_name: c.full_name,
      phone: c.phone,
      table_code: c.table_code,
      session_id: c.session_id,
      last_visited_at: c.last_visited_at,
      created_at: c.created_at,
      retained_until: retainedUntil,
      retention_days: CUSTOMER_RETENTION_DAYS,
      total_visits: visitCounts.get(c.phone_normalized) || 1,
      orders_count: custOrders.length,
      total_spent: totalSpent,
      latest_order_number: latest ? latest.order_number : null,
      latest_order_status: latest ? latest.status : 'browsing',
      payment_status: allPaid ? 'paid' : latest ? latest.payment_status : 'none',
      is_active_session: activeSessionByTable.get(c.table_code) === c.session_id,
    };
  });

  res.json(detailed);
});

app.post('/api/owner/customers/import', requireRole('owner'), (req, res) => {
  pruneExpiredCustomers(CUSTOMER_RETENTION_DAYS);
  const incoming = Array.isArray(req.body?.customers) ? req.body.customers : [];
  const cutoffMs = Date.now() - CUSTOMER_RETENTION_DAYS * 86400000;
  let imported = 0;

  for (const item of incoming.slice(0, 5000)) {
    const cleanName = String(item?.full_name || '').trim().replace(/\s+/g, ' ');
    const cleanPhone = String(item?.phone || '').trim();
    const nameWords = cleanName ? cleanName.split(' ').filter(Boolean) : [];
    if (!cleanName || /\d/.test(cleanName) || !/^[\p{L}\s]+$/u.test(cleanName) || nameWords.length < 2) {
      continue;
    }
    if (!/^\d{10}$/.test(cleanPhone)) {
      continue;
    }
    const lastMs = Date.parse(item?.last_visited_at || item?.created_at || '');
    if (!Number.isFinite(lastMs) || lastMs < cutoffMs) {
      continue;
    }
    const createdAt = Number.isFinite(Date.parse(item?.created_at || ''))
      ? new Date(item.created_at).toISOString()
      : new Date(lastMs).toISOString();
    const lastVisitedAt = new Date(lastMs).toISOString();
    const tableCode = String(item?.table_code || 'T01').trim().toUpperCase().slice(0, 12) || 'T01';
    const sessionId = String(item?.session_id || `arch-${lastMs}-${cleanPhone.slice(-4)}`).slice(0, 64);

    const dup = db
      .prepare(
        'SELECT id FROM customers WHERE phone_normalized = ? AND (session_id = ? OR substr(created_at, 1, 19) = substr(?, 1, 19)) LIMIT 1'
      )
      .get(cleanPhone, sessionId, createdAt);
    if (dup) continue;

    db.prepare(
      `INSERT INTO customers (full_name, phone, phone_normalized, table_code, session_id, last_visited_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(cleanName, cleanPhone, cleanPhone, tableCode, sessionId, lastVisitedAt, createdAt);
    imported++;
  }

  res.json({ ok: true, imported, retentionDays: CUSTOMER_RETENTION_DAYS });
});

app.get('/api/owner/customers/:id/bill', requireRole('owner'), async (req, res) => {
  const id = Number(req.params.id);
  const customer = db.prepare('SELECT * FROM customers WHERE id = ?').get(id);
  if (!customer) return res.status(404).json({ error: 'Customer not found.' });

  let custOrders = db
    .prepare("SELECT * FROM orders WHERE customer_id = ? AND status != 'cancelled' ORDER BY created_at DESC")
    .all(customer.id);
  if (custOrders.length === 0) {
    custOrders = db
      .prepare(
        "SELECT * FROM orders WHERE table_code = ? AND session_id = ? AND customer_id IS NULL AND status != 'cancelled' ORDER BY created_at DESC"
      )
      .all(customer.table_code, customer.session_id);
  }
  if (custOrders.length === 0) {
    return res.status(400).json({ error: 'No orders found for this customer yet.' });
  }

  const settings = getAllSettings();
  const table = db.prepare('SELECT * FROM dining_tables WHERE code = ?').get(customer.table_code);
  const billBundle = await buildOrderBillBundle(
    custOrders,
    table?.label || customer.table_code,
    settings,
    customer
  );

  res.json({
    customerId: customer.id,
    customerName: customer.full_name,
    customerPhone: customer.phone,
    tableCode: customer.table_code,
    totalAmount: billBundle.totalAmount,
    paymentStatus: billBundle.paymentStatus,
    billText: billBundle.billText,
    whatsappUrl: billBundle.whatsappUrl,
  });
});

app.post('/api/owner/customers/:id/send-bill', requireRole('owner'), async (req, res) => {
  const id = Number(req.params.id);
  const customer = db.prepare('SELECT * FROM customers WHERE id = ?').get(id);
  if (!customer) return res.status(404).json({ error: 'Customer not found.' });

  let custOrders = db
    .prepare("SELECT * FROM orders WHERE customer_id = ? AND status != 'cancelled' ORDER BY created_at DESC")
    .all(customer.id);
  if (custOrders.length === 0) {
    custOrders = db
      .prepare(
        "SELECT * FROM orders WHERE table_code = ? AND session_id = ? AND customer_id IS NULL AND status != 'cancelled' ORDER BY created_at DESC"
      )
      .all(customer.table_code, customer.session_id);
  }
  if (custOrders.length === 0) {
    return res.status(400).json({ error: 'No orders found for this customer yet.' });
  }

  const settings = getAllSettings();
  const currency = settings.currency || 'Rs';
  const table = db.prepare('SELECT * FROM dining_tables WHERE code = ?').get(customer.table_code);
  const billBundle = await buildOrderBillBundle(
    custOrders,
    table?.label || customer.table_code,
    settings,
    customer
  );

  const log = await logWhatsAppAlert({
    eventType: 'customer_bill',
    title: `Customer E-Bill · ${customer.full_name} (${table?.label || customer.table_code})`,
    subtitle: `Sent to +${billBundle.customerWaDigits}`,
    amountText: formatMoney(billBundle.totalAmount, currency),
    messageBody: billBundle.billText,
    whatsappUrl: billBundle.whatsappUrl,
    targetDigits: billBundle.customerWaDigits,
    extraWebhookPayload: {
      recipientType: 'customer',
      customerName: customer.full_name,
      customerPhone: billBundle.customerWaDigits,
      tableCode: customer.table_code,
      amountText: formatMoney(billBundle.totalAmount, currency),
    },
  });

  res.json({
    ok: true,
    log,
    customerId: customer.id,
    customerName: customer.full_name,
    customerPhone: customer.phone,
    tableCode: customer.table_code,
    totalAmount: billBundle.totalAmount,
    deliveryStatus: log?.delivery_status || 'api_not_configured',
    deliveryDetail: log?.delivery_detail || '',
    autoSendConfigured: isWaAutoConfigured(settings),
    billText: billBundle.billText,
    whatsappUrl: billBundle.whatsappUrl,
  });
});

app.post('/api/owner/test-whatsapp-api', requireRole('owner'), async (req, res) => {
  const settings = { ...getAllSettings(), ...(req.body?.overrides || {}) };
  const targetDigits = String(settings.owner_whatsapp || '').replace(/[^\d]/g, '');
  if (!targetDigits) {
    return res.status(400).json({ error: 'Set Owner WhatsApp Number first to send a test message.' });
  }
  const result = await dispatchWhatsAppAutoMessage({
    toDigits: targetDigits,
    messageBody: `✅ Gusto Smart QR Auto-Send Test: WhatsApp API (${getEffectiveWaProvider(settings)}) is connected and working!`,
    settings,
    metadata: {
      eventType: 'api_test',
      recipientType: 'owner',
      customerName: 'Owner Test',
      tableCode: 'TEST',
      amountText: 'OK',
    },
  });
  const ok = result.status === 'auto_sent';
  res.status(ok ? 200 : 400).json({
    ok,
    status: result.status,
    provider: result.provider,
    detail: result.detail,
  });
});

app.post('/api/owner/send-daily-report', requireRole('owner'), async (_req, res) => {
  const settings = getAllSettings();
  const currency = settings.currency || 'Rs';
  const sales = computeDailySalesData();

  const log = await logWhatsAppAlert({
    eventType: 'daily_report',
    title: 'Daily sales report',
    subtitle: `${sales.ordersToday} orders · Sent to Owner WhatsApp`,
    amountText: formatMoney(sales.todayRevenue, currency),
    messageBody: sales.dailyReportText,
  });

  res.json({
    log,
    whatsappUrl: sales.whatsappUrl,
    dailyReportText: sales.dailyReportText,
  });
});

// --- Serve Built React Frontend in Production ---
const distDir = path.join(__dirname, '..', 'dist');
if (fs.existsSync(distDir)) {
  app.use(
    express.static(distDir, {
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('index.html') || filePath.endsWith('sw.js')) {
          res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        }
        if (filePath.endsWith('.webmanifest')) {
          res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
          res.setHeader('Cache-Control', 'no-cache');
        }
        if (filePath.endsWith('.apk')) {
          res.setHeader('Content-Type', 'application/vnd.android.package-archive');
          res.setHeader('Content-Disposition', 'attachment; filename="Gusto-Smart-QR.apk"');
        }
      },
    })
  );
  app.get(/^\/(?!api\/).*/, (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Restaurant QR Management server listening on http://localhost:${PORT}`);
});
