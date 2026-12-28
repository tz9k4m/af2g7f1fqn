// Spela med coach: ett parti mot coachen på vald nivå. Snabbt och tyst som standard: inga kommentarer, ingen
// analys medan du spelar (partiet analyseras i bakgrunden när det är slut). Kommentarer, stopp vid blundrar,
// tempo, klocka, egna nivåer och adaptiv nivå väljs före partiet och sparas till nästa gång.
// Coachen spelar med en mänsklig modell (coach_strength.js, samma som datorversionen) upp till 2200 och med
// Stockfish begränsade styrka över det.
import { Board, Move, PAWN } from './pc.js';
import { INDEF, VALUE, hanging, isDevelopment, sqn, maxBy, newCenter } from './analysis.js';
import { CLASS_SV, PIECE_WORDS, materialAfter, moveText, tradeText } from './coach.js';
import { winPct, openingBook, MATE } from './engine.js';
import { Trainer } from './train.js';
import { store, today } from './store.js';
import * as lines from './coach_lines.js';
import { icon, fig, figHtml } from './marks.js';
import { pieceCode, pieceUrl } from './prefs.js';
import * as strength from './coach_strength.js';

// Snabbval: [Elo, namn]. Allt däremellan går att välja exakt med reglaget.
export const PRESETS = [[250, 'Helt ny'], [450, 'Nybörjare'], [650, 'Nybörjare II'], [800, 'Hobby'], [1000, 'Medel'], [1200, 'Medel II'],
  [1500, 'Avancerad'], [1800, 'Stark'], [2200, 'Expert'], [2600, 'Mästare'], [3200, 'Maximal']];
export const TIME_CONTROLS = [['none', 'Ingen klocka'], ['1+0', '1 min'], ['3+0', '3 min'], ['5+3', '5 min + 3 s/drag'], ['10+0', '10 min']];
const DEFAULT_PREFS = { elo: null, color: 'r', tc: 'none', comments: 'off', stop: false, tempo: 'fast', adaptive: false, think: null, sloppy: 0, book: null };
const BAD = ['inaccuracy', 'mistake', 'blunder', 'miss'];
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const clampElo = e => Math.max(100, Math.min(3200, Math.round(e / 25) * 25));

function classify(loss, isBest, inBook) {
  if (inBook && loss < 5) return 'book';
  if (isBest) return 'best';
  for (const [limit, cls] of [[2, 'excellent'], [5, 'good'], [10, 'inaccuracy'], [20, 'mistake']]) if (loss < limit) return cls;
  return 'blunder';
}

function fmtClock(ms) {
  ms = Math.max(0, ms);
  if (ms < 10000) return `0:0${Math.floor(ms / 1000)},${Math.floor(ms / 100) % 10}`;
  const s = Math.ceil(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// Ett litet bräde som bild (ställning, draget markerat, märke) för sammanfattningen.
export function miniBoard(board, move, cls, flipped) {
  const xy = s => (flipped ? [7 - (s & 7), s >> 3] : [s & 7, 7 - (s >> 3)]);
  let h = `<div class="mini">`;
  for (const s of [move.from, move.to]) { const [x, y] = xy(s); h += `<i class="mk" style="left:${x * 12.5}%;top:${y * 12.5}%"></i>`; }
  const sq = board.squares();
  for (let s = 0; s < 64; s++) if (sq[s]) { const [x, y] = xy(s); h += `<img src="${pieceUrl(sq[s].type, sq[s].color)}" style="left:${x * 12.5}%;top:${y * 12.5}%" alt="">`; }
  const [x, y] = xy(move.to);
  return h + `<span class="mbadge" style="left:${x * 12.5}%;top:${y * 12.5}%">${icon(cls)}</span></div>`;
}

export class Coach extends Trainer {
  constructor(host, data) {
    super(host, data);
    this.cg = null;
    this.result = null;
    this.viewK = null;
    this.prefs = { ...DEFAULT_PREFS, ...store.get('coach_prefs', {}) };
    this.levels = store.get('coach_levels', []);
    this.moreOpen = false;
    this.levelDraft = '';
    this.calibrated = strength.loadCalibration();
  }

  // ---------- inställningar ----------
  savePrefs() { store.set('coach_prefs', this.prefs); }
  myRating() { return this.host.myRating() || 500; }
  elo() { return clampElo(this.prefs.elo ?? this.myRating()); }
  eloDesc(elo) {
    const p = PRESETS.reduce((a, b) => (Math.abs(b[0] - elo) < Math.abs(a[0] - elo) ? b : a));
    const how = elo <= strength.HUMAN_MAX ? 'Spelar som en människa: missar ibland hot och gör egna misstag.' : 'Stockfish med begränsad styrka.';
    const r = store.get('coach_results', {})[elo];
    const res = r ? ` Mot den här nivån: ${r.w} vinster, ${r.d} remier, ${r.l} förluster.` : '';
    return `Ungefär ${p[1].toLowerCase()}. ${how}${res}`;
  }

  // ---------- notiser vid brädet (i stället för pratbubblor) ----------
  // important: visas även med Kommentarer = Bara viktiga. force: visas alltid (ledtrådar, stopp).
  say(text, { important = false, force = false, tone = '', ms = null, head = null } = {}) {
    if (!text || !this.cg) return;
    const c = this.prefs.comments;
    if (!force && (c === 'off' || (c === 'important' && !important))) return;
    this.host.notice(text, { tone, ms, head });
  }

  // ---------- start ----------
  start_coach() {
    this.stopGameClock();
    this.cg = null;
    this.result = null;
    this.viewK = null;
    this.host.overlay(null);
    this.host.notice(null);
    this.setBubble('Ditt träningsparti', 'Välj nivå, färg och hur mycket hjälp du vill ha under partiet.');
    this.setActions([['Spela', () => this.coachNew(), 'primary']]);
  }

  coachNew(color = null) {
    const P = this.prefs;
    if (color === null) color = P.color === 'w' ? true : P.color === 'b' ? false : Math.random() < 0.5;
    const elo = this.elo();
    this.result = null;
    this.host.overlay(null);
    this.host.notice(null);
    this.token++;
    this.paused = false;
    const tc = P.tc !== 'none' ? P.tc.split('+').map(Number) : null;
    this.cg = {
      elo, user: color, think: P.think ?? strength.autoThink(elo), book: P.book ?? strength.autoBook(elo), sloppy: +P.sloppy || 0,
      classes: {}, opening: '', pre: null, last_cp: null, last_post: null, over: false, hints: 0, hint_level: 0, hinted: null,
      history: [new Board()], analyse: P.comments !== 'off' || P.stop, thinking: false,
      clock: tc ? { t: { true: tc[0] * 60000, false: tc[0] * 60000 }, inc: (tc[1] || 0) * 1000, running: null, since: 0, warned: false } : null,
    };
    this.viewK = null; this.seen = 0;
    this.userColor = color;
    this.setBoard(new Board());
    this.host.sound('game-start');
    this.gameActions();
    this.onMove = m => this.coachUserMove(m);
    this.startTicker();
    this.nextTurn();
  }
  rematch() { this.coachNew(this.cg ? !this.cg.user : null); }
  gameActions() {
    this.setActions([['Ge upp', () => this.coachResign()], ['Tips', () => this.coachHint()], ['Ta tillbaka', () => this.coachTakeback()]]);
  }

  play(move) {
    const mover = this.board.turn;
    this.push(move);
    this.cg.history.push(this.board);
    this.clockAfterMove(mover);
  }
  gameOver() {
    const b = this.board;
    if (b.isGameOver() || b.c.isDrawByFiftyMoves()) return true;
    const epd = b.epd();
    return this.cg.history.filter(x => x.epd() === epd).length >= 3;
  }

  async evalFor(board, ms = 300) {
    const r = await this.host.search(board.fen(), { ms });
    const top = r.lines[0];
    const cp = top ? top.score : 0;
    return { cp: this.userColor ? cp : -cp, pv: top ? top.pv.map(Move.fromUci) : [] };
  }

  // ---------- klocka ----------
  clockAfterMove(mover) {
    const c = this.cg && this.cg.clock;
    if (!c || this.cg.over) return;
    const now = Date.now();
    if (c.running === mover) { c.t[mover] -= now - c.since; c.t[mover] += c.inc; }
    // Klockan startar när vit gjort sitt första drag.
    c.running = !mover; c.since = now;
  }
  clockLeft(color) {
    const c = this.cg.clock;
    return c.t[color] - (c.running === color && !this.paused ? Date.now() - c.since : 0);
  }
  startTicker() {
    clearInterval(this.ticker);
    if (!this.cg?.clock) return;
    this.ticker = setInterval(() => this.tick(), 200);
  }
  stopGameClock() { clearInterval(this.ticker); this.ticker = null; }
  tick() {
    const cg = this.cg;
    if (!cg) return this.stopGameClock();
    if (!cg.over && cg.clock && cg.clock.running !== null && !this.paused) {
      const side = cg.clock.running, left = this.clockLeft(side);
      if (left <= 0) { cg.clock.t[side] = 0; cg.clock.running = null; return this.finish({ timeout: side }); }
      if (side === cg.user && left < 10000 && !cg.clock.warned) { cg.clock.warned = true; this.host.sound('tenseconds'); }
    }
    for (const [id, color] of [['clk-top', !this.userColor], ['clk-bot', this.userColor]]) {
      const el = document.getElementById(id);
      if (!el || !cg.clock) continue;
      const left = this.clockLeft(color);
      el.textContent = fmtClock(left);
      el.classList.toggle('on', cg.clock.running === color);
      el.classList.toggle('low', left < 20000);
    }
    if (cg.over) this.stopGameClock();
  }
  // Appen lämnar coachfliken: klockan pausas tills du kommer tillbaka.
  pause() {
    const c = this.cg && this.cg.clock;
    if (c && c.running !== null && !this.paused) { c.t[c.running] -= Date.now() - c.since; this.paused = true; }
    this.stopGameClock();
  }
  resume() {
    const c = this.cg && this.cg.clock;
    if (this.paused && c) c.since = Date.now();
    this.paused = false;
    if (this.cg && !this.cg.over) this.startTicker();
  }

  // ---------- turordning ----------
  async nextTurn() {
    const b = this.board;
    if (this.gameOver()) return this.finish();
    if (b.turn === this.userColor) {
      this.locked = false;
      this.cg.pre = null;
      this.cg.hint_level = 0; this.cg.hinted = null;
      this.host.panel(true);
      if (!this.cg.analyse) return; // tyst läge: ingen analys medan du spelar
      const t = this.token;
      let info;
      try { info = await this.evalFor(b); }
      catch { return; } // Kommentaren är frivillig. Spelaren kan fortfarande dra.
      if (this.token !== t || this.board !== b) return;
      this.cg.pre = { fen: b.fen(), cp: info.cp, pv: info.pv };
      this.gradeCoachMove(b);
      const last = this.cg.last_cp;
      if (last !== null && info.cp - last >= 200 && this.cg.elo < 1600) this.say(lines.NUDGES[2], { important: true });
      else if (Math.random() < 0.5) this.say(lines.opportunity(b, info.pv, this.userColor));
    } else {
      this.locked = true;
      this.coachMove();
    }
  }

  gradeCoachMove(board) {
    const hist = this.cg.history;
    if (hist.length < 2 || board.turn !== this.userColor) return;
    const move = board.stack[board.stack.length - 1];
    const ply = hist.length - 2;
    const last = this.cg.last_post;
    const inBook = board.epd() in openingBook() && ply < 20;
    let cls;
    if (!last || last.ply !== ply - 1) cls = inBook ? 'book' : null;
    else {
      const before = -last.cp, after = -this.cg.pre.cp;
      const best = last.pv[0] || null;
      const isBest = move.eq(best);
      const loss = isBest ? 0 : Math.max(0, winPct(before) - winPct(after));
      cls = classify(loss, isBest, inBook);
    }
    if (!cls) return;
    this.cg.classes[ply] = cls;
    if (this.last && this.last.eq(move) && !this.board.isCheckmate() && this.viewK === null) { this.badges = [{ sq: move.to, kind: cls }]; this.host.redraw(); }
    this.host.panel(true);
  }

  async coachMove() {
    const board = this.board, cg = this.cg, elo = cg.elo, t = this.token;
    const started = Date.now();
    cg.thinking = true;
    this.host.panel(true);
    let move = null;
    try {
      await this.calibrated;
      const ply = board.stack.length;
      if (ply < cg.book * 2) {
        // Öppningsteori: ett drag som leder till en känd öppningsställning (så långt nivån följer teorin).
        const book = openingBook();
        const cands = board.legalMoves().filter(m => board.pushed(m).epd() in book);
        if (cands.length) move = cands[Math.floor(Math.random() * cands.length)];
      }
      if (!move) {
        const think = Math.min(cg.think, 0.35);
        if (elo <= strength.HUMAN_MAX) move = await strength.choose(this.host.search, board, elo, think, cg.sloppy);
        else if (cg.sloppy > 0 && Math.random() < 0.35 * cg.sloppy) move = await strength.choose(this.host.search, board, strength.HUMAN_MAX, think, cg.sloppy);
        else {
          const r = await this.host.search(board.fen(), elo >= 3200 ? { ms: 600, multipv: 1 } : { ms: Math.max(250, think * 1000), multipv: 1, elo: Math.min(3190, Math.max(1320, elo)) });
          move = Move.fromUci(r.best);
        }
      }
    } catch {
      if (this.token !== t || this.cg !== cg || cg.over) return;
      cg.thinking = false;
      this.pause();
      this.say('Coachen kunde inte välja drag. Försök igen för att fortsätta partiet.', { force: true, tone: 'bad' });
      this.setActions([['Ge upp', () => this.coachResign()], ['Försök igen', () => {
        this.host.notice(null);
        this.resume();
        this.gameActions();
        this.nextTurn();
      }, 'primary']]);
      return;
    }
    if (this.token !== t) return;
    // Tempo: Direkt (ingen paus), Snabbt (kort paus så att man hinner se) eller Naturligt (som en människa).
    const elapsed = Date.now() - started;
    let want = { instant: 0, fast: 250, natural: 550 + Math.random() * 900 }[this.prefs.tempo] ?? 250;
    if (cg.clock && this.prefs.tempo === 'natural') want = Math.min(want, this.clockLeft(!cg.user) / 40);
    this.later(Math.max(0, want - elapsed), () => this.coachPlayed(board, move));
  }

  // På en mobil kan klockans intervall ha fördröjts medan appen låg i bakgrunden.
  timeExpired() {
    const side = this.cg.clock?.running;
    if (side == null || this.paused || this.clockLeft(side) > 0) return false;
    this.tick();
    return true;
  }

  coachPlayed(before, move) {
    if (this.cg.over || this.timeExpired()) return;
    this.cg.thinking = false;
    const comment = this.prefs.comments === 'all' ? this.commentCoach(before, move) : null;
    if (this.viewK !== null) this.host.sound(before.isCapture(move) ? 'capture' : 'move-opponent');
    this.play(move);
    this.updateOpening();
    if (comment) this.say(comment);
    this.host.panel(true);
    this.nextTurn();
  }

  // ---------- ditt drag ----------
  async coachUserMove(move) {
    if (this.cg.over || this.timeExpired()) return;
    const before = this.board;
    const pre0 = this.cg.pre && this.cg.pre.fen === before.fen() ? this.cg.pre : null;
    this.locked = true;
    this.host.notice(null);
    this.play(move);
    this.updateOpening();
    if (!this.cg.analyse) { this.host.panel(true); return this.nextTurn(); }
    const after = this.board, t = this.token;
    let pre, post;
    try {
      pre = pre0 || { fen: before.fen(), ...(await this.evalFor(before)) };
      if (this.token !== t) return;
      if (after.isCheckmate()) post = { cp: MATE, pv: [] };
      else if (after.isGameOver()) post = { cp: 0, pv: [] };
      else post = await this.evalFor(after);
    } catch {
      if (this.token !== t) return;
      this.say('Draget kunde inte bedömas.', { force: true, tone: 'bad' });
      return this.nextTurn();
    }
    if (this.token !== t) return;
    this.coachJudge(before, move, pre, post);
  }

  coachJudge(before, move, pre, post) {
    const after = this.board;
    const best = pre.pv[0] || null;
    const isBest = move.eq(best);
    const loss = isBest ? 0 : Math.max(0, winPct(pre.cp) - winPct(post.cp));
    const ply = this.cg.history.length - 2;
    const cls = classify(loss, isBest, after.epd() in openingBook() && ply + 1 <= 20);
    this.cg.classes[ply] = cls;
    this.cg.last_cp = post.cp;
    this.cg.last_post = { ...post, ply };
    if (!after.isCheckmate() && this.viewK === null) this.badges = [{ sq: move.to, kind: cls }];
    this.host.redraw();
    this.host.panel(true);
    const stalemateBlunder = after.c.isStalemate() && pre.cp > 300;
    if (this.prefs.stop && (cls === 'blunder' || stalemateBlunder) && !after.isCheckmate()) return this.intervene(before, move, post, stalemateBlunder);
    if (cls === 'mistake' || cls === 'blunder') {
      const start = cls === 'mistake' ? 'Ett misstag' : 'En blunder';
      this.say(best ? `${start}. Bättre var ${moveText(before, best)}.` : start + '.', { important: true, tone: 'bad', head: `${fig(before.san(move))}: ${CLASS_SV[cls][1].toLowerCase()}` });
    } else if (this.prefs.comments === 'all') {
      this.say(this.commentUser(before, move, cls, best));
      const worry = lines.coachWorry(before, after, !this.userColor);
      if (worry && Math.random() < 0.4) this.later(1600, () => this.say(worry));
    }
    this.nextTurn();
  }

  // Stoppar vid en blunder (om Stoppa mig vid blundrar är på), visar hotet och låter dig ta om draget.
  intervene(before, move, post, stalemate) {
    const san = before.san(move);
    const after = this.board;
    let text;
    if (stalemate) {
      text = 'Det här blir patt, alltså remi, fast du står och vinner. Vill du ta om draget?';
      this.tints = { [after.king(!this.userColor)]: 'bad' };
    } else {
      const reply = post.pv[0] && after.isLegal(post.pv[0]) ? post.pv[0] : null;
      if (reply) {
        const [swing, end] = materialAfter(after, post.pv, this.userColor);
        text = `Om du spelar ${san} kan jag svara ${moveText(after, reply)}.`;
        if (end.isCheckmate()) text += ' Det leder till matt mot dig.';
        else if (swing <= -2) text += ` Då ${tradeText(after, end, this.userColor, 'du')}.`;
        this.arrows = [{ from: reply.from, to: reply.to, kind: 'threat' }];
        this.tints = { [reply.from]: 'bad', [reply.to]: 'bad' };
      } else text = `${san} tappar mycket. Försök hitta ett bättre drag.`;
    }
    this.cg.waiting = true;
    this.host.redraw();
    this.host.notice(text, { tone: 'bad', head: 'Försiktigt!', ms: 0 });
    this.setActions([['Fortsätt ändå', () => this.interveneContinue()], ['Försök igen', () => this.coachRetry(), 'primary']]);
  }
  interveneContinue() {
    this.cg.waiting = false;
    this.arrows = []; this.tints = {};
    this.host.notice(null);
    this.gameActions();
    this.host.redraw();
    this.nextTurn();
  }
  restoreTo(n) {
    const h = this.cg.history;
    h.length = n;
    for (const p of Object.keys(this.cg.classes)) if (+p >= n - 1) delete this.cg.classes[p];
    this.board = h[n - 1];
    this.last = this.board.stack.length ? this.board.stack[this.board.stack.length - 1] : null;
    this.arrows = []; this.tints = {}; this.badges = []; this.rings = []; this.selected = null;
    this.cg.last_cp = this.cg.last_post = null;
    this.viewK = null;
    this.cg.opening = this.openingAt(n - 1);
    // Efter ett ångrat drag ska spelarens klocka gå, även om coachen tänkte.
    const clock = this.cg.clock;
    if (clock) {
      if (clock.running !== null) clock.t[clock.running] = this.clockLeft(clock.running);
      clock.running = n === 1 ? null : this.board.turn;
      clock.since = Date.now();
    }
  }
  coachRetry() {
    this.cg.waiting = false;
    this.host.notice(null);
    this.restoreTo(this.cg.history.length - 1);
    this.gameActions();
    this.host.redraw();
    this.nextTurn();
  }

  // ---------- knappar ----------
  async coachHint() {
    if (!this.cg || this.cg.over || this.board.turn !== this.userColor || this.locked) return;
    if (this.viewK !== null) this.goView(null);
    let pre = this.cg.pre;
    if (!pre || pre.fen !== this.board.fen()) {
      // Tyst läge: ställningen analyseras först när du ber om ett tips.
      const b = this.board, t = this.token;
      this.host.notice('Jag tittar på ställningen …', { ms: 0 });
      if (this.cg.hintPending === b) return;
      const cg = this.cg;
      cg.hintPending = b;
      let info;
      try { info = await this.evalFor(b, 400); }
      catch {
        if (this.token === t && this.board === b) this.host.notice('Inget tips tillgängligt just nu. Försök igen.');
        return;
      } finally { if (cg.hintPending === b) cg.hintPending = null; }
      if (this.token !== t || this.board !== b) return;
      pre = this.cg.pre = { fen: b.fen(), cp: info.cp, pv: info.pv };
    }
    if (!pre.pv.length) return this.host.notice('Inget tips tillgängligt i den här ställningen.');
    const best = pre.pv[0];
    this.cg.hints++;
    const level = this.cg.hint_level = Math.min(3, this.cg.hint_level + 1);
    this.cg.hinted = best;
    // Tre steg: en fråga, sedan rätt pjäs markerad, sist en pil.
    if (level === 1) this.say(lines.hintQuestion(this.board, best), { force: true, head: 'Tips', ms: 6000 });
    else {
      this.host.notice(null);
      this.tints = { [best.from]: 'hint' };
      if (level === 3) this.arrows = [{ from: best.from, to: best.to, kind: 'hint' }];
    }
    this.host.redraw();
  }
  // Ta tillbaka: tillbaka till före ditt senaste drag (och coachens svar). Fungerar som förut, oberoende av bläddring.
  coachTakeback() {
    if (!this.cg || this.cg.over) return;
    const h = this.cg.history;
    let n = h.length - 1;
    while (n >= 1 && h[n - 1].turn !== this.userColor) n--;
    if (n < 1) return this.host.notice('Du har inte gjort något drag än.');
    this.token++;
    this.cg.thinking = false;
    this.cg.waiting = false;
    this.host.notice(null);
    this.restoreTo(n);
    this.gameActions();
    this.host.redraw();
    this.nextTurn();
  }
  coachResign() {
    if (this.cg && !this.cg.over) {
      const previous = this.actions;
      this.setActions([['Vill du ge upp partiet?', null], ['Avbryt', () => this.setActions(previous)], ['Ge upp', () => this.finish({ resigned: true }), 'danger']]);
    }
  }

  // ---------- bläddra bakåt och framåt under partiet ----------
  // viewK = antal halvdrag som visas (null = partiet just nu). Brädet är skrivskyddat medan du tittar bakåt,
  // vyn står still när coachen drar, och framåt går alltid bara ett drag i taget.
  plies() { return this.cg ? this.cg.history.length - 1 : 0; }
  step(d) {
    if (!this.cg) return;
    const n = this.plies(), cur = this.viewK ?? n;
    const next = Math.max(0, Math.min(n, cur + d));
    if (next === cur) return;
    this.goView(next, d === 1 ? this.cg.history[next].stack[next - 1] : null, d === -1);
  }
  goView(k, anim = null, back = false) {
    const n = this.plies();
    if (k === null) k = n;
    if (this.viewK === null) {
      this.seen = n;
      if (!this.cg.waiting) this.host.notice(null);
    }
    this.viewK = k >= n ? null : k;
    this.selected = null;
    if (back) this.host.sound('move-self');
    this.host.redraw(anim);
    this.host.panel(true);
  }
  onStripPick(k) { if (this.cg) this.goView(k); }
  onSquare(sq) { if (this.viewK !== null) return; super.onSquare(sq); }
  onDrop(from, to) { if (this.viewK !== null) return this.host.redraw(); super.onDrop(from, to); }
  canDrag(sq) { return this.viewK === null && !this.cg?.over && super.canDrag(sq); }
  view() {
    if (this.cg && this.viewK !== null) {
      const k = this.viewK, b = this.cg.history[k], n = this.plies();
      const cls = this.cg.classes[k - 1];
      const m = k > 0 ? b.stack[k - 1] : null;
      return { board: b, last: m, arrows: [], tints: {}, sel: null, dots: null, badges: m && cls && BAD.includes(cls) ? [{ sq: m.to, kind: cls }] : [],
        flipped: this.userColor === false, viewTag: { k, n, fresh: n - this.seen } };
    }
    return super.view();
  }

  // ---------- coachens kommentarer (bara med Kommentarer = Alla) ----------
  openingAt(k) {
    const book = openingBook();
    for (; k > 0; k--) {
      const name = book[this.cg.history[k].epd()];
      if (name) return name;
    }
    return '';
  }
  updateOpening() {
    const name = openingBook()[this.board.epd()];
    if (name && name !== this.cg.opening) { this.cg.opening = name; return true; }
    return false;
  }
  commentUser(before, move, cls, best) {
    const after = this.board, color = this.userColor;
    if (this.cg.hinted && this.cg.hinted.eq(move)) return lines.hintSolved(before, move);
    if (cls === 'inaccuracy') return best ? `Lite onoggrant. Bättre var ${moveText(before, best)}.` : 'Lite onoggrant.';
    if (before.isCastling(move)) return 'Bra, nu står kungen säkert och tornet kommer in i spelet.';
    if (before.isCapture(move)) {
      const taken = before.isEnPassant(move) ? PAWN : before.pieceTypeAt(move.to);
      const free = !before.attackers(!color, move.to).length;
      if (free && VALUE[taken] >= 3) return `Snyggt! Du tog ${PIECE_WORDS[taken][0]} gratis.`;
      if (VALUE[taken] === VALUE[before.pieceTypeAt(move.from)]) return 'Ett jämnt byte. Det är ofta bra när du ligger före.';
    }
    const can = lines.enables(before, after, color);
    if (can) return can;
    if (['best', 'great', 'excellent'].includes(cls) && Math.random() < 0.7) { const p = lines.praise(before, move); if (p) return p; }
    if (newCenter(before, after, color).length && before.pieceTypeAt(move.from) === PAWN) return 'Bra sätt att använda bönderna för att kontrollera mitten.';
    if (before.fullmoveNumber <= 12 && isDevelopment(before, move)) return 'Bra, en pjäs till är med i spelet.';
    return null;
  }
  commentCoach(before, move) {
    const after = before.pushed(move);
    const you = !before.turn;
    if (after.isCheckmate()) return null;
    if (after.isCheck()) return 'Schack! Hur skyddar du kungen?';
    if (before.isCapture(move)) {
      const taken = before.isEnPassant(move) ? PAWN : before.pieceTypeAt(move.to);
      const back = after.legalMoves().some(m => m.to === move.to);
      return `Jag tar ${PIECE_WORDS[taken][0]} på ${sqn(move.to)}.` + (back ? ' Kan du slå tillbaka?' : '');
    }
    const old = new Set(hanging(before, you).map(x => x[0]));
    const threatened = hanging(after, you).filter(([s]) => !old.has(s));
    if (threatened.length) {
      const [s, pt] = maxBy(threatened, x => VALUE[x[1]]);
      return `Se upp: din ${INDEF[pt]} på ${sqn(s)} är hotad.`;
    }
    const name = openingBook()[after.epd()];
    if (name && name !== this.cg.opening) return `Nu blir det ${name}.`;
    if (Math.random() < 0.4) return lines.coachPlan(before, move);
    return null;
  }

  // ---------- slut ----------
  finish({ resigned = false, timeout = null } = {}) {
    const cg = this.cg;
    if (cg.over) return;
    if (cg.clock && cg.clock.running !== null) { cg.clock.t[cg.clock.running] = this.clockLeft(cg.clock.running); cg.clock.running = null; }
    this.token++; // Ignorera tips, kommentarer och coachdrag som ännu inte är klara.
    cg.over = true;
    this.locked = true;
    cg.thinking = false;
    this.tick();
    this.stopGameClock();
    if (this.viewK !== null) { this.viewK = null; this.host.redraw(); }
    this.host.notice(null);
    const b = this.board, you = this.userColor;
    let title, sub, won;
    if (!this.plies()) {
      title = 'Partiet avbröts'; sub = 'inga drag spelades'; won = null;
    } else if (resigned) {
      title = 'Coachen vann'; sub = 'du gav upp'; won = false;
      this.arrows = []; this.tints = {};
      this.badges = [{ sq: b.king(you), kind: 'resign' }, { sq: b.king(!you), kind: 'winner' }];
      this.host.redraw();
    } else if (timeout !== null) {
      won = timeout !== you;
      title = won ? 'Du vann!' : 'Coachen vann';
      sub = 'på tid';
    } else if (b.isCheckmate()) {
      won = b.turn !== you;
      title = won ? 'Du slog coachen!' : 'Coachen vann';
      sub = 'genom schackmatt';
    } else {
      won = null; title = 'Remi';
      sub = b.c.isStalemate() ? 'patt' : b.c.isInsufficientMaterial() ? 'för lite material' : 'upprepning eller 50-dragsregeln';
    }
    // Vit vann om du vann som vit eller förlorade som svart.
    cg.resultTag = !this.plies() ? '*' : won === null ? '1/2-1/2' : won === you ? '1-0' : '0-1';
    this.host.sound('game-end');
    if (won) this.host.celebrate();
    // Resultat per nivå (visas i statistiken) och adaptiv nivå.
    if (this.plies()) {
      const res = store.get('coach_results', {});
      const r = (res[cg.elo] ||= { w: 0, d: 0, l: 0 });
      r[won === null ? 'd' : won ? 'w' : 'l']++;
      store.set('coach_results', res);
    }
    let levelNote = null;
    if (this.plies() && this.prefs.adaptive) {
      const quick = b.stack.length < 60 && (b.isCheckmate() || resigned);
      const delta = won === null ? 0 : (won ? 1 : -1) * (quick ? 100 : 50);
      if (delta) {
        this.prefs.elo = clampElo(cg.elo + delta);
        this.savePrefs();
        if (this.prefs.elo !== cg.elo) levelNote = `Nästa parti spelas på nivå ${this.prefs.elo}.`;
      }
    }
    this.result = { title, sub, won, levelNote, analysis: null, progress: 0 };
    this.showResult();
    const actions = [['Nytt parti', () => this.start_coach()], ['Revansch', () => this.rematch()]];
    if (this.plies()) actions.push(['Granska partiet', () => this.toReview(), 'primary']);
    this.setActions(actions);
    if (!this.plies()) return;
    // Hela partiet analyseras i bakgrunden; sammanfattningen fylls i när det är klart.
    const result = this.result;
    this.host.analyseQuiet(this.pgn(), (k, total) => {
      if (this.result !== result) return;
      result.progress = Math.min(99, Math.round(k / total * 100));
      const el = document.getElementById('r-prog');
      if (el) el.textContent = `Analyserar partiet … ${result.progress} %`;
    }).then(a => {
      if (this.result !== result) return;
      result.analysis = a;
      if (document.querySelector('.board-overlay .result')) this.showResult();
    }).catch(() => { if (this.result === result) { result.failed = true; if (document.querySelector('.board-overlay .result')) this.showResult(); } });
  }
  showResult() {
    const R = this.result;
    if (!R) return;
    const you = this.cg.user;
    let body = '';
    if (R.levelNote) body += `<p class="rsub" style="margin:0 0 10px">${esc(R.levelNote)}</p>`;
    const a = R.analysis;
    if (a) {
      body += `<div class="racc"><div><b>${a.acc[you] !== null ? a.acc[you].toFixed(1) : '–'}</b><span>Din precision</span></div>`
        + `<div><b>${a.acc[!you] !== null ? a.acc[!you].toFixed(1) : '–'}</b><span>Coachens</span></div></div>`;
      const counts = {};
      a.plies.forEach((p, i) => { if (a.game.boards[i].turn === you) counts[p.cls] = (counts[p.cls] || 0) + 1; });
      body += '<div class="rcells">' + ['blunder', 'mistake', 'miss', 'inaccuracy'].map(c => `<div class="rc" title="${CLASS_SV[c][1]}">${icon(c)}<b>${counts[c] || 0}</b></div>`).join('') + '</div>';
      // Dina 2–3 sämsta drag som små bräden.
      const worst = a.plies.map((p, i) => [p, i]).filter(([p, i]) => a.game.boards[i].turn === you && BAD.includes(p.cls))
        .sort((x, y) => y[0].loss - x[0].loss).slice(0, 3);
      if (worst.length) {
        body += '<div class="worst">' + worst.map(([p, i]) => `<button data-ply="${i + 1}">${miniBoard(a.game.boards[i + 1], a.game.moves[i], p.cls, !you)}`
          + `<span>${Math.floor(i / 2) + 1}${i % 2 ? '…' : '.'} ${figHtml(a.game.sans[i])}</span></button>`).join('') + '</div>';
      } else body += '<p class="pending">Inga misstag i partiet. Snyggt!</p>';
    } else if (!this.plies()) body += '<p class="pending">Din statistik och nivå är oförändrade.</p>';
    else if (R.failed) body += '<p class="pending">Analysen gick inte att göra just nu. Granska partiet för att försöka igen.</p>';
    else body += `<p class="pending"><span class="thinking"><i></i><i></i><i></i></span><span id="r-prog">Analyserar partiet … ${R.progress} %</span></p>`;
    this.host.overlay(`<div class="result"><button class="rx" data-ract="close" aria-label="Stäng">✕</button><div class="rtop"><h3>${esc(R.title)}</h3><p class="rsub">${esc(R.sub)} · nivå ${this.cg.elo}</p></div>
      <div class="rbody">${body}${this.plies() ? '<button class="gbtn" data-ract="review">Granska partiet</button>' : ''}</div></div>`,
    { review: () => this.toReview(), rematch: () => this.rematch(), new: () => this.start_coach(), close: () => this.host.overlay(null) });
    const ov = document.querySelector('.board-overlay');
    if (ov) ov.querySelectorAll('[data-ply]').forEach(btn => { btn.onclick = () => this.toReview(+btn.dataset.ply); });
  }

  pgn() {
    const h = this.cg.history;
    const me = this.host.myName() || 'Du', coach = `Coach (${this.cg.elo})`;
    const white = this.userColor ? me : coach, black = this.userColor ? coach : me;
    let moves = '';
    for (let k = 0; k + 1 < h.length; k++) {
      const b = h[k];
      if (b.turn) moves += `${b.fullmoveNumber}. `;
      moves += b.san(h[k + 1].stack[h[k + 1].stack.length - 1]) + ' ';
    }
    const result = this.cg.over ? this.cg.resultTag || '*' : '*';
    return `[Event "Spela med coach"]\n[Date "${today().replace(/-/g, '.')}"]\n[White "${white}"]\n[Black "${black}"]\n[Result "${result}"]\n\n${moves}${result}`;
  }
  // Lämnar över partiet till Partigranskning (öppnar på drag 0, eller på ett drag du tryckt på i sammanfattningen).
  toReview(ply = 0) {
    this.host.overlay(null);
    this.host.toReview(this.pgn(), ply);
  }

  // ---------- HTML ----------
  coachHtml() {
    const b = this.bubble;
    return `<div class="bubble ${b.tone || ''}"><div class="head"><span class="t">${esc(b.head)}</span></div>${b.body ? `<div class="txt">${esc(b.body)}</div>` : ''}</div>`;
  }
  boardShown() { return !!this.cg; }
  showEval() { return false; }
  // Spelarraderna ovanför och under brädet: bild, namn, material och klocka.
  playersHtml() {
    if (!this.cg) return null;
    const cg = this.cg, you = this.userColor;
    const start = { 1: 8, 2: 2, 3: 2, 4: 2, 5: 1 }, val = { 1: 1, 2: 3, 3: 3, 4: 5, 5: 9 };
    const left = { true: { ...start }, false: { ...start } };
    const shown = cg.history[this.viewK ?? this.plies()];
    for (const p of shown.squares()) if (p && p.type < 6) left[p.color][p.type]--;
    const taken = color => { // pjäser som color har tagit
      let h = '', pts = 0;
      for (const t of [1, 2, 3, 4, 5]) { const k = Math.max(0, left[!color][t]); pts += k * val[t]; for (let i = 0; i < k; i++) h += `<img src="${pieceUrl(t, !color)}" alt="">`; }
      return [h, pts];
    };
    const [hy, py] = taken(you), [hc, pc] = taken(!you);
    const clock = color => (cg.clock ? `<span class="clock${cg.clock.running === color ? ' on' : ''}" id="${color === you ? 'clk-bot' : 'clk-top'}">${fmtClock(this.clockLeft(color))}</span>` : '');
    const think = cg.thinking && !cg.over ? '<span class="thinking" aria-label="Coachen tänker"><i></i><i></i><i></i></span>' : '';
    const top = `<span class="pic coach"><img src="${pieceCode('wN')}" alt=""></span><span class="nm">Coach ${cg.elo}</span>${think}`
      + `<span class="mat">${hc}${pc > py ? `<b>+${pc - py}</b>` : ''}</span>${clock(!you)}`;
    const bot = `<span class="pic"><img src="${pieceCode(you ? 'wK' : 'bK')}" alt=""></span><span class="nm">${esc(this.host.myName() || 'Du')}</span>`
      + `<span class="mat">${hy}${py > pc ? `<b>+${py - pc}</b>` : ''}</span>${clock(you)}`;
    return { top, bot };
  }
  panelHtml() {
    if (this.cg) {
      const opening = this.viewK === null ? this.cg.opening : this.openingAt(this.viewK);
      return `<p class="opening fit">${opening ? esc(opening) : '&nbsp;'}</p>`;
    }
    return this.setupHtml();
  }
  barHtml() {
    if (this.cg && this.viewK !== null) {
      return '<button class="gbtn full" id="c-live">Till senaste draget</button>';
    }
    return null;
  }
  stripHtml() {
    if (!this.cg) return '';
    const h = this.cg.history, at = this.viewK ?? h.length - 1;
    let out = '';
    for (let k = 0; k + 1 < h.length; k++) {
      const b = h[k];
      const m = h[k + 1].stack[h[k + 1].stack.length - 1];
      const num = b.turn || k === 0 ? `<span class="n">${b.fullmoveNumber}.${b.turn ? '' : '…'}</span>` : '';
      const san = b.san(m);
      const cls = this.cg.classes[k];
      const mark = ['brilliant', 'great', 'inaccuracy', 'mistake', 'miss', 'blunder'].includes(cls) ? icon(cls) : '';
      const col = ['inaccuracy', 'mistake', 'blunder', 'miss'].includes(cls) ? ` t-${cls}` : '';
      out += `<div class="mv${k + 1 === at ? ' cur' : ''}${col}" data-ply="${k + 1}">${num}${mark}${figHtml(san)}</div>`;
    }
    return out || `<span class="n" style="margin-left:6px">${this.userColor ? 'Du börjar' : 'Coachen börjar'}</span>`;
  }

  // Före partiet: nivå (exakt Elo med reglage, snabbval och sparade nivåer), färg, klocka, kommentarer och mer.
  setupHtml() {
    const P = this.prefs, elo = this.elo();
    const seg = (key, opts) => `<div class="seg" data-cp="${key}">${opts.map(([v, l]) => `<button data-v="${v}" class="${String(P[key]) === String(v) ? 'on' : ''}">${l}</button>`).join('')}</div>`;
    const sw = key => `<label class="sw"><input type="checkbox" data-cpsw="${key}"${P[key] ? ' checked' : ''}><span></span></label>`;
    const pct = (elo - 100) / 3100 * 100;
    let h = '<div class="pad">';
    h += `<div class="levelcard"><div class="elo"><span class="hint" style="margin:0">Coachens nivå</span><b id="c-elo">${elo}</b></div>`
      + `<div class="row" style="align-items:center;margin:4px 0"><button class="btn small" data-elo="-25" aria-label="Lägre">−</button>`
      + `<input type="range" id="c-elo-r" min="100" max="3200" step="25" value="${elo}" style="--p:${pct}%" aria-label="Nivå"><button class="btn small" data-elo="25" aria-label="Högre">+</button></div>`
      + `<div class="chips">${PRESETS.map(([e]) => `<button class="chip${e === elo ? ' on' : ''}" data-preset="${e}">${e}</button>`).join('')}</div>`
      + (this.levels.length ? `<div class="chips">${this.levels.map((l, k) => `<button class="chip${l.elo === elo ? ' on' : ''}" data-level="${k}">${esc(l.name)} · ${l.elo}</button>`).join('')}</div>` : '')
      + `<p class="hint" id="c-desc">${esc(this.eloDesc(elo))}</p></div>`;
    h += '<div class="setlist">'
      + `<div class="setrow"><b>Färg</b><div class="seg" data-cp="color">${[['w', `<img src="${pieceCode('wK')}" alt="Vit" style="width:22px;display:block;margin:auto">`], ['r', 'Slump'], ['b', `<img src="${pieceCode('bK')}" alt="Svart" style="width:22px;display:block;margin:auto">`]]
        .map(([v, l]) => `<button data-v="${v}" class="${P.color === v ? 'on' : ''}">${l}</button>`).join('')}</div></div>`
      + `<div class="setrow"><b>Klocka</b><select class="field" id="c-tc" style="width:auto;height:44px;font-size:16px">${TIME_CONTROLS.map(([v, l]) => `<option value="${v}"${P.tc === v ? ' selected' : ''}>${l}</option>`).join('')}</select></div>`
      + `<div class="setrow"><span><b>Kommentarer</b><small>Korta notiser vid brädet</small></span>${seg('comments', [['off', 'Av'], ['important', 'Viktiga'], ['all', 'Alla']])}</div>`
      + `<div class="setrow"><span><b>Stoppa mig vid blundrar</b><small>Visar hotet och låter dig ta om draget</small></span>${sw('stop')}</div>`
      + `<div class="setrow"><b>Coachens tempo</b>${seg('tempo', [['instant', 'Direkt'], ['fast', 'Snabbt'], ['natural', 'Naturligt']])}</div>`
      + `<div class="setrow"><span><b>Anpassa nivån</b><small>Upp efter vinst, ner efter förlust (50–100)</small></span>${sw('adaptive')}</div>`
      + '</div>';
    h += `<button class="link" id="c-more" aria-expanded="${this.moreOpen}">${this.moreOpen ? 'Dölj fler inställningar' : 'Fler inställningar för nivån'} ›</button>`;
    if (this.moreOpen) {
      const think = P.think ?? 0, sl = Math.round((+P.sloppy || 0) * 100), book = P.book ?? -1;
      h += `<div class="levelcard">`
        + `<label for="c-think">Tänketid <span id="c-think-l">${P.think ? P.think.toFixed(2).replace('.', ',') + ' s' : `Auto (${String(strength.autoThink(elo)).replace('.', ',')} s)`}</span></label>`
        + `<input type="range" id="c-think" min="0" max="1" step="0.05" value="${think}" style="--p:${think * 100}%">`
        + `<label for="c-sloppy">Slarvighet <span id="c-sloppy-l">${sl} %</span></label><input type="range" id="c-sloppy" min="0" max="100" step="5" value="${sl}" style="--p:${sl}%">`
        + `<label for="c-book">Öppningsteori <span id="c-book-l">${book < 0 ? `Auto (${strength.autoBook(elo)} drag)` : book + ' drag'}</span></label>`
        + `<input type="range" id="c-book" min="-1" max="12" step="1" value="${book}" style="--p:${(book + 1) / 13 * 100}%">`
        + `<div class="row"><input class="field" id="c-name" aria-label="Namn på nivån" placeholder="Namn på nivån" enterkeyhint="done" value="${esc(this.levelDraft)}" maxlength="24"><button class="btn go" id="c-save">Spara nivå</button></div>`
        + (this.levels.length ? '<div class="accts">' + this.levels.map((l, k) => `<div class="arow"><label><b>${esc(l.name)}</b><span class="hint">${l.elo}${l.sloppy ? ` · slarv ${Math.round(l.sloppy * 100)} %` : ''}</span></label><button class="ax" data-dellevel="${k}" aria-label="Ta bort ${esc(l.name)}">✕</button></div>`).join('') + '</div>' : '')
        + '</div>';
    }
    return h + '</div>';
  }

  bind(root) {
    if (this.cg) {
      const live = root.querySelector('#c-live');
      if (live) live.onclick = () => this.goView(null);
      return;
    }
    const P = this.prefs;
    const pressed = (b, on) => {
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
    };
    const syncLevel = () => {
      root.querySelectorAll('[data-level]').forEach(c => {
        const l = this.levels[+c.dataset.level];
        pressed(c, l.elo === this.elo() && l.think === P.think && l.book === P.book && l.sloppy === P.sloppy);
      });
    };
    syncLevel();
    root.querySelectorAll('[data-preset], [data-cp] button').forEach(b => pressed(b, b.classList.contains('on')));
    const setElo = e => {
      P.elo = clampElo(e); this.savePrefs();
      const r = root.querySelector('#c-elo-r');
      if (r) { r.value = P.elo; r.style.setProperty('--p', (P.elo - 100) / 3100 * 100 + '%'); }
      root.querySelector('#c-elo').textContent = P.elo;
      syncLevel();
      const think = root.querySelector('#c-think-l'), book = root.querySelector('#c-book-l');
      if (think && P.think == null) think.textContent = `Auto (${String(strength.autoThink(P.elo)).replace('.', ',')} s)`;
      if (book && P.book == null) book.textContent = `Auto (${strength.autoBook(P.elo)} drag)`;
      root.querySelector('#c-desc').textContent = this.eloDesc(P.elo);
      root.querySelectorAll('[data-preset]').forEach(c => pressed(c, +c.dataset.preset === P.elo));
    };
    const r = root.querySelector('#c-elo-r');
    if (r) r.oninput = () => setElo(+r.value);
    root.querySelectorAll('[data-elo]').forEach(b => { b.onclick = () => setElo(this.elo() + +b.dataset.elo); });
    root.querySelectorAll('[data-preset]').forEach(b => { b.onclick = () => setElo(+b.dataset.preset); });
    root.querySelectorAll('[data-level]').forEach(b => {
      b.onclick = () => { const l = this.levels[+b.dataset.level]; Object.assign(P, { elo: l.elo, think: l.think, sloppy: l.sloppy, book: l.book }); this.savePrefs(); this.host.panel(true); };
    });
    root.querySelectorAll('[data-cp]').forEach(g => g.querySelectorAll('button').forEach(b => {
      b.onclick = () => { P[g.dataset.cp] = b.dataset.v; this.savePrefs(); g.querySelectorAll('button').forEach(x => pressed(x, x === b)); };
    }));
    root.querySelectorAll('[data-cpsw]').forEach(c => { c.onchange = () => { P[c.dataset.cpsw] = c.checked; this.savePrefs(); }; });
    const tc = root.querySelector('#c-tc');
    if (tc) tc.onchange = () => { P.tc = tc.value; this.savePrefs(); };
    const more = root.querySelector('#c-more');
    if (more) more.onclick = () => {
      this.moreOpen = !this.moreOpen;
      this.host.panel(true);
      const toggle = root.querySelector('#c-more');
      toggle?.focus({preventScroll:true});
      toggle?.scrollIntoView({block:this.moreOpen ? 'start' : 'nearest'});
    };
    const range = (id, f, label) => {
      const el = root.querySelector(id);
      if (!el) return;
      el.oninput = () => { el.style.setProperty('--p', (el.value - el.min) / (el.max - el.min) * 100 + '%'); f(+el.value); syncLevel(); this.savePrefs(); root.querySelector(id + '-l').textContent = label(); };
    };
    range('#c-think', v => { P.think = v > 0 ? v : null; }, () => (P.think ? P.think.toFixed(2).replace('.', ',') + ' s' : `Auto (${String(strength.autoThink(this.elo())).replace('.', ',')} s)`));
    range('#c-sloppy', v => { P.sloppy = v / 100; }, () => `${Math.round(P.sloppy * 100)} %`);
    range('#c-book', v => { P.book = v < 0 ? null : v; }, () => (P.book === null ? `Auto (${strength.autoBook(this.elo())} drag)` : P.book + ' drag'));
    const save = root.querySelector('#c-save');
    if (save) {
      const field = root.querySelector('#c-name');
      field.oninput = () => { this.levelDraft = field.value; };
      field.onkeydown = e => {
        if (e.key !== 'Enter' || e.isComposing) return;
        e.preventDefault();
        save.click();
      };
      save.onclick = () => {
        const name = field.value.trim() || `Nivå ${this.elo()}`;
        this.levelDraft = '';
        this.levels = this.levels.filter(l => l.name !== name).concat([{ name, elo: this.elo(), think: P.think, sloppy: +P.sloppy || 0, book: P.book }]);
        store.set('coach_levels', this.levels);
        this.host.panel(true);
      };
    }
    root.querySelectorAll('[data-dellevel]').forEach(b => {
      b.onclick = () => { this.levels.splice(+b.dataset.dellevel, 1); store.set('coach_levels', this.levels); this.host.panel(true); };
    });
  }
}
