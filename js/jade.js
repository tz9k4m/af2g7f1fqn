// Schackreview – egna silhuetter i ett 64 × 64-rutnät.
const shapes = {
  P: '<path d="M17 51Q24 45 26 33Q22 32 23 29Q23 27 26 27A11 11 0 1 1 38 27Q41 27 41 29Q42 32 38 33Q40 45 47 51Z"/>',
  R: '<path d="M12 9H21V17H27V9H37V17H43V9H52V24L45 30L46 44L51 50H13L18 44L19 30L12 24Z"/>',
  B: '<circle cx="32" cy="9" r="4.5"/><path d="M32 12C13 26 14 33 24 39L21 44L11 50H53L43 44L40 39C47 35 48 30 44 24L33 33L30 29L41 20Z"/>',
  Q: '<path d="M8 16L21 29L19 12L29 27L32 8L35 27L45 12L43 29L56 16L45 40L46 45L51 51H13L18 45L19 40Z"/>' +
     [[8,16],[19,12],[32,8],[45,12],[56,16]].map(([x,y])=>`<circle cx="${x}" cy="${y}" r="3.3"/>`).join(''),
  K: '<path d="M29 5H35V10H41V15H35V22H29V15H23V10H29Z"/><path d="M32 17Q25 18 24 24C10 15 3 28 13 37L20 43L16 50H48L44 43L51 37C61 28 54 15 40 24Q39 18 32 17Z"/>',
  N: '<path d="M13 51C14 41 27 36 29 27L22 30L14 38Q7 38 7 31L17 17L21 15L19 7L28 12L34 6L35 13C50 16 56 31 52 51Z"/>'
};
const cuts = {
  P:'M25 32Q32 34 39 32M27 47Q30 42 30 37',
  R:'M14 24H50M20 30H44M20 44H44M25 34V40',
  B:'M24 39Q32 41 40 39M22 44H42M24 31L28 26',
  Q:'M20 38Q32 33 44 38M20 43Q32 39 44 43M27 46H37',
  K:'M20 42Q32 37 44 42M20 46Q32 42 44 46M25 25Q30 28 32 36Q34 28 39 25',
  N:'M36 19Q48 25 46 41M39 25Q41 34 31 42L26 46M20 22L23 20M12 32L13 31'
};
function makePiece(type, white) {
  const edge = white ? '#22262d' : '#090e14';
  const detail = white ? '#565961' : '#d6e0e3';
  const [a,b,c] = white ? ['#fffefa','#fffdf3','#d8cfbb'] : ['#556171','#242c38','#0d131b'];
  const foot = type === 'P' ? 16 : 12;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
    <defs><linearGradient id="g" x2="95%" y2="35%"><stop stop-color="${a}"/><stop offset=".54" stop-color="${b}"/><stop offset="1" stop-color="${c}"/></linearGradient></defs>
    <g fill="url(#g)" stroke="${edge}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">
      ${shapes[type]}
      <path d="M${foot} 58Q${foot-3} 58 ${foot-2} 55L${foot+1} 50H${63-foot}L${66-foot} 55Q${67-foot} 58 ${64-foot} 58Z"/>
      <path d="${cuts[type]} M${foot+3} 54H${61-foot}" fill="none" stroke="${detail}" stroke-width="2.2"/>
    </g></svg>`;
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}
export const jade = {};
for (const type of Object.keys(shapes)) {
  jade['w' + type] = makePiece(type,true);
  jade['b' + type] = makePiece(type,false);
}
