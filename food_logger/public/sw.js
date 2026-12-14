/**
 * Service worker: push notifications only.
 *
 * Deliberately does NOT cache anything. Offline support is out of scope, and a
 * half-implemented cache on a medical diary is worse than none -- it serves a
 * stale timeline that looks current, which is how someone concludes a meal was
 * never logged and logs it twice.
 */

self.addEventListener("install", () => {
  // Take over immediately rather than waiting for every tab to close. Reminders
  // that only start working tomorrow are reminders nobody trusts.
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    // A push with an unreadable body still means "something wants your
    // attention", so fall through to the defaults rather than dropping it.
  }

  const title = payload.title || "Food diary";
  const options = {
    body: payload.body || "",
    icon: "/icons/icon-192.png",
    badge: "/icons/icon-192.png",
    // Same tag replaces rather than stacks: three unanswered meal prompts
    // should be one notification, not a wall of them.
    tag: payload.tag || "foodlog",
    data: { url: payload.url || "/log" },
    requireInteraction: false,
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || "/log";

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientList) => {
      // Focus an existing tab if there is one. Opening a second copy of the app
      // loses whatever was half-typed in the first.
      for (const client of clientList) {
        if ("focus" in client) {
          client.navigate(target);
          return client.focus();
        }
      }
      return self.clients.openWindow(target);
    }),
  );
});
