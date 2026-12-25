self.addEventListener("install", event => {
  self.skipWaiting();
});

self.addEventListener("activate", event => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("push", event => {
  let data = {};
  if (event.data) {
    try {
      data = event.data.json();
    } catch (_) {
      const txt = event.data.text ? event.data.text() : "";
      data = txt ? { body: txt } : {};
    }
  }
  const title = data.title || "Idont Smoke";
  const options = {
    body: data.body || "มีการอัปเดตใหม่",
    icon: "img/logo.png",
    badge: "img/logo.png",
    data: { url: data.url || "/" },
    vibrate: [200, 100, 200]
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  const targetUrl = event.notification.data?.url || "/";
  event.waitUntil(
    clients.matchAll({ type: "window", includeUncontrolled: true }).then(list => {
      for (const client of list) {
        if (client.url.includes(targetUrl) && "focus" in client) return client.focus();
      }
      return clients.openWindow(targetUrl);
    })
  );
});
