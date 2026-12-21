PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  member_code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  email TEXT UNIQUE,
  avatar_url TEXT,
  google_id TEXT UNIQUE,
  phone TEXT UNIQUE,
  phone_verified INTEGER NOT NULL DEFAULT 0,
  password_hash TEXT,
  role TEXT NOT NULL DEFAULT 'customer',
  coins INTEGER NOT NULL DEFAULT 0,
  total_topup INTEGER NOT NULL DEFAULT 0,
  total_spent INTEGER NOT NULL DEFAULT 0,
  ref_code TEXT UNIQUE,
  referred_by TEXT,
  status TEXT NOT NULL DEFAULT 'online',
  joined_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_active_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'customer',
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS otp_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  phone TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  purpose TEXT NOT NULL DEFAULT 'login',
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT NOT NULL,
  used INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  sku TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  model_code TEXT NOT NULL,
  sub_tag TEXT NOT NULL,
  category TEXT NOT NULL,
  price INTEGER NOT NULL DEFAULT 0,
  sale_price INTEGER NOT NULL DEFAULT 0,
  coin_price INTEGER NOT NULL DEFAULT 0,
  stock INTEGER NOT NULL DEFAULT 0,
  shape TEXT NOT NULL DEFAULT '10k',
  cover_image TEXT DEFAULT '',
  description TEXT DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS product_variants (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id TEXT NOT NULL,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '#8b68c7',
  stock INTEGER NOT NULL DEFAULT 0,
  is_new INTEGER NOT NULL DEFAULT 0,
  image TEXT DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  UNIQUE(product_id, code),
  FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  member_code TEXT,
  customer_name TEXT NOT NULL,
  phone TEXT DEFAULT '',
  address TEXT DEFAULT '',
  items_json TEXT NOT NULL,
  items_summary TEXT NOT NULL,
  total INTEGER NOT NULL DEFAULT 0,
  paid_by TEXT NOT NULL DEFAULT 'coins',
  status TEXT NOT NULL DEFAULT 'TO_SHIP',
  courier TEXT DEFAULT 'Flash Express',
  tracking TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS coin_transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  type TEXT NOT NULL,
  amount INTEGER NOT NULL,
  balance_after INTEGER NOT NULL,
  note TEXT DEFAULT '',
  ref TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS slip_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  trans_ref TEXT UNIQUE NOT NULL,
  amount REAL NOT NULL,
  method TEXT NOT NULL DEFAULT 'qr',
  sender_name TEXT DEFAULT '',
  receiver_name TEXT DEFAULT '',
  raw_status TEXT DEFAULT 'verified',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS coupons (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  code TEXT UNIQUE NOT NULL,
  title TEXT NOT NULL,
  reward_type TEXT NOT NULL DEFAULT 'coupon',
  reward_value INTEGER NOT NULL DEFAULT 0,
  is_jackpot INTEGER NOT NULL DEFAULT 0,
  used INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS spin_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  prize_id TEXT NOT NULL,
  prize_label TEXT NOT NULL,
  prize_type TEXT NOT NULL,
  prize_value INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_users_phone ON users(phone);
CREATE INDEX IF NOT EXISTS idx_users_google ON users(google_id);
CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS idx_coin_tx_user ON coin_transactions(user_id);
CREATE INDEX IF NOT EXISTS idx_variants_prod ON product_variants(product_id);
CREATE INDEX IF NOT EXISTS idx_sessions_exp ON sessions(expires_at);

INSERT OR IGNORE INTO settings (key, value) VALUES
  ('storeOpen', 'true'),
  ('autoSlip', 'true'),
  ('coinPay', 'true'),
  ('announcement', 'จัดส่งทุกวัน ตัดรอบ 15:00 น. • ซื้อครบ 800 บาท ส่งฟรีทั่วไทย'),
  ('shipFee', '40'),
  ('freeShipMin', '800'),
  ('receiver', 'Idont Smoke Shop (PromptPay)'),
  ('contact', '@idontsmoke'),
  ('maintenanceMsg', 'ขณะนี้ร้านกำลังปรับปรุงระบบชั่วคราว กรุณากลับมาใหม่ในอีกสักครู่ครับ'),
  ('bankName', 'ธนาคารกสิกรไทย (KBANK)'),
  ('bankAccount', '123-4-56789-0'),
  ('bankAccountName', 'Idont Smoke Shop'),
  ('paypalEmail', 'pay@idontsmoke.example');

INSERT OR IGNORE INTO products (id, sku, name, model_code, sub_tag, category, price, sale_price, coin_price, stock, shape, cover_image, description, active, sort_order) VALUES
  ('marbo-9k', 'MARBO-9K', 'Marbo Bar 9K', 'MARBO 9K', '9K', 'disposable', 320, 290, 290, 940, '9k', 'img/cover_9k.PNG', 'ใช้แล้วทิ้ง 9,000 คำ แบต 600mAh ปรับรูลมได้ (24 กลิ่น)', 1, 1),
  ('marbo-10k', 'MARBO-10K', 'Marbo Bar 10K', 'MARBO 10K', '10K', 'disposable', 350, 320, 320, 830, '10k', 'img/cover_10k.PNG', 'ใช้แล้วทิ้ง 10,000 คำ รุ่นใหม่ หน้าจอ LED + ปุ่มปรับรูลม (12 กลิ่น)', 1, 2),
  ('m-switch-kit', 'MSW-KIT', 'M Switch Kit (ตัวเครื่อง)', 'M SWITCH KIT', 'M Switch Kit', 'device', 450, 390, 0, 297, 'kit', 'img/cover_kit.PNG', 'เครื่องเปลี่ยนหัว 15,000 คำ จอดิจิทัล ปุ่มปรับรูลม พร้อมสายคล้อง (16 สี)', 1, 3),
  ('m-switch-pod', 'MSW-POD', 'M Switch Pod (หัวพอต 2.2mL)', 'M SWITCH POD', 'M Switch Pod', 'pod', 150, 130, 130, 670, 'pod', 'img/cover_pod.PNG', 'หัวพอตน้ำยา 2.2mL คอยล์ Cotton Mesh สำหรับเครื่อง M Switch Series (17 กลิ่น)', 1, 4),
  ('lanyard-acc', 'ACC-LNY', 'สายคล้องคอ + ยางซิลิโคน', 'ACCESSORY', 'อุปกรณ์เสริม', 'other', 89, 59, 59, 65, 'acc', 'img/cover_acc.jpg', 'สายคล้องคอ Salthub / M Switch พร้อมห่วงซิลิโคนกันตก', 1, 5);
