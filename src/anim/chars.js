// Les 4 formes du logo en petits personnages.
const EYES = { sq: [[-7, -2], [7, -2]], ci: [[-7, -2], [7, -2]], tr: [[-5, 6], [5, 6]], qu: [[-11, -8], [-1, -8]] };
const DEF_COL = { sq: "var(--c1)", ci: "var(--c2)", tr: "var(--c2)", qu: "var(--c1)" };
export const SHAPES = ["sq", "ci", "tr", "qu"];
let n = 0;
export const body = (t, c = DEF_COL[t]) => t === "sq" ? `<rect x="-20" y="-20" width="40" height="40" rx="10" fill="${c}"/>`
  : t === "ci" ? `<circle r="20" fill="${c}"/>`
  : t === "tr" ? `<path d="M0 -15 L18 16 H-18 Z" fill="${c}" stroke="${c}" stroke-width="7" stroke-linejoin="round"/>`
  : `<path d="M-20 -20 H17 A3 3 0 0 1 20 -17 A37 37 0 0 1 -17 20 A3 3 0 0 1 -20 17 Z" fill="${c}"/>`;
/** Yeux : look = classe de regard, inner = classe sur les yeux eux-mêmes (paupières), closed = yeux fermés. */
export function eyes(t, { look = "", inner = "", closed = false } = {}) {
  const [[x1, y1], [x2, y2]] = EYES[t];
  if (closed) return `<path d="M${x1 - 4} ${y1} q4 3.5 8 0 M${x2 - 4} ${y2} q4 3.5 8 0" fill="none" stroke="var(--eye)" stroke-width="2.2" stroke-linecap="round"/>`;
  const d = -((n++ * 1.37) % 6).toFixed(2);
  return `<g class="eyes ${look}"><g class="blink" style="animation-delay:${d}s"><g class="${inner}"><circle cx="${x1}" cy="${y1}" r="2.8" fill="var(--eye)"/><circle cx="${x2}" cy="${y2}" r="2.8" fill="var(--eye)"/></g></g></g>`;
}
/** Un personnage : t = sq | ci | tr | qu. */
export const shape = (t, x = 0, y = 0, o = {}) =>
  `<g transform="translate(${x} ${y}) rotate(${o.r || 0}) scale(${o.s || 1})"><g class="${o.cls || ""}" style="${o.st || ""}">${body(t, o.c)}${eyes(t, o)}${o.extra || ""}</g></g>`;
/** Bonnet de nuit (le soir). */
export const nightCap = `<g transform="translate(0 -19)"><g class="capSway"><path d="M-17 0 Q-6 -28 15 -16 L21 -7 Q2 -7 -17 0 Z" fill="#7C5CD6"/><rect x="-19" y="-3" width="38" height="7" rx="3.5" fill="#efeaff"/><circle cx="22" cy="-6" r="4.5" fill="#efeaff"/></g></g>`;
