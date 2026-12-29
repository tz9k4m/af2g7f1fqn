// Inställningar som gäller hela appen: brädtema, pjäser, ljud, koordinater, färgtema och uppspelningstempo.
// Sparas i localStorage via store.js. Brädbilderna är räknade med datorversionens board_textures.py (egna
// brusmönster, inga lånade bilder) och ligger i boards/.
import { jade } from './jade.js';
import { store } from './store.js';
import * as sound from './sound.js';

export const THEMES = [
  { key: 'mint', name: 'Mint', img: 'boards/mint.svg', light: '#d3e6dc', dark: '#548878', last: '#ffcf51', lastA: 0.62 },
  { key: 'gra', name: 'Grå', img: 'boards/gra.png', light: '#908e8c', dark: '#6d6b69', last: '#d9c75a', lastA: 0.45 },
  { key: 'tra', name: 'Trä', img: 'boards/tra.jpg', light: '#e3c9a0', dark: '#a2754a', last: '#e8d659', lastA: 0.5 },
  { key: 'marmor', name: 'Marmor', img: 'boards/marmor.jpg', light: '#cfccc5', dark: '#85817a', last: '#e2c766', lastA: 0.5 },
  { key: 'skog', name: 'Skog', img: 'boards/skog.png', light: '#e3e1c8', dark: '#6b9150', last: '#e8d659', lastA: 0.55 },
  { key: 'natt', name: 'Natt', img: 'boards/natt.png', light: '#6d7789', dark: '#2a3140', last: '#7ea05f', lastA: 0.65 },
];
// Pjäsuppsättningar från Lichess (licenser i pieces/LICENSES och README.md).
export const PIECE_SETS = [
  { key: 'jade', name: 'Jade', by: 'Schackreview', lic: 'Original' },
  { key: 'cburnett', name: 'Cburnett', by: 'Colin M.L. Burnett', lic: 'GPLv2+' },
  { key: 'merida', name: 'Merida', by: 'Armando H. Marroquin', lic: 'GPLv2+' },
  { key: 'chessnut', name: 'Chessnut', by: 'Alexis Luengas', lic: 'Apache 2.0' },
  { key: 'rhosgfx', name: 'Rhosgfx', by: 'RhosGFX', lic: 'CC0' },
];
export const SPEEDS = { fast: 300, normal: 430, slow: 620 }; // ms per drag när Nästa misstag spelar fram partiet

const DEFAULTS = { theme: 'mint', pieces: 'jade', sound: true, volume: 0.8, pack: 'builtin', coords: true, scheme: 'dark', replay: 'normal' };
let P = { ...DEFAULTS, ...store.get('prefs', {}) };
// Tidigare standard sparades även vid t.ex. volymändring. Behåll valda alternativa teman.
if (!P.jadeIntroduced) {
  if (P.pieces === 'cburnett') P.pieces = 'jade';
  P.jadeIntroduced = true;
  store.set('prefs', P);
}
const listeners = [];

export const prefs = () => P;
export const theme = () => THEMES.find(t => t.key === P.theme) || THEMES[0];
export const onChange = f => listeners.push(f);

export function setPref(k, v) {
  P = { ...P, [k]: v };
  store.set('prefs', P);
  apply();
  listeners.forEach(f => f(k, v));
}

const TYPE = ['', 'P', 'N', 'B', 'R', 'Q', 'K'];
// Bild för en pjäs: type 1–6 (bonde … kung), color true = vit.
export const pieceUrl = (type, color, set = P.pieces) => pieceCode((color ? 'w' : 'b') + TYPE[type], set);
export const pieceCode = (code, set = P.pieces) => set === 'jade' ? jade[code] : `pieces/sets/${set}/${code}.svg`; // 'wK', 'bN' …

const mix = (a, b, t) => '#' + [1, 3, 5].map(i => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t)
  .toString(16).padStart(2, '0')).join('');
const lum = hex => [1, 3, 5].reduce((a, i, k) => a + parseInt(hex.slice(i, i + 2), 16) * [0.299, 0.587, 0.114][k], 0);

// Sätter CSS-variablerna för brädet och färgtemat, och skickar ljudinställningarna vidare.
export function apply() {
  const t = theme(), root = document.documentElement;
  const s = root.style;
  s.setProperty('--board-img', `url("${t.img}")`);
  s.setProperty('--sq-last', t.last);
  s.setProperty('--sq-last-a', t.lastA);
  // Koordinater: en mörkare ton av den mörka rutan på ljusa rutor och en ljusare ton av den ljusa på mörka,
  // så att de syns tydligt även på trä och marmor.
  s.setProperty('--coord-l', mix(t.dark, '#000000', 0.5));
  s.setProperty('--coord-d', mix(t.light, '#ffffff', 0.42));
  root.classList.toggle('darksq', lum(t.dark) < 80);
  root.classList.toggle('nocoords', !P.coords);
  root.dataset.theme = P.scheme === 'auto' ? '' : P.scheme;
  if (!root.dataset.theme) delete root.dataset.theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  const light = P.scheme === 'light' || (P.scheme === 'auto' && matchMedia('(prefers-color-scheme: light)').matches);
  if (meta) meta.content = light ? '#f4f2ee' : '#101415';
  sound.configure({ sound: P.sound, volume: P.volume, pack: P.pack });
}

// Pjäsbilderna laddas och avkodas i förväg, så att brädet inte blinkar till när uppsättningen byts.
export function preloadPieces(set = P.pieces) {
  return Promise.all(['K', 'Q', 'R', 'B', 'N', 'P'].flatMap(p => ['w' + p, 'b' + p]).map(c => new Promise(res => {
    const im = new Image(); im.onload = im.onerror = () => res(); im.src = pieceCode(c, set); im.decode?.().catch(() => {});
  })));
}
