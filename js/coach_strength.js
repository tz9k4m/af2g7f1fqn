// Hur coachen väljer drag på en viss nivå: en mänsklig modell i stället för helt slumpade drag. Samma modell och
// samma kalibreringstabell (data/coach_calibration.json) som datorversionens core/coach_strength.py, så att
// nivåerna känns lika i båda apparna.
//
// Varje drag:
// 1. Uppfattning: en grund sökning (lågt djup på låga nivåer) ger de drag en spelare på nivån "ser". En pjäs som
//    står i slag direkt ser alla nivåer; taktik två–tre drag djup ser bara de högre.
// 2. Naturliga drag: slag, schackar, rockad och utveckling ser lite bättre ut än de är.
// 3. Brus och temperatur: varje kandidat får ett slumpat fel i bedömningen, och draget dras med softmax.
// 4. Hoppschack-ögonblick (chans p_big): spelaren ser bara sina egna hot och missar motståndarens svar, och då
//    gäller det större taket big_cap. Bara de allra lägsta nivåerna (p_wild) har inget tak alls.
// 5. Budgettak: en djupare sökning räknar ut vad varje kandidat förlorar; ett vanligt drag får förlora högst cap
//    centibönder. Så blir det mänskliga misstag men sällan en dam som ställs bort på ett enkelt drag.
// Över HUMAN_MAX används Stockfish egen styrkebegränsning (UCI_Elo), som är kalibrerad mot motorer.
import { Move } from './pc.js';

export const HUMAN_MAX = 2200;
export const FIELDS = ['depth', 'noise', 'temp', 'cap', 'p_big', 'big_cap', 'p_wild', 'hidden'];
const DEFAULT = {
  100: [1, 95, 45, 380, 0.55, 1000, 0.05, 140], 300: [1, 80, 38, 320, 0.5, 900, 0.02, 120], 500: [1, 62, 32, 260, 0.4, 800, 0.004, 110],
  700: [1, 43, 26, 180, 0.34, 700, 0, 100], 900: [2, 36, 22, 150, 0.24, 600, 0, 90], 1100: [3, 29, 18, 125, 0.13, 520, 0, 80],
  1300: [3, 24, 14, 100, 0.11, 450, 0, 70], 1500: [4, 19, 11, 80, 0.075, 380, 0, 60], 1700: [6, 14, 8, 60, 0.045, 300, 0, 50],
  1900: [8, 10, 6, 45, 0.02, 220, 0, 35], 2200: [11, 5, 4, 30, 0, 120, 0, 20],
};
let TABLE = DEFAULT;
const VALUE = [0, 100, 300, 320, 500, 900, 0];

export async function loadCalibration(url = 'data/coach_calibration.json') {
  try {
    const raw = (await (await fetch(url)).json()).levels;
    const t = {};
    for (const [k, v] of Object.entries(raw)) t[+k] = FIELDS.map(f => v[f]);
    if (Object.keys(t).length) TABLE = t;
  } catch { TABLE = DEFAULT; }
}

// Parametrarna för en nivå (linjärt mellan raderna) plus extra slarv (0–1).
export function params(elo, sloppy = 0) {
  const keys = Object.keys(TABLE).map(Number).sort((a, b) => a - b);
  const e = Math.max(keys[0], Math.min(keys[keys.length - 1], elo));
  const lo = Math.max(...keys.filter(k => k <= e)), hi = Math.min(...keys.filter(k => k >= e));
  const f = hi === lo ? 0 : (e - lo) / (hi - lo);
  const p = {};
  FIELDS.forEach((name, i) => { p[name] = TABLE[lo][i] + (TABLE[hi][i] - TABLE[lo][i]) * f; });
  p.depth = Math.max(1, Math.round(p.depth));
  if (sloppy > 0) {
    p.noise += 130 * sloppy; p.temp += 45 * sloppy; p.p_big = Math.min(0.5, p.p_big + 0.1 * sloppy); p.cap += 120 * sloppy;
  }
  return p;
}

// Tänketid (s) och hur många drag coachen följer öppningsteorin på en nivå, om inget annat valts.
export const autoThink = elo => Math.min(0.3, Math.round((0.06 + 0.5 * (elo / 3200) ** 1.5) * 100) / 100);
export const autoBook = elo => Math.max(0, Math.min(12, Math.round((elo - 300) / 150))); // 450 → 1 drag, 1200 → 6

const clamp = cp => Math.max(-2000, Math.min(2000, cp));

function naturalBonus(board, move, ply, elo) {
  let b = 0;
  const piece = board.pieceAt(move.from);
  if (board.isCapture(move)) { const v = board.pieceAt(move.to); b += 20 + (v ? VALUE[v.type] : 100) * 0.05; }
  if (board.givesCheck(move)) b += 18;
  if (board.isCastling(move)) b += 30;
  if (piece && ply < 24) {
    const home = piece.color ? 0 : 7;
    if ((piece.type === 2 || piece.type === 3) && (move.from >> 3) === home) b += 22;
    if (piece.type === 5 && ply < 12) b -= 10;
  }
  if (piece && piece.type === 6 && !board.isCastling(move) && ply < 50) b -= 15;
  return b * Math.max(0.15, 1 - elo / 2400);
}

// Ställningen efter draget med motståndaren "som inte svarar" (ett nolldrag): egna hot syns, motståndarens inte.
function nullFen(after) {
  const f = after.fen().split(' ');
  f[1] = f[1] === 'w' ? 'b' : 'w';
  f[3] = '-';
  return f.join(' ');
}

// search(fen, opts) → {lines: [{score (från vit), pv: [uci]}]}. rng: slumpfunktion (0–1).
export async function choose(search, board, elo, think, sloppy = 0, rng = Math.random, info = null) {
  const legal = board.legalMoves();
  if (legal.length === 1) return legal[0];
  const p = params(elo, sloppy);
  const ply = board.stack.length, sign = board.turn ? 1 : -1, fen = board.fen();
  const toMap = r => { const m = new Map(); for (const l of r.lines) if (l.pv.length && !m.has(l.pv[0])) m.set(l.pv[0], clamp(l.score * sign)); return m; };
  // Det spelaren ser: grund sökning, upp till tio kandidater.
  const seen = toMap(await search(fen, { depth: p.depth, multipv: Math.min(10, legal.length) }));
  // Vad dragen verkligen är värda: djupare sökning (åtta bästa) och sedan de sedda dragen som saknas.
  const deep = toMap(await search(fen, { ms: think * 1000, multipv: Math.min(8, legal.length) }));
  const missing = [...seen.keys()].filter(m => !deep.has(m));
  if (missing.length) {
    const extra = toMap(await search(fen, { ms: Math.max(30, think * 500), multipv: missing.length, searchmoves: missing }));
    for (const [m, v] of extra) deep.set(m, v);
  }
  if (!deep.size) return legal[Math.floor(rng() * legal.length)];
  const best = Math.max(...deep.values());
  const r = rng();
  const mode = r < p.p_wild ? 'wild' : r < p.p_wild + p.p_big ? 'blind' : 'normal';
  const cap = mode === 'wild' ? Infinity : mode === 'blind' ? p.big_cap : p.cap;
  const byUci = new Map(legal.map(m => [m.uci(), m]));
  let cands = [...new Set([...seen.keys(), ...deep.keys()])].filter(u => byUci.has(u));
  if (mode !== 'normal') {
    // Ett hoppschack-ögonblick lockas av slag och schackar, även sådana som inte håller.
    const tempting = legal.filter(m => !cands.includes(m.uci()) && (board.isCapture(m) || board.givesCheck(m))).slice(0, 8).map(m => m.uci());
    if (tempting.length) {
      const extra = toMap(await search(fen, { ms: Math.max(30, think * 500), multipv: tempting.length, searchmoves: tempting }));
      for (const [m, v] of extra) deep.set(m, v);
      cands = cands.concat(tempting.filter(u => deep.has(u)));
    }
  }
  const gauss = () => { let u = 0, v = 0; while (!u) u = rng(); while (!v) v = rng(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  const perceived = new Map();
  for (const u of cands) {
    const m = byUci.get(u);
    let v;
    if (mode === 'normal') v = seen.has(u) ? seen.get(u) : (deep.get(u) ?? best) - p.hidden;
    else {
      const after = board.pushed(m);
      const fallback = seen.get(u) ?? deep.get(u) ?? best;
      if (after.isCheck() || after.isGameOver()) v = fallback;
      else {
        try {
          const res = await search(nullFen(after), { depth: 1, multipv: 1 });
          v = res.lines[0] ? clamp(res.lines[0].score * sign) : fallback;
        } catch { v = fallback; }
      }
    }
    perceived.set(u, v + naturalBonus(board, m, ply, elo) + gauss() * p.noise);
  }
  let pool = cands.filter(u => best - (deep.get(u) ?? -2000) <= cap);
  if (!pool.length) pool = [[...deep.entries()].sort((a, b) => b[1] - a[1])[0][0]];
  if (mode === 'wild' && elo < 400 && rng() < 0.5) {
    // Bara de allra lägsta nivåerna: ibland ett drag som spelaren inte alls tänkt igenom.
    const m = legal[Math.floor(rng() * legal.length)].uci();
    if (!perceived.has(m)) { perceived.set(m, best - 60 + gauss() * p.noise); pool.push(m); }
  }
  const top = Math.max(...pool.map(u => perceived.get(u)));
  const w = pool.map(u => Math.exp(Math.max(-40, (perceived.get(u) - top) / Math.max(1, p.temp))));
  let x = rng() * w.reduce((a, b) => a + b, 0), pick = pool[pool.length - 1];
  for (let k = 0; k < pool.length; k++) { x -= w[k]; if (x <= 0) { pick = pool[k]; break; } }
  if (info) Object.assign(info, { loss: best - (deep.get(pick) ?? -2000), cap, mode, seen: seen.has(pick), n: cands.length, depth: p.depth });
  return byUci.get(pick) || Move.fromUci(pick);
}
