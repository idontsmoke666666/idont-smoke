export async function onRequestPost({ request, env }) {
  try {
    const { subscription, role = "customer", memberCode = null } = await request.json();
    if (!subscription?.endpoint || !subscription?.keys?.p256dh || !subscription?.keys?.auth) {
      return Response.json({ ok: false, error: "Invalid subscription" }, { status: 400 });
    }

    await env.DB.prepare(
      `INSERT INTO push_subscriptions (role, member_code, endpoint, p256dh, auth)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(endpoint) DO UPDATE SET
         role = excluded.role,
         member_code = excluded.member_code,
         p256dh = excluded.p256dh,
         auth = excluded.auth`
    ).bind(
      role === "admin" ? "admin" : "customer",
      memberCode,
      subscription.endpoint,
      subscription.keys.p256dh,
      subscription.keys.auth
    ).run();

    return Response.json({ ok: true });
  } catch (err) {
    return Response.json({ ok: false, error: err.message }, { status: 500 });
  }
}
