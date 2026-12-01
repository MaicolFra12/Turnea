// Service worker: guarda la interfaz para que abra rápido; los datos siempre van a la red.
const CACHE = 'turnea-v3';
const SHELL = ['/', '/index.html', '/e.html', '/privacidad.html', '/condiciones.html', '/styles.css', '/common.js', '/app.js', '/image.js', '/employee.js',
  '/manifest.webmanifest', '/empleado.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/') || url.pathname.endsWith('.ics')
    || url.pathname === '/admin' || url.pathname.startsWith('/admin/')) return; // el panel de admin nunca se guarda
  // Red primero; caché como respaldo sin conexión
  e.respondWith(
    fetch(e.request).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
      return res;
    }).catch(() => caches.match(e.request).then((r) => r || (url.pathname.startsWith('/e/') ? caches.match('/e.html') : caches.match('/'))))
  );
});
