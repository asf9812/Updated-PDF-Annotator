importScripts('./assets/build-info.js');
const CACHE_VERSION = globalThis.PDF_STUDIO_BUILD.cacheVersion;
const APP_SHELL = [
  './', './index.html', './manifest.webmanifest',
  './assets/app.css', './assets/mobile-pwa.css', './assets/build-info.js', './assets/path-measurement.js', './assets/app.js', './assets/firebase-config-adapter.js', './assets/firebase-drive-auth.js', './assets/document-intelligence-storage.js', './assets/document-chat.js', './assets/pwa-shell.js',
  './icons/icon-192.png', './icons/icon-512.png', './icons/icon-maskable-512.png', './icons/apple-touch-icon.png'
];
const ENGINE_HOSTS = new Set(['cdnjs.cloudflare.com','cdn.jsdelivr.net','tessdata.projectnaptha.com']);
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_VERSION).then(cache => cache.addAll(APP_SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('pdf-studio-') && k !== CACHE_VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const sameOrigin = url.origin === self.location.origin;
  const engine = ENGINE_HOSTS.has(url.hostname);
  if (sameOrigin && url.pathname.startsWith('/api/')) return; // AI/server status must always reach the live server.
  if (!sameOrigin && !engine) return; // Never cache third-party AI/API traffic.
  if (engine) {
    event.respondWith(caches.match(req).then(hit => hit || fetch(req).then(res => { const copy=res.clone(); caches.open(CACHE_VERSION).then(c=>c.put(req,copy)); return res; })));
    return;
  }
  if (req.mode === 'navigate') {
    event.respondWith(fetch(req).then(res => { const copy=res.clone(); caches.open(CACHE_VERSION).then(c=>c.put('./index.html',copy)); return res; }).catch(() => caches.match('./index.html')));
    return;
  }
  event.respondWith(caches.match(req).then(hit => hit || fetch(req).then(res => { if (res.ok) { const copy=res.clone(); caches.open(CACHE_VERSION).then(c=>c.put(req,copy)); } return res; })));
});
