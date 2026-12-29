// Egna dragsymboler i 24 × 24. Även små märken skiljs åt genom formen.
const line = (d, w=2.8) => `<path d="${d}" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
const fill = d => `<path fill="currentColor" d="${d}"/>`;
const dot = (x,y,r=1.65) => `<circle cx="${x}" cy="${y}" r="${r}" fill="currentColor"/>`;
function question(x, scale) {
  return `<g transform="translate(${x} 12) scale(${scale})">` +
    line('M-3.85 -3.2C-3.35 -7.9 4.1 -7.7 4.1 -3.3C4.1 -.2 0 -.3 0 2.1',2.95) +
    dot(0,6,1.72) + '</g>';
}
const bang = x => fill(`M${x-1.9} 6.2q0-1.7 1.9-1.7t1.9 1.7l-.54 7.3q-.12 1.15-1.36 1.15t-1.36-1.15Z`) + dot(x,18,1.85);
const GLYPHS = {
  '!!': fill('M2.6 9L7.2 4H16.8L21.4 9L12 20.7Z') +
    '<path d="M3 9H21M8 4L12 20L16 4" stroke="var(--gem,#58e1d4)" stroke-width="1.25" fill="none"/>',
  '!': bang(12),
  '?': question(12,1.03),
  '??': question(7.5,.81) + question(16.5,.81),
  '?!': question(9,.88) + bang(17.5),
  '★': '<path d="M12 3.2L14.8 9L21.1 9.7L16.4 14.1L17.6 20.3L12 17.2L6.4 20.3L7.6 14.1L2.9 9.7L9.2 9Z" fill="currentColor" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round"/>',
  '✓': line('M5.5 12.4L10 16.8L18.9 7.3',3.3),
  '✓✓': line('M2.8 12.5L6.8 16.6L14.6 7.6M10.9 14.7L12.9 16.7L21.2 7.5',2.7),
  '✕': line('M6.9 6.9L17.1 17.1M17.1 6.9L6.9 17.1',3.3),
  '≡': fill('M3.3 5.6Q7 4.7 11 7V19Q7.5 16.8 3.3 17.5ZM20.7 5.6Q17 4.7 13 7V19Q16.5 16.8 20.7 17.5Z'),
  '→': line('M4.6 12H18.8M13.5 6.5L19 12L13.5 17.5'),
  '•': dot(12, 12, 2.8),
  '♔': `<path d="M6.3 16.6L5.4 8.6L9.3 11.4L12 6.6L14.7 11.4L18.6 8.6L17.7 16.6Z" fill="currentColor" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/>`,
  '⚑': line('M8 18.4V5.8') + `<path d="M8 6.4H16.6L14.6 9.3L16.6 12.2H8Z" fill="currentColor" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/>`,
};

// SVG för en symbol. Okända tecken visas som text (bör inte förekomma).
export function glyph(sym) {
  const g = GLYPHS[sym];
  if (!g) return `<span class="bdg-txt">${String(sym || '').replace(/[<&>"]/g, '')}</span>`;
  return `<svg class="bdg-svg" viewBox="0 0 24 24" aria-hidden="true">${g}</svg>`;
}

// Ett komplett märke: klassificeringens färg med symbolen. kind: 'lb' (lista), 'cbadge' (bubbla).
export function badge(cls, sym, kind = 'lb', title = '') {
  return `<span class="${kind} c-${cls}"${title ? ` title="${title}"` : ''} role="img" aria-label="${title || sym}">${glyph(sym)}</span>`;
}

export const SYMBOLS = Object.keys(GLYPHS);
