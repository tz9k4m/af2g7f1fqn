// Sparar appens filer så att den startar och fungerar utan internet. chess.com hämtas alltid från nätet.
// Varje GitHub Pages-bygge har en egen cache. Reservnumret används på statiska värdar.
const build = new URL(self.location.href).searchParams.get('build') || '49';
const prefix = 'schackreview-' + new URL(self.registration.scope).pathname + '-';
const VERSION = prefix + build;
const SETS = ['cburnett', 'merida', 'chessnut', 'rhosgfx'];
const PIECES = SETS.flatMap(s => ['K', 'Q', 'R', 'B', 'N', 'P'].flatMap(p => [`pieces/sets/${s}/w${p}.svg`, `pieces/sets/${s}/b${p}.svg`]));
const SOUNDS = ['sfx', 'piano', 'nes', 'futuristic'].flatMap(p => ['Move', 'Capture', 'Check', 'GenericNotify', 'LowTime'].map(f => `sounds/lichess/${p}/${f}.mp3`));
const FILES = ['./', 'index.html', 'style.css','landscape.webp','king.webp','rook.webp', 'manifest.json',
  ...['app', 'jade', 'icons', 'pc', 'chess', 'engine', 'analysis', 'coach', 'game', 'sf', 'store', 'stats', 'train', 'coach_play', 'coach_lines',
    'coach_strength', 'badges', 'marks', 'prefs', 'sound'].map(f => `js/${f}.js`),
  'js/stockfish-18-lite-single.js', 'js/stockfish-18-lite-single.wasm',
  'data/book.json', 'data/training.json', 'data/puzzles.json', 'data/themes.json', 'data/coach_calibration.json',
  'boards/mint.svg','boards/gra.png', 'boards/tra.jpg', 'boards/marmor.jpg', 'boards/skog.png', 'boards/natt.png',
  'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable.png', ...PIECES, ...SOUNDS];

// Byt först när samtliga appfiler finns lokalt. En avbruten hämtning lämnar föregående version aktiv.
self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(VERSION);
    await cache.addAll(FILES.map(file => new Request(file, {cache:'reload'})));
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    await self.clients.claim();
    for (const key of await caches.keys()) {
      if (key !== VERSION && (key.startsWith(prefix) ||
          (new URL(self.registration.scope).pathname === '/af2g7f1fqn/' && key === 'schackreview-36'))) {
        await caches.delete(key);
      }
    }
  })());
});
self.addEventListener('message', e => {
  if (e.data === 'version') e.source?.postMessage({ version: VERSION });
});
self.addEventListener('fetch', event => {
  const request = event.request, url = new URL(request.url);
  if (request.method !== 'GET' || !url.href.startsWith(self.registration.scope) ||
      url.pathname.endsWith('/release.txt') || request.headers.has('range')) return;
  event.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const hit = await cache.match(request, {ignoreSearch:true});
    if (hit) return hit;
    return fetch(request);
  })());
});
