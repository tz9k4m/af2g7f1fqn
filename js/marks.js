// Klassificeringsmärkena: symbol (SVG i badges.js) och färg (CSS-klassen c-<klass>). Samma överallt: på brädet,
// i dragraden, i bubblan, i räknarna och på stjärnknappen.
import { badge } from './badges.js';
import { CLASS_SV } from './coach.js';
import { pieceCode } from './prefs.js';

export const CLASS_SYM = { brilliant: '!!', great: '!', best: '★', excellent: '✓✓', good: '✓', book: '≡', inaccuracy: '?!', mistake: '?',
  miss: '✕', blunder: '??', forced: '→', correct: '✓', wrong: '✕', winner: '♔', resign: '⚑' };
export const CLASS_COLOR = { brilliant: '#26c2a3', great: '#5b8bb0', best: '#81b64c', excellent: '#81b64c', good: '#95b776', book: '#a88865',
  inaccuracy: '#f7c631', mistake: '#e58f2a', miss: '#ee6b55', blunder: '#ca3431', forced: '#97958f' };
const TITLE = { correct: 'Rätt', wrong: 'Fel', winner: 'Vinnare', resign: 'Gav upp' };

// Ett märke som HTML. kind: 'lb' (litet, i listor och räknare) eller 'cbadge' (större, i bubblan).
export const icon = (cls, kind = 'lb') => (CLASS_SYM[cls] ? badge(cls, CLASS_SYM[cls], kind, CLASS_SV[cls] ? CLASS_SV[cls][1] : TITLE[cls] || '') : '');

// Pjäsbokstaven blir en symbol, som i dragraden. ︎ hindrar iOS från att rita den som emoji.
const GLYPH = { K: '♔', Q: '♕', R: '♖', B: '♗', N: '♘' };
export const fig = san => (GLYPH[san[0]] ? GLYPH[san[0]] + '︎' + san.slice(1) : san);
// Samma sak som HTML: pjäsen som en liten bild ur den valda uppsättningen, lika hög som texten och på samma
// baslinje (textsymbolerna ♘ ♕ ritas mindre och lägre i de flesta typsnitt).
const escTxt = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export const figHtml = san => `<span class="san">${GLYPH[san[0]] ? `<img class="fg" src="${pieceCode('w' + san[0])}" alt="${san[0]}">${escTxt(san.slice(1))}` : escTxt(san)}</span>`;
