// Petites animations : favori, suppression, copie, thème, inactivité, bonjour, gros gain de place.
// Elles respectent le réglage Animations (À fond ! / Discrètes / Désactivées).

import { settings } from "../settings.js";
import { shape, nightCap, SHAPES } from "./chars.js";

const mode = () => settings.get("animations");
const lively = () => mode() === "fond" && !matchMedia("(prefers-reduced-motion: reduce)").matches;
const moving = () => mode() !== "desactivees";

// ---------- Favori : le contour gris tourne et devient l'étoile pleine, deux étincelles ----------
export function favPop(btn, on) {
  if (!btn || !on || !moving()) return;
  btn.classList.remove("pop");
  void btn.offsetWidth;
  btn.classList.add("pop");
  if (lively()) for (const k of ["a", "b"]) {
    const s = document.createElement("i");
    s.className = `spark-fx ${k}`;
    btn.append(s);
    setTimeout(() => s.remove(), 800);
  }
  setTimeout(() => btn.classList.remove("pop"), 800);
}

// ---------- Suppression : la ligne se replie et glisse dans une corbeille ----------
export function foldAway(row, done) {
  if (!row || !moving()) return done();
  const r = row.getBoundingClientRect();
  const bin = document.createElement("div");
  bin.className = "bin-fx";
  bin.innerHTML = `<svg viewBox="0 0 40 44" aria-hidden="true"><g class="lid"><rect x="2" y="6" width="36" height="5" rx="2.5"/><rect x="14" y="2" width="12" height="5" rx="2"/></g><path class="can" d="M6 14 H34 L31 42 H9 Z"/><path d="M16 20 V36 M24 20 V36" class="ln"/></svg>`;
  bin.style.left = `${r.right - 46}px`;
  bin.style.top = `${r.top + r.height / 2 - 22}px`;
  document.body.append(bin);
  row.style.height = `${r.height}px`;
  row.classList.add("folding");
  setTimeout(() => bin.classList.add("bump"), 330);
  setTimeout(() => { bin.classList.add("out"); done(); }, 520);
  setTimeout(() => bin.remove(), 900);
}

// ---------- Copie : le bouton se dédouble comme une photocopie, puis « Copié » ----------
export function copyPulse(btn) {
  if (!btn) return;
  const label = btn.dataset.label || btn.innerHTML;
  btn.dataset.label = label;
  if (moving()) {
    const g = btn.cloneNode(true);
    const r = btn.getBoundingClientRect();
    g.className = `${btn.className} copy-ghost`;
    g.removeAttribute("id");
    Object.assign(g.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
    document.body.append(g);
    setTimeout(() => g.remove(), 700);
  }
  btn.classList.add("copied");
  btn.innerHTML = `<svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8.5l3 3 7-7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>Copié`;
  clearTimeout(btn._t);
  btn._t = setTimeout(() => { btn.classList.remove("copied"); btn.innerHTML = btn.dataset.label; }, 1800);
}

// ---------- Thème : en cercle depuis le clic (clic droit), fondu ailleurs ----------
export function switchTheme(apply, at = null) {
  if (!moving() || !document.startViewTransition) return apply();
  const root = document.documentElement;
  // cercle qui s'étend depuis le bouton (aussi en mode « discrètes » : c'est une transition utile, courte)
  if (at && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
    const r = Math.hypot(Math.max(at.x, innerWidth - at.x), Math.max(at.y, innerHeight - at.y));
    root.classList.add("vt-circle");
    const t = document.startViewTransition(apply);
    t.ready.then(() => {
      root.animate({ clipPath: [`circle(0px at ${at.x}px ${at.y}px)`, `circle(${r}px at ${at.x}px ${at.y}px)`] },
        { duration: 520, easing: "cubic-bezier(.6,0,.3,1)", pseudoElement: "::view-transition-new(root)" });
    }).catch(() => {});
    t.finished.finally(() => root.classList.remove("vt-circle"));
  } else {
    root.classList.add("vt-fade");
    document.startViewTransition(apply).finished.finally(() => root.classList.remove("vt-fade"));
  }
}

// ---------- Gros gain de place (plus de 70 %) : le carré saute de joie, confettis ----------
export function bigSavingHtml(pct, detail) {
  const conf = [["#2e86de", -30, -40], ["#14a89a", 26, -44], ["#f2b33d", -40, -10], ["#D9534F", 38, -14], ["#7C5CD6", 4, -52], ["#2E9E77", -14, -48]]
    .map(([c, dx, dy], i) => `<rect class="conf" style="--dx:${dx}px;--dy:${dy}px;animation-delay:${i * 0.03}s" x="57" y="37" width="${i % 2 ? 6 : 5}" height="${i % 2 ? 4 : 7}" rx="1" fill="${c}"/>`).join("");
  return `<div class="big-save chr-ui"><div class="bs-txt"><b>-${pct} %</b><span>${detail}</span></div>
    <svg viewBox="0 0 120 80" aria-hidden="true"><ellipse cx="60" cy="74" rx="20" ry="3.5" fill="var(--shadow)"/>${conf}${shape("sq", 60, 52, { cls: "joy1", look: "lookL" })}</svg></div>`;
}

// ---------- Bonjour : un petit bonhomme à côté de la phrase d'accueil ----------
// Une forme différente à chaque ouverture de DocIt. Le matin il fait coucou et suit des yeux
// le texte tapé dans la recherche ; le soir il a son bonnet de nuit. Toujours visible (immobile en Désactivées).
let launchShape = null;
function pickLaunchShape() {
  if (launchShape) return launchShape;
  const last = localStorage.getItem("docit.helloShape");
  const choices = SHAPES.filter((s) => s !== last);
  launchShape = choices[Math.floor(Math.random() * choices.length)];
  localStorage.setItem("docit.helloShape", launchShape);
  return launchShape;
}
export function helloChar(evening) {
  const t = pickLaunchShape();
  const wrap = document.createElement("span");
  wrap.className = `hello-chr chr-ui ${evening ? "evening" : "morning"}`;
  wrap.setAttribute("aria-hidden", "true");
  wrap.innerHTML = `<svg viewBox="-30 -46 60 76">${shape(t, 0, 0, evening ? { inner: "sleepy", look: "lookUL", extra: nightCap } : { cls: "wave hi-wave", look: "look-type" })}</svg>`;
  return wrap;
}
/** Le bonhomme réveillé suit des yeux le texte tapé (de gauche à droite dans le champ). */
export function followTyping(chr, input) {
  const eyes = chr.querySelector(".look-type");
  if (!eyes) return;
  const measure = document.createElement("canvas").getContext("2d");
  const update = () => {
    const ir = input.getBoundingClientRect(), cr = chr.getBoundingClientRect();
    if (!input.value || document.activeElement !== input) { eyes.style.transform = ""; return; }
    measure.font = getComputedStyle(input).font;
    const caretX = ir.left + parseFloat(getComputedStyle(input).paddingLeft || 0) + Math.min(measure.measureText(input.value).width, ir.width - 20);
    const dx = caretX - (cr.left + cr.width / 2), dy = ir.top + ir.height / 2 - (cr.top + cr.height / 2);
    const len = Math.hypot(dx, dy) || 1;
    eyes.style.transform = `translate(${((dx / len) * 3).toFixed(2)}px, ${((dy / len) * 3).toFixed(2)}px)`;
  };
  input.addEventListener("input", update);
  input.addEventListener("focus", update);
  input.addEventListener("blur", update);
}

// ---------- Inactivité : les formes arrivent en petit en bas à droite et s'endorment ----------
const IDLE_MS = 90 * 1000;
let idleTimer = null, sleepers = null;
function showSleepers() {
  if (sleepers || mode() !== "fond" || document.hidden || document.querySelector(".modal-back, .game-back")) return;
  sleepers = document.createElement("div");
  sleepers.className = "sleepers chr-ui";
  sleepers.setAttribute("aria-hidden", "true");
  sleepers.innerHTML = SHAPES.map((t, i) => `<span class="sl" style="--i:${i}"><svg viewBox="-26 -26 52 52">${shape(t, 0, 0, { inner: "doze-in" })}</svg></span>`).join("")
    + `<span class="zzs"><b>z</b><b>z</b><b>z</b></span>`;
  document.body.append(sleepers);
  requestAnimationFrame(() => sleepers?.classList.add("in"));
}
function wakeSleepers() {
  if (!sleepers) return;
  const s = sleepers;
  sleepers = null;
  s.classList.add("wake");
  // ils se réveillent, puis sortent un par un vers la droite
  setTimeout(() => s.classList.add("leave"), 260);
  setTimeout(() => s.remove(), 1400);
}
function activity() {
  wakeSleepers();
  clearTimeout(idleTimer);
  idleTimer = setTimeout(showSleepers, IDLE_MS);
}
export function startIdle() {
  for (const ev of ["mousemove", "mousedown", "keydown", "wheel", "touchstart"]) window.addEventListener(ev, activity, { passive: true });
  document.addEventListener("visibilitychange", () => { if (document.hidden) clearTimeout(idleTimer); else activity(); });
  activity();
}
