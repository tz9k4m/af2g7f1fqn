// Mobilversionen av Schackreview: hämta parti, Stockfish-analys, sammanfattning och granskning med förklaringar.
import { Board, Move, PAWN, QUEEN, fileOf, rankOf } from './pc.js';
import { loadBook, classifyAll, gameKey, fmtEval, winPct } from './engine.js';
import { loadGame, summarize, ORDER, PHASES, SKILLS } from './game.js';
import { shortLine, deepExplain, CLASS_SV, BAD, describeMove } from './coach.js';
import { Engine } from './sf.js';
import { store, hash } from './store.js';
import { recordGame, collectMistakes, knownAccounts, activeAccounts, reviewedKeys } from './stats.js';
import { Trainer } from './train.js';
import { Coach } from './coach_play.js';
import { svgIcon, iconFor } from './icons.js';
import { badge, glyph } from './badges.js';
import * as sound from './sound.js';
import { prefs, setPref, apply as applyPrefs, onChange as onPrefs, THEMES, PIECE_SETS, SPEEDS, pieceUrl, pieceCode, preloadPieces } from './prefs.js';
import { CLASS_SYM, CLASS_COLOR, icon, fig, figHtml } from './marks.js';

const STRIP_BADGES = new Set(['brilliant', 'great', 'inaccuracy', 'mistake', 'miss', 'blunder']);
const BIG_MISTAKES = ['mistake', 'blunder', 'miss'];
const ARROW = { best: 'rgba(129,182,76,.88)', threat: 'rgba(229,72,52,.82)', move: 'rgba(240,170,40,.88)', hint: 'rgba(90,165,230,.85)' };
const MS_PER_POS = 250;

const $ = id => document.getElementById(id);
const WIDE = matchMedia('(min-width: 820px) and (min-aspect-ratio: 1/1), (min-width:600px) and (max-height:540px)');
WIDE.addEventListener?.('change', () => requestAnimationFrame(() => {
  if (S.tab === 'review') render();
  else if (act()?.mode) trainPanel(true);
  fitBoard();
}));
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const evalText = cp => fmtEval(cp).replace('.', ',').replace('-', '−');

const S = {
  tab: 'home', game: null, plies: null, acc: null, sum: null, me: null, ply: 0, flipped: false, view: 'empty',
  explainOpen: false, reading: false, step: 'move', star: false, notice: null, replay: null, sumOpen: false, variation: null, retry: null, cache: {},
};
let engine = null;
function getEngine() {
  if (!engine || engine.failed) engine = new Engine();
  return engine;
}

// ---- Brädet ---------------------------------------------------------------------

// Brädet i lager: texturen (bgimg), rutmarkeringar (sq), koordinater, pjäser, pilar och märken.
const boardEl = $('board');
const bgEl = document.createElement('div');
bgEl.className = 'bgimg';
boardEl.appendChild(bgEl);
const squares = [];
for (let s = 0; s < 64; s++) {
  const d = document.createElement('div');
  d.className = 'sq';
  boardEl.appendChild(d);
  squares.push(d);
}
const coordEl = document.createElement('div');
coordEl.className = 'coords';
boardEl.appendChild(coordEl);
const pieceLayer = document.createElement('div');
boardEl.appendChild(pieceLayer);
const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
svg.setAttribute('viewBox', '0 0 800 800');
svg.setAttribute('class', 'arrows');
boardEl.appendChild(svg);

let FLIP = false;
const xy = s => (FLIP ? [7 - fileOf(s), rankOf(s)] : [fileOf(s), 7 - rankOf(s)]);
const pieceImg = p => pieceUrl(p.type, p.color);
const isLightSq = s => (fileOf(s) + rankOf(s)) % 2 === 1;
preloadPieces();

function placeSquares() {
  for (let s = 0; s < 64; s++) {
    const [x, y] = xy(s);
    squares[s].style.left = x * 12.5 + '%';
    squares[s].style.top = y * 12.5 + '%';
  }
  // Siffror i vänstra kolumnen, bokstäver i nedersta raden; färgen beror på rutans färg (bra kontrast på alla teman).
  let c = '';
  for (let s = 0; s < 64; s++) {
    const [x, y] = xy(s), cls = isLightSq(s) ? 'l' : 'd';
    if (x === 0) c += `<span class="r ${cls}" style="top:${y * 12.5}%">${rankOf(s) + 1}</span>`;
    if (y === 7) c += `<span class="f ${cls}" style="left:${x * 12.5}%">${'abcdefgh'[fileOf(s)]}</span>`;
  }
  coordEl.innerHTML = c;
  bgEl.classList.toggle('flipped', FLIP);
}

function arrowPath(from, to) {
  const [x1, y1] = xy(from).map(v => v * 100 + 50), [x2, y2] = xy(to).map(v => v * 100 + 50);
  const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy), ux = dx / len, uy = dy / len;
  const w = 11, hw = 26, hl = 34, sx = x1 + ux * 22, sy = y1 + uy * 22, bx = x2 - ux * hl, by = y2 - uy * hl;
  const p = [[sx - uy * w, sy + ux * w], [bx - uy * w, by + ux * w], [bx - uy * hw, by + ux * hw], [x2, y2],
    [bx + uy * hw, by - ux * hw], [bx + uy * w, by - ux * w], [sx + uy * w, sy - ux * w]];
  return p.map(q => q.map(v => v.toFixed(1)).join(',')).join(' ');
}

// opts: last (Move), lastCls (färgar senaste draget efter klassen), badge {sq, cls}, badges [{sq, kind}],
// arrows [{from,to,kind}], tints {sq: 'good'|'bad'|'hint'}, anim (Move), sel, dots, flipped,
// sound (false = tyst), mine (true = ditt drag, annars motståndarens ljud)
function draw(board, opts = {}) {
  const flip = opts.flipped ?? S.flipped;
  if (flip !== FLIP) { FLIP = flip; placeSquares(); }
  const tints = opts.tints || {};
  const lastColor = opts.lastCls && CLASS_COLOR[opts.lastCls] ? CLASS_COLOR[opts.lastCls] : null;
  // Schack: kungens ruta får en röd glöd (starkare vid matt). Ingen ring, inget tecken.
  const chk = board.isCheck() ? board.king(board.turn) : -1, mate = chk >= 0 && board.isCheckmate();
  for (let s = 0; s < 64; s++) {
    const d = squares[s];
    // Bara det som ändrats skrivs om, så att animationer (t.ex. schackglöden) inte startar om vid varje ritning.
    let cls = 'sq';
    if (opts.last && (opts.last.from === s || opts.last.to === s) && !lastColor) cls += ' hl';
    if (tints[s]) cls += ' ' + tints[s];
    if (opts.sel === s) cls += ' sel';
    if (s === chk) cls += mate ? ' mate' : ' check';
    if (d.className !== cls) d.className = cls;
    const mark = opts.dots && opts.dots.has(s) ? (board.pieceAt(s) ? 'ring' : 'dot') : '';
    const tint = opts.last && (opts.last.from === s || opts.last.to === s) && lastColor ? lastColor : '';
    const want = mark + '|' + tint;
    if (d.dataset.m !== want) {
      d.dataset.m = want;
      d.innerHTML = (tint ? `<div class="tint" style="background:${tint}"></div>` : '') + (mark ? `<div class="${mark}"></div>` : '');
    }
  }
  // Ljud för draget som animeras: avgörs innan pjäserna flyttas (slag syns på att rutan var upptagen).
  if (opts.anim && opts.sound !== false) {
    const m = opts.anim, taken = [...pieceLayer.children].some(el => +el.dataset.sq === m.to && !el.classList.contains('drag'));
    const p = board.pieceAt(m.to);
    let kind;
    if (board.isCheckmate()) kind = 'mate';
    else if (board.isCheck()) kind = 'move-check';
    else if (m.promotion) kind = 'promote';
    else if (p && p.type === 6 && Math.abs(fileOf(m.from) - fileOf(m.to)) === 2) kind = 'castle';
    else if (taken || (p && p.type === PAWN && fileOf(m.from) !== fileOf(m.to))) kind = 'capture'; // bonde snett = slag, även en passant
    else kind = opts.mine === false ? 'move-opponent' : 'move-self';
    sound.play(kind);
  }
  // Pjäserna återanvänds mellan ritningarna i stället för att skapas om. Annars laddas bilderna om och
  // brädet blinkar till på mobilen varje gång ett drag görs. En pjäs som flyttat glider till sin nya ruta.
  const sq = board.squares();
  const old = new Map([...pieceLayer.children].map(el => [+el.dataset.sq, el]));
  const used = new Set(), wanted = new Set();
  for (let s = 0; s < 64; s++) if (sq[s]) wanted.add(s);
  const animTo = opts.anim ? opts.anim.to : -1;
  const place = (el, s, fromSq = null) => {
    const [x, y] = xy(s);
    const final = `translate(${x * 100}%, ${y * 100}%)`;
    el.dataset.sq = s;
    used.add(el);
    if (el.classList.contains('drag')) {
      // Släppt pjäs: hamnar direkt på rutan, utan att glida tillbaka först.
      el.classList.remove('drag');
      el.style.transition = 'none';
      el.style.transform = final;
      requestAnimationFrame(() => { el.style.transition = ''; });
    } else if (fromSq !== null) {
      const [fx, fy] = xy(fromSq);
      el.style.transition = 'none';
      el.style.transform = `translate(${fx * 100}%, ${fy * 100}%)`;
      requestAnimationFrame(() => requestAnimationFrame(() => { el.style.transition = ''; el.style.transform = final; }));
    } else el.style.transform = final;
  };
  for (const s of wanted) {
    const el = old.get(s);
    if (el && s !== animTo && el.dataset.p === pieceImg(sq[s])) place(el, s);
  }
  for (const s of wanted) {
    if ([...used].some(e => +e.dataset.sq === s)) continue;
    const img = pieceImg(sq[s]);
    let el = s === animTo ? old.get(opts.anim.from) : null;
    if (el && (used.has(el) || el.dataset.p !== img)) el = null;
    // Annars en pjäs av samma slag vars ruta blivit tom, t.ex. tornet vid rockad.
    if (!el) el = [...old.values()].find(e => !used.has(e) && e.dataset.p === img && !wanted.has(+e.dataset.sq)) || null;
    if (el) { place(el, s); continue; }
    el = document.createElement('div');
    el.className = 'pc' + (s === animTo || !old.size ? '' : ' enter');
    el.dataset.p = img;
    el.dataset.type = sq[s].type;
    el.dataset.c = sq[s].color ? 'w' : 'b';
    el.innerHTML = `<img src="${img}" alt="" draggable="false">`;
    pieceLayer.appendChild(el);
    place(el, s, s === animTo ? opts.anim.from : null);
  }
  for (const el of old.values()) if (!used.has(el)) el.remove();
  let html = '';
  for (const a of opts.arrows || []) html += `<polygon points="${arrowPath(a.from, a.to)}" fill="${ARROW[a.kind] || ARROW.best}"/>`;
  if (svg.dataset.h !== html) { svg.dataset.h = html; svg.innerHTML = html; }
  // Märkena: samma SVG-ikoner som i listorna, inne i rutans övre högra hörn (klipps aldrig vid kanten).
  // Ett märke som redan står på samma ruta ritas inte om, så att det inte poppar in igen vid varje ritning.
  const badges = (opts.badges || []).map(b => ({ sq: b.sq, cls: b.kind }));
  if (opts.badge && CLASS_SYM[opts.badge.cls]) badges.push({ sq: opts.badge.sq, cls: opts.badge.cls });
  const keep = new Set();
  for (const { sq: bs, cls } of badges) {
    if (bs === undefined || bs === null || !CLASS_SYM[cls]) continue;
    const [x, y] = xy(bs);
    const key = `${bs}:${cls}:${x}:${y}`;
    keep.add(key);
    if (boardEl.querySelector(`.bslot[data-k="${key}"]`)) continue;
    const slot = document.createElement('div');
    slot.className = 'bslot';
    slot.dataset.k = key;
    slot.style.left = x * 12.5 + '%';
    slot.style.top = y * 12.5 + '%';
    slot.innerHTML = `<div class="badge c-${cls}">${glyph(CLASS_SYM[cls])}</div>`;
    boardEl.appendChild(slot);
  }
  boardEl.querySelectorAll('.bslot').forEach(e => { if (!keep.has(e.dataset.k)) e.remove(); });
}

// Pjäsuppsättningen byttes: alla pjäsbilder byts direkt (de är redan laddade).
function refreshPieces() {
  for (const el of pieceLayer.children) {
    el.dataset.p = pieceUrl(+el.dataset.type, el.dataset.c === 'w');
    el.querySelector('img').src = el.dataset.p;
  }
}

// Vit del från vänster, siffran i den del som leder.
function setEval(cp) {
  const has = cp !== null && cp !== undefined;
  const w = has ? winPct(cp) : 50;
  $('evalfill').style.width = w + '%';
  const t = $('evaltxt');
  t.textContent = has ? evalText(cp) : '';
  t.className = 'etxt ' + (!has || cp >= 0 ? 'w' : 'b');
}

// ---- Ramen: rubrik, coach, dragrad och knapprad ------------------------------------

function header(title, { back = true, close = false, right = [] } = {}) {
  $('app').dataset.area = S.tab;
  $('h-title').textContent = title;
  const b = $('h-back');
  b.hidden = !back;
  b.innerHTML = svgIcon(close ? 'close' : 'back');
  $('h-right').innerHTML = right.map((r, k) => `<button class="hbtn" data-h="${k}" aria-label="${esc(r.label)}">${svgIcon(r.icon)}</button>`).join('');
  $('h-right').querySelectorAll('[data-h]').forEach(e => { e.onclick = () => right[+e.dataset.h].fn(); });
}

function layout({ board = true, evalbar = true, strip = true } = {}) {
  const c = $('app').classList;
  if (!board) $('stage').style.width = '';
  c.toggle('noboard', !board);
  c.toggle('noeval', !evalbar);
  c.toggle('nostrip', !strip);
  fitBoard();
}

// Brädet blir så stort som får plats: hela bredden om höjden räcker, annars mindre, så att coachen,
// dragraden och knapparna alltid syns utan att man behöver scrolla, oavsett telefon. Allt runt brädet har
// fast höjd, så storleken ändras bara när skärmen eller vyn gör det; annars skalas alla pjäser om och blinkar.
function fitBoard() {
  const app = $('app'), sc = $('scroll');
  if (app.classList.contains('noboard') || app.classList.contains('v-home')) return;
  const nav = S.tab === 'review' ? (S.variation ? [S.variation.idx,S.variation.moves.length] : [S.ply,n()]) :
    S.tab === 'coach' && coach?.cg ? [coach.viewK ?? coach.plies(), coach.plies()] : null;
  for (const button of $('stripwrap').querySelectorAll('[data-nav]')) {
    button.disabled = !!nav && (button.dataset.nav === 'prev' ? nav[0] <= 0 : nav[0] >= nav[1]);
  }
  const outer = el => {
    if (!el.offsetHeight) return 0;
    const cs = getComputedStyle(el);
    return el.offsetHeight + parseFloat(cs.marginTop) + parseFloat(cs.marginBottom);
  };
  // Rader i panelen med klassen fit (t.ex. öppningsnamnet under ett coachparti) ska också synas utan scroll.
  // Ge förklaringen minst en läsbar del av skärmen även när brädet annars fyller höjden.
  const cb = outer($('coachbox'));
  const stageOnly = ['evalh', 'pbar-top', 'pbar-bot', 'captured', 'stripwrap'].reduce((sum, id) => sum + outer($(id)), 0)
    + cb + (app.classList.contains('nostrip') ? 8 : 0);
  let size;
  if (WIDE.matches) {
    // Brett fönster: brädet till vänster och panelen till höger, som en enhet mitt i fönstret.
    const head = $('h-title').parentElement.offsetHeight;
    const css = getComputedStyle(app);
    const room = app.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight) - (matchMedia('(max-height:540px)').matches ? 332 : 428);
    size = Math.floor(Math.min(room, Math.max(134, app.clientHeight - head - stageOnly - 16 - parseFloat(getComputedStyle(app).paddingTop))));
  } else if (app.classList.contains('phone-review')) {
    if (app.classList.contains('reading')) return;
    const explaining = app.classList.contains('explaining');
    const panelSpace = explaining ? Math.max(168, Math.round(sc.clientHeight * .42)) : $('panel').offsetHeight;
    const width = Math.min(540, sc.clientWidth - 16);
    size = Math.floor(Math.min(width, Math.max(138, sc.clientHeight - stageOnly - panelSpace - 2)));
  } else {
    const others = stageOnly + [...$('panel').querySelectorAll('.fit')].reduce((sum, el) => sum + outer(el), 0);
    size = Math.floor(Math.min(sc.clientWidth - 24, Math.max(220, sc.clientHeight - others - 4)));
  }
  if (boardEl.style.width !== size + 'px') boardEl.style.width = size + 'px';
  $('stage').style.width = WIDE.matches ? size + 'px' : '';
  if (!$('app').classList.contains('nostrip')) stripEdges();
  fitOptional();
  fitBubbles();
}

// Panelinnehåll med klassen optional visas bara om det får plats helt, annars syns en halvt avklippt rad.
function fitOptional() {
  if (WIDE.matches) { $('panel').querySelectorAll('.optional').forEach(el => { el.hidden = false; }); return; }
  const limit = $('scroll').getBoundingClientRect().bottom;
  for (const el of $('panel').querySelectorAll('.optional')) {
    el.hidden = false;
    el.hidden = el.getBoundingClientRect().bottom > limit + 1;
  }
}

// Coachrutan har fast höjd. Får bubblorna inte plats tas de äldsta bort, och en ensam lång bubbla får mindre text.
function fitBubbles() {
  const bb = $('coachbox').querySelector('.bubbles');
  if (!bb || $('app').classList.contains('noboard')) return;
  const room = bb.clientHeight;
  const gap = parseFloat(getComputedStyle(bb).rowGap) || 0;
  // scrollHeight: en ensam bubbla krymper till rutans höjd, så offsetHeight visar inte att texten inte får plats.
  const used = () => [...bb.children].reduce((sum, el) => sum + Math.max(el.offsetHeight, el.scrollHeight) + gap, -gap);
  while (bb.children.length > 1 && used() > room) bb.firstElementChild.remove();
  const one = bb.firstElementChild;
  if (one && used() > room) one.classList.add('tight');
}

const avatar = () => `<div class="avatar"><img src="icons/icon-180.png" alt=""></div>`;
function bubbleHtml(head, txt, ev = null, tone = '') {
  const pill = ev === null || ev === undefined ? '' : `<span class="ev${ev < 0 ? ' neg' : ''}">${evalText(ev)}</span>`;
  return `<div class="bubble ${tone}">${head ? `<div class="head">${head}${pill}</div>` : ''}${txt ? `<div class="txt">${txt}</div>` : ''}</div>`;
}
function setCoach(bubbles) { $('coachbox').innerHTML = `${avatar()}<div class="bubbles">${bubbles}</div>`; fitBubbles(); }

// items: {label, fn, primary, danger, icon, disabled, on} eller {ask: text}
function setBar(items) {
  const bar = $('bar');
  const clean = l => l.replace(/^[^\p{L}\d]+\s*/u, '');
  const icons = items.filter(i => !i.primary && !i.ask), main = items.filter(i => i.primary), asks = items.filter(i => i.ask);
  let h = asks.map(i => `<p class="ask">${esc(i.ask)}</p>`).join('');
  const all = [...icons, ...main];
  const two = icons.some(i => clean(i.label).length > 10);
  all.forEach((it, k) => {
    const label = clean(it.label);
    if (it.star) {
      h += `<button class="abtn star${it.on ? ' on' : ''}" data-b="${k}" aria-pressed="${!!it.on}"><span class="icw">${icon('best', 'cbadge')}</span><span class="lbl">${esc(label)}</span></button>`;
    } else if (it.primary) {
      const cls = ['gbtn', !icons.length ? 'full' : '', it.danger ? 'red' : '', label.length > 11 ? 'long' : ''].join(' ');
      h += `<button class="${cls}" data-b="${k}">${esc(label)}</button>`;
    } else {
      h += `<button class="abtn${it.danger ? ' danger' : ''}${it.on ? ' on' : ''}${it.cls ? ' ' + it.cls : ''}" data-b="${k}"${it.disabled ? ' disabled' : ''}><span class="icw">${svgIcon(it.icon || iconFor(label))}</span><span class="lbl">${esc(label)}</span></button>`;
    }
  });
  bar.classList.toggle('two', two);
  bar.innerHTML = h;
  requestAnimationFrame(fitBoard);
  bar.querySelectorAll('[data-b]').forEach(e => { e.onclick = () => all[+e.dataset.b].fn(); });
}

// ---- Startsidan --------------------------------------------------------------------

// Övningarna i Träning, grupperade efter syfte. [läge, ikon, färg, namn, undertext]
const TRAIN_GROUPS = [
  ['Träna taktik', [['tactics', 'puzzle', '#5b8bb0', 'Pussel', 'Taktik på din nivå'], ['rush', 'bolt', '#d08a2a', 'Pussel Rush', 'Så många du hinner'],
    ['patterns', 'target', '#b8534a', 'Vanliga fel', 'Mönster du missar oftast']]],
  ['Lär av mina partier', [['mistakes', 'repeat', '#ca5a3a', 'Mina misstag', 'Dina fel och missade gåvor'], ['stats', 'chart', '#4b8a87', 'Statistik', 'Framsteg över tid']]],
  ['Lära sig', [['lessons', 'book', '#7a6aa8', 'Lektioner', 'Ett mönster i taget'], ['openings', 'list', '#a88865', 'Öppningar', 'Dina linjer, drag för drag'],
    ['endgames', 'crown', '#6d7789', 'Slutspel', 'Matta och vinn slutspel']]],
];
const TRAIN_NAMES = Object.fromEntries(TRAIN_GROUPS.flatMap(([, items]) => items.map(([k, , , name]) => [k, name])).concat([['plan', 'Dagens pass'], ['gifts', 'Missade gåvor']]));

// Bottenmenyn på startsidorna: Start, Granska, Coach och Träning.
function setTabbar(active) {
  const tb = $('tabbar');
  tb.hidden = !active;
  if (!active) return;
  const items = [['start', 'home', 'Start'], ['review', 'review', 'Granska'], ['coach', 'knight', 'Coach'], ['train', 'target', 'Träning']];
  tb.innerHTML = items.map(([k, ic, label]) => `<button data-tab="${k}" ${k === active ? 'aria-current="page"' : ''} class="${k === active ? 'on' : ''}">${svgIcon(ic)}<span>${label}</span></button>`).join('');
  tb.querySelectorAll('[data-tab]').forEach(b => {
    b.onclick = () => {
      const k = b.dataset.tab;
      if (k === 'start' || k === 'train') { S.hub = k; openTab('home'); }
      else if (k === 'review') (S.game ? openTab('review') : openFetch());
      else openTab('coach');
    };
  });
}

function renderHome(resetScroll = true) {
  const oldTop = $('scroll').scrollTop;
  const hub = S.hub || 'start';
  header(hub === 'train' ? 'Träning' : 'Schackreview', { back: false, right: [
    { icon: 'person', label: 'Mina konton', fn: openAccounts }, { icon: 'gear', label: 'Inställningar', fn: openSettings }] });
  const home = $('home');
  home.innerHTML = hub === 'train' ? trainHubHtml() : startHubHtml();
  const on = (id, f) => { const e = $(id); if (e) e.onclick = f; };
  on('h-review', () => (S.game ? openTab('review') : openFetch()));
  on('h-coach', () => openTab('coach'));
  on('h-acct', openAccounts);
  on('h-fetch', () => openFetch(!S.game));
  $('h-title').innerHTML = '<img class="brand-mark" src="icons/icon-180.png" alt="">Schackreview';

  $('scroll').scrollTop = resetScroll ? 0 : oldTop;
  on('h-train', () => { S.hub = 'train'; renderHome(); });
  on('h-plan', () => openTab('train', 'plan'));
  home.querySelectorAll('[data-m]').forEach(e => { e.onclick = () => openTab('train', e.dataset.m); });
  $('bar').innerHTML = '';
  setTabbar(hub);
  if (hub === 'train' && !trainer) loadData().then(() => { if (S.tab === 'home' && S.hub === 'train') renderHome(false); }).catch(() => { if (S.hub === 'train' && S.tab === 'home') toast('Kunde inte läsa träningsdata. Välj en övning för att försöka igen.'); });
}

function startHubHtml() {
  const h = S.game?.headers, mine = activeAccounts(), st = store.get('traning', {});
  const days = streakDays(st);
  return `<div class="vista">
    <div class="kicker">${svgIcon('review')} Partianalys</div>
    <h2>${h ? 'Fortsätt granska' : 'Granska ditt parti'}</h2>
    <p>${h ? esc(h.White || 'Vit')+' mot '+esc(h.Black || 'Svart') : 'Se dina bästa drag och lär av dina misstag med Stockfish.'}</p>
    <div class="actions"><button id="h-review">${svgIcon(h?'play':'search')}${h?'Fortsätt':'Hämta parti'}</button>
    <button id="h-fetch">${svgIcon(h?'search':'paste')}${h?'Nytt parti':'Klistra in PGN'}</button></div>
  </div>
  <div class="sectionline"><h2>Träna schack</h2><button id="h-train">All träning</button></div>
  <div class="modes">
   <button id="h-coach"><i>${svgIcon('knight')}</i><span><b>Spela med coach</b><small>${esc(coachSub())}</small></span></button>
   <button data-m="tactics"><i>${svgIcon('puzzle')}</i><span><b>Lös pussel</b><small>Öva taktik på din nivå</small></span></button>
   <button id="h-plan"><i>${svgIcon('calendar')}</i><span><b>Dagens pass</b><small>30 min anpassad träning</small></span></button>
  </div>
  <div class="sectionline"><h2>Dina framsteg</h2><button data-m="stats">Statistik</button></div>
  <div class="progressrow">
    <button data-m="tactics">${svgIcon('trophy')}<span>Pusselrating<b>${Math.round(st.puzzle_rating||600)}</b></span></button>
    <button data-m="stats">${svgIcon('fire')}<span>Träningssvit<b>${days} ${days===1?'dag':'dagar'}</b></span></button>
    <button id="h-acct">${svgIcon('person')}<span>Chess.com<b>${mine.length?esc(mine.join(', ')):'Välj konto'}</b></span></button>
  </div>`;
}
function coachSub() {
  if (coach?.cg && !coach.cg.over) return 'Fortsätt partiet · nivå ' + coach.cg.elo;
  const c = store.get('coach_prefs', null);
  return c && c.elo ? `Senast: nivå ${c.elo}${c.tc && c.tc !== 'none' ? ', ' + c.tc.replace('+', ' + ') : ''}` : 'Ett parti mot coachen på din nivå';
}
function trainSub() {
  const st = store.get('traning', {});
  return `Pusselrating ${Math.round(st.puzzle_rating || 600)}` + (streakDays(st) ? ` · ${streakDays(st)} dagar i rad` : '');
}
function streakDays(st) {
  const days = st.days || {};
  let n = 0;
  const d = new Date(), key = () => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  if (!days[key()]) d.setDate(d.getDate() - 1);
  while (days[key()]) { n++; d.setDate(d.getDate() - 1); }
  return n;
}

// Träningsnavet: ett stort huvudval (Dagens pass), framstegen direkt synliga och några få kort per syfte.
function trainHubHtml() {
  const st = store.get('traning', {});
  const nextUp = trainer?.nextGoal();
  const started = trainer?.planGoals().some(([,done,goal]) => goal && done > 0) || false;
  const complete = !!trainer && !nextUp;
  const streak = streakDays(st);
  const due = trainer ? trainer.dueMistakes().length : null;
  let html = `<div class="vista practice"><div class="kicker">${svgIcon('target')}Träning</div>
    <h2>${complete ? 'Passet är klart' : started ? 'Fortsätt träna' : 'Dagens pass'}</h2>
    <p>${esc(complete ? 'Alla dagens träningsmål är avklarade.' : started ? 'Nästa övning · '+nextUp : 'Öva i cirka 30 minuter med uppgifter anpassade efter dina partier.')}</p>
    <div class="actions"><button id="h-plan">${svgIcon('play')}${complete ? 'Visa pass' : started ? 'Fortsätt' : 'Starta pass'}</button></div></div>
    <div class="progressrow trainingStats">
      <button data-m="tactics">${svgIcon('trophy')}<span>Pusselrating<b>${Math.round(st.puzzle_rating || 600)}</b></span></button>
      <button data-m="stats">${svgIcon('fire')}<span>Träningssvit<b>${streak} ${streak === 1 ? 'dag' : 'dagar'}</b></span></button>
      <button data-m="mistakes">${svgIcon('repeat')}<span>Att repetera<b>${due ?? '–'} misstag</b></span></button>
    </div>`;
  let delay = 0;
  for (const [title, items] of TRAIN_GROUPS) {
    html += `<h2>${esc(title)}</h2><div class="tiles">`;
    for (const [k, ic, color, name, sub] of items) {
      const badgeTxt = k === 'mistakes' && due ? `<span class="due">${due} idag</span>` : '';
      html += `<button class="tile" data-m="${k}" style="animation-delay:${delay += 25}ms"><span class="ti" style="--tone:${color}">${svgIcon(ic)}</span><b>${name}</b><span>${sub}</span>${badgeTxt}</button>`;
    }
    html += '</div>';
  }
  return html;
}

// ---- Inställningar ------------------------------------------------------------------

let pieceRequest = 0;
function openSettings(section = null) {
  const P = prefs();
  const seg = (key, opts) => `<div class="seg" data-pref="${key}">${opts.map(([v, l]) => `<button data-v="${v}" class="${String(P[key]) === String(v) ? 'on' : ''}">${l}</button>`).join('')}</div>`;
  const sw = (key, on) => `<label class="sw"><input type="checkbox" data-pref-sw="${key}"${on ? ' checked' : ''}><span></span></label>`;
  const themes = THEMES.map(t => `<button data-theme="${t.key}" class="${P.theme === t.key ? 'on' : ''}"><i style="background-image:url('${t.img}')"></i>${t.name}</button>`).join('');
  const sets = PIECE_SETS.map(s => `<button data-pieces="${s.key}" class="${P.pieces === s.key ? 'on' : ''}"><span class="prev">${['wK', 'wQ', 'bN', 'bP'].map(c => `<img src="${pieceCode(c, s.key)}" alt="">`).join('')}</span>${s.name}<small>${esc(s.by)} · ${s.lic}</small></button>`).join('');
  const packs = sound.PACKS.map(p => `<option value="${p.key}"${P.pack === p.key ? ' selected' : ''}>${esc(p.name)}</option>`).join('');
  sheet('Inställningar', `
    <div class="set-h">Brädet</div><div class="themes">${themes}</div>
    <div class="set-h">Pjäser</div><div class="psets">${sets}</div>
    <div class="set-h">Ljud</div>
    <div class="setlist">
      <div class="setrow"><b>Dragljud</b>${sw('sound', P.sound)}</div>
      <div class="setrow"><b>Ljudpaket</b><select class="field" id="s-pack" style="width:auto;height:44px;font-size:16px">${packs}</select></div>
      <div class="setrow"><b>Volym</b><input type="range" class="vol" id="s-vol" min="0" max="100" value="${Math.round(P.volume * 100)}" style="--p:${Math.round(P.volume * 100)}%"></div>
      <div class="setrow"><span><b>Testa</b><small>Drag, slag, rockad, schack, matt</small></span><button class="btn small" id="s-test">${svgIcon('sound')}Spela</button></div>
    </div>
    <div class="set-h">Visning</div>
    <div class="setlist">
      <div class="setrow"><b>Färgtema</b>${seg('scheme', [['auto', 'Auto'], ['dark', 'Mörkt'], ['light', 'Ljust']])}</div>
      <div class="setrow"><b>Koordinater</b>${sw('coords', P.coords)}</div>
    </div>
    <div class="set-h">Granskning</div>
    <div class="setlist">
      <div class="setrow"><span><b>Tempo för Nästa fel</b><small>Hur fort partiet spelas fram</small></span>${seg('replay', [['fast', 'Snabbt'], ['normal', 'Normalt'], ['slow', 'Lugnt']])}</div>
    </div>
    <div class="set-h" id="s-about">Om och licenser</div>
    <div class="lic">${licensesHtml()}</div>`);
  const body = $('sheet-body');
  body.querySelectorAll('.setrow').forEach(row => {
    const control = row.querySelector('input,select');
    if (control) control.setAttribute('aria-label',row.querySelector('b').textContent);
  });
  const pressed = (b, active) => {
    b.classList.toggle('on', active);
    b.setAttribute('aria-pressed', String(active));
  };
  body.querySelectorAll('[data-theme], [data-pieces], [data-pref] button').forEach(b => pressed(b, b.classList.contains('on')));
  body.querySelectorAll('[data-theme]').forEach(b => { b.onclick = () => { setPref('theme', b.dataset.theme); body.querySelectorAll('[data-theme]').forEach(x => pressed(x, x === b)); }; });
  body.querySelectorAll('[data-pieces]').forEach(b => {
    b.onclick = async () => {
      body.querySelectorAll('[data-pieces]').forEach(x => pressed(x, x === b));
      const request = ++pieceRequest;
      await preloadPieces(b.dataset.pieces);
      if (request !== pieceRequest) return;
      setPref('pieces', b.dataset.pieces);
    };
  });
  body.querySelectorAll('[data-pref]').forEach(g => g.querySelectorAll('button').forEach(b => {
    b.onclick = () => { setPref(g.dataset.pref, b.dataset.v); g.querySelectorAll('button').forEach(x => pressed(x, x === b)); };
  }));
  body.querySelectorAll('[data-pref-sw]').forEach(c => { c.onchange = () => setPref(c.dataset.prefSw, c.checked); });
  $('s-pack').onchange = e => { setPref('pack', e.target.value); stopDemo(); demo.push(setTimeout(() => sound.play('move-self', true), 250)); };
  $('s-vol').oninput = e => { e.target.style.setProperty('--p', e.target.value + '%'); setPref('volume', +e.target.value / 100); };
  $('s-vol').onchange = () => sound.play('move-self', true);
  const demo = [];
  const stopDemo = () => demo.splice(0).forEach(clearTimeout);
  onSheetClose = stopDemo;
  $('s-test').onclick = () => {
    stopDemo();
    ['move-self','capture','castle','move-check','mate'].forEach((k,i) => demo.push(setTimeout(() => sound.play(k,true),i*420)));
  };
  if (section === 'about') $('s-about').scrollIntoView();
}

function licensesHtml() {
  return `<p>Schackreview är en privat hobbyapp. Allt räknas i webbläsaren och inga uppgifter skickas någonstans utom till chess.com när du hämtar partier.</p>
    <p><b>Stockfish 18</b> (stockfish.js av Nathan Rugg), GPL-3.0. <b>chess.js</b> 1.4, BSD-2-Clause.</p>
    <p><b>Pjäser</b> Jade är skapad för Schackreview. Från Lichess: Cburnett (Colin M.L. Burnett) och Merida (Armando H. Marroquin), GPLv2+; Chessnut (Alexis Luengas), Apache 2.0; Rhosgfx (RhosGFX), CC0.</p>
    <p><b>Ljud:</b> appens egna räknas fram i appen. Lichess-paketen SFX, Piano, NES och Futuristic är gjorda av Enigmahack, AGPLv3+.</p>
    <p><b>Pussel och öppningsnamn:</b> Lichess databas (CC0). <b>Brädteman:</b> egna, räknade med brus.</p>
    <p>Licenstexterna finns i appens mapp (README.md, pieces/LICENSES, sounds/lichess, js/*-LICENSE/COPYING).</p>`;
}

onPrefs(k => {
  if (k === 'pieces') { refreshPieces(); if (S.tab === 'home') renderHome(false); else render(); }
  if (k === 'coords' || k === 'theme') fitBoard();
});

// ---- Granskningen ---------------------------------------------------------------

const n = () => (S.game ? S.game.moves.length : 0);
const isMine = i => S.me === null || S.game.boards[i].turn === S.me;

function explained(i) {
  if (!S.cache[i]) S.cache[i] = deepExplain(S.game.boards[i], S.game.moves[i], S.plies[i], S.me);
  return S.cache[i];
}

function render(anim) {
  $('app').classList.toggle('v-home', S.tab === 'home');
  $('app').classList.toggle('v-review', S.tab === 'review');
  if (S.tab !== 'coach') $('app').classList.remove('players');
  $('app').classList.toggle('phone-review', S.tab === 'review' && !!S.game && !S.retry && !S.variation && !WIDE.matches);
  const explaining = S.tab === 'review' && S.explainOpen && !S.retry && !S.variation && !WIDE.matches;
  if (!S.explainOpen || S.tab !== 'review') S.reading = false;
  $('app').classList.toggle('explaining', explaining);
  $('app').classList.toggle('reading', explaining && S.reading);
  if (S.tab === 'home') {
    $('app').classList.remove('noboard');
    renderHome();
    if (S.restoreScroll) { $('scroll').scrollTop = S.restoreScroll; S.restoreScroll = 0; }
    return;
  }
  if (S.tab !== 'review') return act() ? (drawTrain(anim), trainPanel()) : null;
  header('Partigranskning', { right: [{ icon: 'flip', label: 'Vänd brädet', fn: () => { S.flipped = !S.flipped; placeSquares(); render(); } },
    { icon: 'search', label: 'Hämta parti', fn: openFetch }] });
  if (S.retry) return renderRetry();
  if (S.variation) return renderVariation(anim);
  if (!S.game) {
    layout({ evalbar: false, strip: false });
    draw(new Board(), { sound: false });
    return renderEmpty();
  }
  layout();
  const p = S.ply, i = p - 1;
  const info = p > 0 && S.plies ? S.plies[i] : null;
  let board = S.game.boards[p], arrows = [], last = p > 0 ? S.game.moves[i] : null, badge = null, lastCls = info ? info.cls : null, tints = {};
  if (info) badge = { sq: S.game.moves[i].to, cls: info.cls };
  const best = bestAlt(i);
  // Brädet visar alltid först draget som spelades. Det bättre draget visas bara när du ber om det (★ eller
  // fliken Bättre drag), så att det aldrig ser ut som att två drag hänt på en gång.
  if (info && S.star && best) {
    board = S.game.boards[i].pushed(best);
    last = best; lastCls = null; badge = { sq: best.to, cls: 'best' }; tints = { [best.to]: 'good' };
    arrows = [{ from: best.from, to: best.to, kind: 'best' }];
    if (anim !== 'star') anim = null;
  } else if (info && S.explainOpen && S.step === 'best' && best) {
    board = S.game.boards[i];
    arrows = [{ from: best.from, to: best.to, kind: 'best' }];
    last = null; badge = null; anim = null;
  } else if (info && S.explainOpen && S.step === 'reply' && info.reply_pv.length) {
    arrows = [{ from: info.reply_pv[0].from, to: info.reply_pv[0].to, kind: 'threat' }];
  }
  if (anim === 'star') {
    // Förhandsvisning: ställningen före draget först, sedan glider det bästa draget fram.
    draw(S.game.boards[i], { sound: false });
    requestAnimationFrame(() => draw(board, { last, badge, tints, arrows, anim: best, mine: isMine(i) }));
  } else draw(board, { last, lastCls, badge, arrows, tints, anim, mine: i < 0 || isMine(i) });
  setEval(S.plies ? (p > 0 ? ((S.star || (S.explainOpen && S.step === 'best')) && best ? info.cp_before : S.plies[i].cp_after) : S.plies[0]?.cp_before) : null);
  renderReview();
}

// Det bättre draget vid ply-index i, om det inte var draget som spelades (och inte bok eller tvingat).
function bestAlt(i) {
  if (i < 0 || !S.plies || !S.plies[i]) return null;
  const info = S.plies[i];
  if (S.game.sans[i].endsWith('#') || !info.best || info.best.eq(S.game.moves[i]) || info.cls === 'book' || info.cls === 'forced' || !S.game.boards[i].isLegal(info.best)) return null;
  return info.best;
}

function renderEmpty() {
  setCoach(bubbleHtml('Hej!', 'Hämta ett parti från chess.com så går vi igenom det tillsammans. Jag visar vad som hände och vad som hade varit bättre.'));
  setStrip('',null);
  $('panel').innerHTML = '';
  setBar([{ label: 'Hämta parti', fn: openFetch, primary: true }]);
}

function stripHtml() {
  let h = '';
  S.game.sans.forEach((san, i) => {
    const b = S.game.boards[i];
    const num = b.turn ? `<span class="n">${b.fullmoveNumber}.</span>` : (i === 0 ? `<span class="n">${b.fullmoveNumber}…</span>` : '');
    const cls = S.plies[i].cls;
    const col = ['inaccuracy', 'mistake', 'miss', 'blunder'].includes(cls) ? ' t-' + cls : '';
    const current = S.ply === i + 1;
    const label = `${b.fullmoveNumber}. ${b.turn ? 'Vit' : 'Svart'} ${san}, ${CLASS_SV[cls][1]}`;
    h += `<button type="button" class="mv${current ? ' cur' : ''}${col}" data-ply="${i+1}" aria-current="${current}" aria-label="${esc(label)}" tabindex="${current || (!S.ply && !i) ? 0 : -1}">${num}${STRIP_BADGES.has(cls) ? icon(cls) : ''}${figHtml(san)}</button>`;
  });
  return h;
}

function setStrip(html, onPick, showMoves = false) {
  moveListButton.hidden = !showMoves || WIDE.matches;
  const st = $('strip');
  const focused = st.contains(document.activeElement);
  const keep = st.scrollLeft;
  if (st.dataset.h !== html) { st.dataset.h = html; st.innerHTML = html; st.scrollLeft = keep; }
  const cur = st.querySelector('.cur');
  if (focused && showMoves) (cur || st.querySelector('button'))?.focus({preventScroll:true});
  if (!cur && onPick) st.scrollLeft = 0;
  if (cur) {
    const left = st.scrollLeft + cur.getBoundingClientRect().left - st.getBoundingClientRect().left
      + (cur.offsetWidth - st.clientWidth) / 2;
    st.scrollTo({ left, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches || Math.abs(left - keep) > 400 ? 'auto' : 'smooth' });
  }
  st.onclick = e => { const m = e.target.closest('[data-ply]'); if (m && (e.detail === 0 || !m.classList.contains('off')) && onPick) onPick(+m.dataset.ply); };
  stripEdges();
}

// Poster som bara delvis syns i dragraden göms, så att ingen post står halvt avklippt vid pilarna.
function stripEdges() {
  const st = $('strip');
  const sr = st.getBoundingClientRect();
  if (!sr.width) return;
  for (const el of st.children) {
    const r = el.getBoundingClientRect();
    el.classList.toggle('off', r.left < sr.left - 1 || r.right > sr.right + 1);
  }
}
let stripRaf = 0;
$('strip').addEventListener('scroll', () => { cancelAnimationFrame(stripRaf); stripRaf = requestAnimationFrame(stripEdges); }, { passive: true });
addEventListener('resize', () => requestAnimationFrame(stripEdges));

function sectionsHtml(sections) {
  return sections.map(([title, items, kind]) => {
    const color = kind === 'threat' ? 'var(--danger)' : kind === 'best' ? 'var(--accent)' : kind === 'warn' ? 'var(--c-mistake)' : 'var(--muted)';
    const ps = items.map(t => {
      const sub = t.startsWith('  ');
      const step = sub && /^ {2}\d+\./.test(t);
      return `<p class="${step ? 'step' : sub ? 'sub' : ''}">${esc(t.trim())}</p>`;
    }).join('');
    return `<div class="sec"><h4><span class="dot" style="background:${color}"></span>${esc(title)}</h4>${ps}</div>`;
  }).join('');
}

// Återanvänd samma drag och klassificeringar i datorvyn som på mobilen.
function ledgerRows(boards, include = null) {
  let rows = '', previous = null, needsBlack = false;
  for (const move of $('strip').querySelectorAll('.mv[data-ply]')) {
    const k = Number(move.dataset.ply), b = boards[k-1];
    if (include && !include.has(k)) continue;
    if (b.fullmoveNumber !== previous) {
      if (needsBlack) rows += '<span></span>';
      rows += `<span>${b.fullmoveNumber}.</span>`;
      if (!b.turn) rows += '<span></span>';
    }
    const copy = move.cloneNode(true);
    copy.querySelector('.n')?.remove();
    copy.classList.remove('off');
    const label = move.getAttribute('aria-label');
    rows += `<button type="button" data-jump="${k}" class="${copy.className}" aria-current="${move.classList.contains('cur')}"${label ? ' aria-label="'+esc(label)+'"' : ''}>${copy.innerHTML}</button>`;
    previous = b.fullmoveNumber;
    needsBlack = b.turn;
  }
  return rows ? '<span></span><span>Vit</span><span>Svart</span>' + rows : '';
}

function bindLedger(turns, pick) {
  if (!turns) return;
  turns.onclick = event => {
    const button = event.target.closest('[data-jump]');
    if (button) pick(Number(button.dataset.jump));
  };
  const cur = turns.querySelector('.cur');
  turns.scrollTop = cur ? cur.offsetTop - turns.clientHeight/2 + cur.offsetHeight/2 : 0;
}

function moveLedger(panel, boards, pick) {
  if (!WIDE.matches) return;
  const rows = ledgerRows(boards);
  panel.insertAdjacentHTML('beforeend', `<section class="ledger"><h3>${svgIcon('list')}Draglista</h3>
    ${rows ? '<div class="turns">'+rows+'</div>' : '<p>Här visas dragen när partiet börjar.</p>'}</section>`);
  bindLedger(panel.querySelector('.turns'), pick);
}

function openMoveList() {
  stopReplay();
  const mistakes = new Set(mistakePlies());
  const label = S.me === null ? 'Misstag' : 'Mina fel';
  sheet('Draglista', `<div class="move-jumps">
    <button class="btn" id="jump-first">Start</button>
    <button class="btn" id="jump-last">Slut</button>
    <button class="btn" id="jump-errors" aria-pressed="false"${mistakes.size ? '' : ' disabled'}>${label} (${mistakes.size})</button>
    </div><div class="turns mobile-turns"></div>`);
  const jump = k => {
    closeSheet();
    S.star = false; S.notice = null; S.explainOpen = false;
    go(k, false);
  };
  $('jump-first').onclick = () => jump(0);
  $('jump-last').onclick = () => jump(n());
  const toggle = $('jump-errors'), turns = $('sheet-body').querySelector('.mobile-turns');
  function show(onlyErrors) {
    toggle.setAttribute('aria-pressed', String(onlyErrors));
    turns.innerHTML = ledgerRows(S.game.boards, onlyErrors ? mistakes : null);
    bindLedger(turns, jump);
  }
  toggle.onclick = () => show(toggle.getAttribute('aria-pressed') !== 'true');
  show(false);
}

function renderReview() {
  const p = S.ply, i = p - 1;
  const phone = $('app').classList.contains('phone-review');
  if (phone) {
    $('h-title').innerHTML = 'Granskning <span class="position-count">' + p + ' / ' + n() + '</span>';
    $('app').style.setProperty('--review-progress', 100 * p / n() + '%');
  }
  setStrip(stripHtml(), k => go(k), true);
  let panel = '';
  const info = p > 0 ? S.plies[i] : null;
  const best = bestAlt(i);
  if (S.notice) {
    setCoach(bubbleHtml(`${icon('best', 'cbadge')}<span class="t">${esc(S.notice[0])}</span>`, esc(S.notice[1]), null, 'good'));
  } else if (!info) {
    setCoach(bubbleHtml('Partiet börjar', 'Svep på brädet eller tryck på Nästa.'));
  } else if (S.star && best) {
    const b = S.game.boards[i];
    const txt = esc(describeMove(b, best));
    const after = b.pushed(best);
    const why = `${txt.charAt(0).toUpperCase() + txt.slice(1)}${after.isCheckmate() ? '. Det är matt' : ''}. `
      + `Värdering före draget ${evalText(info.cp_before)}, efter ${figHtml(S.game.sans[i])} ${evalText(info.cp_after)}.`;
    setCoach(bubbleHtml(`${icon('best', 'cbadge')}<span class="t">Bättre var ${figHtml(b.san(best))}</span>`, why, info.cp_before, 'good'));
  } else {
    const b = S.game.boards[i], mv = S.game.moves[i];
    const what = S.game.sans[i].endsWith('#') ? 'schackmatt' : info.cls === 'book' && info.last_book ? 'sista bokdraget' : CLASS_SV[info.cls][0];
    const head = `${icon(info.cls, 'cbadge')}<span class="t">${figHtml(S.game.sans[i])} är ${what}</span>`;
    setCoach(bubbleHtml(head, esc(shortLine(b, mv, info, S.me)), info.cp_after));
  }
  if (phone) {
    const card = $('coachbox').querySelector('.bubble');
    card.dataset.grade = S.star ? 'best' : info?.cls || 'start';
    if (info && !S.notice && !S.star) {
      const by = i % 2 ? 'Svart' : 'Vit';
      card.querySelector('.head').insertAdjacentHTML('beforebegin', '<div class="move-by">' + by + ' · Drag ' + (Math.floor(i / 2) + 1) + '</div>');
    }
  }
  if (info && S.explainOpen) {
    const d = explained(i);
    const mover = S.me !== null && isMine(i) ? 'Ditt drag' : 'Draget';
    // Inledningen återger ibland hela första punkten i genomgången.
    const move = d.sections.filter(s => !s[2] || s[2] === 'warn')
      .map(([title, items, kind]) => [title, items.filter(text => !d.coach.includes(text.trim())), kind])
      .filter(([, items]) => items.length);
    const groups = {
      move, reply: d.sections.filter(s => s[2] === 'threat'),
      best: best ? d.sections.filter(s => s[2] === 'best') : []
    };
    if (!groups[S.step].length) S.step = 'move';
    const steps = [['move',mover],['reply','Svaret'],['best','Bättre drag']].filter(([key]) => key === 'move' || groups[key].length);
    const tabs = steps.map(([key,label]) => `<button data-step="${key}" aria-pressed="${S.step === key}" class="${S.step === key ? 'on' : ''}">${label}</button>`).join('');
    panel += `<div class="pad"><div class="explain">
      ${steps.length > 1 ? `<div class="steps" role="group" aria-label="Visa förklaring">${tabs}</div>` : ''}
      ${S.step === 'move' ? `<p class="lead">${esc(d.coach)}</p>` : ''}
      ${sectionsHtml(groups[S.step])}`;
    if (S.step === 'reply' && d.reply_pv.length > 1) panel += `<div class="actions"><button class="btn" id="a-line" data-line="reply">${svgIcon('play')}Spela upp svaret</button></div>`;
    if (S.step === 'best' && d.best_pv.length > 1) panel += `<div class="actions"><button class="btn go" id="a-line" data-line="best">${svgIcon('play')}Spela upp det bättre draget</button></div>`;
    panel += '</div></div>';
  }
  if (!S.explainOpen) panel += `<section class="overview">
    <h3>${svgIcon('chart')}Partiöversikt<button id="details">Detaljer</button></h3>
    ${summaryHtml()}<div class="trend"><div>Värdering <b>${evalText(info ? info.cp_after : S.plies[0].cp_before)}</b></div>
    ${graphSvg().replace('id="graph"', 'id="trendgraph"').replace('</svg>', '<line x1="'+(400*p/n())+'" x2="'+(400*p/n())+'" y1="0" y2="96" stroke="#1b9476" stroke-width="3"/></svg>')}
    <input id="scrub" style="--p:${100*p/n()}%" aria-label="Gå till drag" type="range" min="0" max="${n()}" value="${p}"></div></section>`;
  const el = $('panel');
  if (!!el.querySelector('.explain') !== S.explainOpen) el.scrollTop = 0;

  el.innerHTML = panel;
  if (!phone && !S.explainOpen) {
    const comment = $('coachbox').querySelector('.bubble').cloneNode(true);
    comment.classList.add('side-comment');
    el.prepend(comment);
    if (comment.offsetHeight) el.scrollTop = 0;
  }
  const line = $('a-line');
  if (line) line.onclick = () => playLine(line.dataset.line);
  el.querySelectorAll('[data-step]').forEach(b => { b.onclick = () => {
    S.step = b.dataset.step;
    S.star = false;
    render();
    el.scrollTop = 0;
    el.querySelector('[data-step].on')?.focus({preventScroll:true});
  }; });
  bindSummary(el);
  if (!S.explainOpen) {
    $('details').onclick = openSummary;
    $('scrub').oninput = e => {
      const k = +e.target.value;
      e.target.style.setProperty('--p', 100 * k / n() + '%');
      if (!phone) return;
      const marker = $('trendgraph').lastElementChild;
      for (const attr of ['x1','x2']) marker.setAttribute(attr, 400 * k / n());
      const preview = el.querySelector('.trend>div');
      preview.textContent = k ? Math.ceil(k / 2) + (k % 2 ? '. ' : '… ') + S.game.sans[k-1] : 'Start';
      preview.classList.add('seeking');
    };
    const finishSeek = () => el.querySelector('.trend>div')?.classList.remove('seeking');
    $('scrub').onpointerup = finishSeek;
    $('scrub').onpointercancel = finishSeek;
    $('scrub').onchange = e => { go(+e.target.value,false); $('scrub')?.focus({preventScroll:true}); };
    $('trendgraph').onclick = e => { const r=e.currentTarget.getBoundingClientRect(); go(Math.round(n()*(e.clientX-r.left)/r.width),false); };
    moveLedger(el,S.game.boards,k=>go(k,false));
  }

  const canRetry = info && isMine(i) && BAD.includes(info.cls) && info.best;
  const items = [
    { label: S.explainOpen ? 'Stäng' : 'Förklara', icon: S.explainOpen ? 'close' : 'explain', on: S.explainOpen, disabled: !info, fn: () => {
      stopReplay();
      S.explainOpen = !S.explainOpen; S.step = 'move'; S.star = false; render();
      el.scrollTop = 0;
      $('bar').querySelector('button')?.focus({preventScroll:true});
    } },
  ];
  if (canRetry) items.push({ label: 'Gör om', icon: 'retry', fn: () => { stopReplay(); startRetry(); } });
  items.push({ label: S.replay ? 'Hoppa dit' : 'Nästa fel', icon: S.replay ? 'skip' : 'bolt', cls: S.replay ? 'replaying' : '', fn: nextMistake });
  if (S.explainOpen && !WIDE.matches) {
    items.splice(1, 0, { label: S.reading ? 'Visa bräde' : 'Läsläge', icon: S.reading ? 'eye' : 'book', on: S.reading, fn: () => {
      S.reading = !S.reading;
      const top = el.scrollTop;
      render();
      el.scrollTop = top;
      $('bar').querySelector('[data-b="1"]')?.focus({preventScroll:true});
    } });
  } else if (best && !S.replay) items.push({ label: 'Bästa', star: true, on: S.star, fn: toggleStar });
  items.push(p >= n() ? { label: 'Från början', primary: true, fn: () => go(0, false) } : { label: 'Nästa', primary: true, fn: () => go(S.ply + 1) });
  setBar(items);
  if (phone && p < n()) $('bar').querySelector('.gbtn').insertAdjacentHTML('beforeend', svgIcon('next'));
  fitBoard(); // sammanfattningsraden (.fit) ska alltid synas hel: brädet anpassas efter den
}

function go(p, animate = true, { auto = false } = {}) {
  if (!auto) stopReplay();
  p = Math.max(0, Math.min(n(), p));
  const anim = animate && p === S.ply + 1 ? S.game.moves[p - 1] : null;
  if (p !== S.ply) { S.explainOpen = false; S.step = 'move'; S.star = false; S.notice = null; }
  S.ply = p;
  render(anim);
}

// ★ Bästa draget: visar det bättre draget på brädet (animerat från ställningen före). Ett nytt tryck går tillbaka.
function toggleStar() {
  stopReplay();
  S.star = !S.star;
  S.explainOpen = false;
  render(S.star ? 'star' : null);
}

// ---- Nästa misstag: spelar fram partiet till ditt nästa misstag ----------------------
// Dragen spelas upp ett i taget (tempot väljs i Inställningar), de sista tre lite långsammare, och hela
// uppspelningen tar högst cirka sju sekunder. Ett tryck på brädet, pilarna eller en knapp avbryter; ett andra
// tryck på knappen hoppar direkt dit. Finns inga fler misstag visas det i stället för att hoppa tillbaka.
const REPLAY_MAX_MS = 7000, SLOW_FACTOR = 1.5;

function mistakePlies() {
  return S.plies.flatMap((p, i) => isMine(i) && BIG_MISTAKES.includes(p.cls) ? [i + 1] : []);
}

function nextMistake() {
  if (!S.plies) return;
  if (S.replay) { const t = S.replay.target; stopReplay(); go(t, false); return; }
  const mine = mistakePlies();
  const next = mine.find(k => k > S.ply);
  if (next === undefined) {
    S.star = false; S.explainOpen = false;
    S.notice = mine.length ? ['Inga fler misstag', 'Det var det sista misstaget i partiet. Bra jobbat med genomgången!']
      : ['Inga misstag', 'Inga misstag eller blunders i det här partiet. Snyggt!'];
    sound.play('notify');
    render();
    return;
  }
  startReplay(next);
}

function startReplay(target) {
  stopReplay();
  const steps = target - S.ply;
  if (steps <= 1) return go(target);
  const base = SPEEDS[prefs().replay] || SPEEDS.normal;
  const slow = Math.min(3, steps);
  // Tempo: varje drag får base ms, de sista tre base * 1,5, men allt ska rymmas inom REPLAY_MAX_MS.
  let fast = base;
  const total = (steps - slow) * base + slow * base * SLOW_FACTOR;
  if (total > REPLAY_MAX_MS) fast = Math.max(90, (REPLAY_MAX_MS - slow * base * SLOW_FACTOR) / Math.max(1, steps - slow));
  S.replay = { target, fast, slowMs: base * SLOW_FACTOR, timer: null };
  S.explainOpen = false; S.star = false; S.notice = null;
  replayStep();
}

function replayStep() {
  const r = S.replay;
  if (!r) return;
  go(S.ply + 1, true, { auto: true });
  if (S.ply >= r.target) { S.replay = null; render(); return; }
  const left = r.target - S.ply;
  r.timer = setTimeout(replayStep, left <= 3 ? r.slowMs : r.fast);
}

function stopReplay() {
  if (!S.replay) return;
  clearTimeout(S.replay.timer);
  S.replay = null;
  if (S.tab === 'review') renderReview();
}
function stopPlay() { stopReplay(); }

// ---- Sammanfattningen: kompakt kort under brädet som aldrig flyttar dig i partiet ----

function summaryHtml() {
  if (!S.sum || !S.game || S.explainOpen) return '';
  const h = S.game.headers;
  const name = c => esc((c ? h.White : h.Black) || (c ? 'Vit' : 'Svart'));
  const you = c => (S.me === c ? '<small>du</small>' : '');
  return `<button class="sumbar fit" id="sum-toggle" aria-label="Sammanfattning av partiet">`
    + `<span class="acc w">${S.acc.true?.toFixed(1).replace('.',',') ?? '–'}</span><span class="nm">${name(true)}${you(true)}</span>`
    + `<span class="more">${svgIcon('chart')}</span>`
    + `<span class="nm r">${name(false)}${you(false)}</span><span class="acc b">${S.acc.false?.toFixed(1).replace('.',',') ?? '–'}</span></button>`;
}

// Sammanfattningen i ett ark: räknare, graf, partirating och faser. Ändrar aldrig brädet eller var du är i partiet.
function openSummary() {
  const s = S.sum, h = S.game.headers;
  const name = c => esc((c ? h.White : h.Black) || (c ? 'Vit' : 'Svart'));
  let t = `<div class="sumsheet">${graphSvg()}<p class="note" style="margin:0 0 10px">${esc(s.line.replace(' Tryck Starta granskning så går vi igenom partiet.', ''))}</p>`;
  t += `<div class="players"><span></span><span>${name(true)}</span><span></span><span>${name(false)}</span></div>`;
  t += `<div class="srow"><div>Precision</div><div class="c">${S.acc.true?.toFixed(1).replace('.',',') ?? '–'}</div><div></div><div class="c">${S.acc.false?.toFixed(1).replace('.',',') ?? '–'}</div></div><div class="sline"></div>`;
  for (const cls of ORDER) {
    t += `<div class="srow"><div>${CLASS_SV[cls][1]}</div><div class="c" style="color:${CLASS_COLOR[cls]}">${s.counts.true[cls] || 0}</div><div class="m">${icon(cls)}</div>`
      + `<div class="c" style="color:${CLASS_COLOR[cls]}">${s.counts.false[cls] || 0}</div></div>`;
  }
  t += '<div class="sline"></div>';
  t += `<div class="srow"><div>Partirating</div><div class="c">${s.ratings.true ?? '–'}</div><div></div><div class="c">${s.ratings.false ?? '–'}</div></div>`;
  for (const [k, label] of PHASES) {
    const g = c => (s.phases[c][k] ? `<span class="grade" title="${s.phases[c][k][1]}" style="background:${s.phases[c][k][2]}">${s.phases[c][k][3]}</span>` : '<span style="color:var(--faint)">–</span>');
    t += `<div class="srow"><div>${label}</div><div class="c">${g(true)}</div><div></div><div class="c">${g(false)}</div></div>`;
  }
  if (s.skills.length) {
    t += '<div class="sline"></div>' + `<div class="note">Färdighetspoäng: +${s.skills.length}</div><div class="skills">`
      + s.skills.map(([, k]) => `<span class="skill" title="${esc(SKILLS[k][1])}">${SKILLS[k][0]}</span>`).join('') + '</div>';
  }
  t += '<p class="note">Partiratingen är en uppskattning utifrån precisionen i just det här partiet.</p></div>';
  sheet('Sammanfattning', t);
}

function bindSummary(el) {
  const tg = el.querySelector('#sum-toggle');
  if (tg) tg.onclick = openSummary;
}

// ---- Varianter -------------------------------------------------------------------

function playLine(which) {
  const i = S.ply - 1;
  const d = explained(i);
  const start = which === 'best' ? S.game.boards[i] : S.game.boards[i + 1];
  const pv = (which === 'best' ? d.best_pv : d.reply_pv).slice(0, 8);
  const boards = [start], sans = [];
  for (const m of pv) {
    const b = boards[boards.length - 1];
    if (!b.isLegal(m)) break;
    sans.push(b.san(m));
    boards.push(b.pushed(m));
  }
  S.variation = { boards, sans, moves: pv.slice(0, sans.length), idx: 1, kind: which };
  $('scroll').scrollTo({ top: 0, behavior: 'smooth' });
  render(S.variation.moves[0]);
}

function varStep(d) {
  const v = S.variation, before = v.idx;
  v.idx = Math.max(0, Math.min(v.moves.length, v.idx + d));
  render(v.idx === before + 1 ? v.moves[v.idx - 1] : null);
}

function renderVariation(anim) {
  const v = S.variation;
  layout({ evalbar: false });
  const m = v.idx > 0 ? v.moves[v.idx - 1] : null;
  draw(v.boards[v.idx], { last: m, anim, arrows: v.idx === 0 && v.moves.length ? [{ from: v.moves[0].from, to: v.moves[0].to, kind: v.kind === 'best' ? 'best' : 'threat' }] : [] });
  let strip = '<button class="x" id="v-close" aria-label="Stäng variant">✕</button>';
  v.sans.forEach((s, k) => {
    const b = v.boards[k];
    const num = b.turn ? `<span class="n">${b.fullmoveNumber}.</span>` : k === 0 ? `<span class="n">${b.fullmoveNumber}…</span>` : '';
    strip += `<div class="mv${v.idx === k + 1 ? ' cur' : ''}" data-ply="${k + 1}">${num}${figHtml(s)}</div>`;
  });
  setStrip(strip, k => { v.idx = k; render(); });
  $('v-close').onclick = () => { S.variation = null; render(); };
  const b = v.boards[Math.max(0, v.idx - 1)];
  const txt = m ? esc(describeMove(b, m)) + '.' : 'Startställningen för varianten.';
  const title = (v.kind === 'best' ? 'Bättre drag' : 'Bästa svaret') + ` · ${v.idx} av ${v.moves.length}`;
  setCoach(bubbleHtml(`<span class="t">${esc(title)}</span>`, txt.charAt(0).toUpperCase() + txt.slice(1)));
  $('panel').innerHTML = '';
  setBar([{ label: 'Tillbaka', icon: 'undo', fn: () => { S.variation = null; render(); } },
    { label: 'Förra', icon: 'prev', disabled: v.idx === 0, fn: () => varStep(-1) },
    v.idx >= v.moves.length ? { label: 'Klar', primary: true, fn: () => { S.variation = null; render(); } } : { label: 'Nästa', primary: true, fn: () => varStep(1) }]);
}

// ---- Försök igen ----------------------------------------------------------------

function startRetry() {
  const i = S.ply - 1;
  S.retry = { i, board: S.game.boards[i], sel: null, result: null, tries: 0 };
  render();
}

function renderRetry() {
  const r = S.retry, info = S.plies[r.i];
  layout({ evalbar: false, strip: false });
  const who = r.board.turn ? 'vit' : 'svart';
  const opts = { sel: r.sel, dots: r.sel !== null ? new Set(r.board.legalMoves().filter(m => m.from === r.sel).map(m => m.to)) : null };
  const back = { label: 'Tillbaka', icon: 'undo', fn: () => { S.retry = null; render(); } };
  const show = { label: 'Visa lösning', icon: 'eye', fn: () => { r.solution = 'anim'; r.result = null; render(); } };
  let head = 'Försök igen', txt = `Hitta ett bättre drag för ${who} än ${figHtml(S.game.sans[r.i])}.`, tone = '';
  let items = [back, show, { label: 'Tips', icon: 'bulb', on: r.hint, fn: () => { r.hint = true; render(); toast('Den markerade pjäsen ska flytta.'); } }];
  let board = r.board;
  if (r.result) {
    const { move, ok, thinking, text } = r.result;
    board = r.board.pushed(move);
    opts.last = move; opts.tints = { [move.to]: ok ? 'good' : 'bad' }; opts.anim = r.result.anim ? move : null; r.result.anim = false;
    opts.dots = null; opts.sel = null;
    if (thinking) { head = 'Kollar draget…'; txt = 'Stockfish tittar på ditt drag.'; items = [back]; } else {
      head = ok ? `${icon('best', 'cbadge')}<span class=\"t\">Rätt!</span>` : `${icon('mistake', 'cbadge')}<span class=\"t\">Inte riktigt</span>`;
      tone = ok ? 'good' : 'bad';
      txt = text;
      opts.badges = [{ sq: move.to, kind: ok ? 'correct' : 'wrong' }];
      items = ok ? [{ label: 'Fortsätt', primary: true, fn: back.fn }]
        : [back, show, { label: 'Försök igen', primary: true, fn: () => { r.result = null; r.sel = null; render(); } }];
    }
  }
  if (r.hint && !r.result) opts.tints = { [info.best.from]: 'hint' };
  if (r.solution) {
    board = r.board.pushed(info.best);
    opts.last = info.best; opts.anim = r.solution === 'anim' ? info.best : null; r.solution = true;
    opts.arrows = []; opts.tints = { [info.best.to]: 'good' }; opts.dots = null; opts.sel = null;
    head = `${icon('best', 'cbadge')}<span class=\"t\">Lösningen</span>`; txt = figHtml(r.board.san(info.best)) + ': ' + esc(describeMove(r.board, info.best)) + '.';
    items = [{ label: 'Tillbaka till granskningen', primary: true, fn: back.fn }];
  }
  draw(board, opts);
  setCoach(bubbleHtml(head.startsWith('<') ? head : `<span class="t">${head}</span>`, txt, null, tone));
  $('panel').innerHTML = '';
  setBar(items);
}

async function retryMove(m) {
  const r = S.retry, info = S.plies[r.i];
  if (!r.board.isLegal(m)) return;
  r.sel = null; r.tries++;
  if (m.eq(info.best)) {
    r.result = { move: m, ok: true, anim: true, text: `${figHtml(r.board.san(m))} är det bästa draget. ${esc(describeMove(r.board, m))}.` };
    return render();
  }
  r.result = { move: m, ok: false, thinking: true, anim: true };
  render();
  const after = r.board.pushed(m);
  let res;
  try { res = await getEngine().analyse(after.fen(), 500); } catch { res = null; }
  if (S.retry !== r) return;
  const sign = r.board.turn ? 1 : -1;
  const loss = res ? winPct(info.cp_before * sign) - winPct(res.cp * sign) : 99;
  if (loss < 3) {
    r.result = { move: m, ok: true, text: `${figHtml(r.board.san(m))} fungerar också bra! Motorns förstaval var ${figHtml(r.board.san(info.best))}.` };
  } else {
    let why = 'Det är bättre än i partiet, men det finns ett ännu starkare drag.';
    if (res && res.pv.length) {
      const reply = Move.fromUci(res.pv[0]);
      if (after.isLegal(reply)) why = `Motståndaren kan svara ${figHtml(after.san(reply))}: ${esc(describeMove(after, reply))}.`;
    }
    r.result = { move: m, ok: false, text: why };
  }
  render();
}

// Tryck eller dra pjäser när du försöker igen, svep åt sidan för att bläddra i granskningen.
let touch = null;
function squareAt(e) {
  const r = boardEl.getBoundingClientRect();
  const x = Math.floor((e.clientX - r.left) / r.width * 8), y = Math.floor((e.clientY - r.top) / r.height * 8);
  if (x < 0 || x > 7 || y < 0 || y > 7) return null;
  return FLIP ? (y * 8 + 7 - x) : ((7 - y) * 8 + x);
}
boardEl.addEventListener('pointerdown', e => {
  if (!e.isPrimary || e.button !== 0) return;
  if (S.replay) { stopReplay(); touch = null; return; } // ett tryck på brädet avbryter uppspelningen
  touch = { x: e.clientX, y: e.clientY, sq: squareAt(e), drag: null };
  const r = S.retry;
  if (S.tab !== 'review') {
    if (act() && touch.sq !== null && act().canDrag(touch.sq)) {
      const el = pieceLayer.querySelector(`[data-sq="${touch.sq}"]`);
      if (el) { touch.drag = el; touch.base = el.style.transform; }
    }
  } else if (r && !r.result && !r.solution && touch.sq !== null) {
    const p = r.board.pieceAt(touch.sq);
    if (p && p.color === r.board.turn) {
      const el = pieceLayer.querySelector(`[data-sq="${touch.sq}"]`);
      if (el) { touch.drag = el; touch.base = el.style.transform; }
    }
  }
  boardEl.setPointerCapture(e.pointerId);
});
boardEl.addEventListener('pointermove', e => {
  if (!e.isPrimary || !touch || !touch.drag) return;
  const dx = e.clientX - touch.x, dy = e.clientY - touch.y;
  if (Math.hypot(dx, dy) < 6 && !touch.moved) return;
  touch.moved = true;
  touch.drag.classList.add('drag');
  touch.drag.style.transform = `${touch.base} translate(${dx}px, ${dy}px) scale(1.15)`;
});
boardEl.addEventListener('pointerup', e => {
  if (!e.isPrimary) return;
  const t = touch; touch = null;
  if (!t) return;
  const sq = squareAt(e), r = S.retry;
  if (S.tab !== 'review') {
    if (!act()) return;
    if (t.moved && t.drag) return sq !== null && sq !== t.sq ? act().onDrop(t.sq, sq) : drawTrain();
    const dx = e.clientX - t.x, dy = e.clientY - t.y;
    // Svep åt sidan (utan att dra en pjäs) bläddrar ett drag i coachpartiet.
    if (act().step && act().cg && Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.5) return act().step(dx < 0 ? 1 : -1);
    if (sq !== null) act().onSquare(sq);
    return;
  }
  if (r && !r.result && !r.solution) {
    if (t.moved && t.drag) {
      if (sq !== null && sq !== t.sq) return retryMove(promo(r.board, t.sq, sq));
      return render();
    }
    if (sq === null) return;
    const p = r.board.pieceAt(sq);
    if (r.sel !== null && !(p && p.color === r.board.turn)) { const from = r.sel; r.sel = null; return r.board.isLegal(promo(r.board, from, sq)) ? retryMove(promo(r.board, from, sq)) : render(); }
    r.sel = p && p.color === r.board.turn && r.sel !== sq ? sq : null;
    return render();
  }
  const dx = e.clientX - t.x;
  if (!r && Math.abs(dx) > 40 && Math.abs(dx) > 1.5 * Math.abs(e.clientY-t.y) && S.game) {
    if (S.variation) varStep(dx < 0 ? 1 : -1); else go(S.ply + (dx < 0 ? 1 : -1));
  }
});
// Avbrutet tryck (t.ex. när iOS tar över gesten): pjäsen går tillbaka till sin ruta.
boardEl.addEventListener('pointercancel', e => {
  if (!e.isPrimary) return;
  const t = touch; touch = null;
  if (!t || !t.drag) return;
  if (S.tab !== 'review') { if (act()) drawTrain(); } else render();
});
const promo = (b, from, to) => {
  const p = b.pieceAt(from);
  const last = p && p.type === PAWN && (rankOf(to) === 7 || rankOf(to) === 0);
  return new Move(from, to, last ? QUEEN : 0);
};

// ---- Sammanfattningen -----------------------------------------------------------

function graphSvg() {
  const pts = [S.plies[0].cp_before, ...S.plies.map(p => p.cp_after)].map(winPct);
  const w = 400, h = 96, dx = w / Math.max(1, pts.length - 1);
  const line = pts.map((v, k) => `${(k * dx).toFixed(1)},${(h - v / 100 * h).toFixed(1)}`).join(' ');
  let dots = '';
  S.plies.forEach((p, i) => {
    if (['inaccuracy', 'mistake', 'miss', 'blunder', 'great', 'brilliant'].includes(p.cls)) {
      dots += `<circle cx="${((i + 1) * dx).toFixed(1)}" cy="${(h - pts[i + 1] / 100 * h).toFixed(1)}" r="5" fill="${CLASS_COLOR[p.cls]}" stroke="#fff" stroke-width="1.5"/>`;
    }
  });
  return `<svg class="graph" id="graph" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">
    <polygon points="0,${h} ${line} ${w},${h}" fill="#fff"/><line x1="0" y1="${h / 2}" x2="${w}" y2="${h / 2}" stroke="#8b8987" stroke-width="1.2"/>${dots}</svg>`;
}

// ---- Hämta och analysera ---------------------------------------------------------

function toast(msg) {
  document.querySelectorAll('.toast').forEach(e => e.remove());
  const t = document.createElement('div');
  t.className = 'toast'; t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 2600);
}

let onSheetClose = null, returnFocus = null;
// Anpassa dialogen när mobilens skärmtangentbord tar plats.
function fitSheet() {
  const box = $('sheet'), vp = window.visualViewport;
  if (!vp || box.hidden) return;
  const keyboard = vp.scale === 1 && innerHeight - vp.height > 100;
  box.classList.toggle('keyboard', keyboard);
  box.style.top = keyboard ? vp.offsetTop + 'px' : '';
  box.style.bottom = keyboard ? 'auto' : '';
  box.style.height = keyboard ? vp.height + 'px' : '';
  box.querySelector('.sheet-card').style.maxHeight = keyboard ? '100%' : '';
  const input = document.activeElement;
  if (keyboard && box.contains(input) && input.matches('input,textarea')) {
    input.scrollIntoView({block:'nearest'});
  }
}
window.visualViewport?.addEventListener('resize', fitSheet);
window.visualViewport?.addEventListener('scroll', fitSheet);

function sheet(title, html) {
  if ($('sheet').hidden) returnFocus = document.activeElement;
  onSheetClose = null;
  $('app').inert = true;
  $('sheet-title').textContent = title;
  $('sheet-body').innerHTML = html;
  $('sheet').hidden = false;
  fitSheet();
  $('sheet-body').scrollTop = 0;
  $('sheet-close').focus({preventScroll:true});
}
// iOS kan skicka trycket vidare till det som ligger under arket när det stängs, så klick strax efteråt ignoreras.
let sheetClosed = 0;
const closeSheet = () => {
  $('sheet').hidden = true;
  $('app').inert = false;
  if (returnFocus?.isConnected) returnFocus.focus({preventScroll:true});
  sheetClosed = Date.now();
  const f = onSheetClose; onSheetClose = null;
  if (f) f();
};
document.addEventListener('click', e => {
  if (e.pointerType === 'touch' && Date.now() - sheetClosed < 180 && !e.target.closest('#sheet,#busy')) { e.stopPropagation(); e.preventDefault(); }
}, true);
$('sheet-close').onclick = closeSheet;
$('sheet-close').innerHTML = svgIcon('close');
$('sheet').onclick = e => { if (e.target.id === 'sheet') closeSheet(); };

const parseNames = t => [...new Map(t.split(/[,;\s]+/).filter(Boolean).map(n => [n.toLowerCase(), n])).values()];

async function timedFetch(url) {
  return fetch(url, typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? {signal:AbortSignal.timeout(18000)} : {});
}
async function recentGames(name, limit) {
  const user = name.toLowerCase();
  const r = await timedFetch(`https://api.chess.com/pub/player/${encodeURIComponent(user)}/games/archives`);
  if (r.status === 404) throw new Error(`Hittade ingen spelare som heter "${name}" på chess.com.`);
  if (!r.ok) throw new Error(`chess.com svarade med fel ${r.status}. Försök igen om en stund.`);
  const archives = (await r.json()).archives || [];
  const games = [];
  for (const url of archives.reverse()) {
    const archive = await timedFetch(url);
    if (!archive.ok) throw new Error('Kunde inte hämta partiarkivet. Försök igen.');
    const data = await archive.json();
    for (const g of (data.games || []).reverse()) {
      if (!g.pgn || (g.rules || 'chess') !== 'chess') continue;
      const meWhite = g.white.username.toLowerCase() === user;
      const res = (meWhite ? g.white : g.black).result;
      const outcome = res === 'win' ? 'win' : ['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient'].includes(res) ? 'draw' : 'loss';
      games.push({ end: g.end_time || 0, white: g.white, black: g.black, outcome, url: g.url, pgn: g.pgn, tc: g.time_class });
      if (games.length >= limit) return games;
    }
  }
  return games;
}

// Kontona: alla som appen känner till, och vilka av dem som är dina (träningen bygger bara på dem).
function setAccounts(known, active) {
  const uniq = a => [...new Map(a.map(x => [x.toLowerCase(), x])).values()];
  const k = uniq(known);
  store.set('names', k);
  store.set('aktiva', uniq(active).filter(x => k.some(y => y.toLowerCase() === x.toLowerCase())));
}

function openAccounts() {
  const returnToImport = $('f-list') && !$('sheet').hidden;
  const draw = () => {
    const known = knownAccounts(), on = new Set(activeAccounts().map(x => x.toLowerCase()));
    const rows = known.map((n, k) => `<div class="arow"><label><input type="checkbox" data-k="${k}"${on.has(n.toLowerCase()) ? ' checked' : ''}><span class="sw2"></span><b>${esc(n)}</b></label>`
      + `<button class="ax" data-del="${k}" aria-label="Ta bort ${esc(n)}">✕</button></div>`).join('');
    sheet('Mina konton', `
      <p class="hint">Slå på de konton som är dina. Statistik, Mina misstag, Vanliga fel och lektionsförslagen bygger bara på partier från dem. Andra konton, t.ex. en kompis, kan du fortfarande hämta och granska.</p>
      <div class="accts">${rows || '<p class="hint" style="padding:12px 14px;margin:0">Inga konton än.</p>'}</div>
      <div class="row"><input class="field" id="a-new" aria-label="Nytt Chess.com-konto" placeholder="Lägg till konto" autocapitalize="off" autocorrect="off" spellcheck="false"><button class="btn go" id="a-add">Lägg till</button></div>`);
    if (returnToImport) onSheetClose = () => openFetch(false);
    const body = $('sheet-body');
    body.querySelectorAll('[data-k]').forEach(c => {
      c.onchange = () => {
        setAccounts(known, [...body.querySelectorAll('[data-k]')].filter(x => x.checked).map(x => known[+x.dataset.k]));
        accountsChanged();
      };
    });
    body.querySelectorAll('[data-del]').forEach(b => {
      b.onclick = () => {
        const gone = known[+b.dataset.del].toLowerCase();
        store.set('lookup', parseNames(store.get('lookup','') || '').filter(n=>n.toLowerCase() !== gone).join(', '));
        setAccounts(known.filter(x => x.toLowerCase() !== gone), activeAccounts().filter(x => x.toLowerCase() !== gone));
        accountsChanged(); draw();
      };
    });
    const add = () => {
      const ns = parseNames($('a-new').value);
      if (!ns.length) return;
      setAccounts(known.concat(ns), activeAccounts().concat(ns));
      accountsChanged(); draw();
    };
    $('a-add').onclick = add;
    $('a-new').onkeydown = e => { if (e.key === 'Enter') add(); };
  };
  draw();
}

// Startsidan och träningen visar något annat när kontona ändras, så de ritas om.
function accountsChanged() {
  if (S.game) { S.me = meOf(S.game.headers); S.cache = {}; }
  if (S.tab === 'home') renderHome(false);
  else if (S.tab === 'train' && trainer && trainer.mode) trainer.setMode(trainer.mode);
}

// En rad i en partilista: resultat, spelarna (dina konton i fetstil), tidskontroll och datum.
function gameRow(g, k, lower, check = '', note = '') {
  const [bg, ch] = { win: ['#81b64c', '+'], draw: ['#a7a6a2', '='], loss: ['#fa412d', '−'] }[g.outcome];
  const d = new Date(g.end * 1000);
  const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const nm = p => (lower.includes(p.username.toLowerCase()) ? `<b>${esc(p.username)}</b>` : esc(p.username)) + ` (${p.rating})`;
  const tc = { bullet: 'Bullet', blitz: 'Blixt', rapid: 'Snabb', daily: 'Daglig' }[g.tc] || g.tc;
  return `<button type="button" class="game" data-k="${k}">${check}<span class="res" style="background:${bg}">${ch}</span>
    <div class="who2"><div>♔︎ ${nm(g.white)}</div><div>♚︎ ${nm(g.black)}</div></div><div class="meta">${note}${esc(tc || '')}<br>${date}</div></button>`;
}

// Ett oskickat parti finns bara i minnet tills det analyseras eller sidan stängs.
let pgnDraft = '';
function openFetch(pasteOnly = false) {
  const names = store.get('lookup', null) || activeAccounts().join(', ');
  const chips = knownAccounts().map(n => `<button class="chip" data-n="${esc(n)}">${esc(n)}</button>`).join('');
  sheet('Hämta parti', `
    <div class="importArt"><h3>${svgIcon('review')}Partigranskning</h3><b>Välj ett parti</b></div>
    <div class="seg importSource" role="group" aria-label="Välj källa">
      <button id="source-online" aria-controls="online-pane">Chess.com</button>
      <button id="source-pgn" aria-controls="pgn-pane">PGN eller fil</button>
    </div>
    <div id="online-pane"><p class="hint">Ange ett eller flera användarnamn, separerade med komma.</p>
    <div class="row"><input class="field" aria-label="Användarnamn på Chess.com" id="f-names" enterkeyhint="search" value="${esc(names)}" placeholder="användarnamn på chess.com" autocapitalize="off" autocorrect="off" spellcheck="false">
    <button class="btn go" id="f-go">Hämta</button></div>
    ${chips ? `<div class="chips">${chips}</div>` : ''}
    <button class="link" id="f-accts">Vilka konton är dina? Träningen anpassas efter dem ›</button>
    <div id="f-err" role="alert" class="err"></div><div class="games" id="f-list"></div></div>
    <div id="pgn-pane">
    <div class="pgnLine"><label for="f-pgn">PGN eller drag</label><button class="link" id="file-open">${svgIcon('book')}Öppna fil</button></div>
    <input type="file" id="pgn-file" accept=".pgn,.txt,text/plain,application/x-chess-pgn" hidden>
    <textarea class="field" aria-label="PGN eller drag" spellcheck="false" autocorrect="off" autocapitalize="off" id="f-pgn" placeholder="1. e4 e5 2. Nf3 …"></textarea>
    <div id="pgn-error" class="err" role="alert"></div><div class="row"><button class="btn wide" id="f-paste">Analysera parti</button></div></div>`);
  const list = $('f-list'), err = $('f-err');
  let serial = 0;
  const field = $('f-names');
  const current = id => id === serial && list.isConnected && !$('sheet').hidden;
  field.oninput = () => { serial++; err.textContent = ''; list.replaceChildren(); };
  const load = async () => {
    if (document.activeElement === field) field.blur();
    const id = ++serial;
    const ns = parseNames(field.value);
    if (!ns.length) { err.textContent = 'Skriv ett användarnamn på chess.com.'; return; }
    err.textContent = ''; list.innerHTML = '<p class="hint" role="status">Hämtar partier…</p>';
    const all = [], errors = [], valid = [];
    for (const nm of ns) {
      try { all.push(...await recentGames(nm, 25)); valid.push(nm); }
      catch (e) { errors.push(e instanceof TypeError || e.name === 'TimeoutError' ? 'Kunde inte nå Chess.com. Kontrollera anslutningen och försök igen.' : e.message); }
      if (!current(id)) return;
    }
    if (valid.length) {
      const known = knownAccounts();
      store.set('lookup', valid.join(', '));
      setAccounts(known.concat(valid), known.length ? activeAccounts() : valid.slice(0, 1));
      if (S.tab === 'home') renderHome(false);
    }
    const seen = new Set();
    const games = all.sort((a, b) => b.end - a.end).filter(g => !seen.has(g.url) && seen.add(g.url)).slice(0, 40);
    err.textContent = errors.join(' ');
    if (!games.length) { list.innerHTML = errors.length ? '' : '<p class="hint">Inga partier hittades.</p>'; return; }
    const lower = ns.map(x => x.toLowerCase());
    list.innerHTML = games.map((g, k) => gameRow(g, k, lower)).join('');
    list.querySelectorAll('.game').forEach(el => { el.onclick = () => { closeSheet(); analyse(games[+el.dataset.k].pgn); }; });
  };
  $('f-go').onclick = load;
  $('f-accts').onclick = openAccounts;
  $('sheet-body').querySelectorAll('.chip').forEach(c => { c.onclick = () => { $('f-names').value = c.dataset.n; load(); }; });
  $('f-names').onkeydown = e => { if (e.key === 'Enter') load(); };
  $('f-paste').onclick = () => {
    const pgn = $('f-pgn').value;
    try { loadGame(pgn); } catch (e) { $('pgn-error').textContent = e.message; $('f-pgn').focus(); return; }
    pgnDraft = ''; closeSheet(); analyse(pgn, false, { restoreDraft: true });
  };
  const picker = $('pgn-file'), area = $('f-pgn'), warning = $('pgn-error');
  $('file-open').onclick = () => picker.click();
  picker.onchange = async () => {
    const file = picker.files[0];
    if (!file) return;
    picker.value = '';
    if (file.size > 2000000) { warning.textContent = 'Välj ett enskilt parti i en fil under 2 MB.'; return; }
    try {
      const text = (await file.text()).trim();
      if ((text.match(/^\s*\[Event\s+"/gm) || []).length > 1) throw Error();
      loadGame(text);
      if (!area.isConnected || $('sheet').hidden) return;
      area.value = pgnDraft = text; warning.textContent = '';
      $('f-paste').focus();
    } catch { warning.textContent = 'Kunde inte läsa filen. Välj en PGN-fil med ett enda parti.'; }
  };
  area.value = pgnDraft;
  area.oninput = () => { pgnDraft = area.value; warning.textContent = ''; };
  const showSource = pgn => {
    $('online-pane').hidden = pgn;
    $('pgn-pane').hidden = !pgn;
    for (const [id, active] of [['source-online', !pgn], ['source-pgn', pgn]]) {
      $(id).classList.toggle('on', active);
      $(id).setAttribute('aria-pressed', String(active));
    }
    $('sheet-body').scrollTop = 0;
    if (!pgn && names && !serial) load();
  };
  $('source-online').onclick = () => showSource(false);
  $('source-pgn').onclick = () => showSource(true);
  showSource(pasteOnly === true);
  if (pasteOnly === true) area.focus();
}

const bookReady = loadBook();

// Vem du är i partiet: dina egna konton först, sedan andra kända konton.
function meOf(headers) {
  const lower = a => a.map(x => x.toLowerCase());
  const mine = lower(activeAccounts()), known = lower(knownAccounts());
  const w = (headers.White || '').toLowerCase(), b = (headers.Black || '').toLowerCase();
  return mine.includes(w) ? true : mine.includes(b) ? false : known.includes(w) ? true : known.includes(b) ? false : null;
}

// Analyserar ett parti utan att visa något (t.ex. ett coachparti som just tagit slut). Ställningarna sparas,
// så att granskningen öppnas direkt, och partiet räknas i statistiken som vanligt.
async function analyseQuiet(pgn, progress) {
  const game = loadGame(pgn);
  await bookReady;
  const key = 'pos:2:' + hash(gameKey(game.boards, game.moves));
  let pos = store.get(key, null);
  if (!pos || pos.length !== game.boards.length) {
    pos = await getEngine().analysePositions(game.boards, (k, total, check) => { if (progress && !check) progress(k, total); }, MS_PER_POS);
    store.set(key, pos);
  }
  const { plies, acc } = classifyAll(game.boards, game.moves, game.headers, pos);
  const me = meOf(game.headers);
  const sum = summarize(game, plies, acc, me);
  if (me !== null) { recordGame(game, plies, acc, me, sum); collectMistakes(game, plies, me); }
  return { game, plies, acc, sum, me };
}

async function analyse(pgn, quiet = false, { ply = 0, me: meHint = null, restoreDraft = false } = {}) {
  stopPlay();
  let game;
  try { game = loadGame(pgn); } catch (e) { toast(e.message); return; }
  await bookReady;
  const key = 'pos:2:' + hash(gameKey(game.boards, game.moves));
  let pos = store.get(key, null);
  if (!pos || pos.length !== game.boards.length) {
    const cancel = new AbortController();
    const stop = $('busy-stop');
    stop.hidden = false;
    stop.disabled = false;
    stop.onclick = () => { cancel.abort(); stop.disabled = true; $('busy-text').textContent = 'Avbryter…'; };
    $('app').inert = true;
    $('busy').hidden = false;
    stop.focus({preventScroll:true});
    $('busy-title').textContent = 'Granskar partiet';
    $('busy-text').textContent = 'Startar Stockfish…';
    $('busy-pct').textContent = '0 %';
    $('busy-bar').style.width = '0%';
    const t0 = Date.now();
    try {
      pos = await getEngine().analysePositions(game.boards, (k, total, check) => {
        if (cancel.signal.aborted) return;
        const left = k >= 3 && k < total ? (Date.now() - t0) / k * (total - k) / 1000 : null;
        const when = left === null ? '' : left < 60 ? ` · ungefär ${Math.round(left)} s kvar` : ` · ungefär ${Math.round(left / 60)} min kvar`;
        $('busy-text').textContent = check ? `Dubbelkollar tveksamma drag (${k} av ${total})` : `Granskar partiet: drag ${Math.min(k, total - 1)} av ${total - 1}${when}`;
        const pct = Math.floor(check ? 85 + 14 * (k-1)/total : 85 * k/total);
        $('busy-pct').textContent = pct + ' %';
        $('busy-bar').style.width = pct + '%';
      }, MS_PER_POS, cancel.signal);
    } catch (e) {
      if (restoreDraft) {
        pgnDraft = pgn;
        openFetch(true);
        $('pgn-error').textContent = e.name === 'AbortError' ? 'Granskningen avbröts. Dina drag finns kvar.' : 'Analysen misslyckades: ' + e.message;
        return;
      }
      toast(e.name === 'AbortError' ? 'Granskningen avbröts' : 'Analysen misslyckades: ' + e.message);
      return;
    } finally {
      $('busy').hidden = true;
      $('app').inert = !$('sheet').hidden;
      stop.hidden = true;
      stop.onclick = null;
    }
    store.set(key, pos);
  }
  const { plies, acc } = classifyAll(game.boards, game.moves, game.headers, pos);
  // Partiet visas från det kända kontots sida; dina egna konton går före om båda spelarna är kända.
  const me = meOf(game.headers) ?? meHint;
  overlay(null);
  Object.assign(S, { game, plies, acc, me, sum: summarize(game, plies, acc, me), ply: Math.max(0, Math.min(game.moves.length, ply)), flipped: me === false,
    explainOpen: false, reading: false, step: 'move', star: false, notice: null, replay: null, variation: null, retry: null, cache: {} });
  store.set('last', pgn);
  if (me !== null) { recordGame(game, plies, acc, me, S.sum); collectMistakes(game, plies, me); }
  placeSquares();
  if (!quiet) {
    if (S.tab === 'home') { S.originHub = S.hub || 'start'; S.originTop = $('scroll').scrollTop; }
    leaveTab(); setTabbar(null); S.tab = 'review';
  }
  render();
  if (!quiet) $('scroll').scrollTop = 0;
}

// ---- Delat parti ------------------------------------------------------------------
// Från Chrome-tillägget eller iPhone-genvägen: #pgn=<PGN> eller #game=<partilänk eller PGN>&u=<konto>.

const gameId = t => (t.match(/chess\.com\/(?:(?:analysis\/)?game\/(?:live\/|daily\/)?|live\/game\/|(?:live|daily)\/?#?g?=?)(\d{5,})/) || t.match(/^\s*(\d{5,})\s*$/) || [])[1];

async function findGame(names, id) {
  for (const name of names) {
    const r = await fetch(`https://api.chess.com/pub/player/${encodeURIComponent(name.toLowerCase())}/games/archives`);
    if (!r.ok) continue;
    const archives = ((await r.json()).archives || []).slice(-2).reverse();
    for (const url of archives) {
      const g = ((await (await fetch(url)).json()).games || []).find(x => x.url && x.url.endsWith('/' + id));
      if (g && g.pgn) return g.pgn;
    }
  }
  return null;
}

async function openShared() {
  const p = new URLSearchParams(location.hash.slice(1));
  if (!p.has('pgn') && !p.has('game')) return false;
  history.replaceState(null, '', location.pathname + location.search);
  const ref = p.get('game') || '', user = (p.get('u') || '').trim();
  // Öppnad i Safari i stället för hemskärmsappen: då finns inga konton sparade än.
  if (user && !knownAccounts().length) setAccounts([user], [user]);
  let pgn = p.get('pgn') || (/\[\w+ "|^\s*1\.\s/.test(ref) ? ref : null);
  if (!pgn) {
    const id = gameId(ref);
    if (!id) { toast('Hittade ingen partilänk i det du delade.'); return false; }
    const names = [...new Set([user, ...activeAccounts(), ...knownAccounts()].filter(Boolean))];
    if (!names.length) { toast('Lägg till ditt chess.com-konto först, så hittar jag partiet.'); openAccounts(); return false; }
    $('busy').hidden = false;
    $('busy-title').textContent = 'Hämtar parti';
    $('busy-text').textContent = 'Hämtar partiet från Chess.com…';
    $('busy-pct').textContent = '';
    $('busy-bar').style.width = '0%';
    try { pgn = await findGame(names, id); } catch { pgn = null; }
    $('busy').hidden = true;
    if (!pgn) { toast('Hittade inte partiet. Det kan pågå fortfarande eller vara spelat av ett annat konto.'); return false; }
  }
  await analyse(pgn);
  return true;
}

// ---- Träning och coach -------------------------------------------------------------

let trainer = null, coach = null, dataLoading = null;
const act = () => (S.tab === 'coach' ? coach : S.tab === 'train' ? trainer : null);

function drawTrain(anim) {
  const a = act(), v = a.view();
  // Ljudet: ditt drag om det nu är motståndarens tur.
  draw(v.board, { mine: v.board.turn !== a.userColor, ...v, anim });
  // Medan du tittar bakåt i ett coachparti: tonad ram och en skylt med var du är.
  boardEl.classList.toggle('viewing', !!v.viewTag);
  let tag = boardEl.querySelector('.viewtag');
  if (!v.viewTag) { if (tag) tag.remove(); return; }
  if (!tag) { tag = document.createElement('div'); tag.className = 'viewtag'; boardEl.appendChild(tag); }
  const { k, n, fresh } = v.viewTag;
  tag.innerHTML = `<span>Drag <b>${k}</b> av ${n}</span>${fresh > 0 ? `<span class="new">${fresh === 1 ? 'nytt drag' : fresh + ' nya drag'}</span>` : ''}`;
}

function trainPanel(keepScroll) {
  const a = act();
  const title = S.tab === 'coach' ? 'Spela med coach' : TRAIN_NAMES[a.mode] || 'Träning';
  header(title, { right: [{ icon: 'gear', label: 'Inställningar', fn: openSettings }] });
  const strip = a.stripHtml ? a.stripHtml() : '';
  const players = a.playersHtml ? a.playersHtml() : null;
  if (!players && !a.boardShown()) $('stage').style.width = '';
  $('app').classList.toggle('players', !!players);
  if (players) {
    if ($('pbar-top').dataset.h !== players.top) { $('pbar-top').dataset.h = players.top; $('pbar-top').innerHTML = players.top; }
    if ($('pbar-bot').dataset.h !== players.bot) { $('pbar-bot').dataset.h = players.bot; $('pbar-bot').innerHTML = players.bot; }
  }
  // I ett coachparti syns dragraden från start, även tom, så att brädet inte krymper efter första draget.
  layout({ board: a.boardShown(), evalbar: false, strip: !!strip || !!players });
  if (!players) setCoach(a.coachHtml());
  if (strip || players) setStrip(strip, a.onStripPick ? k => a.onStripPick(k) : null);
  $('captured').innerHTML = '';
  const panel = $('panel'), sc = $('scroll');
  const top = sc.scrollTop;
  panel.innerHTML = a.panelHtml();
  if (players) {
    panel.insertAdjacentHTML('afterbegin',`<div class="matchHead"><h3>${svgIcon('knight')}Coach ${a.cg.elo}</h3>
      <p>${a.cg.over ? 'Partiet är slut' : a.viewK != null ? 'Tidigare ställning' : a.board.turn === a.userColor ? 'Ditt drag' : 'Coachens drag'}</p></div>`);
    moveLedger(panel, a.cg.history, k=>a.onStripPick(k));
  }
  fitBoard();
  const custom = a.barHtml ? a.barHtml() : null;
  if (custom !== null) $('bar').innerHTML = custom;
  else setBar(a.actions.map(([label, fn, style]) => (fn ? { label, fn, primary: style === 'primary', danger: style === 'danger' } : { ask: label })));
  a.bind($('app'));
  if (S.tab === 'train' && a.list) {
    panel.querySelectorAll('[data-item]').forEach(item => {
      item.addEventListener('click', () => { a.listPosition = {mode:a.mode, top:sc.scrollTop}; }, {capture:true});
    });
    if (a.listPosition?.mode === a.mode) {
      sc.scrollTop = a.listPosition.top;
      a.listPosition = null;
    }
  }
  if (!players && S.tab === 'coach') {
    panel.querySelectorAll('.setrow').forEach(row => {
      const el = row.querySelector('input, select');
      if (el) el.setAttribute('aria-label', row.querySelector('b').textContent);
    });
  }
  if (!keepScroll && panel.dataset.mode !== title) { panel.scrollTop = 0; sc.scrollTop = 0; }
  panel.dataset.mode = title;
  if (keepScroll) sc.scrollTop = top;
}

// Tagna pjäser: dina byten till vänster, coachens till höger, och materialövervikten.
function capturedHtml(board, you) {
  const start = { 1: 8, 2: 2, 3: 2, 4: 2, 5: 1 }, val = { 1: 1, 2: 3, 3: 3, 4: 5, 5: 9 };
  const left = { true: { ...start }, false: { ...start } };
  for (const p of board.squares()) if (p && p.type < 6) left[p.color][p.type]--;
  const side = color => {
    let h = '', pts = 0;
    for (const t of [1, 2, 3, 4, 5]) {
      const k = Math.max(0, left[color][t]);
      pts += k * val[t];
      for (let i = 0; i < k; i++) h += `<img src="${pieceUrl(t, color)}" alt="">`;
    }
    return [h, pts];
  };
  const [mine, gotMine] = side(!you), [theirs, gotTheirs] = side(you);
  const diff = gotMine - gotTheirs;
  return `<span>${mine}${diff > 0 ? `<b>+${diff}</b>` : ''}</span><span>${theirs}${diff < 0 ? `<b>+${-diff}</b>` : ''}</span>`;
}

// Ruta ovanpå brädet, t.ex. resultatet när ett coach-parti är slut.
function overlay(html, handlers = {}) {
  boardEl.querySelectorAll('.board-overlay').forEach(e => e.remove());
  if (!html) return;
  const d = document.createElement('div');
  d.className = 'board-overlay';
  d.innerHTML = html;
  d.addEventListener('pointerdown', e => e.stopPropagation());
  d.addEventListener('pointerup', e => e.stopPropagation());
  d.querySelectorAll('[data-ract]').forEach(b => { b.onclick = () => handlers[b.dataset.ract](); });
  boardEl.appendChild(d);
}

// Kort notis vid brädet (coachens kommentarer). Försvinner av sig själv; ms = 0 står kvar. text = null tar bort.
let noticeTimer = null;
function showNotice(text, { tone = '', ms = null, head = null } = {}) {
  clearTimeout(noticeTimer);
  boardEl.querySelectorAll('.notice').forEach(e => e.remove());
  if (!text) return;
  const d = document.createElement('div');
  d.className = 'notice ' + tone;
  d.setAttribute('role', 'status');
  d.innerHTML = (head ? `<b>${esc(head)}</b>` : '') + esc(text);
  boardEl.appendChild(d);
  const life = ms ?? Math.min(6000, 2200 + text.length * 35);
  if (life > 0) noticeTimer = setTimeout(() => { d.classList.add('out'); setTimeout(() => d.remove(), 300); }, life);
}

// Kort bekräftelse ovanpå brädet (bock och en stapel som töms) innan nästa pussel laddas. ms = 0 tar bort den.
function showConfirm(ms, kind = 'ok') {
  boardEl.querySelectorAll('.confirm').forEach(e => e.remove());
  if (!ms) return;
  const d = document.createElement('div');
  d.className = 'confirm';
  d.innerHTML = (kind === 'ok' ? `<div class="ok">${glyph('✓')}</div>` : '') + `<div class="bar" style="animation-duration:${ms}ms"></div>`;
  boardEl.appendChild(d);
  setTimeout(() => d.remove(), ms + 50);
}

function myName() { return activeAccounts()[0] || null; }
function myRating() {
  const g = S.game;
  if (g && S.me !== null) {
    const elo = (S.me ? g.headers.WhiteElo : g.headers.BlackElo) || '';
    if (/^\d+$/.test(elo)) return +elo;
  }
  return 500;
}

function celebrate() {
  const box = document.createElement('div');
  box.className = 'confetti';
  const colors = ['#81b64c', '#f7c631', '#26c2a3', '#ffa459', '#749bbf', '#fa412d', '#fff'];
  for (let k = 0; k < 60; k++) {
    const c = document.createElement('i');
    c.style.left = Math.random() * 100 + '%';
    c.style.background = colors[k % colors.length];
    c.style.animationDelay = Math.random() * 0.4 + 's';
    c.style.animationDuration = 1.4 + Math.random() * 1.2 + 's';
    c.style.setProperty('--dx', (Math.random() * 120 - 60) + 'px');
    c.style.setProperty('--r', (Math.random() * 720 - 360) + 'deg');
    box.appendChild(c);
  }
  document.body.appendChild(box);
  setTimeout(() => box.remove(), 3200);
}

// Dina senaste partier från alla aktiva konton, nyast först.
async function myRecentGames(limit) {
  const names = activeAccounts();
  if (!names.length) throw new Error('Välj vilka konton som är dina under Mina konton på startsidan först.');
  const all = [];
  let failed = 0;
  for (const nm of names) { try { all.push(...await recentGames(nm, limit)); } catch { failed++; } }
  if (failed === names.length) throw new Error('Kunde inte hämta partier. Kontrollera anslutningen och dina konton.');
  const seen = new Set();
  const games = all.sort((a, b) => b.end - a.end).filter(g => !seen.has(g.url) && seen.add(g.url)).slice(0, limit);
  if (!games.length) throw new Error('Hittade inga partier på chess.com.');
  return games;
}

// Hämtar och analyserar dina senaste partier, för Mina misstag och statistiken.
async function batchAnalyse(limit, progress) {
  return analyseGames(await myRecentGames(limit), progress);
}

// Låter dig bocka för vilka partier som ska granskas; ogranskade är förvalda. Svarar med de valda partierna,
// eller null om arket stängs.
function chooseGames() {
  return new Promise(resolve => {
    let limit = 0, games = [], picked = new Set(), reviewed = new Set();
    sheet('Granska flera partier', `<p class="hint">Dina 10 senaste ogranskade partier är förvalda. Bara granskade partier räknas i statistiken och Mina misstag.</p>
      <div id="g-err" class="err"></div><div class="games" id="g-list"><p class="hint">Hämtar dina partier från chess.com…</p></div>
      <div class="gpick-foot"><button class="gbtn full" id="g-go" disabled>Välj partier</button></div>`);
    onSheetClose = () => resolve(null);
    const list = $('g-list'), go = $('g-go');
    const lower = activeAccounts().map(x => x.toLowerCase());
    const update = () => {
      const n = picked.size;
      go.disabled = !n;
      // Ungefär en halv minut per parti på en telefon.
      go.textContent = n ? `Granska ${n} ${n === 1 ? 'parti' : 'partier'} (≈ ${Math.max(1, Math.round(n / 2))} min)` : 'Välj partier';
    };
    let loading = false, exhausted = false;
    const draw = () => {
      const todo = games.filter(g => !reviewed.has(g.key)).length;
      list.innerHTML = `<div class="gpick-bar"><span>${todo} av ${games.length} ogranskade</span><button class="link" id="g-all">${picked.size ? 'Avmarkera alla' : 'Markera ogranskade'}</button></div>`
        + games.map((g, k) => gameRow(g, k, lower, `<span class="gcheck${picked.has(k) ? ' on' : ''}"></span>`,
          reviewed.has(g.key) ? '<span class="done">✓ Granskad</span><br>' : '')).join('')
        + (exhausted ? '<p class="hint">Alla tillgängliga partier visas.</p>' : `<button class="btn wide" id="g-more" style="margin-top:10px" ${loading ? 'disabled' : ''}>${loading ? 'Hämtar…' : 'Visa fler partier'}</button>`);
      list.querySelectorAll('.game').forEach(el => {
        const k = +el.dataset.k;
        el.setAttribute('aria-pressed', String(picked.has(k)));
        el.onclick = () => {
          if (picked.has(k)) picked.delete(k); else picked.add(k);
          el.setAttribute('aria-pressed', String(picked.has(k)));
          el.querySelector('.gcheck').classList.toggle('on', picked.has(k));
          $('g-all').textContent = picked.size ? 'Avmarkera alla' : 'Markera ogranskade';
          update();
        };
      });
      $('g-all').onclick = () => {
        if (picked.size) picked.clear(); else games.forEach((g, k) => { if (!reviewed.has(g.key)) picked.add(k); });
        draw();
      };
      if ($('g-more')) $('g-more').onclick = load;
      update();
    };
    const load = async () => {
      if (loading) return;
      loading = true;
      const first = !games.length;
      limit += 30;
      const more = $('g-more'), error = $('g-err');
      error.textContent = '';
      if (more) { more.disabled = true; more.textContent = 'Hämtar…'; }
      let fresh;
      try { fresh = await myRecentGames(limit); } catch (e) {
        if (!list.isConnected || $('sheet').hidden) return;
        loading = false;
        limit -= 30;
        error.textContent = e.message;
        if (first) list.innerHTML = '<button class="btn wide" id="g-more">Försök igen</button>';
        else draw();
        $('g-more').onclick = load;
        return;
      }
      await bookReady;
      if (!list.isConnected || $('sheet').hidden) return;
      loading = false;
      exhausted = fresh.length < limit;
      reviewed = reviewedKeys();
      // Samma parti ska behålla sin bock när listan blir längre.
      const was = new Set([...picked].map(k => games[k].url));
      games = fresh;
      for (const g of games) {
        try { const gm = loadGame(g.pgn); g.key = hash(gameKey(gm.boards, gm.moves)); } catch { g.key = null; }
      }
      picked = new Set();
      if (first) games.filter(g => !reviewed.has(g.key)).slice(0, 10).forEach(g => picked.add(games.indexOf(g)));
      else games.forEach((g, k) => { if (was.has(g.url)) picked.add(k); });
      draw();
    };
    go.onclick = () => {
      const chosen = games.filter((g, k) => picked.has(k));
      onSheetClose = null;
      closeSheet();
      resolve(chosen);
    };
    load();
  });
}

async function analyseGames(games, progress) {
  const lower = activeAccounts().map(x => x.toLowerCase());
  await bookReady;
  let added = 0;
  for (const [k, g] of games.entries()) {
    const game = loadGame(g.pgn);
    const h = game.headers;
    progress(k + 1, games.length, `${h.White} mot ${h.Black}`);
    const key = 'pos:2:' + hash(gameKey(game.boards, game.moves));
    let pos = store.get(key, null);
    if (!pos || pos.length !== game.boards.length) {
      pos = await getEngine().analysePositions(game.boards, null, MS_PER_POS);
      store.set(key, pos);
    }
    const { plies, acc } = classifyAll(game.boards, game.moves, game.headers, pos);
    const me = lower.includes((h.White || '').toLowerCase());
    added += collectMistakes(game, plies, me);
    recordGame(game, plies, acc, me);
  }
  return added;
}

function loadData() {
  dataLoading ||= Promise.all(['data/training.json', 'data/puzzles.json', 'data/themes.json'].map(u => timedFetch(u).then(r => { if (!r.ok) throw Error('Kunde inte läsa data'); return r.json(); })))
    .then(async ([training, puzzles, themes]) => {
      await bookReady;
      const base = {
        redraw: anim => { if (act()) drawTrain(anim); },
        panel: keep => { if (act()) trainPanel(keep); },
        celebrate,
        analyse: (fen, ms) => getEngine().analyse(fen, ms),
        search: (fen, opts) => getEngine().search(fen, opts),
        batchAnalyse, chooseGames, analyseGames, myName, myRating, overlay, confirm: showConfirm, sound: k => sound.play(k),
        notice: showNotice, analyseQuiet,
        players: () => {},
        toReview: (pgn, ply = 0) => analyse(pgn, false, { ply, me: coach && coach.cg ? coach.cg.user : null }),
      };
      trainer = new Trainer(base, { training, puzzles, themes });
      coach = new Coach(base, { training, puzzles, themes });
    }).catch(err => { dataLoading = null; throw err; });
  return dataLoading;
}

// Lämnar den vy som är öppen: stoppar klockor och pågående motoranrop i träningen.
function leaveTab() {
  stopPlay();
  if (S.tab === 'coach' && coach) coach.pause();
  showNotice(null);
  if (act()) act().token++;
  if (trainer) {
    trainer.stopClock();
    clearTimeout(trainer.autoTimer);
    trainer.autoTimer = null;
  }
  touch = null;
  showConfirm(0);
  boardEl.classList.remove('viewing');
  boardEl.querySelector('.viewtag')?.remove();
  overlay(null);
}

async function openTab(tab, mode = null) {
  if (S.tab === 'home' && tab !== 'home') {
    S.originHub = S.hub || 'start';
    S.originTop = $('scroll').scrollTop;
  }
  leaveTab();
  S.tab = tab;
  if (tab !== 'home') setTabbar(null);
  $('scroll').scrollTop = 0;
  if (tab === 'review' || tab === 'home') return render();
  $('app').classList.remove('v-home', 'phone-review', 'v-review');
  if (!trainer) {
    header(tab === 'coach' ? 'Spela med coach' : 'Träning');
    layout({ board: false });
    setCoach(bubbleHtml(null, 'Laddar…'));
    $('panel').innerHTML = '';
    $('bar').innerHTML = '';
    try { await loadData(); }
    catch {
      if (S.tab !== tab) return;
      setCoach(bubbleHtml('Kunde inte ladda övningarna', 'Kontrollera anslutningen och försök igen.'));
      setBar([{label:'Försök igen',primary:true,fn:()=>openTab(tab,mode)}]);
      return;
    }
    if (S.tab !== tab) return;
  }
  if (tab === 'train') {
    const target = mode || trainer.mode || 'plan';
    trainer.mode = null;
    trainer.fromPlan = false;
    trainer.listPosition = null;
    return trainer.setMode(target);
  }
  if (!coach.mode) return coach.setMode('coach');
  coach.resume();
  render();
  if (coach.result) coach.showResult();
  // Ett pågående motoranrop avbröts när fliken lämnades; turen startas om.
  if (coach.cg && !coach.cg.over && !coach.cg.waiting) { coach.cg.thinking = false; coach.nextTurn(); }
}

function goBack() {
  if (S.tab === 'train' && trainer && !trainer.list &&
      ['lessons','patterns','openings','endgames'].includes(trainer.mode)) {
    trainer.setMode(trainer.mode);
    return;
  }
  if (S.tab === 'train' && trainer?.fromPlan) return trainer.setMode('plan');
  if (S.tab === 'review') {
    if (S.retry) { S.retry = null; return render(); }
    if (S.variation) { S.variation = null; return render(); }
    if (S.explainOpen) { S.explainOpen = false; S.step = 'move'; return render(); }
  }
  S.hub = S.originHub || 'start';
  S.restoreScroll = S.originTop || 0;
  openTab('home');
}

// ---- Knappar ---------------------------------------------------------------------

$('h-back').onclick = goBack;
$('stripwrap').addEventListener('click', e => {
  const b = e.target.closest('[data-nav]');
  if (!b) return;
  const d = b.dataset.nav === 'next' ? 1 : -1;
  if (S.tab !== 'review') {
    if (act() && act().step && act().cg) return act().step(d);
    const st = $('strip'); st.scrollBy({ left: d * st.clientWidth * 0.7, behavior: 'smooth' }); return;
  }
  if (S.variation) return varStep(d);
  if (S.game && !S.retry) go(S.ply + d);
});
document.querySelectorAll('.sarrow[data-nav]').forEach(b => { b.innerHTML = svgIcon(b.dataset.nav); });
const moveListButton = document.createElement('button');
moveListButton.className = 'sarrow move-list-toggle';
moveListButton.setAttribute('aria-label', 'Öppna draglista');
moveListButton.setAttribute('aria-haspopup', 'dialog');
moveListButton.innerHTML = svgIcon('list');
moveListButton.hidden = true;
moveListButton.onclick = openMoveList;
$('stripwrap').prepend(moveListButton);
document.addEventListener('keydown', e => {
  if (!$('busy').hidden) { if (e.key === 'Escape') $('busy-stop').click(); return; }
  if (!$('sheet').hidden) {
    if (e.key === 'Escape') { e.preventDefault(); closeSheet(); }
    return;
  }
  if (e.target.matches('input, textarea, select') || e.altKey || e.ctrlKey || e.metaKey) return;
  if (e.key === 'Escape' && S.tab !== 'home') {
    if (S.replay) stopReplay();
    else goBack();
    return;
  }
  if (S.tab === 'coach' && coach && coach.cg) {
    const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (d) { e.preventDefault(); coach.step(d); }
    return;
  }
  if (S.tab !== 'review' || !S.game || S.retry) return;
  if (!S.variation && (e.key === 'Home' || e.key === 'End')) { e.preventDefault(); go(e.key === 'Home' ? 0 : n(),false); return; }
  const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
  if (!d) return;
  e.preventDefault();
  if (S.variation) varStep(d); else go(S.ply + d);
});

applyPrefs();
placeSquares();
const refit = () => requestAnimationFrame(fitBoard);
new ResizeObserver(refit).observe($('scroll'));
addEventListener('resize', refit); // i breda fönster syns inte #scroll som en egen ruta
render();
$('splash').classList.add('gone');
setTimeout(() => $('splash').remove(), 300);
const last = store.get('last', null);
openShared().then(ok => { if (!ok && last && !S.game) analyse(last, true); });
addEventListener('hashchange', openShared);
// Sök vid start, återgång till appen och regelbundet medan den är öppen.
if ('serviceWorker' in navigator && window.isSecureContext) {
  const sw = navigator.serviceWorker;
  let checking = false, previous = sw.controller, pending = false, lastCheck = 0;
  function refreshAtHome() {
    if (!pending || document.hidden || S.tab !== 'home' || S.hub === 'train' ||
        !$('sheet').hidden || !$('busy').hidden || (coach?.cg && !coach.cg.over)) return;
    pending = false;
    location.reload();
  }
  sw.addEventListener('controllerchange', () => {
    if (previous && previous !== sw.controller && sw.controller) pending = true;
    previous = sw.controller;
    refreshAtHome();
  });
  async function checkRelease() {
    refreshAtHome();
    if (checking || document.hidden || !navigator.onLine || Date.now()-lastCheck < 15000) return;
    checking = true;
    lastCheck = Date.now();
    try {
      const current = await sw.getRegistration('./');
      let stamp = '';
      try {
        const res = await fetch('release.txt', {cache:'no-store'});
        if (!res.ok) throw new Error('release');
        const text = (await res.text()).trim();
        if (/^\d{10,13}$/.test(text)) stamp = text;
        else if (!text.includes('site.time')) throw new Error('release');
      } catch {
        if (current) { await current.update(); return; }
      }
      const url = new URL('sw.js', location.href);
      if (stamp) url.searchParams.set('build', stamp);
      const active = current?.active?.scriptURL;
      if (active && Number(new URL(active).searchParams.get('build')) > Number(stamp)) return;
      if (active === url.href) await current.update();
      else await sw.register(url.href, {scope:'./', updateViaCache:'none'});
    } catch { lastCheck = 0; } finally { checking = false; }
  }
  document.addEventListener('visibilitychange', checkRelease);
  window.addEventListener('online', () => { lastCheck = 0; checkRelease(); });
  window.addEventListener('pageshow', checkRelease);
  setInterval(checkRelease, 5*60*1000);
  const changes = new MutationObserver(() => { if (pending) refreshAtHome(); });
  changes.observe($('app'), {attributes:true,attributeFilter:['class','inert','data-area']});
  changes.observe($('busy'), {attributes:true,attributeFilter:['hidden']});
  checkRelease();
}
