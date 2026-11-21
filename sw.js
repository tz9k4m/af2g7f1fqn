// Sparar appens filer så att den startar och fungerar utan internet. chess.com hämtas alltid från nätet.
// Höj VERSION när filer ändras: då hämtar en redan installerad app alla filer på nytt och den gamla cachen tas bort.
const VERSION = 'schackreview-34';
const SETS = ['cburnett', 'merida', 'chessnut', 'rhosgfx'];
const PIECES = SETS.flatMap(s => ['K', 'Q', 'R', 'B', 'N', 'P'].flatMap(p => [`pieces/sets/${s}/w${p}.svg`, `pieces/sets/${s}/b${p}.svg`]));
const SOUNDS = ['sfx', 'piano', 'nes', 'futuristic'].flatMap(p => ['Move', 'Capture', 'Check', 'GenericNotify', 'LowTime'].map(f => `sounds/lichess/${p}/${f}.mp3`));
const FILES = ['./', 'index.html', 'style.css', 'manifest.json',
  ...['app', 'icons', 'pc', 'chess', 'engine', 'analysis', 'coach', 'game', 'sf', 'store', 'stats', 'train', 'coach_play', 'coach_lines',
    'coach_strength', 'badges', 'marks', 'prefs', 'sound'].map(f => `js/${f}.js`),
  'js/stockfish-18-lite-single.js', 'js/stockfish-18-lite-single.wasm',
  'data/book.json', 'data/training.json', 'data/puzzles.json', 'data/themes.json', 'data/coach_calibration.json',
  'boards/gra.png', 'boards/tra.jpg', 'boards/marmor.jpg', 'boards/skog.png', 'boards/natt.png',
  'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png', ...PIECES, ...SOUNDS];

self.addEventListener('install', e => {
  // cache: 'reload' går förbi webbläsarens HTTP-cache, så att det verkligen är de nya filerna som sparas.
  e.waitUntil(caches.open(VERSION).then(c => Promise.all(FILES.map(f => fetch(new Request(f, { cache: 'reload' })).then(r => {
    if (!r.ok) throw new Error(`${f}: ${r.status}`);
    return c.put(f, r);
  })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('message', e => { if (e.data === 'version') e.source.postMessage({ version: VERSION }); });
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin || e.request.method !== 'GET') return;
  // Sidan, koden och stilen: nätet först (så att nya versioner syns direkt), med cachen som reserv utan nät.
  // Bilder, ljud, data och motorn: från cachen direkt (de byts ut när VERSION ändras), så att de laddas snabbt.
  const fresh = e.request.mode === 'navigate' || /\.(js|css|html)$/.test(url.pathname) && !url.pathname.includes('stockfish');
  if (!fresh) {
    e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(hit => hit || fetch(e.request).then(r => {
      if (r.ok) { const copy = r.clone(); caches.open(VERSION).then(c => c.put(e.request, copy)); }
      return r;
    })));
    return;
  }
  e.respondWith(fetch(new Request(e.request.url, { cache: 'no-cache' })).then(r => {
    if (r.ok) { const copy = r.clone(); caches.open(VERSION).then(c => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(hit => hit || (e.request.mode === 'navigate' ? caches.match('index.html') : undefined))));
});
