const CACHE = 'medicine-days-shell-v2';
const APP_FILES = ['./', './index.html', './app.js', './manifest.webmanifest', './offline.html', './icon.svg'];

const SUPABASE_SDK = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2';
self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(APP_FILES);
    try {
      const request = new Request(SUPABASE_SDK, { mode: 'no-cors' });
      const response = await fetch(request);
      if (response.ok || response.type === 'opaque') await cache.put(request, response);
    } catch {}
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);

  // Cache the third-party Supabase browser library after it has loaded once.
  // Never cache Supabase API responses or medicine records in the Cache API.
  if (url.origin !== self.location.origin) {
    if (request.destination === 'script') {
      event.respondWith((async () => {
        const cache = await caches.open(CACHE);
        const cached = await cache.match(request);
        if (cached) return cached;
        try {
          const response = await fetch(request);
          if (response.ok || response.type === 'opaque') await cache.put(request, response.clone());
          return response;
        } catch {
          return new Response('The app needs to be opened online once before offline use.', {
            status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' }
          });
        }
      })());
    }
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        if (response.ok) {
          const cache = await caches.open(CACHE);
          await cache.put(new URL('./index.html', self.registration.scope), response.clone());
        }
        return response;
      } catch {
        const cache = await caches.open(CACHE);
        return await cache.match(request) ||
          await cache.match(new URL('./index.html', self.registration.scope)) ||
          await cache.match(new URL('./offline.html', self.registration.scope));
      }
    })());
    return;
  }

  const path = url.pathname;
  const isAppFile = APP_FILES.some(file => new URL(file, self.registration.scope).pathname === path);
  if (isAppFile) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const cached = await cache.match(request);
      if (cached) return cached;
      const response = await fetch(request);
      if (response.ok) await cache.put(request, response.clone());
      return response;
    })());
  }
});