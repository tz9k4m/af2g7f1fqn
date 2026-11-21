// Dragljud med Web Audio. Appens egna ljud räknas fram här i webbläsaren (samma recept som datorversionens
// sounds.py: en mjuk, rund duns i bas/mellanregistret med en kort överton, en dämpad knäpp och ett lågpassfilter),
// så att det inte finns några ljudfiler eller licenser att hålla reda på. Lichess-paketen (Enigmahack, AGPLv3+)
// ligger som mp3-filer i sounds/lichess/ och finns i service workerns cache, så de fungerar utan nät.
//
// iOS och Android spelar inget ljud förrän sidan fått en användarinteraktion. unlock() körs därför på första
// trycket: den skapar ljudkontexten, spelar en tyst buffert och räknar fram ljuden.

const RATE = 44100;
export const KINDS = ['game-start', 'game-end', 'move-self', 'move-opponent', 'capture', 'castle', 'move-check', 'promote',
  'illegal', 'notify', 'tenseconds', 'mate'];
export const PACKS = [
  { key: 'builtin', name: 'Appens egna', desc: 'Mjuka, runda pop-ljud som räknas fram i appen.' },
  { key: 'sfx', name: 'Lichess: SFX', desc: 'Av Enigmahack, från Lichess (AGPLv3+).' },
  { key: 'piano', name: 'Lichess: Piano', desc: 'Av Enigmahack, från Lichess (AGPLv3+).' },
  { key: 'nes', name: 'Lichess: NES', desc: 'Av Enigmahack, från Lichess (AGPLv3+).' },
  { key: 'futuristic', name: 'Lichess: Futuristic', desc: 'Av Enigmahack, från Lichess (AGPLv3+).' },
];
// Lichess filnamn för våra ljud. Det som saknas (rockad, förvandling, fel drag) tas från appens egna ljud.
const LICHESS_FILES = { 'move-self': 'Move', 'move-opponent': 'Move', capture: 'Capture', 'move-check': 'Check', mate: 'Check',
  notify: 'GenericNotify', 'game-start': 'GenericNotify', 'game-end': 'GenericNotify', tenseconds: 'LowTime' };
export const lichessFiles = () => PACKS.filter(p => p.key !== 'builtin')
  .flatMap(p => [...new Set(Object.values(LICHESS_FILES))].map(f => `sounds/lichess/${p.key}/${f}.mp3`));

let ctx = null, master = null, pack = 'builtin', enabled = true, volume = 0.8;
const builtin = {}, packBufs = {};

// ---------- syntes ----------
function rng(seed) { // liten deterministisk slump, så att ljuden blir likadana varje gång
  let s = (seed * 2654435761) >>> 0;
  return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function pop(out, start, gain, f0, f1, decay, seed, body = 1, click = 0.18) {
  const r = rng(seed), attack = 0.0025;
  let ph = 0, ph2 = r() * 6.28, noise = 0;
  for (let i = start; i < out.length; i++) {
    const t = (i - start) / RATE;
    const env = t < attack ? 0.5 - 0.5 * Math.cos(Math.PI * t / attack) : Math.exp(-(t - attack) / decay);
    if (t > attack && env < 0.0008) break;
    const f = f1 + (f0 - f1) * Math.exp(-t / 0.018);
    ph += 2 * Math.PI * f / RATE;
    ph2 += 2 * Math.PI * f * 2.02 / RATE;
    let v = body * Math.sin(ph) + 0.22 * Math.exp(-t / (decay * 0.35)) * Math.sin(ph2);
    noise += 0.35 * ((r() * 2 - 1) - noise);
    v += click * noise * Math.exp(-t / 0.0022);
    out[i] += gain * env * v;
  }
}
function tone(out, start, gain, freq, length, seed = 0) {
  let ph = rng(seed)() * 6.28;
  const end = Math.min(out.length, start + Math.floor(RATE * length));
  for (let i = start; i < end; i++) {
    const t = (i - start) / RATE;
    const env = Math.sin(Math.PI * t / length) ** 2;
    ph += 2 * Math.PI * freq / RATE;
    out[i] += gain * env * (Math.sin(ph) + 0.15 * Math.sin(2 * ph));
  }
}
const LENGTH = { 'game-start': 0.42, 'game-end': 0.5, 'move-check': 0.42, mate: 0.5, promote: 0.42, notify: 0.42, castle: 0.2, illegal: 0.22, tenseconds: 0.36 };
const LEVEL = { 'game-start': 0.6, 'game-end': 0.7, 'move-self': 0.62, 'move-opponent': 0.58, capture: 0.72, castle: 0.62,
  'move-check': 0.66, mate: 0.72, promote: 0.66, illegal: 0.6, notify: 0.58, tenseconds: 0.6 };

function render(kind) {
  const n = Math.floor(RATE * (LENGTH[kind] || 0.15)), x = new Float32Array(n), d3 = Math.floor(RATE * 0.03), at = s => Math.floor(RATE * s);
  switch (kind) {
    case 'move-self': pop(x, 0, 1, 330, 210, 0.032, 1); break;
    case 'move-opponent': pop(x, 0, 1, 300, 192, 0.034, 12, 1, 0.15); break;
    case 'capture': pop(x, 0, 1.15, 290, 165, 0.04, 2, 1, 0.26); pop(x, at(0.018), 0.45, 240, 150, 0.028, 3, 1, 0.1); break;
    case 'castle': pop(x, 0, 0.9, 330, 215, 0.03, 4); pop(x, at(0.085), 0.8, 300, 200, 0.03, 5); break;
    case 'move-check': pop(x, 0, 1, 330, 210, 0.032, 6); tone(x, d3, 0.32, 392, 0.22, 6); break;
    case 'mate': pop(x, 0, 1.15, 290, 170, 0.04, 21, 1, 0.22); tone(x, d3, 0.3, 392, 0.3, 21); tone(x, at(0.12), 0.26, 262, 0.34, 22); break;
    case 'promote': pop(x, 0, 1, 330, 210, 0.032, 10); tone(x, at(0.04), 0.24, 392, 0.16, 10); tone(x, at(0.13), 0.24, 523, 0.2, 11); break;
    case 'game-start': pop(x, 0, 0.7, 300, 200, 0.03, 14); pop(x, at(0.11), 0.75, 330, 215, 0.03, 15);
      tone(x, at(0.05), 0.2, 262, 0.18, 14); tone(x, at(0.16), 0.22, 392, 0.24, 15); break;
    case 'game-end': pop(x, 0, 1.15, 280, 160, 0.045, 7, 1, 0.24); tone(x, d3, 0.26, 262, 0.44, 7); tone(x, d3, 0.2, 330, 0.44, 8); tone(x, d3, 0.16, 392, 0.44, 9); break;
    case 'illegal': pop(x, 0, 1, 210, 125, 0.03, 16, 1, 0.12); pop(x, at(0.09), 0.8, 190, 115, 0.03, 17, 1, 0.1); break;
    case 'notify': tone(x, 0, 0.42, 392, 0.2, 18); tone(x, at(0.11), 0.42, 523, 0.3, 19); pop(x, 0, 0.35, 330, 230, 0.02, 18, 1, 0.06); break;
    default: [0, 0.12, 0.24].forEach((t, k) => pop(x, at(t), 0.9, 360, 250, 0.022, 20 + k, 1, 0.12)); // tenseconds
  }
  // Lågpass i två steg (rundar av allt vasst), normalisering och mjuka kanter så att inget knäpper.
  const a = 1 - Math.exp(-2 * Math.PI * 1900 / RATE);
  for (let pass = 0; pass < 2; pass++) { let y = 0; for (let i = 0; i < n; i++) { y += a * (x[i] - y); x[i] = y; } }
  let peak = 0; for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(x[i]));
  const level = LEVEL[kind] / (peak || 1), fade = Math.floor(RATE * 0.012);
  for (let i = 0; i < n; i++) x[i] *= level * Math.min(1, (n - i) / fade, (i + 1) / 40);
  return x;
}

// ---------- uppspelning ----------
function ensureCtx() {
  if (ctx) return ctx;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  ctx = new AC();
  master = ctx.createGain();
  master.gain.value = volume;
  master.connect(ctx.destination);
  return ctx;
}
function buildBuiltin() {
  if (Object.keys(builtin).length || !ctx) return;
  for (const k of KINDS) {
    const data = render(k);
    const buf = ctx.createBuffer(1, data.length, RATE);
    buf.getChannelData(0).set(data);
    builtin[k] = buf;
  }
}
async function loadPack(key) {
  if (key === 'builtin' || packBufs[key] || !ctx) return;
  const out = {};
  await Promise.all(Object.entries(LICHESS_FILES).map(async ([k, f]) => {
    try {
      const data = await (await fetch(`sounds/lichess/${key}/${f}.mp3`)).arrayBuffer();
      out[k] = await new Promise((res, rej) => ctx.decodeAudioData(data, res, rej));
    } catch { /* appens eget ljud används i stället */ }
  }));
  packBufs[key] = out;
}

let unlocked = false;
// Körs på första trycket (och efter att appen legat i bakgrunden), så att iOS släpper fram ljudet.
export function unlock() {
  if (!ensureCtx()) return;
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  if (unlocked) return;
  unlocked = true;
  const b = ctx.createBuffer(1, 1, RATE), s = ctx.createBufferSource();
  s.buffer = b; s.connect(ctx.destination); s.start(0);
  buildBuiltin();
  loadPack(pack);
}
['pointerdown', 'touchend', 'keydown'].forEach(ev => addEventListener(ev, unlock, { passive: true, capture: true }));
document.addEventListener('visibilitychange', () => { if (!document.hidden && ctx && ctx.state !== 'running') ctx.resume().catch(() => {}); });

export function configure({ sound, volume: v, pack: p } = {}) {
  if (sound !== undefined) enabled = !!sound;
  if (v !== undefined) { volume = Math.max(0, Math.min(1, +v)); if (master) master.gain.value = volume; }
  if (p !== undefined && p !== pack) { pack = PACKS.some(x => x.key === p) ? p : 'builtin'; loadPack(pack); }
}

export let log = null; // självtestet: lista över spelade ljud
export const startLog = () => { log = []; return log; };

export function play(kind, force = false) {
  if (log) log.push(kind);
  if ((!enabled && !force) || !ctx || volume <= 0) return;
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  const buf = (packBufs[pack] || {})[kind] || builtin[kind] || builtin['move-self'];
  if (!buf) return;
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.playbackRate.value = 1 + (Math.random() - 0.5) * 0.06; // lite olika varje gång
  const g = ctx.createGain();
  g.gain.value = 0.88 + Math.random() * 0.12;
  src.connect(g); g.connect(master);
  src.start();
}

// Vilket ljud ett drag ska ha. before: ställningen före, move: draget, after: ställningen efter, mine: ditt drag.
export function kindFor(before, move, after, mine = true) {
  if (after.isCheckmate()) return 'mate';
  if (after.isCheck()) return 'move-check';
  if (move.promotion) return 'promote';
  if (before.isCastling(move)) return 'castle';
  if (before.isCapture(move)) return 'capture';
  return mine ? 'move-self' : 'move-opponent';
}
