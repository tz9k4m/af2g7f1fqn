// Klassificeringsmärkena (!!, !, ★, ✓, ≡, ?!, ?, ✕, ??, → …) som vektorgrafik i stället för textecken, så att
// varje symbol är exakt centrerad i sin cirkel och har samma linjetjocklek överallt: på brädet, i draglistan,
// i bubblan, i räknarna och på stjärnknappen. Alla symboler ritas i en ruta på 24 × 24 med mitten i (12, 12).
// Färgen (cirkeln) kommer från klassen c-<klassificering> i CSS; symbolen är alltid vit.

const SW = 2.7; // linjetjocklek för alla streck-symboler
const line = d => `<path d="${d}" fill="none" stroke="currentColor" stroke-width="${SW}" stroke-linecap="round" stroke-linejoin="round"/>`;
const dot = (cx, cy, r = 1.65) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="currentColor"/>`;

// Utropstecken och frågetecken med mitten i cx; s skalar (för de dubbla tecknen).
const f2 = v => +v.toFixed(2);
const bang = (cx, s = 1) => line(`M${cx} ${f2(12 - 6 * s)}V${f2(12 + 1.6 * s)}`) + dot(cx, f2(12 + 5.6 * s), f2(1.65 * Math.min(1, s + 0.08)));
function quest(cx, s = 1) {
  const x = v => (cx + v * s).toFixed(2), y = v => (12 + v * s).toFixed(2);
  return line(`M${x(-3.6)} ${y(-2.9)}C${x(-3.6)} ${y(-5.4)} ${x(-1.9)} ${y(-6.6)} ${x(0)} ${y(-6.6)}C${x(2.2)} ${y(-6.6)} ${x(3.7)} ${y(-5.1)} ${x(3.7)} ${y(-3.2)}`
    + `C${x(3.7)} ${y(-1.2)} ${x(2.2)} ${y(-0.4)} ${x(1.1)} ${y(0.3)}C${x(0.3)} ${y(0.8)} ${x(0)} ${y(1.4)} ${x(0)} ${y(2.4)}`)
    + dot(cx, f2(12 + 5.7 * s), f2(1.65 * Math.min(1, s + 0.08)));
}
function star(r = 7.6, ri = 3.15) {
  let d = '';
  for (let k = 0; k < 10; k++) {
    const a = -Math.PI / 2 + k * Math.PI / 5, rr = k % 2 ? ri : r;
    d += `${k ? 'L' : 'M'}${(12 + rr * Math.cos(a)).toFixed(2)} ${(12.55 + rr * Math.sin(a)).toFixed(2)}`;
  }
  // Optiskt centrerad: en femuddig stjärna har mer massa nedtill, så den flyttas ner en halv enhet.
  return `<path d="${d}Z" fill="currentColor" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round"/>`;
}

const GLYPHS = {
  '!!': bang(8.6, 0.92) + bang(15.4, 0.92),
  '!': bang(12),
  '?': quest(12),
  '??': quest(8.1, 0.82) + quest(15.9, 0.82),
  '?!': quest(9.1, 0.82) + bang(16.3, 0.82),
  '★': star(),
  '✓': line('M6.6 12.4L10.3 16L17.4 8.4'),
  '✕': line('M7.8 7.8L16.2 16.2M16.2 7.8L7.8 16.2'),
  '≡': `<path d="M12 8.2C10.2 6.9 8 6.5 5.6 6.7V16.6C8 16.4 10.2 16.8 12 18C13.8 16.8 16 16.4 18.4 16.6V6.7C16 6.5 13.8 6.9 12 8.2ZM12 8.2V18"
    fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>`,
  '→': line('M6.4 12H17.2M13 7.8L17.4 12L13 16.2'),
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

// Ett komplett märke: cirkel i klassificeringens färg med symbolen. kind: 'lb' (lista), 'cbadge' (bubbla).
export function badge(cls, sym, kind = 'lb', title = '') {
  return `<span class="${kind} c-${cls}"${title ? ` title="${title}"` : ''} role="img" aria-label="${title || sym}">${glyph(sym)}</span>`;
}

export const SYMBOLS = Object.keys(GLYPHS);
