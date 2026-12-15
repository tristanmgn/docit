// Fêtes et code secret : petites touches selon la date, désactivables dans les Paramètres.
import { settings } from "./settings.js";
import { isApp, invoke, listen } from "./platform.js";
import { addTask } from "./tasks.js";
import { el, toast, modal, friendlyError } from "./ui.js";

/** Fête du jour (date locale), ou null. Plusieurs effets peuvent se cumuler (Noël + neige). */
export function holidayOf(d = new Date()) {
  const m = d.getMonth() + 1, j = d.getDate();
  if (m === 12 && (j === 24 || j === 25)) return "noel";
  if (m === 1 && j === 1) return "nouvelan";
  if (m === 2 && j === 14) return "valentin";
  if (m === 4 && j === 1) return "poisson";
  if (m === 6 && j === 21) return "musique";
  if (m === 7 && j === 14) return "juillet";
  if (m === 10 && j === 31) return "halloween";
  if (m === 12 || m === 1 || m === 2) return "hiver";
  return null;
}

const calm = () => settings.get("animations") === "desactivees" || matchMedia("(prefers-reduced-motion: reduce)").matches;

// ---------- Couche d'effets (canvas au-dessus de tout, ne capte pas la souris) ----------
let layer = null, ctx = null, parts = [], raf = 0, until = 0, spawner = null;
function ensureLayer() {
  if (layer) return;
  layer = document.createElement("canvas");
  layer.className = "fx-layer";
  document.body.append(layer);
  ctx = layer.getContext("2d");
  const fit = () => { const r = devicePixelRatio || 1; layer.width = innerWidth * r; layer.height = innerHeight * r; ctx.setTransform(r, 0, 0, r, 0, 0); };
  fit(); addEventListener("resize", fit);
}
function run(ms, spawn) {
  if (calm()) return;
  ensureLayer();
  until = Math.max(until, performance.now() + ms);
  if (spawn) spawner = spawn;
  if (!raf) raf = requestAnimationFrame(frame);
}
function stopFx() { parts = []; spawner = null; until = 0; if (ctx) ctx.clearRect(0, 0, innerWidth, innerHeight); }
let last = 0;
function frame(t) {
  const dt = Math.min(50, t - (last || t)) / 16.7; last = t;
  if (document.hidden) { raf = requestAnimationFrame(frame); return; }
  ctx.clearRect(0, 0, innerWidth, innerHeight);
  if (spawner && t < until) spawner(dt);
  parts = parts.filter((p) => p.life > 0 && p.y < innerHeight + 40);
  for (const p of parts) { p.step(p, dt); p.draw(p); }
  if (parts.length || t < until) raf = requestAnimationFrame(frame);
  else { raf = 0; last = 0; ctx.clearRect(0, 0, innerWidth, innerHeight); }
}
const rnd = (a, b) => a + Math.random() * (b - a);

// Flocons : chute lente, léger balancement.
function snow(ms, density = 0.35) {
  run(ms, (dt) => {
    if (Math.random() < density * dt && parts.length < 60) parts.push({
      x: rnd(0, innerWidth), y: -10, r: rnd(1.5, 3.6), vy: rnd(0.4, 1.1), ph: rnd(0, 6), life: 1,
      step: (p, dt) => { p.y += p.vy * dt; p.ph += 0.02 * dt; p.x += Math.sin(p.ph) * 0.4 * dt; },
      draw: (p) => { ctx.globalAlpha = 0.75; ctx.fillStyle = "#b9d6f2"; ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 7); ctx.fill(); ctx.globalAlpha = 1; },
    });
  });
}
const CONF = ["#2E86DE", "#14A89A", "#F2B134", "#E8554E", "#8E6CE0"];
function confetti(x, y, n, spread = 1) {
  if (calm()) return;
  for (let i = 0; i < n; i++) {
    const a = rnd(-Math.PI, 0), v = rnd(2, 6) * spread;
    parts.push({
      x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, rot: rnd(0, 6), vr: rnd(-0.2, 0.2), w: rnd(4, 8), h: rnd(2, 4),
      c: CONF[i % CONF.length], life: rnd(60, 110),
      step: (p, dt) => { p.vy += 0.12 * dt; p.vx *= 0.99; p.x += p.vx * dt; p.y += p.vy * dt; p.rot += p.vr * dt; p.life -= dt; },
      draw: (p) => { ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.globalAlpha = Math.min(1, p.life / 20); ctx.fillStyle = p.c; ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h); ctx.restore(); },
    });
  }
  run(100);
}
function hearts(ms) {
  run(ms, (dt) => {
    if (Math.random() < 0.08 * dt) parts.push({
      x: rnd(0, innerWidth), y: innerHeight + 10, s: rnd(8, 16), vy: rnd(0.6, 1.3), ph: rnd(0, 6), life: 1,
      step: (p, dt) => { p.y -= p.vy * dt; p.ph += 0.03 * dt; p.x += Math.sin(p.ph) * 0.5 * dt; if (p.y < -20) p.life = 0; },
      draw: (p) => {
        const { x, y, s } = p; ctx.globalAlpha = 0.6; ctx.fillStyle = "#E8557A"; ctx.beginPath();
        ctx.moveTo(x, y + s * 0.3); ctx.bezierCurveTo(x, y, x - s / 2, y, x - s / 2, y + s * 0.3);
        ctx.bezierCurveTo(x - s / 2, y + s * 0.6, x, y + s * 0.8, x, y + s); ctx.bezierCurveTo(x, y + s * 0.8, x + s / 2, y + s * 0.6, x + s / 2, y + s * 0.3);
        ctx.bezierCurveTo(x + s / 2, y, x, y, x, y + s * 0.3); ctx.fill(); ctx.globalAlpha = 1;
      },
    });
  });
}
function fireworks(ms) {
  const cols = ["#0055A4", "#FFFFFF", "#EF4135"];
  run(ms, (dt) => {
    if (Math.random() < 0.035 * dt) {
      const x = rnd(innerWidth * 0.2, innerWidth * 0.8), y = rnd(innerHeight * 0.15, innerHeight * 0.45), c = cols[Math.floor(rnd(0, 3))];
      for (let i = 0; i < 40; i++) {
        const a = (i / 40) * Math.PI * 2, v = rnd(1.5, 3.2);
        parts.push({
          x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: rnd(40, 70), c,
          step: (p, dt) => { p.vy += 0.04 * dt; p.vx *= 0.98; p.vy *= 0.98; p.x += p.vx * dt; p.y += p.vy * dt; p.life -= dt; },
          draw: (p) => { ctx.globalAlpha = Math.min(1, p.life / 25); ctx.fillStyle = p.c; ctx.beginPath(); ctx.arc(p.x, p.y, 1.8, 0, 7); ctx.fill(); if (p.c === "#FFFFFF") { ctx.strokeStyle = "#9aa7b8"; ctx.lineWidth = 0.5; ctx.stroke(); } ctx.globalAlpha = 1; },
        });
      }
    }
  });
}
function bats(n) {
  if (calm()) return;
  for (let i = 0; i < n; i++) parts.push({
    x: -30 - i * 90, y: rnd(60, innerHeight * 0.5), vx: rnd(2.2, 3.2), ph: rnd(0, 6), life: 1,
    step: (p, dt) => { p.x += p.vx * dt; p.ph += 0.25 * dt; p.y += Math.sin(p.ph * 0.3) * 0.8 * dt; if (p.x > innerWidth + 40) p.life = 0; },
    draw: (p) => {
      const w = 10 + Math.sin(p.ph) * 5; ctx.fillStyle = "#2b2233"; ctx.beginPath();
      ctx.moveTo(p.x, p.y); ctx.quadraticCurveTo(p.x - 8, p.y - w, p.x - 18, p.y - 2); ctx.quadraticCurveTo(p.x - 9, p.y + 1, p.x, p.y + 5);
      ctx.quadraticCurveTo(p.x + 9, p.y + 1, p.x + 18, p.y - 2); ctx.quadraticCurveTo(p.x + 8, p.y - w, p.x, p.y); ctx.fill();
    },
  });
  run(100);
}

// ---------- Logo ----------
const LOGO = (a, b) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect x="4" y="4" width="26" height="26" rx="7" fill="${a}"/><circle cx="47" cy="17" r="13" fill="${b}"/><path d="M17 36.5 L28.5 58 H5.5 Z" fill="${b}" stroke="${b}" stroke-width="4" stroke-linejoin="round"/><path d="M34 34 H58 A2 2 0 0 1 60 36 A24 24 0 0 1 36 60 A2 2 0 0 1 34 58 Z" fill="${a}"/></svg>`)}`;
const LOGOS = { valentin: LOGO("#E8557A", "#F59AB5"), noel: LOGO("#C8323C", "#1E8A4C"), halloween: LOGO("#E8730C", "#4B2E5C") };
const NOTE = `<svg viewBox="0 0 24 24" width="14" height="14"><path fill="currentColor" d="M9 17.5V5.2l11-2.2v11.5a3 3 0 1 1-2-2.8V7.4L11 8.8v8.7a3 3 0 1 1-2-2.8z"/></svg>`;
const FISH = `<svg viewBox="0 0 32 20" width="22" height="14"><path d="M2 10c5-8 15-8 21-2l7-5v14l-7-5C17 18 7 18 2 10z" fill="#ff9f43" stroke="#c0631a" stroke-width="1.2"/><circle cx="8" cy="9" r="1.4" fill="#3a2410"/></svg>`;

function playTune() {
  try {
    const ac = new AudioContext(); let t = ac.currentTime + 0.02;
    for (const f of [523.25, 659.25, 783.99, 1046.5]) {
      const o = ac.createOscillator(), g = ac.createGain(); o.type = "triangle"; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.18, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
      o.connect(g).connect(ac.destination); o.start(t); o.stop(t + 0.3); t += 0.14;
    }
    setTimeout(() => ac.close(), 1500);
  } catch {}
}

let clickConf = null, holidayOverride = null;
function clear() {
  const root = document.documentElement;
  delete root.dataset.holiday;
  const img = document.querySelector(".brand img");
  if (img) img.src = "/logo.svg";
  document.querySelectorAll(".brand-badge").forEach((n) => n.remove());
  if (clickConf) { removeEventListener("click", clickConf, true); clickConf = null; }
  stopFx();
}

export function applyHolidays(launch = false) {
  clear();
  if (!settings.get("holidays") && !holidayOverride) return;
  const h = holidayOverride ?? holidayOf();
  if (!h) return;
  const root = document.documentElement;
  root.dataset.holiday = h;
  const brand = document.querySelector(".brand");
  const img = brand?.querySelector("img");
  if (img && LOGOS[h]) img.src = LOGOS[h];
  const badge = (html, title, onClick) => {
    if (!brand) return;
    const b = el(`<span class="brand-badge" title="${title}">${html}</span>`);
    b.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); onClick?.(b); });
    brand.append(b);
  };
  if (h === "musique") badge(NOTE, "Fête de la musique", playTune);
  if (h === "poisson") badge(FISH, "Il y a quelque chose sur le logo", (b) => { b.remove(); toast("Poisson d'avril !", 3000, "Fish"); });
  if (h === "noel" || h === "hiver") snow(h === "noel" ? 10 * 60 * 1000 : 25000, h === "noel" ? 0.4 : 0.25);
  if (!launch) return;
  if (h === "nouvelan") {
    setTimeout(() => confetti(innerWidth / 2, innerHeight * 0.45, 140, 1.6), 300);
    clickConf = (e) => confetti(e.clientX, e.clientY, 14, 0.6);
    addEventListener("click", clickConf, true);
  }
  if (h === "valentin") hearts(9000);
  if (h === "juillet") fireworks(7000);
  if (h === "halloween") setTimeout(() => bats(3), 600);
}

// ---------- Code secret : ↑ ↑ ↓ ↓ ← → ← → B A ----------
const KONAMI = ["ArrowUp", "ArrowUp", "ArrowDown", "ArrowDown", "ArrowLeft", "ArrowRight", "ArrowLeft", "ArrowRight", "b", "a"];
let pos = 0;

// Le code Konami lance « Saute-fichiers ».
function launchGame() {
  import("./games/index.js").then((g) => g.playRunner());
}

export function startHolidays() {
  applyHolidays(true);
  addEventListener("docit-holidays", () => applyHolidays(false));
  // À minuit, la fête change sans redémarrer.
  let day = new Date().toDateString();
  setInterval(() => { const d = new Date().toDateString(); if (d !== day) { day = d; applyHolidays(true); } }, 60000);
  // Écoute en premier (phase de capture), même quand la barre de recherche a le focus.
  addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (k === "Shift" || k === "CapsLock") return;
    pos = k === KONAMI[pos] ? pos + 1 : k === "ArrowUp" ? (pos === 2 ? 2 : 1) : 0;
    if (pos === KONAMI.length) {
      pos = 0;
      const t = e.target;
      // Retire le « ba » tapé dans un champ de texte.
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement) { e.preventDefault(); t.value = t.value.replace(/b$/i, ""); t.dispatchEvent(new Event("input", { bubbles: true })); }
      launchGame();
    }
  }, true);
}

// Commandes de test réservées au développeur : seules leurs empreintes sont dans le code.
const DEV = {
  b089b5ecf4f4234baafb9b6772e58475c0af4493dd5e33e1fdb90b718d612a7f: "noel",
  "5d172ae69c574e1b9f05188509c63eb9ce9007517a90b05bfb25e753eed2a10d": "halloween",
  c30855e693cb92b8a70d3ec73cc44abcbbd6bc81fe93857698de711885b035f2: "nouvelan",
  d6555e7f71e48ec7da7eb6ec74f843eb204a1987e2a50eb773e014c07d0665cd: "hiver",
  aaf2d7fe2bf7cb0ce2be7de3f016f14da0337d67ac3a9da7df2bebe6da3dc0f8: "valentin",
  ac1315ff5b8348ee9526924226e3c352be6cd3710bfce80cad1fb3a6b62c0e9d: "poisson",
  "254c3369422bf4d5169d52d82823cf5a6761e913d0249b68e792823cd07ecb5f": "musique",
  d933fe402b06cac28ccb68ac73693e7a9e8d6198636573fe6ae26657a94ad99f: "juillet",
  "5563a97fd9a9ebdd35c787e72b711b017a951f7c507537b18dfb708f07dc8dce": "@retro",
  b38db82e58c98344fb467172c9f0d23ef4ea9083439606e32d9bc133958f5077: "@doom",
  "546896ec489797fe5b50fd1cd7011351516183d2fd5c252c3b63ef005be7fb50": "@reset",
};
async function digest(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("docit-dev:" + text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
/** Essaie une commande secrète tapée dans la recherche. Renvoie true si elle a été reconnue. */
export async function trySecret(text) {
  const q = String(text || "").trim().toLowerCase();
  if (q.length < 4 || q.length > 30 || !crypto?.subtle) return false;
  const what = DEV[await digest(q)];
  if (!what) return false;
  const root = document.documentElement;
  if (what === "@reset") {
    holidayOverride = null; applyHolidays(false);
    window.dispatchEvent(new Event("docit-reapply"));
    toast("Retour à la date du jour", 2500, "Check");
  } else if (what === "@retro") {
    root.dataset.theme = root.dataset.theme === "retro" ? (settings.get("theme") === "retro" ? "bleu-clair" : settings.get("theme")) : "retro";
    if (root.dataset.theme === "systeme") window.dispatchEvent(new Event("docit-reapply"));
  } else if (what === "@doom") {
    launchGame();
  } else {
    holidayOverride = what; applyHolidays(true);
  }
  return true;
}
