// Games always come fresh from the server. This only steps in when the server cannot be reached.
const CACHE = 'game-shelf-offline-1', PAGE = 'offline.html';
addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.add(new Request(PAGE, { cache: 'reload' })))); skipWaiting(); });
addEventListener('activate', e => e.waitUntil(clients.claim()));
addEventListener('fetch', e => { if (e.request.mode === 'navigate') e.respondWith(fetch(e.request).catch(async () => (await caches.match(PAGE)) || Response.error())); });
