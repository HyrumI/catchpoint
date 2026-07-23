// ============================================================
// CatchPoint service worker (CP-50)
// Network-first for same-origin app-shell files: a fresh deploy always wins,
// and the cached copy is only used as an offline fallback. Supabase and CDN
// requests are never touched — live data and single-use signed photo URLs must
// always hit the network. Bump CACHE (v1 -> v2) to push a shell update to
// already-installed clients.
// ============================================================
const CACHE = 'catchpoint-v6';

// App shell — precached on install so an offline/airplane-mode launch opens the
// app instead of the browser error page. Data still requires the network.
const SHELL = [
  'index.html', 'login.html', 'signup.html', 'home.html', 'profile.html',
  'create-game.html', 'join-games.html', 'game.html', 'game-settings.html',
  'catch-submit.html', 'catch.html', 'catch-edit.html', 'player.html', 'trip.html', 'trip-view.html',
  'player-settings.html', 'style.css', 'supabase.js', 'auth.js', 'game.js',
  'manifest.json', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png'
];

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(SHELL).catch(() => {}))
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;                       // never cache writes
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;        // Supabase / CDN -> straight to network

  // Network-first: fresh deploy wins; cache is the offline fallback.
  event.respondWith(
    fetch(req)
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
        return res;
      })
      .catch(() => caches.match(req).then((r) => r || caches.match('home.html')))
  );
});

// ---- Web push (CP-51) ----
// The send Worker delivers a JSON payload: { title, body, url, tag }.
// iOS requires every push to show a user-visible notification.
self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (e) { data = {}; }
  const title = data.title || 'CatchPoint';
  const options = {
    body: data.body || '',
    icon: 'icon-192.png',
    badge: 'icon-192.png',
    tag: data.tag,
    data: { url: data.url || 'home.html' }
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || 'home.html';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if (client.url.includes(target) && 'focus' in client) return client.focus();
      }
      if (self.clients.openWindow) return self.clients.openWindow(target);
    })
  );
});
