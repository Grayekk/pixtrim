/*
  PixTrim – sw.js: praca offline (także po dodaniu do ekranu głównego).
  - Aplikacja i biblioteki z vendor/ (razem z dekoderem HEIC) trafiają do pamięci przy instalacji.
  - Strony i pliki aplikacji: najpierw sieć (świeża wersja), bez sieci – z pamięci. Biblioteki (przypięte wersje) – z pamięci.
  Zdjęcia użytkownika nigdy tu nie trafiają – Service Worker obsługuje wyłącznie pliki samej aplikacji.
*/
'use strict';
const VERSION = '1.0.1';
const APP = 'pixtrim-app-' + VERSION;

const CORE = [
  './', 'index.html', 'manifest.webmanifest', 'logo.svg',
  'css/style.css',
  'js/app.js', 'js/i18n.js', 'js/engine.js', 'js/ops.js', 'js/worker.js', 'js/heic-worker.js',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
  'vendor/exifr/exifr.js', 'vendor/fflate/fflate.js', 'vendor/heic/libheif.js', 'vendor/heic/libheif.wasm'
];

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(APP);
    await c.addAll(CORE);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('pixtrim-') && k !== APP) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  const scope = new URL(self.registration.scope).pathname;
  const rel = url.pathname.startsWith(scope) ? url.pathname.slice(scope.length) : url.pathname;

  e.respondWith((async () => {
    const c = await caches.open(APP);
    if (req.mode === 'navigate') {
      const key = url.origin + url.pathname;
      try {
        const res = await fetch(req);
        if (res.ok) c.put(key, res.clone());
        return res;
      } catch (err) {
        return (await c.match(key)) || (await c.match(scope + 'index.html')) || (await c.match(scope)) || new Response('Offline', { status: 503 });
      }
    }
    const hit = await c.match(req, { ignoreSearch: true });
    if (hit && rel.startsWith('vendor/')) return hit;
    try {
      const res = await fetch(req, { cache: 'no-cache' });
      if (res.ok && res.type === 'basic') c.put(req, res.clone());
      return res;
    } catch (err) {
      return hit || new Response('Offline', { status: 503 });
    }
  })());
});
