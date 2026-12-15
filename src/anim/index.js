// Petits personnages de DocIt : écrans vides et erreurs, scène de chargement par outil.
// Les dessins sont dans data-empty.js et data-load.js.

import "./anim.css";
import { EMPTY } from "./data-empty.js";
import { LOAD } from "./data-load.js";
import { el, esc } from "../ui.js";
import { icon } from "../icons.js";
import { settings } from "../settings.js";

let uid = 0;
/** Rend les identifiants SVG uniques (plusieurs dessins peuvent être affichés en même temps). */
function uniq(svg) {
  const n = ++uid;
  return svg.replace(/id="([\w-]+)"/g, `id="$1-${n}"`).replace(/url\(#([\w-]+)\)/g, `url(#$1-${n})`).replace(/href="#([\w-]+)"/g, `href="#$1-${n}"`);
}

// ---------- Écrans vides et erreurs ----------

/** Erreur inconnue : « La pile qui penche » d'habitude, et rarement (1 chance sur 20 chacune) une variante. */
function pickError() {
  const r = Math.random();
  if (r < 0.05) return "error-poursuite";
  if (r < 0.1) return "error-morceaux";
  return "error";
}

/**
 * Écran illustré. kind : history | favorites | automations | search | 404 | timeout | offline | error.
 * opts : { title, text, actions: [{ label, icon, primary, onClick }], detail, small }
 */
export function emptyState(kind, opts = {}) {
  const key = kind === "error" ? pickError() : kind;
  const s = EMPTY[key] || EMPTY.error;
  const node = el(`<div class="empty-state ${opts.small ? "small" : ""}" data-kind="${esc(kind)}">
    <div class="ill-e">${uniq(s.svg)}</div>
    <h3>${esc(opts.title || s.h)}</h3>
    <p>${esc(opts.text || s.p)}</p>
    <div class="btns"></div></div>`);
  const btns = node.querySelector(".btns");
  (opts.actions || []).forEach((a, i) => {
    const b = el(`<button class="btn ${a.primary || (i === 0 && a.primary !== false) ? "primary" : "ghost"}">${a.icon ? icon(a.icon, 15) : ""}${esc(a.label)}</button>`);
    b.onclick = () => a.onClick?.(b, node);
    btns.append(b);
  });
  if (!btns.children.length) btns.remove();
  if (opts.detail) {
    const d = el(`<button class="btn ghost small">Voir le détail</button>`);
    const box = el(`<div class="detail-box" hidden></div>`);
    box.textContent = opts.detail;
    d.onclick = () => { box.hidden = !box.hidden; d.textContent = box.hidden ? "Voir le détail" : "Masquer le détail"; };
    (node.querySelector(".btns") || node.appendChild(el(`<div class="btns"></div>`))).append(d);
    node.append(box);
  }
  return node;
}

/** Devine le bon écran d'erreur d'après le message. */
export function errorKind(e) {
  const r = String(e?.message || e || "").toLowerCase();
  if (/timed out|timeout|délai|trop de temps/.test(r)) return "timeout";
  if (/network|dns|connexion|connection|offline|hors ligne|error sending request|internet/.test(r)) return "offline";
  return "error";
}

// ---------- Scène de chargement par outil ----------

const SCENE_OF = {
  compress: ["pdf-compress", "img-compress"],
  merge: ["pdf-merge", "img-to-pdf", "excel-merge", "video-merge"],
  "video-convert": ["video-convert", "audio-convert", "video-gif", "video-montage", "video-trim", "video-mute", "video-editor", "gif-meme"],
  translate: ["ai-translate"],
  "bg-remove": ["img-bg-remove", "image-editor"],
  repair: ["repair-pdf", "repair-zip", "repair-office", "repair-image", "repair-video", "recover-files"],
  split: ["pdf-split", "pdf-extract", "pdf-remove"],
  rotate: ["pdf-rotate"],
  watermark: ["pdf-watermark"],
  ocr: ["pdf-ocr"],
  "video-compress": ["video-compress"],
  "extract-audio": ["video-audio", "vocal-remove"],
  upscale: ["img-upscale"],
  erase: ["img-eraser"],
  "3d": ["convert-3d"],
  encrypt: ["folder-lock", "pdf-protect"],
  shred: ["secure-delete"],
  duplicates: ["file-finder"],
  subtitles: ["video-subtitles"],
  slideshow: ["slideshow"],
  sign: ["pdf-sign", "pdf-sign-request"],
};
const BY_TOOL = {};
for (const [scene, ids] of Object.entries(SCENE_OF)) for (const id of ids) BY_TOOL[id] = scene;

let current = null;
/** L'outil ouvert (pour choisir la scène de chargement). */
export const setSceneTool = (id) => (current = id);
export const sceneFor = (toolId = current) => (toolId ? BY_TOOL[toolId] || "generic" : null);

/** Dessin de la scène de chargement, ou "" si les animations ne le permettent pas. */
export function loadScene(toolId = current) {
  const key = sceneFor(toolId);
  if (!key || settings.get("animations") !== "fond") return "";
  return `<div class="ill-l" data-scene="${key}">${uniq(LOAD[key])}</div>`;
}

/** La signature : le stylo suit le trait (images clés calculées à partir du tracé). */
let penReady = false;
export function prepareScene(node) {
  if (penReady) return;
  const sp = node.querySelector('[id^="sigPath"]');
  if (!sp || !sp.getTotalLength) return;
  const L = sp.getTotalLength();
  if (!L) return;
  penReady = true;
  const N = 60;
  let k = "";
  for (let i = 0; i <= N; i++) { const pt = sp.getPointAtLength((L * i) / N); k += `${((i / N) * 70).toFixed(2)}% { transform: translate(${pt.x.toFixed(1)}px, ${pt.y.toFixed(1)}px); } `; }
  const s0 = sp.getPointAtLength(0), e = sp.getPointAtLength(L);
  k += `78%, 90% { transform: translate(${(e.x + 8).toFixed(1)}px, ${(e.y - 16).toFixed(1)}px); } 100% { transform: translate(${s0.x.toFixed(1)}px, ${s0.y.toFixed(1)}px); }`;
  const st = document.createElement("style");
  st.textContent = `@keyframes penFollow { ${k} }`;
  document.head.append(st);
}
