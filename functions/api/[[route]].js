const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type,Authorization,X-Admin-Token"
};

const WHEEL_PRIZES = [
  { id: "c20", label: "คอยน์ 20", type: "coin", value: 20, weight: 28 },
  { id: "d5", label: "ส่วนลด 5%", type: "coupon", value: 5, weight: 24 },
  { id: "c35", label: "คอยน์ 35", type: "coin", value: 35, weight: 16 },
  { id: "d10", label: "ส่วนลด 10%", type: "coupon", value: 10, weight: 12 },
  { id: "c20b", label: "คอยน์ 20", type: "coin", value: 20, weight: 26 },
  { id: "jp", label: "Marbo9K x1", type: "item", value: 1, weight: 2, isJackpot: true },
  { id: "d5b", label: "ส่วนลด 5%", type: "coupon", value: 5, weight: 24 },
  { id: "c35b", label: "คอยน์ 35", type: "coin", value: 35, weight: 14 },
  { id: "d10b", label: "ส่วนลด 10%", type: "coupon", value: 10, weight: 10 },
  { id: "c20c", label: "คอยน์ 20", type: "coin", value: 20, weight: 28 }
];

const ORDER_STATUS_TH = {
  PENDING: "รอตรวจสอบ",
  PENDING_VERIFY: "รอตรวจสอบ",
  TO_SHIP: "ยืนยันออเดอร์แล้ว รอจัดส่ง",
  SHIPPING: "กำลังจัดส่ง",
  SHIPPED: "จัดส่งสำเร็จแล้ว",
  COMPLETED: "คำสั่งซื้อสำเร็จ",
  CANCELLED: "ยกเลิกออเดอร์แล้ว"
};

const WHEEL_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...CORS_HEADERS, ...extraHeaders }
  });
}

function randomHex(bytes = 24) {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return [...arr].map(b => b.toString(16).padStart(2, "0")).join("");
}

async function sha256(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
}

function parseCookies(req) {
  const out = {};
  const raw = req.headers.get("Cookie") || "";
  raw.split(";").forEach(pair => {
    const idx = pair.indexOf("=");
    if (idx > -1) out[pair.slice(0, idx).trim()] = decodeURIComponent(pair.slice(idx + 1).trim());
  });
  return out;
}

function getBearerToken(req, cookieName) {
  const auth = req.headers.get("Authorization") || "";
  if (auth.startsWith("Bearer ")) return auth.slice(7).trim();
  const cookies = parseCookies(req);
  return cookies[cookieName] || req.headers.get("X-Admin-Token") || "";
}

async function createSession(db, userId, role = "customer", ttlHours = 168) {
  const token = randomHex(24);
  const exp = new Date(Date.now() + ttlHours * 3600 * 1000).toISOString();
  await db.prepare("INSERT INTO sessions (token, user_id, role, expires_at) VALUES (?, ?, ?, ?)")
    .bind(token, userId, role, exp).run();
  return token;
}

async function getAuthUser(req, db, requiredRole = null) {
  const cookieName = requiredRole === "admin" ? "ids_admin_token" : "ids_session";
  const token = getBearerToken(req, cookieName);
  if (!token) return null;
  const row = await db.prepare(
    "SELECT s.token, s.role AS session_role, s.expires_at, u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?"
  ).bind(token).first();
  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    await db.prepare("DELETE FROM sessions WHERE token = ?").bind(token).run();
    return null;
  }
  if (requiredRole && row.session_role !== requiredRole && row.role !== requiredRole) return null;
  return row;
}

async function verifyAdmin(req, env) {
  const token = getBearerToken(req, "ids_admin_token");
  if (!token) return false;
  if (env.ADMIN_PASSWORD && token === await sha256("admin:" + env.ADMIN_PASSWORD + ":" + (env.SESSION_SECRET || "ids"))) {
    return true;
  }
  const s = await dbAdminSession(env.DB, token);
  return !!s;
}

async function dbAdminSession(db, token) {
  const row = await db.prepare("SELECT token, expires_at FROM sessions WHERE token = ? AND role = 'admin'").bind(token).first();
  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) return null;
  return row;
}

const NUMERIC_SETTING_KEYS = new Set([
  "shipFee",
  "freeShipMin",
  "wholesaleMinQty",
  "shipDiscountMinQty",
  "shipDiscountAmount"
]);

async function getSettingsMap(db) {
  const { results } = await db.prepare("SELECT key, value FROM settings").all();
  const map = {};
  (results || []).forEach(r => {
    if (r.value === "true") map[r.key] = true;
    else if (r.value === "false") map[r.key] = false;
    else if (NUMERIC_SETTING_KEYS.has(r.key)) map[r.key] = Number(r.value) || 0;
    else map[r.key] = r.value;
  });
  return map;
}

async function getNextMemberCode(db) {
  const row = await db.prepare("SELECT COUNT(*) AS cnt FROM users").first();
  return "M" + String((row?.cnt || 0) + 1).padStart(3, "0");
}

function pickWeightedPrize() {
  const total = WHEEL_PRIZES.reduce((s, p) => s + p.weight, 0);
  let r = Math.random() * total;
  for (let i = 0; i < WHEEL_PRIZES.length; i++) {
    r -= WHEEL_PRIZES[i].weight;
    if (r <= 0) return { prize: WHEEL_PRIZES[i], index: i };
  }
  return { prize: WHEEL_PRIZES[0], index: 0 };
}

function normalizePhone(raw) {
  const digits = String(raw || "").replace(/\D/g, "");
  if (digits.startsWith("66") && digits.length === 11) return "0" + digits.slice(2);
  return digits;
}

async function sendDiscordWebhook(webhookUrl, embed) {
  if (!webhookUrl) return;
  try {
    await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ embeds: [embed] })
    });
  } catch (e) {}
}

function runBg(context, promise) {
  if (context && typeof context.waitUntil === "function") context.waitUntil(promise.catch(() => {}));
  else promise.catch(() => {});
}

function base64UrlToUint8Array(input) {
  const clean = String(input || "").trim().replace(/-/g, "+").replace(/_/g, "/");
  const pad = clean.length % 4 === 0 ? "" : "=".repeat(4 - (clean.length % 4));
  const bin = atob(clean + pad);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function uint8ArrayToBase64Url(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function concatBytes(...arrays) {
  let total = 0;
  for (const a of arrays) total += a.length;
  const out = new Uint8Array(total);
  let off = 0;
  for (const a of arrays) {
    out.set(a, off);
    off += a.length;
  }
  return out;
}

async function hmacSha256(keyBytes, dataBytes) {
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, dataBytes));
}

async function hkdfExpandSingle(prk, info, length) {
  const block = await hmacSha256(prk, concatBytes(info, new Uint8Array([1])));
  return block.slice(0, length);
}

async function encryptWebPushPayload(payloadString, p256dhB64, authB64) {
  const uaPublic = base64UrlToUint8Array(p256dhB64);
  const authSecret = base64UrlToUint8Array(authB64);
  if (uaPublic.length !== 65 || uaPublic[0] !== 0x04 || authSecret.length < 16) {
    throw new Error("Invalid push subscription keys");
  }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const asKeyPair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", asKeyPair.publicKey));
  const uaKey = await crypto.subtle.importKey("raw", uaPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ecdhSecret = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, asKeyPair.privateKey, 256));

  const enc = new TextEncoder();
  const prkKey = await hmacSha256(authSecret, ecdhSecret);
  const ikm = await hkdfExpandSingle(prkKey, concatBytes(enc.encode("WebPush: info\0"), uaPublic, asPublic), 32);
  const prk = await hmacSha256(salt, ikm);
  const cek = await hkdfExpandSingle(prk, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdfExpandSingle(prk, enc.encode("Content-Encoding: nonce\0"), 12);

  const padded = concatBytes(enc.encode(payloadString), new Uint8Array([2]));
  if (padded.length + 16 > 4096) throw new Error("Push payload too large");

  const cekKey = await crypto.subtle.importKey("raw", cek, { name: "AES-GCM" }, false, ["encrypt"]);
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce, tagLength: 128 }, cekKey, padded));

  const header = new Uint8Array(21 + asPublic.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096, false);
  header[20] = asPublic.length;
  header.set(asPublic, 21);
  return concatBytes(header, ciphertext);
}

async function buildVapidAuthHeader(endpoint, env) {
  const pubBytes = base64UrlToUint8Array(env.VAPID_PUBLIC_KEY);
  if (pubBytes.length !== 65 || pubBytes[0] !== 0x04) throw new Error("Invalid VAPID_PUBLIC_KEY");
  const x = uint8ArrayToBase64Url(pubBytes.slice(1, 33));
  const y = uint8ArrayToBase64Url(pubBytes.slice(33, 65));
  const d = String(env.VAPID_PRIVATE_KEY || "").trim().replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const rawSub = String(env.VAPID_SUBJECT || "mailto:admin@idontsmoke.pages.dev").trim();
  const sub = (rawSub.startsWith("mailto:") || rawSub.startsWith("https://")) ? rawSub : ("mailto:" + rawSub);
  const aud = new URL(endpoint).origin;
  const exp = Math.floor(Date.now() / 1000) + 12 * 3600;

  const enc = new TextEncoder();
  const headerB64 = uint8ArrayToBase64Url(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const payloadB64 = uint8ArrayToBase64Url(enc.encode(JSON.stringify({ aud, exp, sub })));
  const unsigned = `${headerB64}.${payloadB64}`;

  const signKey = await crypto.subtle.importKey(
    "jwk",
    { kty: "EC", crv: "P-256", x, y, d, ext: true },
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"]
  );
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, signKey, enc.encode(unsigned)));
  return `vapid t=${unsigned}.${uint8ArrayToBase64Url(sig)}, k=${uint8ArrayToBase64Url(pubBytes)}`;
}

async function sendPushToSubscription(db, env, sub, payloadObj) {
  try {
    const safePayload = JSON.stringify({
      title: String(payloadObj.title || "Idont Smoke").slice(0, 120),
      body: String(payloadObj.body || "").slice(0, 500),
      url: String(payloadObj.url || "/"),
      tag: String(payloadObj.tag || "ids-notification"),
      icon: "/img/logo.png",
      badge: "/img/logo.png"
    });
    const encrypted = await encryptWebPushPayload(safePayload, sub.p256dh, sub.auth);
    const authorization = await buildVapidAuthHeader(sub.endpoint, env);
    const res = await fetch(sub.endpoint, {
      method: "POST",
      headers: {
        Authorization: authorization,
        "Content-Type": "application/octet-stream",
        "Content-Encoding": "aes128gcm",
        TTL: "86400",
        Urgency: "high"
      },
      body: encrypted
    });
    if (res.status === 404 || res.status === 410) {
      await db.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?").bind(sub.endpoint).run().catch(() => {});
      return { ok: false, status: res.status, removed: true };
    }
    return { ok: res.ok, status: res.status, removed: false };
  } catch (err) {
    return { ok: false, status: 0, error: err?.message || "send failed", removed: false };
  }
}

async function notifyRolePush(db, env, role, payloadObj, memberCode = null) {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) {
    return { ok: false, skipped: true, reason: "ยังไม่ได้ตั้งค่า VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY", total: 0, sent: 0, failed: 0, removed: 0 };
  }
  const stmt = memberCode
    ? db.prepare("SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE role = ? AND member_code = ?").bind(role, memberCode)
    : db.prepare("SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE role = ?").bind(role);
  const { results } = await stmt.all();
  const subs = results || [];
  if (!subs.length) {
    return { ok: true, skipped: false, total: 0, sent: 0, failed: 0, removed: 0 };
  }
  const settled = await Promise.all(subs.map(s => sendPushToSubscription(db, env, s, payloadObj)));
  let sent = 0;
  let failed = 0;
  let removed = 0;
  for (const r of settled) {
    if (r.ok) sent++;
    else failed++;
    if (r.removed) removed++;
  }
  return { ok: sent > 0 || subs.length === 0, total: subs.length, sent, failed, removed };
}

function extractPartyName(party) {
  const n = party?.account?.name;
  if (!n) return "";
  if (typeof n === "string") return n.trim();
  return String(n.th || n.en || "").trim();
}

function decodeBase64ToBlob(rawBase64, rawMime) {
  let clean = String(rawBase64 || "").trim();
  let detectedMime = String(rawMime || "").trim().toLowerCase();
  const dataUriMatch = clean.match(/^data:([^;]+);base64,(.+)$/is);
  if (dataUriMatch) {
    if (!detectedMime) detectedMime = dataUriMatch[1].trim().toLowerCase();
    clean = dataUriMatch[2];
  }
  clean = clean.replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
  if (!clean) return null;
  let bin;
  try {
    bin = atob(clean);
  } catch (_) {
    return null;
  }
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const allowed = {
    "image/jpeg": "jpg",
    "image/jpg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "image/gif": "gif"
  };
  const safeMime = allowed[detectedMime] ? (detectedMime === "image/jpg" ? "image/jpeg" : detectedMime) : "image/jpeg";
  const ext = allowed[safeMime] || "jpg";
  return { blob: new Blob([bytes], { type: safeMime }), fileName: `slip.${ext}`, size: bytes.length };
}

async function handleSlip2GoTopup({ db, env, context, user, fileObj, fileName, expectedAmount, payMethod }) {
  if (!env.SLIP2GO_SECRET_KEY) {
    return json({ ok: false, error: "ยังไม่ได้ตั้งค่า SLIP2GO_SECRET_KEY ใน Cloudflare" }, 500);
  }
  const apiUrl = String(env.SLIP2GO_API_URL || "https://connect.slip2go.com/api/verify-slip/qr-image/info").trim();
  const s2gForm = new FormData();
  if (fileName) s2gForm.append("file", fileObj, fileName);
  else s2gForm.append("file", fileObj);

  const s2gRes = await fetch(apiUrl, {
    method: "POST",
    headers: { Authorization: "Bearer " + env.SLIP2GO_SECRET_KEY },
    body: s2gForm
  });
  const s2gText = await s2gRes.text();
  let s2gData = null;
  try { s2gData = JSON.parse(s2gText); } catch (_) { s2gData = null; }

  const codeStr = s2gData?.code !== undefined && s2gData?.code !== null ? String(s2gData.code) : "";
  const codeNum = Number(codeStr);
  const isCodeErr = codeStr !== "" && Number.isFinite(codeNum) && codeNum >= 400 && codeNum < 600;
  if (!s2gRes.ok || !s2gData || s2gData.ok === false || s2gData.success === false || isCodeErr || !s2gData.data) {
    const errMsg = s2gData?.message || s2gData?.error || (
      s2gRes.status === 404
        ? "ไม่พบ Endpoint ตรวจสลิป (ตรวจสอบ SLIP2GO_API_URL)"
        : "ไม่สามารถตรวจสอบสลิปได้"
    );
    return json({ ok: false, error: errMsg, code: codeStr || s2gRes.status, raw: s2gData || s2gText.slice(0, 300) }, 400);
  }

  const info = s2gData.data;
  const transRef = String(info.transRef || info.referenceId || "").trim();
  const paidAmount = Number(info.amount || 0);
  if (!transRef || paidAmount <= 0) {
    return json({ ok: false, error: "ข้อมูลสลิปไม่สมบูรณ์" }, 400);
  }

  if (expectedAmount > 0 && Math.abs(paidAmount - expectedAmount) > 0.01) {
    return json({ ok: false, error: `ยอดในสลิป (${paidAmount} คอยน์) ไม่ตรงกับที่ระบุ (${expectedAmount} คอยน์)` }, 400);
  }

  const dup = await db.prepare("SELECT id FROM slip_logs WHERE trans_ref = ?").bind(transRef).first();
  if (dup) return json({ ok: false, error: "สลิปนี้ถูกใช้งานไปแล้ว" }, 409);

  const credits = Math.floor(paidAmount);
  if (credits <= 0) {
    return json({ ok: false, error: `ยอดเติมขั้นต่ำ 1 คอยน์ (ในสลิปคือ ${paidAmount})` }, 400);
  }
  const senderName = extractPartyName(info.sender);
  const receiverName = extractPartyName(info.receiver);
  const slipMethod = payMethod === "bank" ? "slip2go_bank" : "slip2go";

  try {
    await db.batch([
      db.prepare("INSERT INTO slip_logs (user_id, trans_ref, amount, method, sender_name, receiver_name) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(user.id, transRef, paidAmount, slipMethod, senderName, receiverName),
      db.prepare("UPDATE users SET coins = coins + ?, total_topup = total_topup + ?, last_active_at = datetime('now') WHERE id = ?")
        .bind(credits, credits, user.id),
      db.prepare("INSERT INTO coin_transactions (user_id, type, amount, balance_after, note, ref) VALUES (?, 'TOPUP', ?, (SELECT coins FROM users WHERE id = ?), ?, ?)")
        .bind(user.id, credits, user.id, `เติมคอยน์ผ่าน Slip2Go (+${credits})`, transRef)
    ]);
  } catch (dbErr) {
    if (/UNIQUE constraint/i.test(String(dbErr?.message || ""))) {
      return json({ ok: false, error: "สลิปนี้ถูกใช้งานไปแล้ว" }, 409);
    }
    throw dbErr;
  }

  const freshUser = await db.prepare("SELECT coins FROM users WHERE id = ?").bind(user.id).first();
  const newCoins = Number(freshUser?.coins ?? (Number(user.coins || 0) + credits));

  runBg(context, notifyRolePush(db, env, "admin", {
    title: "มีรายการเติมคอยน์ใหม่",
    body: `${user.name} (${user.member_code || "-"}) เติม +${credits.toLocaleString()} คอยน์`,
    url: "/admin.html",
    tag: `admin-topup-${transRef}`
  }));
  if (user.member_code) {
    runBg(context, notifyRolePush(db, env, "customer", {
      title: "เติมคอยน์สำเร็จ",
      body: `ได้รับ +${credits.toLocaleString()} คอยน์ (คงเหลือ ${newCoins.toLocaleString()} คอยน์)`,
      url: "/",
      tag: `cust-topup-${transRef}`
    }, user.member_code));
  }

  runBg(context, sendDiscordWebhook(env.DISCORD_WEBHOOK_SLIP || env.DISCORD_WEBHOOK_URL, {
    title: "แจ้งเตือนเติมคอยน์สำเร็จ (Slip2Go)",
    color: 0x10b981,
    fields: [
      { name: "สมาชิก", value: `${user.name} (${user.member_code || "-"})`, inline: true },
      { name: "จำนวนคอยน์", value: `+${credits.toLocaleString()} คอยน์`, inline: true },
      { name: "ผู้โอน", value: senderName || "-", inline: true },
      { name: "ผู้รับ", value: receiverName || "-", inline: true },
      { name: "ยอดคอยน์คงเหลือ", value: `${newCoins.toLocaleString()} คอยน์`, inline: true },
      { name: "เลขอ้างอิง (TransRef)", value: transRef, inline: false }
    ],
    timestamp: new Date().toISOString()
  }));

  return json({
    ok: true,
    credited: credits,
    addedCoins: credits,
    coins: newCoins,
    transRef,
    message: `เติมคอยน์สำเร็จ +${credits.toLocaleString()} คอยน์`
  });
}

export async function onRequest(context) {
  const { request, env, params } = context;
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });

  const db = env.DB;
  const routeParts = Array.isArray(params.route) ? params.route : String(params.route || "").split("/").filter(Boolean);
  const path = "/" + routeParts.join("/");
  const method = request.method.toUpperCase();
  const url = new URL(request.url);
  const baseUrl = (env.APP_BASE_URL || url.origin).replace(/\/$/, "");

  try {
    if (path === "/config" && method === "GET") {
      const settings = await getSettingsMap(db);
      const { results: prods } = await db.prepare("SELECT * FROM products WHERE active = 1 ORDER BY sort_order ASC, id ASC").all();
      const { results: vars } = await db.prepare("SELECT * FROM product_variants WHERE active = 1 ORDER BY id ASC").all();
      const byProd = {};
      (vars || []).forEach(v => {
        if (!byProd[v.product_id]) byProd[v.product_id] = [];
        byProd[v.product_id].push({ code: v.code, name: v.name, color: v.color, stock: v.stock, isNew: !!v.is_new, image: v.image || "" });
      });
      const products = (prods || []).map(p => ({
        id: p.id,
        sku: p.sku,
        name: p.name,
        type: p.type || "",
        modelCode: p.model_code,
        subTag: p.sub_tag,
        category: p.category,
        price: p.sale_price || p.price,
        normalPrice: p.price,
        coinPrice: p.coin_price || p.sale_price || p.price,
        shipFee: Number(p.ship_fee || 0),
        minQty: Math.max(1, Number(p.min_qty || 1)),
        stock: p.stock,
        shape: p.shape,
        coverImage: p.cover_image || "",
        desc: p.description || "",
        variants: byProd[p.id] || []
      }));
      return json({ ok: true, settings, products });
    }

    if (path === "/push/public-key" && method === "GET") {
      const key = String(env.VAPID_PUBLIC_KEY || "").trim();
      if (!key) return json({ ok: false, configured: false, error: "VAPID_PUBLIC_KEY not configured" }, 200);
      return json({ ok: true, configured: true, publicKey: key });
    }

    if (path === "/push/subscribe" && method === "POST") {
      const body = await request.json();
      const role = body.role === "admin" ? "admin" : "customer";
      const sub = body.subscription || body;
      const endpoint = String(sub?.endpoint || "").trim();
      const p256dh = String(sub?.keys?.p256dh || body.p256dh || "").trim();
      const auth = String(sub?.keys?.auth || body.auth || "").trim();

      if (!endpoint || !/^https:\/\//i.test(endpoint) || !p256dh || !auth) {
        return json({ ok: false, error: "ข้อมูล Push Subscription ไม่ครบถ้วน" }, 400);
      }

      let memberCode = null;
      if (role === "admin") {
        const isAdmin = await verifyAdmin(request, env);
        if (!isAdmin) return json({ ok: false, error: "Unauthorized" }, 401);
      } else {
        const user = await getAuthUser(request, db);
        if (!user) return json({ ok: false, error: "กรุณาล็อกอินก่อนเปิดรับการแจ้งเตือน" }, 401);
        memberCode = user.member_code || null;
      }

      await db.prepare(
        `INSERT INTO push_subscriptions (role, member_code, endpoint, p256dh, auth, updated_at)
         VALUES (?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(endpoint) DO UPDATE SET
           role = excluded.role,
           member_code = excluded.member_code,
           p256dh = excluded.p256dh,
           auth = excluded.auth,
           updated_at = datetime('now')`
      ).bind(role, memberCode, endpoint, p256dh, auth).run();

      return json({ ok: true, role, memberCode });
    }

    if (path === "/push/unsubscribe" && method === "POST") {
      const body = await request.json();
      const endpoint = String(body.endpoint || "").trim();
      if (!endpoint) return json({ ok: false, error: "Missing endpoint" }, 400);

      const isAdmin = await verifyAdmin(request, env);
      if (isAdmin) {
        await db.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?").bind(endpoint).run();
        return json({ ok: true });
      }
      const user = await getAuthUser(request, db);
      if (!user) return json({ ok: false, error: "Unauthorized" }, 401);
      await db.prepare("DELETE FROM push_subscriptions WHERE endpoint = ? AND member_code = ?")
        .bind(endpoint, user.member_code || "").run();
      return json({ ok: true });
    }

    if (path === "/auth/google" && method === "GET") {
      if (!env.GOOGLE_CLIENT_ID) return json({ ok: false, error: "GOOGLE_CLIENT_ID not configured" }, 500);
      const state = randomHex(12);
      const ref = url.searchParams.get("ref") || "";
      const redirectUri = baseUrl + "/api/auth/google/callback";
      const gUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
      gUrl.searchParams.set("client_id", env.GOOGLE_CLIENT_ID);
      gUrl.searchParams.set("redirect_uri", redirectUri);
      gUrl.searchParams.set("response_type", "code");
      gUrl.searchParams.set("scope", "openid email profile");
      gUrl.searchParams.set("state", ref ? state + ":" + ref : state);
      gUrl.searchParams.set("prompt", "select_account");
      return Response.redirect(gUrl.toString(), 302);
    }

    if (path === "/auth/google/callback" && method === "GET") {
      const code = url.searchParams.get("code");
      const rawState = url.searchParams.get("state") || "";
      const refCode = rawState.includes(":") ? rawState.split(":")[1] : "";
      if (!code) return Response.redirect(baseUrl + "/?auth_error=missing_code", 302);

      const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          code,
          client_id: env.GOOGLE_CLIENT_ID,
          client_secret: env.GOOGLE_CLIENT_SECRET,
          redirect_uri: baseUrl + "/api/auth/google/callback",
          grant_type: "authorization_code"
        })
      });
      const tokenData = await tokenRes.json();
      if (!tokenData.access_token) return Response.redirect(baseUrl + "/?auth_error=token_exchange_failed", 302);

      const profileRes = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
        headers: { Authorization: "Bearer " + tokenData.access_token }
      });
      const profile = await profileRes.json();
      if (!profile.sub) return Response.redirect(baseUrl + "/?auth_error=profile_failed", 302);

      let user = await db.prepare("SELECT * FROM users WHERE google_id = ? OR email = ?").bind(profile.sub, profile.email || "").first();
      if (!user) {
        const uid = "u_" + randomHex(8);
        const memberCode = await getNextMemberCode(db);
        const myRef = "IS-" + memberCode + randomHex(2).toUpperCase();
        await db.prepare(
          "INSERT INTO users (id, member_code, name, email, avatar_url, google_id, ref_code, referred_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
        ).bind(uid, memberCode, profile.name || profile.email || memberCode, profile.email || null, profile.picture || null, profile.sub, myRef, refCode || null).run();
        user = await db.prepare("SELECT * FROM users WHERE id = ?").bind(uid).first();
      } else {
        await db.prepare("UPDATE users SET google_id = ?, avatar_url = ?, last_active_at = datetime('now'), status = 'online' WHERE id = ?")
          .bind(profile.sub, profile.picture || user.avatar_url, user.id).run();
      }

      const sessionToken = await createSession(db, user.id, "customer");
      const cookie = `ids_session=${encodeURIComponent(sessionToken)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=604800`;
      return new Response(null, {
        status: 302,
        headers: { Location: baseUrl + "/?login=ok", "Set-Cookie": cookie }
      });
    }

    if (path === "/auth/phone/request-otp" && method === "POST") {
      const body = await request.json();
      const phone = normalizePhone(body.phone);
      if (!/^0\d{9}$/.test(phone)) {
        return json({ ok: false, error: "เบอร์โทรศัพท์ไม่ถูกต้อง" }, 400);
      }

      const recent = await db.prepare(
        "SELECT id, created_at FROM otp_codes WHERE phone = ? AND used = 0 ORDER BY id DESC LIMIT 1"
      ).bind(phone).first();
      if (recent && recent.created_at) {
        const diffSec = (Date.now() - new Date(recent.created_at + "Z").getTime()) / 1000;
        if (diffSec < 60) {
          return json({ ok: false, error: "กรุณารออย่างน้อย 60 วินาทีก่อนขอรหัส OTP ใหม่" }, 429);
        }
      }

      const otp = String(Math.floor(100000 + Math.random() * 900000));
      const codeHash = await sha256(phone + ":" + otp + ":" + (env.SESSION_SECRET || "ids"));
      const exp = new Date(Date.now() + 5 * 60 * 1000).toISOString();
      await db.prepare("INSERT INTO otp_codes (phone, code_hash, expires_at) VALUES (?, ?, ?)")
        .bind(phone, codeHash, exp).run();

      const apiKey = env.SMSKUB_API_KEY || env.SMS_API_KEY;
      if (!apiKey) {
        return json({ ok: true, mode: "standby", message: "ระบบ OTP พร้อมใช้งานแล้ว (รอใส่ SMSKUB_API_KEY ใน Cloudflare)" });
      }

      const endpoint = env.SMSKUB_API_URL || "https://console.sms-kub.com/api/v2/otp/request";
      const projectId = env.SMSKUB_PROJECT_ID || "668cc35202f3a7634f532266";
      const payload = { phone, project: projectId, otp };

      const smsRes = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", key: apiKey },
        body: JSON.stringify(payload)
      });

      const rawText = await smsRes.text();
      let smsData = null;
      try { smsData = JSON.parse(rawText); } catch (_) { smsData = { raw: rawText }; }

      const isFailed = !smsRes.ok ||
        (typeof smsData?.code === "number" && smsData.code >= 400) ||
        smsData?.ok === false ||
        smsData?.success === false ||
        !!smsData?.error;

      if (isFailed) {
        const msg = smsData?.message || smsData?.error || rawText.slice(0, 120) || "ไม่ทราบสาเหตุ";
        return json({ ok: false, error: `HTTP ${smsRes.status}: ${msg}`, detail: smsData }, 502);
      }

      return json({
        ok: true,
        mode: "sms_sent",
        message: "ส่งรหัส OTP ไปยังเบอร์ของคุณแล้ว",
        ref: smsData?.data?.ref_no || smsData?.data?.ref || smsData?.ref_no || null
      });
    }

    if (path === "/auth/phone/verify-otp" && method === "POST") {
      const body = await request.json();
      const phone = normalizePhone(body.phone);
      const otp = String(body.otp || "").trim();
      const displayName = String(body.name || "").trim();
      if (!/^0\d{9}$/.test(phone) || otp.length < 4) return json({ ok: false, error: "ข้อมูลเบอร์โทรหรือ OTP ไม่ครบถ้วน" }, 400);

      const codeHash = await sha256(phone + ":" + otp + ":" + (env.SESSION_SECRET || "ids"));
      const row = await db.prepare(
        "SELECT * FROM otp_codes WHERE phone = ? AND used = 0 ORDER BY id DESC LIMIT 1"
      ).bind(phone).first();
      if (!row || new Date(row.expires_at).getTime() < Date.now() || row.code_hash !== codeHash) {
        return json({ ok: false, error: "รหัส OTP ไม่ถูกต้องหรือหมดอายุ" }, 400);
      }
      await db.prepare("UPDATE otp_codes SET used = 1 WHERE id = ?").bind(row.id).run();

      let user = await db.prepare("SELECT * FROM users WHERE phone = ?").bind(phone).first();
      if (!user) {
        const uid = "u_" + randomHex(8);
        const memberCode = await getNextMemberCode(db);
        const myRef = "IS-" + memberCode + randomHex(2).toUpperCase();
        await db.prepare(
          "INSERT INTO users (id, member_code, name, phone, phone_verified, ref_code) VALUES (?, ?, ?, ?, 1, ?)"
        ).bind(uid, memberCode, displayName || ("สมาชิก " + phone.slice(-4)), phone, myRef).run();
        user = await db.prepare("SELECT * FROM users WHERE id = ?").bind(uid).first();
      } else {
        await db.prepare("UPDATE users SET phone_verified = 1, last_active_at = datetime('now'), status = 'online' WHERE id = ?").bind(user.id).run();
      }

      const sessionToken = await createSession(db, user.id, "customer");
      const cookie = `ids_session=${encodeURIComponent(sessionToken)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=604800`;
      return json({ ok: true, user: { id: user.id, memberCode: user.member_code, name: user.name, phone: user.phone, coins: user.coins, refCode: user.ref_code } }, 200, { "Set-Cookie": cookie });
    }

    if (path === "/auth/logout" && method === "POST") {
      const token = getBearerToken(request, "ids_session");
      if (token) await db.prepare("DELETE FROM sessions WHERE token = ?").bind(token).run();
      return json({ ok: true }, 200, { "Set-Cookie": "ids_session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0" });
    }

    if (path === "/auth/me" && method === "GET") {
      const user = await getAuthUser(request, db);
      if (!user) return json({ ok: false, user: null }, 200);
      const { results: orders } = await db.prepare("SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 50").bind(user.id).all();
      const { results: coupons } = await db.prepare("SELECT * FROM coupons WHERE user_id = ? ORDER BY created_at DESC LIMIT 50").bind(user.id).all();
      const { results: txs } = await db.prepare("SELECT * FROM coin_transactions WHERE user_id = ? ORDER BY id DESC LIMIT 40").bind(user.id).all();
      const { results: spins } = await db.prepare("SELECT * FROM spin_history WHERE user_id = ? ORDER BY id DESC LIMIT 40").bind(user.id).all();
      return json({
        ok: true,
        user: {
          id: user.id, memberCode: user.member_code, name: user.name, email: user.email,
          phone: user.phone, avatarUrl: user.avatar_url, coins: user.coins,
          totalTopup: user.total_topup, totalSpent: user.total_spent, refCode: user.ref_code
        },
        orders: orders || [],
        coupons: coupons || [],
        walletLogs: txs || [],
        spinHistory: spins || []
      });
    }

    if (path === "/orders" && method === "POST") {
      const user = await getAuthUser(request, db);
      if (!user) return json({ ok: false, error: "กรุณาล็อกอินก่อนสั่งซื้อสินค้า" }, 401);
      const body = await request.json();
      const rawItems = Array.isArray(body.items) ? body.items : [];
      if (!rawItems.length) return json({ ok: false, error: "ไม่มีสินค้าในตะกร้า" }, 400);

      const settings = await getSettingsMap(db);
      const discountMinQty = Math.max(0, Number(settings.shipDiscountMinQty) || 0);
      const discountAmount = Math.max(0, Number(settings.shipDiscountAmount) || 0);

      let subtotal = 0;
      let totalQty = 0;
      const verifiedItems = [];
      const summaryParts = [];
      const stockChecks = new Map();

      for (const item of rawItems) {
        const qty = Math.max(1, Math.floor(Number(item.qty) || 1));
        const prodId = String(item.id || item.productId || "").trim();
        const sku = String(item.sku || "").trim();

        let prod = null;
        if (prodId) {
          prod = await db.prepare("SELECT * FROM products WHERE id = ? AND active = 1").bind(prodId).first();
        }
        if (!prod && sku) {
          prod = await db.prepare("SELECT * FROM products WHERE sku = ? AND active = 1").bind(sku).first();
        }
        if (!prod) {
          return json({ ok: false, error: `ไม่พบสินค้า: ${item.name || prodId || sku}` }, 400);
        }

        const minQty = Math.max(1, Number(prod.min_qty || 1));
        if (qty < minQty) {
          return json({ ok: false, error: `${prod.name} ต้องสั่งขั้นต่ำ ${minQty} ชิ้น` }, 400);
        }

        const prevQty = stockChecks.get(prod.id) || 0;
        const neededQty = prevQty + qty;
        if (Number(prod.stock || 0) < neededQty) {
          return json({ ok: false, error: `สต็อกไม่พอสำหรับ ${prod.name} (เหลือ ${prod.stock} ชิ้น)` }, 400);
        }
        stockChecks.set(prod.id, neededQty);

        const unitCoins = Math.max(0, Number(prod.coin_price || prod.sale_price || prod.price || 0));
        subtotal += unitCoins * qty;
        totalQty += qty;

        const variantLabel = String(item.variant || "-").trim();
        verifiedItems.push({
          id: prod.id,
          sku: prod.sku,
          name: prod.name,
          variant: variantLabel,
          qty,
          price: unitCoins
        });
        summaryParts.push(`${prod.name} (${variantLabel}) x${qty}`);
      }

      const discountBundles = (discountMinQty > 0 && discountAmount > 0)
        ? Math.floor(totalQty / discountMinQty)
        : 0;
      const discount = Math.min(subtotal, discountBundles * discountAmount);
      const afterDiscount = Math.max(0, subtotal - discount);
      const shipMode = String(settings.shipMode || "included").toLowerCase();
      const baseShipFee = Math.max(0, Number(settings.shipFee) || 0);
      const freeShipMin = Math.max(0, Number(settings.freeShipMin) || 0);
      const shipFee = shipMode === "separate"
        ? (freeShipMin > 0 && afterDiscount >= freeShipMin ? 0 : baseShipFee)
        : 0;
      const total = Math.max(0, afterDiscount + shipFee);
      const discountNote = discount > 0
        ? `ลดซื้อครบทุก ${discountMinQty} ชิ้น x${discountBundles} (-${discount} คอยน์)`
        : "";

      const deduct = await db.prepare(
        "UPDATE users SET coins = coins - ?, total_spent = total_spent + ?, last_active_at = datetime('now') WHERE id = ? AND coins >= ?"
      ).bind(total, total, user.id, total).run();
      if (!deduct?.meta?.changes) {
        return json({ ok: false, error: "ยอดคอยน์ไม่เพียงพอ กรุณาเติมคอยน์ก่อนสั่งซื้อ" }, 400);
      }

      const updatedUser = await db.prepare("SELECT coins FROM users WHERE id = ?").bind(user.id).first();
      const newCoins = Number(updatedUser?.coins ?? 0);
      const custName = String(body.customerName || body.shippingName || user.name || "").trim();
      const custPhone = String(body.phone || body.shippingPhone || user.phone || "").trim();
      const custAddr = String(body.address || body.shippingAddress || "").trim();
      const orderId = "IDS-" + new Date().toISOString().slice(0, 10).replace(/-/g, "") + "-" + randomHex(2).toUpperCase();

      const stmts = [
        db.prepare(
          "INSERT INTO orders (id, user_id, member_code, customer_name, phone, address, items_json, items_summary, subtotal, ship_fee, discount, total, paid_by, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING')"
        ).bind(
          orderId, user.id, user.member_code, custName, custPhone, custAddr,
          JSON.stringify(verifiedItems), summaryParts.join(", "),
          subtotal, shipFee, discount, total,
          discount > 0 ? `ชำระด้วยคอยน์ ${total} (${discountNote})` : `ชำระด้วยคอยน์ ${total}`
        ),
        db.prepare("INSERT INTO coin_transactions (user_id, type, amount, balance_after, note, ref) VALUES (?, 'SPEND', ?, ?, ?, ?)")
          .bind(user.id, -total, newCoins, `สั่งซื้อออเดอร์ ${orderId}`, orderId)
      ];

      for (const [prodId, needQty] of stockChecks.entries()) {
        stmts.push(
          db.prepare("UPDATE products SET stock = MAX(0, stock - ?), updated_at = datetime('now') WHERE id = ?").bind(needQty, prodId)
        );
      }

      await db.batch(stmts);

      runBg(context, notifyRolePush(db, env, "admin", {
        title: `ออเดอร์ใหม่ ${orderId}`,
        body: `${custName} • ${total.toLocaleString()} คอยน์ (${totalQty} ชิ้น)`,
        url: "/admin.html",
        tag: `admin-order-${orderId}`
      }));

      await sendDiscordWebhook(env.DISCORD_WEBHOOK_ORDER || env.DISCORD_WEBHOOK_URL, {
        title: `ออเดอร์ใหม่ (รอตรวจสอบ): ${orderId}`,
        color: 0x7c5cbf,
        fields: [
          { name: "ลูกค้า", value: `${custName} (${user.member_code || "-"})`, inline: true },
          { name: "เบอร์โทร", value: custPhone || "-", inline: true },
          { name: "ยอดสุทธิ", value: `${total.toLocaleString()} คอยน์${discount > 0 ? ` (${discountNote})` : ""}`, inline: true },
          { name: "รายการสินค้า", value: summaryParts.join("\n"), inline: false },
          { name: "ที่อยู่จัดส่ง", value: custAddr || "-", inline: false }
        ],
        timestamp: new Date().toISOString()
      });

      return json({
        ok: true,
        orderId,
        coins: newCoins,
        totalQty,
        subtotal,
        shipFee,
        discountMinQty,
        discountAmount,
        discountBundles,
        discount,
        total
      });
    }

    if (path === "/wallet/topup" && method === "POST") {
      const user = await getAuthUser(request, db);
      if (!user) return json({ ok: false, error: "กรุณาล็อกอินก่อนแจ้งเติมคอยน์" }, 401);

      let body = null;
      try { body = await request.json(); } catch (_) { body = null; }
      if (!body || typeof body !== "object") {
        return json({ ok: false, error: "รูปแบบข้อมูลไม่ถูกต้อง" }, 400);
      }

      const payMethod = String(body.method || "qr").trim().toLowerCase();
      const expectedAmount = Number(body.amount || 0);
      if (!Number.isFinite(expectedAmount) || expectedAmount < 1) {
        return json({ ok: false, error: "จำนวนคอยน์ที่เติมไม่ถูกต้อง" }, 400);
      }

      if (payMethod === "qr" || payMethod === "bank") {
        const decoded = decodeBase64ToBlob(body.slipBase64, body.slipMime);
        if (!decoded) {
          return json({ ok: false, error: "กรุณาอัปโหลดรูปสลิปที่ถูกต้องก่อนยืนยัน" }, 400);
        }
        if (decoded.size > 5 * 1024 * 1024) {
          return json({ ok: false, error: "ไฟล์สลิปมีขนาดใหญ่เกินไป กรุณาแคปหน้าจอสลิปแล้วลองใหม่" }, 413);
        }
        return await handleSlip2GoTopup({
          db, env, context, user,
          fileObj: decoded.blob,
          fileName: decoded.fileName,
          expectedAmount,
          payMethod
        });
      }

      if (payMethod === "truemoney") {
        return json({ ok: false, error: "ช่องทางซองอั่งเปา TrueMoney ยังไม่เปิดตรวจสอบอัตโนมัติในระบบหลังบ้าน กรุณาใช้ QR Code หรือโอนเข้าบัญชีธนาคาร" }, 400);
      }
      if (payMethod === "paypal") {
        return json({ ok: false, error: "ช่องทาง PayPal ยังไม่เปิดตรวจสอบอัตโนมัติในระบบหลังบ้าน กรุณาใช้ QR Code หรือโอนเข้าบัญชีธนาคาร" }, 400);
      }
      return json({ ok: false, error: "ไม่รองรับช่องทางชำระเงินนี้" }, 400);
    }

    if (path === "/topup/verify-slip" && method === "POST") {
      const user = await getAuthUser(request, db);
      if (!user) return json({ ok: false, error: "กรุณาล็อกอินก่อนแจ้งเติมคอยน์" }, 401);

      const formData = await request.formData();
      const file = formData.get("file");
      const expectedAmount = Number(formData.get("amount") || 0);
      if (!file) return json({ ok: false, error: "กรุณาแนบไฟล์รูปสลิป" }, 400);

      return await handleSlip2GoTopup({
        db, env, context, user,
        fileObj: file,
        fileName: typeof file.name === "string" ? file.name : "slip.jpg",
        expectedAmount,
        payMethod: "qr"
      });
    }

    if (path === "/wheel/spin" && method === "POST") {
      const user = await getAuthUser(request, db);
      if (!user) return json({ ok: false, error: "กรุณาล็อกอินก่อนหมุนวงล้อ" }, 401);

      const lastSpin = await db.prepare(
        "SELECT created_at FROM spin_history WHERE user_id = ? ORDER BY id DESC LIMIT 1"
      ).bind(user.id).first();

      if (lastSpin && lastSpin.created_at) {
        const lastMs = new Date(lastSpin.created_at.replace(" ", "T") + "Z").getTime();
        const nextAllowedMs = lastMs + WHEEL_COOLDOWN_MS;
        if (Number.isFinite(lastMs) && Date.now() < nextAllowedMs) {
          const remainHours = Math.max(1, Math.ceil((nextAllowedMs - Date.now()) / (3600 * 1000)));
          const remainDays = Math.floor(remainHours / 24);
          const text = remainDays > 0 ? `${remainDays} วัน ${remainHours % 24} ชั่วโมง` : `${remainHours} ชั่วโมง`;
          return json({
            ok: false,
            error: `คุณใช้สิทธิ์หมุนวงล้อรายสัปดาห์ไปแล้ว กรุณารออีก ${text}`,
            nextSpinAt: new Date(nextAllowedMs).toISOString()
          }, 429);
        }
      }

      const { prize, index } = pickWeightedPrize();
      let newCoins = user.coins;
      let couponCode = null;
      const stmts = [
        db.prepare("INSERT INTO spin_history (user_id, prize_id, prize_label, prize_type, prize_value) VALUES (?, ?, ?, ?, ?)")
          .bind(user.id, prize.id, prize.label, prize.type, prize.value)
      ];
      if (prize.type === "coin") {
        newCoins += prize.value;
        stmts.push(
          db.prepare("UPDATE users SET coins = coins + ?, last_active_at = datetime('now') WHERE id = ?").bind(prize.value, user.id),
          db.prepare("INSERT INTO coin_transactions (user_id, type, amount, balance_after, note, ref) VALUES (?, 'WHEEL', ?, ?, ?, ?)")
            .bind(user.id, prize.value, newCoins, `รางวัลวงล้อรายสัปดาห์: ${prize.label}`, "WHEEL-" + randomHex(3).toUpperCase())
        );
      } else {
        couponCode = "SANTA-" + randomHex(3).toUpperCase();
        stmts.push(
          db.prepare("INSERT INTO coupons (id, user_id, code, title, reward_type, reward_value, is_jackpot) VALUES (?, ?, ?, ?, ?, ?, ?)")
            .bind("cp_" + randomHex(6), user.id, couponCode, prize.label, prize.type, prize.value, prize.isJackpot ? 1 : 0)
        );
      }
      await db.batch(stmts);
      return json({
        ok: true,
        prize,
        index,
        coins: newCoins,
        couponCode,
        nextSpinAt: new Date(Date.now() + WHEEL_COOLDOWN_MS).toISOString()
      });
    }

    if (path === "/admin/login" && method === "POST") {
      const body = await request.json();
      if (!env.ADMIN_PASSWORD || body.password !== env.ADMIN_PASSWORD) {
        return json({ ok: false, error: "รหัสผ่านแอดมินไม่ถูกต้อง" }, 401);
      }
      const token = await sha256("admin:" + env.ADMIN_PASSWORD + ":" + (env.SESSION_SECRET || "ids"));
      const cookie = `ids_admin_token=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=86400`;
      return json({ ok: true, token }, 200, { "Set-Cookie": cookie });
    }

    if (path === "/admin/logout" && method === "POST") {
      return json({ ok: true }, 200, { "Set-Cookie": "ids_admin_token=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0" });
    }

    if (path.startsWith("/admin/")) {
      const isAdmin = await verifyAdmin(request, env);
      if (!isAdmin) return json({ ok: false, error: "Unauthorized" }, 401);

      if (path === "/admin/push/status" && method === "GET") {
        const adminRow = await db.prepare("SELECT COUNT(*) AS cnt FROM push_subscriptions WHERE role = 'admin'").first();
        const custRow = await db.prepare("SELECT COUNT(*) AS cnt FROM push_subscriptions WHERE role = 'customer'").first();
        return json({
          ok: true,
          configured: Boolean(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY),
          hasSubject: Boolean(env.VAPID_SUBJECT),
          adminDevices: Number(adminRow?.cnt || 0),
          customerDevices: Number(custRow?.cnt || 0)
        });
      }

      if (path === "/admin/push/test" && method === "POST") {
        const b = await request.json().catch(() => ({}));
        const targetRole = b.role === "customer" ? "customer" : "admin";
        const memberCode = targetRole === "customer" ? (String(b.memberCode || "").trim() || null) : null;
        const result = await notifyRolePush(db, env, targetRole, {
          title: b.title || "ทดสอบแจ้งเตือน Idont Smoke",
          body: b.body || "ระบบ Web Push ทำงานปกติแล้ว",
          url: targetRole === "admin" ? "/admin.html" : "/",
          tag: "ids-push-test"
        }, memberCode);
        return json(result, result.skipped ? 400 : 200);
      }

      if (path === "/admin/products" && method === "GET") {
        const { results } = await db.prepare("SELECT * FROM products ORDER BY sort_order ASC, id ASC").all();
        const mapped = (results || []).map(p => ({
          ...p,
          minQty: Number(p.min_qty || 1),
          shipFee: Number(p.ship_fee || 0),
          type: p.type || ""
        }));
        return json({ ok: true, products: mapped });
      }

      if (path === "/admin/products" && (method === "POST" || method === "PATCH")) {
        const b = await request.json();
        const id = b.id || ("p_" + randomHex(5));
        const minQty = Math.max(1, Math.floor(Number(b.minQty ?? b.min_qty ?? 1) || 1));
        const shipFee = Math.max(0, Math.floor(Number(b.shipFee ?? b.ship_fee ?? 0) || 0));
        await db.prepare(
          `INSERT INTO products (id, sku, name, type, model_code, sub_tag, category, price, sale_price, coin_price, stock, min_qty, ship_fee, cover_image, description, active, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
           ON CONFLICT(id) DO UPDATE SET
             sku=excluded.sku, name=excluded.name, type=excluded.type, category=excluded.category,
             price=excluded.price, sale_price=excluded.sale_price, coin_price=excluded.coin_price,
             stock=excluded.stock, min_qty=excluded.min_qty, ship_fee=excluded.ship_fee,
             cover_image=excluded.cover_image, description=excluded.description,
             active=excluded.active, updated_at=datetime('now')`
        ).bind(
          id, b.sku, b.name, String(b.type || ""),
          b.modelCode || String(b.name || "").toUpperCase(),
          b.subTag || b.cat, b.cat || "other",
          Number(b.price) || 0, Number(b.salePrice) || 0, Number(b.coinPrice) || 0,
          Number(b.stock) || 0, minQty, shipFee,
          b.img || "", b.desc || "", b.active ? 1 : 0
        ).run();
        return json({ ok: true, id });
      }

      if (path === "/admin/products" && method === "DELETE") {
        const id = url.searchParams.get("id");
        if (!id) return json({ ok: false, error: "Missing id" }, 400);
        await db.prepare("DELETE FROM products WHERE id = ?").bind(id).run();
        return json({ ok: true });
      }

      if (path === "/admin/orders" && method === "GET") {
        const { results } = await db.prepare("SELECT * FROM orders ORDER BY created_at DESC LIMIT 200").all();
        return json({ ok: true, orders: results || [] });
      }

      if (path === "/admin/orders" && method === "PATCH") {
        const b = await request.json();
        const existingOrder = await db.prepare("SELECT * FROM orders WHERE id = ?").bind(b.id).first();
        if (!existingOrder) return json({ ok: false, error: "ไม่พบออเดอร์" }, 404);

        const nextStatus = b.status ? String(b.status).toUpperCase() : existingOrder.status;
        const prevStatus = String(existingOrder.status || "").toUpperCase();
        let refundedCoins = 0;

        if (nextStatus === "CANCELLED" && prevStatus !== "CANCELLED") {
          const cancelLock = await db.prepare(
            "UPDATE orders SET status = 'CANCELLED', courier = COALESCE(?, courier), tracking = COALESCE(?, tracking), updated_at = datetime('now') WHERE id = ? AND status != 'CANCELLED'"
          ).bind(b.courier || null, b.tracking ?? null, b.id).run();

          if (!cancelLock?.meta?.changes) {
            return json({ ok: true, status: "CANCELLED", refundedCoins: 0 });
          }

          const stmts = [];
          const user = await db.prepare("SELECT * FROM users WHERE id = ?").bind(existingOrder.user_id).first();
          const refundAmt = Math.max(0, Math.floor(Number(existingOrder.total) || 0));
          if (user && refundAmt > 0) {
            const newCoins = Number(user.coins || 0) + refundAmt;
            refundedCoins = refundAmt;
            stmts.push(
              db.prepare("UPDATE users SET coins = coins + ?, total_spent = MAX(0, total_spent - ?), last_active_at = datetime('now') WHERE id = ?")
                .bind(refundAmt, refundAmt, user.id),
              db.prepare("INSERT INTO coin_transactions (user_id, type, amount, balance_after, note, ref) VALUES (?, 'REFUND', ?, ?, ?, ?)")
                .bind(user.id, refundAmt, newCoins, `คืนคอยน์จากการยกเลิกออเดอร์ ${existingOrder.id}`, existingOrder.id)
            );
          }

          try {
            const items = JSON.parse(existingOrder.items_json || "[]");
            if (Array.isArray(items)) {
              for (const it of items) {
                const qty = Math.max(1, Math.floor(Number(it.qty) || 1));
                if (it.id) {
                  stmts.push(db.prepare("UPDATE products SET stock = stock + ?, updated_at = datetime('now') WHERE id = ?").bind(qty, it.id));
                } else if (it.sku) {
                  stmts.push(db.prepare("UPDATE products SET stock = stock + ?, updated_at = datetime('now') WHERE sku = ?").bind(qty, it.sku));
                }
              }
            }
          } catch (_) {}

          if (stmts.length) await db.batch(stmts);
        } else {
          await db.prepare(
            "UPDATE orders SET status = COALESCE(?, status), courier = COALESCE(?, courier), tracking = COALESCE(?, tracking), updated_at = datetime('now') WHERE id = ?"
          ).bind(nextStatus || null, b.courier || null, b.tracking ?? null, b.id).run();
        }

        if (existingOrder.member_code) {
          const effCourier = b.courier || existingOrder.courier || "";
          const effTracking = b.tracking ?? existingOrder.tracking ?? "";
          let bodyText = `ออเดอร์ ${b.id} • ${ORDER_STATUS_TH[nextStatus] || nextStatus}`;
          if (effTracking) bodyText += ` (${effCourier || "ขนส่ง"}: ${effTracking})`;
          if (refundedCoins > 0) bodyText += ` คืน +${refundedCoins.toLocaleString()} คอยน์`;
          runBg(context, notifyRolePush(db, env, "customer", {
            title: "อัปเดตสถานะออเดอร์",
            body: bodyText,
            url: "/",
            tag: `order-${b.id}`
          }, existingOrder.member_code));
        }

        await sendDiscordWebhook(env.DISCORD_WEBHOOK_SHIP || env.DISCORD_WEBHOOK_URL, {
          title: `อัปเดตสถานะออเดอร์: ${b.id}`,
          color: nextStatus === "CANCELLED" ? 0xef4444 : (nextStatus === "SHIPPED" || nextStatus === "COMPLETED") ? 0x059669 : 0xf59e0b,
          fields: [
            { name: "สถานะใหม่", value: nextStatus || "-", inline: true },
            { name: "ขนส่ง", value: b.courier || existingOrder.courier || "-", inline: true },
            { name: "เลขพัสดุ", value: b.tracking || existingOrder.tracking || "-", inline: false },
            ...(refundedCoins > 0 ? [{ name: "คืนคอยน์+สต็อก", value: `+${refundedCoins.toLocaleString()} คอยน์`, inline: true }] : [])
          ],
          timestamp: new Date().toISOString()
        });

        return json({ ok: true, status: nextStatus, refundedCoins });
      }

      if (path === "/admin/members" && method === "GET") {
        const { results: members } = await db.prepare("SELECT id, member_code, name, email, phone, coins, total_topup, total_spent, status, joined_at, last_active_at FROM users ORDER BY coins DESC LIMIT 300").all();
        const { results: txs } = await db.prepare("SELECT * FROM coin_transactions ORDER BY id DESC LIMIT 500").all();
        return json({ ok: true, members: members || [], transactions: txs || [] });
      }

      if (path === "/admin/wallet-logs" && method === "GET") {
        const { results } = await db.prepare(
          "SELECT ct.*, u.member_code, u.name AS member_name FROM coin_transactions ct LEFT JOIN users u ON u.id = ct.user_id ORDER BY ct.id DESC LIMIT 300"
        ).all();
        return json({ ok: true, logs: results || [] });
      }

      if (path === "/admin/coins" && method === "POST") {
        const b = await request.json();
        const delta = Math.trunc(Number(b.delta) || 0);
        if (!delta) return json({ ok: false, error: "จำนวนคอยน์ต้องไม่เป็น 0" }, 400);
        const user = await db.prepare("SELECT * FROM users WHERE id = ? OR member_code = ?").bind(b.memberId, b.memberId).first();
        if (!user) return json({ ok: false, error: "ไม่พบสมาชิก" }, 404);
        const newCoins = user.coins + delta;
        if (newCoins < 0) return json({ ok: false, error: "ยอดคอยน์คงเหลือไม่พอ" }, 400);
        await db.batch([
          db.prepare("UPDATE users SET coins = ?, total_topup = total_topup + ?, total_spent = total_spent + ?, last_active_at = datetime('now') WHERE id = ?")
            .bind(newCoins, delta > 0 ? delta : 0, delta < 0 ? Math.abs(delta) : 0, user.id),
          db.prepare("INSERT INTO coin_transactions (user_id, type, amount, balance_after, note, ref) VALUES (?, ?, ?, ?, ?, ?)")
            .bind(user.id, delta > 0 ? "ADMIN_ADD" : "ADMIN_DEDUCT", delta, newCoins, b.note || "ปรับยอดคอยน์โดยแอดมิน", "ADM-" + randomHex(2).toUpperCase())
        ]);
        return json({ ok: true, coins: newCoins });
      }

      if (path === "/admin/settings" && method === "POST") {
        const b = await request.json();
        const nonNegativeKeys = new Set([
          "shipFee",
          "freeShipMin",
          "wholesaleMinQty",
          "shipDiscountMinQty",
          "shipDiscountAmount"
        ]);
        const stmts = Object.entries(b || {}).map(([k, v]) => {
          const cleanKey = String(k || "").trim();
          if (!cleanKey) return null;
          let storeVal = v === null || v === undefined ? "" : String(v);
          if (nonNegativeKeys.has(cleanKey)) {
            const n = Math.max(0, Math.floor(Number(v) || 0));
            storeVal = String(cleanKey === "wholesaleMinQty" ? Math.max(1, n) : n);
          }
          return db.prepare(
            "INSERT INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=datetime('now')"
          ).bind(cleanKey, storeVal);
        }).filter(Boolean);
        if (stmts.length) await db.batch(stmts);
        return json({ ok: true });
      }
    }

    return json({ ok: false, error: "Not found", path }, 404);
  } catch (err) {
    return json({ ok: false, error: err.message || "Internal server error" }, 500);
  }
}
