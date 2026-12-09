self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const scope = new URL(self.registration.scope);
  const candidate = event.notification.data?.url;
  const url = typeof candidate === 'string' ? new URL(candidate, scope) : scope;
  const destination =
    url.origin === scope.origin && url.pathname.startsWith(scope.pathname) ? url.href : scope.href;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (windows) => {
      const existing = windows.find((client) => client.url === destination);
      if (existing) return existing.focus();
      return self.clients.openWindow(destination);
    }),
  );
});
