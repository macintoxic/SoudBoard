/* SoundBoard — service worker (offline / shell + áudios) */
/* Ao alterar arquivos do app ou o catálogo, incremente VERSION. */
const VERSION = 'v2';
const CACHE = `soundboard-${VERSION}`;

const CORE = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './manifest.webmanifest',
  './favicon.svg',
  './data/sounds.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(CORE.map((u) => new URL(u, self.location.href).href));
    try {
      const res = await fetch(new URL('./data/sounds.json', self.location.href).href, { cache: 'no-store' });
      if (res.ok) {
        const sounds = await res.json();
        await Promise.allSettled((Array.isArray(sounds) ? sounds : []).map(async (s) => {
          if (s && s.file) {
            const url = new URL('./' + String(s.file).replace(/^\.?\//, ''), self.location.href).href;
            await cache.add(url);
          }
        }));
      }
    } catch (err) {
      // Sem conexão durante a instalação: o shell essencial ainda fica em cache.
    }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith('soundboard-') && k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const cached = await cache.match(new URL('./index.html', self.location.href).href);
      if (cached) return cached;
      try {
        return await fetch(req);
      } catch (err) {
        return new Response('Offline', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
      }
    })());
    return;
  }

  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(req, { ignoreSearch: true });
    if (cached) return cached;
    try {
      const res = await fetch(req);
      if (res && res.ok && res.type === 'basic') {
        cache.put(req, res.clone()).catch(() => {});
      }
      return res;
    } catch (err) {
      return new Response('', { status: 504, statusText: 'Offline' });
    }
  })());
});
