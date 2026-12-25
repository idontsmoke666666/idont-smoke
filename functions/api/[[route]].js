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

async function getSettingsMap(db) {
  const { results } = await db.prepare("SELECT key, value FROM settings").all();
  const map = {};
  (results || []).forEach(r => {
    if (r.value === "true") map[r.key] = true;
    else if (r.value === "false") map[r.key] = false;
    else if (r.key === "shipFee" || r.key === "freeShipMin") map[r.key] = Number(r.value) || 0;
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
        id: p.id, sku: p.sku, name: p.name, modelCode: p.model_code, subTag: p.sub_tag,
        category: p.category, price: p.sale_price || p.price, normalPrice: p.price, coinPrice: p.coin_price,
        stock: p.stock, shape: p.shape, coverImage: p.cover_image || "", desc: p.description || "",
        variants: byProd[p.id] || []
      }));
      return json({ ok: true, settings, products });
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
      const payload = {
        to: phone,
        project_id: projectId,
        otp: otp
      };

      const smsRes = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "key": apiKey,
          "Authorization": apiKey,
          "X-API-Key": apiKey
        },
        body: JSON.stringify(payload)
      });

      const rawText = await smsRes.text();
      let smsData = null;
      try {
        smsData = JSON.parse(rawText);
      } catch (_) {
        smsData = { raw: rawText };
      }

      const isFailed = !smsRes.ok ||
        (typeof smsData?.code === "number" && smsData.code >= 400) ||
        smsData?.ok === false ||
        smsData?.success === false ||
        !!smsData?.error;

      if (isFailed) {
        const msg = smsData?.message || smsData?.error || rawText.slice(0, 120) || "ไม่ทราบสาเหตุ";
        return json({
          ok: false,
          error: `HTTP ${smsRes.status}: ${msg}`,
          detail: smsData
        }, 502);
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
      const items = Array.isArray(body.items) ? body.items : [];
      if (!items.length) return json({ ok: false, error: "ไม่มีสินค้าในตะกร้า" }, 400);

      let total = 0;
      const summaryParts = [];
      for (const item of items) {
        const qty = Math.max(1, Math.floor(Number(item.qty) || 1));
        const price = Math.max(0, Number(item.price) || 0);
        total += qty * price;
        summaryParts.push(`${item.name} (${item.variant || "-"}) x${qty}`);
      }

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

      await db.batch([
        db.prepare("INSERT INTO orders (id, user_id, member_code, customer_name, phone, address, items_json, items_summary, total, paid_by, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING')")
          .bind(orderId, user.id, user.member_code, custName, custPhone, custAddr, JSON.stringify(items), summaryParts.join(", "), total, `ใช้คอยน์ชำระ (${total} คอยน์)`),
        db.prepare("INSERT INTO coin_transactions (user_id, type, amount, balance_after, note, ref) VALUES (?, 'SPEND', ?, ?, ?, ?)")
          .bind(user.id, -total, newCoins, `สั่งซื้อออเดอร์ ${orderId}`, orderId)
      ]);

      await sendDiscordWebhook(env.DISCORD_WEBHOOK_ORDER || env.DISCORD_WEBHOOK_URL, {
        title: `ออเดอร์ใหม่ (รอตรวจสอบ): ${orderId}`,
        color: 0x7c5cbf,
        fields: [
          { name: "ลูกค้า", value: `${custName} (${user.member_code || "-"})`, inline: true },
          { name: "เบอร์โทร", value: custPhone || "-", inline: true },
          { name: "ยอดรวม", value: `${total.toLocaleString()} คอยน์`, inline: true },
          { name: "รายการสินค้า", value: summaryParts.join("\n"), inline: false },
          { name: "ที่อยู่จัดส่ง", value: custAddr || "-", inline: false }
        ],
        timestamp: new Date().toISOString()
      });

      return json({ ok: true, orderId, coins: newCoins, total });
    }

    if (path === "/topup/verify-slip" && method === "POST") {
      const user = await getAuthUser(request, db);
      if (!user) return json({ ok: false, error: "กรุณาล็อกอินก่อนแจ้งเติมเงิน" }, 401);
      if (!env.SLIP2GO_SECRET_KEY) return json({ ok: false, error: "SLIP2GO_SECRET_KEY not configured" }, 500);

      const formData = await request.formData();
      const file = formData.get("file");
      const expectedAmount = Number(formData.get("amount") || 0);
      if (!file) return json({ ok: false, error: "กรุณาแนบไฟล์รูปสลิป" }, 400);

      const apiUrl = env.SLIP2GO_API_URL || "https://connect.slip2go.com/api/verify-slip/qr-image/info";
      const s2gForm = new FormData();
      s2gForm.append("file", file);

      const s2gRes = await fetch(apiUrl, {
        method: "POST",
        headers: { Authorization: "Bearer " + env.SLIP2GO_SECRET_KEY },
        body: s2gForm
      });
      const s2gText = await s2gRes.text();
      let s2gData = null;
      try { s2gData = JSON.parse(s2gText); } catch (_) { s2gData = null; }
      if (!s2gRes.ok || !s2gData || s2gData.code === "400" || !s2gData.data) {
        return json({ ok: false, error: s2gData?.message || "ไม่สามารถตรวจสอบสลิปได้", raw: s2gData || s2gText }, 400);
      }

      const info = s2gData.data;
      const transRef = String(info.transRef || info.referenceId || "");
      const paidAmount = Number(info.amount || 0);
      if (!transRef || paidAmount <= 0) return json({ ok: false, error: "ข้อมูลสลิปไม่สมบูรณ์" }, 400);

      if (expectedAmount > 0 && Math.abs(paidAmount - expectedAmount) > 0.01) {
        return json({ ok: false, error: `ยอดโอนในสลิป (${paidAmount} ฿) ไม่ตรงกับที่ระบุ (${expectedAmount} ฿)` }, 400);
      }

      const dup = await db.prepare("SELECT id FROM slip_logs WHERE trans_ref = ?").bind(transRef).first();
      if (dup) return json({ ok: false, error: "สลิปนี้ถูกใช้งานไปแล้ว" }, 409);

      const credits = Math.floor(paidAmount);
      const newCoins = user.coins + credits;
      await db.batch([
        db.prepare("INSERT INTO slip_logs (user_id, trans_ref, amount, method, sender_name, receiver_name) VALUES (?, ?, ?, 'slip2go', ?, ?)")
          .bind(user.id, transRef, paidAmount, info.sender?.account?.name?.th || "", info.receiver?.account?.name?.th || ""),
        db.prepare("UPDATE users SET coins = coins + ?, total_topup = total_topup + ?, last_active_at = datetime('now') WHERE id = ?")
          .bind(credits, credits, user.id),
        db.prepare("INSERT INTO coin_transactions (user_id, type, amount, balance_after, note, ref) VALUES (?, 'TOPUP', ?, ?, ?, ?)")
          .bind(user.id, credits, newCoins, `เติมคอยน์ผ่าน Slip2Go (+${credits})`, transRef)
      ]);

      await sendDiscordWebhook(env.DISCORD_WEBHOOK_SLIP || env.DISCORD_WEBHOOK_URL, {
        title: "แจ้งเตือนเติมเงินสำเร็จ (Slip2Go)",
        color: 0x10b981,
        fields: [
          { name: "สมาชิก", value: `${user.name} (${user.member_code || "-"})`, inline: true },
          { name: "ยอดเงิน", value: `${paidAmount.toLocaleString()} บาท (+${credits} คอยน์)`, inline: true },
          { name: "ผู้โอน", value: info.sender?.account?.name?.th || "-", inline: true },
          { name: "ผู้รับ", value: info.receiver?.account?.name?.th || "-", inline: true },
          { name: "ยอดคอยน์คงเหลือ", value: `${newCoins.toLocaleString()} คอยน์`, inline: true },
          { name: "เลขอ้างอิง (TransRef)", value: transRef, inline: false }
        ],
        timestamp: new Date().toISOString()
      });

      return json({ ok: true, addedCoins: credits, coins: newCoins, transRef });
    }

    if (path === "/wheel/spin" && method === "POST") {
      const user = await getAuthUser(request, db);
      if (!user) return json({ ok: false, error: "กรุณาล็อกอินก่อนหมุนวงล้อ" }, 401);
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
            .bind(user.id, prize.value, newCoins, `รางวัลวงล้อซานต้า: ${prize.label}`, "WHEEL-" + randomHex(3).toUpperCase())
        );
      } else {
        couponCode = "SANTA-" + randomHex(3).toUpperCase();
        stmts.push(
          db.prepare("INSERT INTO coupons (id, user_id, code, title, reward_type, reward_value, is_jackpot) VALUES (?, ?, ?, ?, ?, ?, ?)")
            .bind("cp_" + randomHex(6), user.id, couponCode, prize.label, prize.type, prize.value, prize.isJackpot ? 1 : 0)
        );
      }
      await db.batch(stmts);
      return json({ ok: true, prize, index, coins: newCoins, couponCode });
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

    if (path.startsWith("/admin/")) {
      const isAdmin = await verifyAdmin(request, env);
      if (!isAdmin) return json({ ok: false, error: "Unauthorized" }, 401);

      if (path === "/admin/products" && method === "GET") {
        const { results } = await db.prepare("SELECT * FROM products ORDER BY sort_order ASC, id ASC").all();
        return json({ ok: true, products: results || [] });
      }

      if (path === "/admin/products" && method === "POST") {
        const b = await request.json();
        const id = b.id || ("p_" + randomHex(5));
        await db.prepare(
          `INSERT INTO products (id, sku, name, model_code, sub_tag, category, price, sale_price, coin_price, stock, cover_image, description, active, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
           ON CONFLICT(id) DO UPDATE SET sku=excluded.sku, name=excluded.name, category=excluded.category,
           price=excluded.price, sale_price=excluded.sale_price, coin_price=excluded.coin_price,
           stock=excluded.stock, cover_image=excluded.cover_image, description=excluded.description,
           active=excluded.active, updated_at=datetime('now')`
        ).bind(id, b.sku, b.name, b.modelCode || b.name.toUpperCase(), b.subTag || b.cat, b.cat || "other",
          Number(b.price) || 0, Number(b.salePrice) || 0, Number(b.coinPrice) || 0, Number(b.stock) || 0,
          b.img || "", b.desc || "", b.active ? 1 : 0).run();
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

        const stmts = [
          db.prepare("UPDATE orders SET status = COALESCE(?, status), courier = COALESCE(?, courier), tracking = COALESCE(?, tracking), updated_at = datetime('now') WHERE id = ?")
            .bind(nextStatus || null, b.courier || null, b.tracking ?? null, b.id)
        ];

        if (nextStatus === "CANCELLED" && prevStatus !== "CANCELLED") {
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
        }

        await db.batch(stmts);

        await sendDiscordWebhook(env.DISCORD_WEBHOOK_SHIP || env.DISCORD_WEBHOOK_URL, {
          title: `อัปเดตสถานะออเดอร์: ${b.id}`,
          color: nextStatus === "CANCELLED" ? 0xef4444 : (nextStatus === "SHIPPED" || nextStatus === "COMPLETED") ? 0x059669 : 0xf59e0b,
          fields: [
            { name: "สถานะใหม่", value: nextStatus || "-", inline: true },
            { name: "ขนส่ง", value: b.courier || existingOrder.courier || "-", inline: true },
            { name: "เลขพัสดุ", value: b.tracking || existingOrder.tracking || "-", inline: false },
            ...(refundedCoins > 0 ? [{ name: "คืนคอยน์อัตโนมัติ", value: `+${refundedCoins.toLocaleString()} คอยน์`, inline: true }] : [])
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
        const stmts = Object.entries(b).map(([k, v]) =>
          db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=datetime('now')")
            .bind(k, String(v))
        );
        if (stmts.length) await db.batch(stmts);
        return json({ ok: true });
      }
    }

    return json({ ok: false, error: "Not found", path }, 404);
  } catch (err) {
    return json({ ok: false, error: err.message || "Internal server error" }, 500);
  }
}
