const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const dataDir =
  process.env.RENDER_DISK_PATH ||
  process.env.DATA_DIR ||
  path.join(__dirname, '..', 'data');
fs.mkdirSync(dataDir, { recursive: true });

const CUSTOMER_RETENTION_DAYS = 180; // Keep customer history for 6 months

const dbPath = process.env.DB_PATH || path.join(dataDir, 'restaurant.db');
const db = new DatabaseSync(dbPath);

db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS dining_tables (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT UNIQUE NOT NULL,
    label TEXT NOT NULL,
    seats INTEGER NOT NULL DEFAULT 4,
    zone TEXT NOT NULL DEFAULT 'Main Hall',
    active_session_id TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS menu_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL,
    price REAL NOT NULL,
    emoji TEXT NOT NULL DEFAULT '🍽️',
    is_veg INTEGER NOT NULL DEFAULT 1,
    prep_minutes INTEGER NOT NULL DEFAULT 15,
    in_stock INTEGER NOT NULL DEFAULT 1,
    stock_count INTEGER NOT NULL DEFAULT 25,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_number INTEGER UNIQUE NOT NULL,
    table_code TEXT NOT NULL,
    session_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'received',
    notes TEXT NOT NULL DEFAULT '',
    subtotal REAL NOT NULL,
    tax_amount REAL NOT NULL,
    total_amount REAL NOT NULL,
    estimated_minutes INTEGER NOT NULL DEFAULT 15,
    payment_method TEXT DEFAULT NULL,
    payment_status TEXT NOT NULL DEFAULT 'unpaid',
    payment_ref TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    received_at TEXT,
    preparing_at TEXT,
    ready_at TEXT,
    served_at TEXT,
    paid_at TEXT
  );

  CREATE TABLE IF NOT EXISTS order_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    menu_item_id INTEGER,
    item_name TEXT NOT NULL,
    unit_price REAL NOT NULL,
    quantity INTEGER NOT NULL,
    line_total REAL NOT NULL
  );

  CREATE TABLE IF NOT EXISTS waiter_calls (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    table_code TEXT NOT NULL,
    reason TEXT NOT NULL DEFAULT 'Waiter assistance',
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL,
    attended_at TEXT
  );

  CREATE TABLE IF NOT EXISTS whatsapp_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_type TEXT NOT NULL,
    title TEXT NOT NULL,
    subtitle TEXT NOT NULL,
    amount_text TEXT NOT NULL DEFAULT '',
    message_body TEXT NOT NULL,
    whatsapp_url TEXT NOT NULL DEFAULT '',
    delivery_status TEXT NOT NULL DEFAULT 'ready',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS reviews (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    table_code TEXT NOT NULL,
    session_id TEXT,
    rating INTEGER NOT NULL,
    tags TEXT NOT NULL DEFAULT '[]',
    comment TEXT NOT NULL DEFAULT '',
    clicked_google INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS customers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    full_name TEXT NOT NULL,
    phone TEXT NOT NULL,
    phone_normalized TEXT NOT NULL,
    table_code TEXT NOT NULL,
    session_id TEXT NOT NULL,
    last_visited_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
`);

// Safe column migration for existing SQLite databases
const orderCols = db.prepare('PRAGMA table_info(orders)').all().map((c) => c.name);
if (!orderCols.includes('customer_id')) {
  db.exec('ALTER TABLE orders ADD COLUMN customer_id INTEGER DEFAULT NULL;');
}
const reviewCols = db.prepare('PRAGMA table_info(reviews)').all().map((c) => c.name);
if (!reviewCols.includes('reviewer_name')) {
  db.exec("ALTER TABLE reviews ADD COLUMN reviewer_name TEXT NOT NULL DEFAULT '';");
}
if (!reviewCols.includes('source')) {
  db.exec("ALTER TABLE reviews ADD COLUMN source TEXT NOT NULL DEFAULT 'table';");
}
const waLogCols = db.prepare('PRAGMA table_info(whatsapp_logs)').all().map((c) => c.name);
if (!waLogCols.includes('whatsapp_url')) {
  db.exec("ALTER TABLE whatsapp_logs ADD COLUMN whatsapp_url TEXT NOT NULL DEFAULT '';");
}

db.exec(`
  CREATE INDEX IF NOT EXISTS idx_customers_last_visited ON customers(last_visited_at DESC);
  CREATE INDEX IF NOT EXISTS idx_customers_phone ON customers(phone_normalized);
  CREATE INDEX IF NOT EXISTS idx_orders_customer_id ON orders(customer_id);
`);

function pruneExpiredCustomers(retentionDays = CUSTOMER_RETENTION_DAYS) {
  const cutoffIso = new Date(Date.now() - retentionDays * 86400000).toISOString();
  // Preserve foreign-key-safe unlinked check-ins older than 6 months only
  db.prepare('DELETE FROM customers WHERE last_visited_at < ?').run(cutoffIso);
}

function newSessionId() {
  return crypto.randomBytes(8).toString('hex');
}

function getAllSettings() {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const map = {};
  for (const r of rows) map[r.key] = r.value;
  return map;
}

function upsertSetting(key, value) {
  db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(key, String(value ?? ''));
}

function seedIfEmpty() {
  const defaults = {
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
    _auth_secret: crypto.randomBytes(32).toString('hex'),
  };

  for (const [k, v] of Object.entries(defaults)) {
    const existing = db.prepare('SELECT value FROM settings WHERE key = ?').get(k);
    if (!existing) {
      upsertSetting(k, v);
    }
  }

  // Upgrade default placeholder branding if user hasn't customized it
  const curName = db.prepare("SELECT value FROM settings WHERE key = 'restaurant_name'").get();
  if (curName && curName.value === 'Amber Hearth Kitchen') {
    upsertSetting('restaurant_name', defaults.restaurant_name);
    upsertSetting('tagline', defaults.tagline);
    upsertSetting('owner_upi_name', defaults.owner_upi_name);
    upsertSetting('owner_upi_id', defaults.owner_upi_id);
  }
  const curWa = db.prepare("SELECT value FROM settings WHERE key = 'owner_whatsapp'").get();
  if (curWa && curWa.value === '+919876543210') {
    upsertSetting('owner_whatsapp', defaults.owner_whatsapp);
  }
  const curLat = db.prepare("SELECT value FROM settings WHERE key = 'restaurant_lat'").get();
  const curLng = db.prepare("SELECT value FROM settings WHERE key = 'restaurant_lng'").get();
  if (!curLat?.value || !curLng?.value) {
    upsertSetting('restaurant_lat', defaults.restaurant_lat);
    upsertSetting('restaurant_lng', defaults.restaurant_lng);
    upsertSetting('geofence_enabled', '1');
    upsertSetting('geofence_radius_m', '400');
  }

  const tableCount = db.prepare('SELECT COUNT(*) AS c FROM dining_tables').get().c;
  if (tableCount === 0) {
    const now = new Date().toISOString();
    const insertTable = db.prepare(
      'INSERT INTO dining_tables (code, label, seats, zone, active_session_id, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    );
    const tables = [
      ['T01', 'Table 01', 4, 'Main Hall'],
      ['T02', 'Table 02', 4, 'Main Hall'],
      ['T03', 'Table 03', 2, 'Window'],
      ['T04', 'Table 04', 4, 'Main Hall'],
      ['T05', 'Table 05', 4, 'Lounge'],
      ['T06', 'Table 06', 6, 'Family Booth'],
      ['T07', 'Table 07', 4, 'Patio'],
      ['T08', 'Table 08', 6, 'Patio'],
    ];
    for (const [code, label, seats, zone] of tables) {
      insertTable.run(code, label, seats, zone, newSessionId(), now);
    }
  }

  const menuCount = db.prepare('SELECT COUNT(*) AS c FROM menu_items').get().c;
  if (menuCount === 0) {
    const now = new Date().toISOString();
    const insertMenu = db.prepare(`
      INSERT INTO menu_items (name, description, category, price, emoji, is_veg, prep_minutes, in_stock, stock_count, sort_order, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const items = [
      ['Beef Burger', 'Smash patty, cheddar, house sauce', 'Burgers & Rolls', 890, '🍔', 0, 15, 1, 24, 1],
      ['Crispy Paneer Burger', 'Spiced cottage cheese, herb mayo, brioche', 'Burgers & Rolls', 340, '🍔', 1, 14, 1, 30, 2],
      ['Seekh Roll', 'Chutney, crisp onions, flaky paratha', 'Burgers & Rolls', 590, '🌯', 0, 12, 1, 20, 3],
      ['Paneer Tikka Roll', 'Charred paneer, mint chutney, onions', 'Burgers & Rolls', 290, '🌯', 1, 12, 1, 28, 4],
      ['Chicken Karahi', 'Half portion · tomato, ginger, fresh coriander', 'Mains & Curries', 1450, '🥘', 0, 22, 1, 14, 5],
      ['Royal Paneer Handi', 'Rich cashew gravy, roasted spices', 'Mains & Curries', 480, '🥘', 1, 18, 1, 22, 6],
      ['Dum Biryani', 'Fragrant basmati rice, saffron, raita', 'Mains & Curries', 650, '🍛', 0, 18, 1, 18, 7],
      ['Veg Hyderabadi Biryani', 'Slow-cooked aromatics, paneer & herbs', 'Mains & Curries', 420, '🍛', 1, 16, 1, 25, 8],
      ['Wood-Fired Pizza', 'San Marzano tomato, fresh mozzarella, basil', 'Pizzas', 780, '🍕', 1, 16, 1, 16, 9],
      ['Peri-Peri Paneer Pizza', 'Charred peppers, jalapenos, cheddar', 'Pizzas', 840, '🍕', 1, 17, 1, 15, 10],
      ['Mint Lemonade', 'Fresh and chilled with crushed mint', 'Drinks', 290, '🍹', 1, 5, 1, 4, 11],
      ['Mango Lassi', 'Thick churned yogurt, kesar mango pulp', 'Drinks', 220, '🥤', 1, 5, 1, 26, 12],
      ['Berry Cooler', 'Sparkling wild berry & lime fizz', 'Drinks', 260, '🧊', 1, 5, 1, 19, 13],
      ['Masala Chaas', 'Roasted cumin, coriander, chilled buttermilk', 'Drinks', 140, '🥛', 1, 4, 1, 35, 14],
      ['Sizzling Brownie', 'Warm dark chocolate fudge, vanilla scoop', 'Desserts', 360, '🍫', 1, 10, 1, 14, 15],
    ];
    for (const row of items) {
      insertMenu.run(...row, now);
    }
  }

  const orderCount = db.prepare('SELECT COUNT(*) AS c FROM orders').get().c;
  if (orderCount === 0) {
    const now = Date.now();
    const t01 = db.prepare('SELECT active_session_id FROM dining_tables WHERE code = ?').get('T01');
    const t02 = db.prepare('SELECT active_session_id FROM dining_tables WHERE code = ?').get('T02');
    const t05 = db.prepare('SELECT active_session_id FROM dining_tables WHERE code = ?').get('T05');
    const t07 = db.prepare('SELECT active_session_id FROM dining_tables WHERE code = ?').get('T07');

    const insertOrder = db.prepare(`
      INSERT INTO orders (
        order_number, table_code, session_id, status, notes,
        subtotal, tax_amount, total_amount, estimated_minutes,
        payment_method, payment_status, created_at, received_at, preparing_at, ready_at, served_at, paid_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertOrderItem = db.prepare(`
      INSERT INTO order_items (order_id, menu_item_id, item_name, unit_price, quantity, line_total)
      VALUES (?, ?, ?, ?, ?, ?)
    `);

    const iso = (offsetMs) => new Date(now + offsetMs).toISOString();

    // Past served & paid orders from earlier today for realistic Daily Sales KPIs
    const paidSeeds = [
      {
        num: 121, table: 'T03', session: 'hist-121', status: 'served', payMethod: 'online', payStatus: 'paid',
        offset: -3 * 3600 * 1000,
        items: [['Wood-Fired Pizza', 780, 1], ['Mint Lemonade', 290, 2]],
      },
      {
        num: 122, table: 'T04', session: 'hist-122', status: 'served', payMethod: 'cash', payStatus: 'paid',
        offset: -2.2 * 3600 * 1000,
        items: [['Chicken Karahi', 1450, 1], ['Seekh Roll', 590, 2], ['Mango Lassi', 220, 2]],
      },
      {
        num: 123, table: 'T06', session: 'hist-123', status: 'served', payMethod: 'online', payStatus: 'paid',
        offset: -1.5 * 3600 * 1000,
        items: [['Royal Paneer Handi', 480, 2], ['Veg Hyderabadi Biryani', 420, 2], ['Masala Chaas', 140, 4]],
      },
      // Active Kitchen Display Orders matching reference screenshots (#124 Ready, #126 Cooking, #128 New)
      {
        num: 124, table: 'T01', session: t01.active_session_id, status: 'ready', payMethod: null, payStatus: 'unpaid',
        offset: -11 * 60 * 1000,
        items: [['Wood-Fired Pizza', 780, 1], ['Berry Cooler', 260, 1]],
      },
      {
        num: 126, table: 'T02', session: t02.active_session_id, status: 'preparing', payMethod: null, payStatus: 'unpaid',
        offset: -6 * 60 * 1000,
        items: [['Dum Biryani', 650, 2], ['Mango Lassi', 220, 1]],
      },
      {
        num: 128, table: 'T05', session: t05.active_session_id, status: 'received', payMethod: null, payStatus: 'unpaid',
        offset: -90 * 1000,
        items: [['Beef Burger', 890, 2], ['Mint Lemonade', 290, 1]],
      },
      {
        num: 129, table: 'T07', session: t07.active_session_id, status: 'received', payMethod: null, payStatus: 'unpaid',
        offset: -30 * 1000,
        items: [['Chicken Karahi', 1450, 1], ['Seekh Roll', 590, 1], ['Mint Lemonade', 290, 1]],
      },
    ];

    for (const s of paidSeeds) {
      const subtotal = s.items.reduce((acc, [, price, qty]) => acc + price * qty, 0);
      const tax = Math.round(subtotal * 0.05);
      const total = subtotal + tax;
      const createdAt = iso(s.offset);
      const receivedAt = iso(s.offset + 5000);
      const preparingAt = ['preparing', 'ready', 'served'].includes(s.status) ? iso(s.offset + 90000) : null;
      const readyAt = ['ready', 'served'].includes(s.status) ? iso(s.offset + 540000) : null;
      const servedAt = s.status === 'served' ? iso(s.offset + 720000) : null;
      const paidAt = s.payStatus === 'paid' ? iso(s.offset + 1200000) : null;

      const res = insertOrder.run(
        s.num, s.table, s.session, s.status, '',
        subtotal, tax, total, 18,
        s.payMethod, s.payStatus, createdAt, receivedAt, preparingAt, readyAt, servedAt, paidAt
      );
      const orderId = res.lastInsertRowid;
      for (const [name, unitPrice, qty] of s.items) {
        const itemRow = db.prepare('SELECT id FROM menu_items WHERE name = ?').get(name);
        insertOrderItem.run(orderId, itemRow ? itemRow.id : null, name, unitPrice, qty, unitPrice * qty);
      }
    }

    const insertWa = db.prepare(
      'INSERT INTO whatsapp_logs (event_type, title, subtitle, amount_text, message_body, delivery_status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    );
    insertWa.run(
      'new_order',
      'New order #129 · Table 07',
      '1× Chicken Karahi, 1× Seekh Roll, 1× Mint Lemonade',
      'Rs 2,447',
      '🍽️ *New Order #129* (Table 07)\n• 1× Chicken Karahi\n• 1× Seekh Roll\n• 1× Mint Lemonade\nTotal: Rs 2,447',
      'ready',
      iso(-30 * 1000)
    );
    insertWa.run(
      'low_stock',
      'Low stock: Mint Lemonade',
      '4 portions left',
      'LOW STOCK',
      '⚠️ *Low Stock Alert*: Mint Lemonade has only 4 portions left!',
      'ready',
      iso(-120 * 1000)
    );
  }
}

seedIfEmpty();
pruneExpiredCustomers(CUSTOMER_RETENTION_DAYS);

function getPublicSettings() {
  const all = getAllSettings();
  const {
    owner_pin: _op,
    kitchen_pin: _kp,
    _auth_secret: _sec,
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
  } = all;
  return pub;
}

module.exports = {
  db,
  CUSTOMER_RETENTION_DAYS,
  pruneExpiredCustomers,
  newSessionId,
  getAllSettings,
  getPublicSettings,
  upsertSetting,
};
