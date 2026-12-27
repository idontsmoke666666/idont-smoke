-- Idont Smoke Shop — Cloudflare D1 Schema (Production Hardened)
-- ปลอดภัยสำหรับรันบนฐานข้อมูลที่มีอยู่แล้ว (ใช้ CREATE TABLE IF NOT EXISTS และ INSERT OR IGNORE)

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  member_code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  email TEXT UNIQUE,
  phone TEXT UNIQUE,
  phone_verified INTEGER DEFAULT 0,
  avatar_url TEXT,
  google_id TEXT UNIQUE,
  role TEXT DEFAULT 'customer',
  coins INTEGER DEFAULT 0 CHECK (coins >= 0),
  total_topup INTEGER DEFAULT 0 CHECK (total_topup >= 0),
  total_spent INTEGER DEFAULT 0 CHECK (total_spent >= 0),
  ref_code TEXT UNIQUE,
  referred_by TEXT,
  status TEXT DEFAULT 'online',
  joined_at TEXT DEFAULT (datetime('now')),
  last_active_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  role TEXT DEFAULT 'customer',
  expires_at TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS otp_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  phone TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  sku TEXT UNIQUE,
  name TEXT NOT NULL,
  model_code TEXT,
  sub_tag TEXT,
  category TEXT NOT NULL DEFAULT 'other',
  price INTEGER NOT NULL DEFAULT 0 CHECK (price >= 0),
  sale_price INTEGER DEFAULT 0 CHECK (sale_price >= 0),
  coin_price INTEGER DEFAULT 0 CHECK (coin_price >= 0),
  stock INTEGER DEFAULT 0 CHECK (stock >= 0),
  shape TEXT DEFAULT 'bar',
  cover_image TEXT DEFAULT '',
  description TEXT DEFAULT '',
  active INTEGER DEFAULT 1,
  sort_order INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS product_variants (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id TEXT NOT NULL,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  color TEXT DEFAULT '#8b68c7',
  stock INTEGER DEFAULT 0 CHECK (stock >= 0),
  is_new INTEGER DEFAULT 0,
  image TEXT DEFAULT '',
  active INTEGER DEFAULT 1,
  UNIQUE(product_id, code),
  FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  member_code TEXT,
  customer_name TEXT,
  phone TEXT,
  address TEXT,
  items_json TEXT NOT NULL,
  items_summary TEXT,
  subtotal INTEGER DEFAULT 0 CHECK (subtotal >= 0),
  ship_fee INTEGER DEFAULT 0 CHECK (ship_fee >= 0),
  discount INTEGER DEFAULT 0 CHECK (discount >= 0),
  coupon_code TEXT,
  total INTEGER NOT NULL DEFAULT 0 CHECK (total >= 0),
  paid_by TEXT,
  status TEXT DEFAULT 'PENDING',
  courier TEXT,
  tracking TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS slip_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  trans_ref TEXT UNIQUE NOT NULL,
  amount REAL NOT NULL CHECK (amount > 0),
  method TEXT DEFAULT 'slip2go',
  sender_name TEXT DEFAULT '',
  receiver_name TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS coin_transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  type TEXT NOT NULL,
  amount INTEGER NOT NULL,
  balance_after INTEGER NOT NULL CHECK (balance_after >= 0),
  note TEXT DEFAULT '',
  ref TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS coupons (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  code TEXT UNIQUE NOT NULL,
  title TEXT NOT NULL,
  reward_type TEXT NOT NULL,
  reward_value INTEGER DEFAULT 0,
  is_jackpot INTEGER DEFAULT 0,
  used INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS spin_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  prize_id TEXT,
  prize_label TEXT,
  prize_type TEXT,
  prize_value INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  role TEXT NOT NULL DEFAULT 'customer',
  member_code TEXT,
  endpoint TEXT UNIQUE NOT NULL,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);

-- Indexes สำหรับความเร็วและการกันข้อมูลซ้ำ
CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_coin_tx_user ON coin_transactions(user_id, id DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_coin_tx_unique_ref_type ON coin_transactions(ref, type) WHERE ref IS NOT NULL AND ref != '';
CREATE INDEX IF NOT EXISTS idx_push_role ON push_subscriptions(role);
CREATE INDEX IF NOT EXISTS idx_otp_phone ON otp_codes(phone, id DESC);

-- Default Settings (ใช้ INSERT OR IGNORE เพื่อไม่ทับค่าที่ตั้งไว้แล้วใน Cloudflare D1)
INSERT OR IGNORE INTO settings (key, value) VALUES
  ('storeOpen', 'true'),
  ('maintenanceMessage', 'ระบบกำลังปรับปรุงชั่วคราว ขออภัยในความไม่สะดวก'),
  ('shipFee', '40'),
  ('freeShipMin', '800'),
  ('promptpayId', ''),
  ('receiver', 'Idont Smoke Shop'),
  ('bankName', 'ธนาคารไทยพาณิชย์ (SCB)'),
  ('bankAccount', ''),
  ('bankAccountName', ''),
  ('paypalEmail', '');
-- เพิ่มการตั้งค่ากลางของร้านและโปรโมชั่นส่วนลดทวีคูณตามจำนวนชิ้นรวมทั้งตะกร้า
INSERT OR IGNORE INTO settings (key, value) VALUES
  ('brandName', 'Idont Smoke'),
  ('brandSubtitle', 'Vape Store'),
  ('logoUrl', 'img/logo.png'),
  ('storeOpenText', 'เปิดทำการปกติ'),
  ('storeClosedText', 'อัพเดทระบบชั่วคราว'),
  ('maintenanceTitle', 'ปรับปรุงอัพเดทระบบ'),
  ('maintenanceSubtext', 'หากต้องการสั่งสินค้าเร่งด่วน\nสามารถติดต่อพ่อค้าโดยตรง'),
  ('maintenanceContactLabel', 'ติดต่อพ่อค้า'),
  ('maintenanceContactUrl', ''),
  ('coinUnitLabel', 'คอยน์'),
  ('coinRateText', '1 คอยน์ = 1 บาท'),
  ('shipMode', 'included'),
  ('shipIncludedLabel', 'รวมค่าส่งแล้ว'),
  ('shipDiscountMinQty', '3'),
  ('shipDiscountAmount', '20'),
  ('wholesaleMinQty', '10'),
  ('topupPresets', '100,300,500'),
  ('pwaEnabled', 'true'),
  ('pwaTitle', 'ติดตั้งแอป Idont Smoke'),
  ('pwaSubtitle', 'IOS | Android'),
  ('pwaButtonText', 'ติดตั้ง'),
  ('promptpayName', ''),
  ('promptpayQrUrl', ''),
  ('ewalletId', ''),
  ('ewalletName', ''),
  ('ewalletQrUrl', ''),
  ('enableQr', 'true'),
  ('enableBank', 'true'),
  ('enableTruemoney', 'true'),
  ('enablePaypal', 'true'),
  ('heroSlidesJson', '[{"image":"https://i.postimg.cc/j5Wjv1Vc/Idonthero.jpg","alt":"Idont Smoke","action":"event"},{"image":"https://i.postimg.cc/6qpX6jw5/Spin-rewards.jpg","alt":"Idont Smoke","action":"event"},{"image":"https://i.postimg.cc/BQfTzrSS/app-rewards.jpg","alt":"ติดตั้งแอปพลิเคชั่น เพื่อรับคอยน์ฟรี","action":"pwa"}]'),
  ('couriers', 'Flash Express,Kerry Express,J&T Express,SPX Express,ไปรษณีย์ไทย EMS,LINE MAN / Grab');
