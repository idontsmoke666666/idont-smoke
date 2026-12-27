// functions/api/subscribe.js
// บันทึก Web Push Subscription พร้อมตรวจสิทธิ์ Admin ก่อนอนุญาตให้รับแจ้งเตือนหลังบ้าน

function parseCookies(req) {
  const out = {};
  const raw = req.headers.get("Cookie") || "";
  raw.split(";").forEach(pair => {
    const idx = pair.indexOf("=");
    if (idx > -1) out[pair.slice(0, idx).trim()] = decodeURIComponent(pair.slice(idx + 1).trim());
  });
  return out;
}

function getToken(req, cookieName) {
  const auth = req.headers.get("Authorization") || "";
  if (auth.startsWith("Bearer ")) return auth.slice(7).trim();
  const cookies = parseCookies(req);
  return cookies[cookieName] || req.headers.get("X-Admin-Token") || "";
}

async function sha256(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
}

async function isValidAdmin(request, env) {
  const token = getToken(request, "ids_admin_token");
  if (!token) return false;
  if (env.ADMIN_PASSWORD) {
    const expected = await sha256("admin:" + env.ADMIN_PASSWORD + ":" + (env.SESSION_SECRET || "ids"));
    if (token === expected) return true;
  }
  const s = await env.DB.prepare(
    "SELECT token, expires_at FROM sessions WHERE token = ? AND role = 'admin'"
  ).bind(token).first();
  if (!s) return false;
  return new Date(s.expires_at).getTime() >= Date.now();
}

async function getCustomerMemberCode(request, env) {
  const token = getToken(request, "ids_session");
  if (!token) return null;
  const row = await env.DB.prepare(
    "SELECT u.member_code, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?"
  ).bind(token).first();
  if (!row || new Date(row.expires_at).getTime() < Date.now()) return null;
  return row.member_code || null;
}

export async function onRequestPost({ request, env }) {
  try {
    const body = await request.json().catch(() => null);
    const subscription = body?.subscription;
    const requestedRole = body?.role === "admin" ? "admin" : "customer";

    if (
      !subscription?.endpoint ||
      typeof subscription.endpoint !== "string" ||
      !subscription?.keys?.p256dh ||
      !subscription?.keys?.auth
    ) {
      return Response.json({ ok: false, error: "Invalid subscription payload" }, { status: 400 });
    }

    let role = "customer";
    let memberCode = null;

    if (requestedRole === "admin") {
      const okAdmin = await isValidAdmin(request, env);
      if (!okAdmin) {
        return Response.json({ ok: false, error: "Unauthorized admin subscription" }, { status: 401 });
      }
      role = "admin";
    } else {
      memberCode = await getCustomerMemberCode(request, env);
      if (!memberCode && body?.memberCode) {
        memberCode = String(body.memberCode).slice(0, 32);
      }
    }

    await env.DB.prepare(
      `INSERT INTO push_subscriptions (role, member_code, endpoint, p256dh, auth, updated_at)
       VALUES (?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(endpoint) DO UPDATE SET
         role = excluded.role,
         member_code = excluded.member_code,
         p256dh = excluded.p256dh,
         auth = excluded.auth,
         updated_at = datetime('now')`
    ).bind(
      role,
      memberCode,
      subscription.endpoint,
      subscription.keys.p256dh,
      subscription.keys.auth
    ).run();

    return Response.json({ ok: true, role });
  } catch (err) {
    return Response.json({ ok: false, error: err.message || "Subscribe error" }, { status: 500 });
  }
}
