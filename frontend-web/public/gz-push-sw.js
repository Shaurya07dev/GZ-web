// Shows GalleryZone notifications in the browser and opens the right page when one is clicked.
// Only registered after someone switches browser notifications on (lib/browser-push.ts).
self.addEventListener("push", (event) => {
  let message = {};
  try {
    message = event.data.json();
  } catch {
    return;
  }
  const { title, body } = message.notification ?? {};
  if (!title) return;
  const data = message.data ?? {};
  event.waitUntil(self.registration.showNotification(title, { body, icon: "/brand/gz-app-icon.png", tag: data.notificationId, data }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = event.notification.data?.url;
  // Only our own pages, whatever the message says.
  const target = new URL(typeof url === "string" ? url : "/", self.location.origin);
  event.waitUntil(self.clients.openWindow(target.origin === self.location.origin ? target.href : "/"));
});
