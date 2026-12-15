// Mini-jeux secrets de DocIt, avec les 4 formes du logo.
// Code Konami : saute-fichiers (débloque le thème rétro). 10 clics sur le logo : Snake.
// « boom » dans la recherche de l'accueil : démineur.

import { el, esc, modal } from "../ui.js";
import { icon } from "../icons.js";
import { settings } from "../settings.js";
import "./games.css";

const BEST = "docit.games";
const best = (k) => { try { return JSON.parse(localStorage.getItem(BEST))?.[k] || 0; } catch { return 0; } };
const setBest = (k, v) => { let d = {}; try { d = JSON.parse(localStorage.getItem(BEST)) || {}; } catch {} d[k] = Math.max(d[k] || 0, v); localStorage.setItem(BEST, JSON.stringify(d)); };

const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const COLORS = () => {
  const dark = ["sombre", "retro"].includes(document.documentElement.dataset.theme);
  return { blue: dark ? "#5aa7ef" : "#2e86de", teal: dark ? "#3cc3b4" : "#14a89a", eye: dark ? "#0b111b" : "#141820",
    red: "#D9534F", text: css("--text") || "#141a24", muted: css("--muted") || "#617089", border: css("--border-strong") || "#c8d4e4", surface: css("--surface") || "#fff" };
};

/** Dessine un petit personnage (forme du logo + deux yeux) centré en x, y, de taille s. */
export function drawChar(ctx, t, x, y, s, color, look = [0, 0], closed = false) {
  const k = s / 40;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(k, k);
  ctx.fillStyle = color;
  ctx.beginPath();
  if (t === "sq") ctx.roundRect(-20, -20, 40, 40, 10);
  else if (t === "ci") ctx.arc(0, 0, 20, 0, Math.PI * 2);
  else if (t === "tr") { ctx.lineJoin = "round"; ctx.lineWidth = 7; ctx.strokeStyle = color; ctx.moveTo(0, -15); ctx.lineTo(18, 16); ctx.lineTo(-18, 16); ctx.closePath(); ctx.stroke(); }
  else { ctx.moveTo(-20, -20); ctx.lineTo(17, -20); ctx.arcTo(20, -20, 20, -17, 3); ctx.arc(-20, -20, 40, 0, Math.PI / 2); ctx.lineTo(-20, 17); ctx.closePath(); }
  ctx.fill();
  const E = { sq: [[-7, -2], [7, -2]], ci: [[-7, -2], [7, -2]], tr: [[-5, 6], [5, 6]], qu: [[-11, -8], [-1, -8]] }[t];
  ctx.fillStyle = ctx.strokeStyle = COLORS().eye;
  for (const [ex, ey] of E) {
    ctx.beginPath();
    if (closed) { ctx.lineWidth = 2.2; ctx.moveTo(ex - 4, ey); ctx.quadraticCurveTo(ex, ey + 3.5, ex + 4, ey); ctx.stroke(); }
    else { ctx.arc(ex + look[0] * 2.5, ey + look[1] * 2.5, 2.8, 0, Math.PI * 2); ctx.fill(); }
  }
  ctx.restore();
}

/** Petite page PDF (obstacle). */
function drawPdf(ctx, x, y, w, h, c) {
  ctx.fillStyle = c.surface; ctx.strokeStyle = c.border; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + w - 7, y); ctx.lineTo(x + w, y + 7); ctx.lineTo(x + w, y + h); ctx.lineTo(x, y + h); ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.fillStyle = c.red; ctx.beginPath(); ctx.roundRect(x + 3, y + h * 0.55, w - 6, h * 0.25, 2); ctx.fill();
  ctx.fillStyle = "#fff"; ctx.font = `800 ${Math.round(w * 0.32)}px Manrope Variable, sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.fillText("PDF", x + w / 2, y + h * 0.68);
}

let open = false;
/** Fenêtre de jeu. start(canvasWrap, api) renvoie une fonction d'arrêt. */
function gameWindow(title, help, start) {
  if (open) return;
  open = true;
  const back = el(`<div class="game-back"><div class="game-win" role="dialog" aria-label="${esc(title)}">
    <div class="game-head">${icon("Joystick", 17)}<b>${esc(title)}</b><span class="game-score"></span><button class="btn ghost icon-only small close" title="Fermer (Échap)">${icon("X", 16)}</button></div>
    <div class="game-stage"></div><p class="game-help">${esc(help)}</p></div></div>`);
  document.body.append(back);
  const stage = back.querySelector(".game-stage");
  const scoreEl = back.querySelector(".game-score");
  let stop = null, onClose = null;
  const close = () => {
    stop?.();
    document.removeEventListener("keydown", onEsc, true);
    back.classList.add("out");
    setTimeout(() => back.remove(), 160);
    open = false;
    onClose?.();
  };
  const onEsc = (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); } };
  document.addEventListener("keydown", onEsc, true);
  back.querySelector(".close").onclick = close;
  back.addEventListener("contextmenu", (e) => { e.stopPropagation(); e.preventDefault(); });
  stop = start(stage, { score: (t) => (scoreEl.textContent = t), onClose: (fn) => (onClose = fn), close });
}

// =====================================================================
// Saute-fichiers (code Konami) : le carré saute par-dessus les PDF.
// =====================================================================
export function playRunner() {
  gameWindow("Saute-fichiers", "Espace, flèche du haut ou clic pour sauter. Évite les PDF !", (stage, api) => {
    const W = 640, H = 220, G = 180;
    const cv = el(`<canvas width="${W * 2}" height="${H * 2}" style="width:100%;max-width:${W}px;aspect-ratio:${W}/${H}"></canvas>`);
    stage.append(cv);
    const ctx = cv.getContext("2d");
    ctx.scale(2, 2);
    let y = 0, vy = 0, obs = [], t = 0, speed = 5, score = 0, state = "ready", raf = 0, nextGap = 60, clouds = [];
    for (let i = 0; i < 4; i++) clouds.push({ x: Math.random() * W, y: 20 + Math.random() * 60, s: 0.4 + Math.random() * 0.6 });
    const jump = () => {
      if (state === "over") { reset(); return; }
      if (state === "ready") state = "run";
      if (y === 0) vy = 11.5;
    };
    const reset = () => { y = 0; vy = 0; obs = []; t = 0; speed = 5; score = 0; nextGap = 60; state = "run"; };
    const onKey = (e) => { if ([" ", "ArrowUp", "w", "z"].includes(e.key)) { e.preventDefault(); jump(); } };
    document.addEventListener("keydown", onKey);
    cv.addEventListener("pointerdown", jump);
    api.onClose(() => { if (!settings.get("retroUnlocked") && best("runner") > 0) unlockRetro(); });
    const loop = () => {
      const c = COLORS();
      ctx.clearRect(0, 0, W, H);
      // nuages (pages floues au loin)
      ctx.fillStyle = c.border;
      for (const cl of clouds) {
        if (state === "run") cl.x -= speed * 0.2 * cl.s;
        if (cl.x < -60) { cl.x = W + 20; cl.y = 20 + Math.random() * 60; }
        ctx.globalAlpha = 0.35; ctx.beginPath(); ctx.roundRect(cl.x, cl.y, 46 * cl.s, 14 * cl.s, 7 * cl.s); ctx.fill(); ctx.globalAlpha = 1;
      }
      // sol
      ctx.fillStyle = c.border; ctx.fillRect(0, G + 1, W, 2);
      if (state === "run") {
        t++;
        vy -= 0.62; y = Math.max(0, y + vy); if (y === 0) vy = 0;
        speed = 5 + Math.min(7, t / 600);
        if (--nextGap <= 0) {
          const big = Math.random() < 0.3;
          obs.push({ x: W + 10, w: big ? 30 : 24, h: big ? 40 : 30, two: Math.random() < 0.18 && t > 600 });
          nextGap = 48 + Math.random() * 60 - Math.min(20, t / 300);
        }
        for (const o of obs) o.x -= speed;
        obs = obs.filter((o) => o.x > -70);
        score = Math.floor(t / 6);
        // collision (boîte un peu plus petite que le carré, pour être gentil)
        const px = 70, py = G - 20 - y, hs = 14;
        for (const o of obs) {
          const ow = o.two ? o.w * 2 + 4 : o.w;
          if (px + hs > o.x + 3 && px - hs < o.x + ow - 3 && py + hs > G - o.h + 3) { state = "over"; setBest("runner", score); }
        }
      }
      for (const o of obs) { drawPdf(ctx, o.x, G - o.h, o.w, o.h, c); if (o.two) drawPdf(ctx, o.x + o.w + 4, G - o.h, o.w, o.h, c); }
      // ombre + carré
      const lift = y / 120;
      ctx.fillStyle = "rgba(16,24,40,.12)"; ctx.beginPath(); ctx.ellipse(70, G + 1, 16 * (1 - lift * 0.5), 3, 0, 0, Math.PI * 2); ctx.fill();
      const squash = y === 0 && state === "run" ? 1 + Math.sin(t / 3) * 0.03 : 1;
      ctx.save(); ctx.translate(70, G - 20 - y + 20); ctx.scale(1 / squash, squash); ctx.translate(-70, -(G - 20 - y + 20));
      drawChar(ctx, "sq", 70, G - 20 - y, 40, c.blue, [1, vy > 0 ? -1 : 0], state === "over");
      ctx.restore();
      ctx.fillStyle = c.muted; ctx.font = "700 13px Manrope Variable, sans-serif"; ctx.textAlign = "right"; ctx.textBaseline = "top";
      ctx.fillText(`Record ${best("runner")}   ${String(score).padStart(5, "0")}`, W - 12, 12);
      ctx.textAlign = "center"; ctx.fillStyle = c.text; ctx.font = "800 16px Manrope Variable, sans-serif";
      if (state === "ready") ctx.fillText("Appuie sur Espace pour commencer", W / 2, 80);
      if (state === "over") { ctx.fillText("Aïe, un PDF !", W / 2, 70); ctx.font = "600 13px Manrope Variable, sans-serif"; ctx.fillStyle = c.muted; ctx.fillText("Espace ou clic pour rejouer", W / 2, 96); }
      api.score(`${score} pts`);
      raf = requestAnimationFrame(loop);
    };
    loop();
    return () => { cancelAnimationFrame(raf); document.removeEventListener("keydown", onKey); };
  });
}

function unlockRetro() {
  settings.set("retroUnlocked", true);
  modal({
    title: "Thème rétro débloqué", icon: "Joystick",
    body: `<p>Bravo, tu as trouvé le jeu secret. Le thème <b>Rétro</b> est maintenant disponible pour toujours dans Paramètres, Apparence.</p>`,
    actions: [{ label: "Plus tard" }, { label: "L'essayer", primary: true, onClick: () => settings.set("theme", "retro") }],
  });
}

// =====================================================================
// Snake (10 clics sur le logo) : le cercle mange des fichiers, la queue = les formes du logo.
// =====================================================================
export function playSnake() {
  gameWindow("Snake", "Flèches du clavier (ou Z Q S D) pour diriger. Mange les fichiers, évite les murs et ta queue.", (stage, api) => {
    const N = 20, S = 22, W = N * S;
    const cv = el(`<canvas width="${W * 2}" height="${W * 2}" style="width:100%;max-width:${W}px;aspect-ratio:1"></canvas>`);
    stage.append(cv);
    const ctx = cv.getContext("2d");
    ctx.scale(2, 2);
    let snake, prev, dir, queue, food, state = "ready", score = 0, timer = 0, raf = 0, last = 0, step = 140;
    const kinds = ["sq", "tr", "qu", "ci"];
    const reset = () => { snake = [[8, 10], [7, 10], [6, 10]]; prev = snake.map((p) => [...p]); dir = [1, 0]; queue = []; score = 0; step = 140; placeFood(); };
    const placeFood = () => { do food = [Math.floor(Math.random() * N), Math.floor(Math.random() * N), ["#D9534F", "#7C5CD6", "#2E9E77", "#D98E1A"][Math.floor(Math.random() * 4)]]; while (snake.some(([x, y]) => x === food[0] && y === food[1])); };
    reset();
    const DIRS = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0], z: [0, -1], s: [0, 1], q: [-1, 0], d: [1, 0], w: [0, -1], a: [-1, 0] };
    const onKey = (e) => {
      const d = DIRS[e.key.length === 1 ? e.key.toLowerCase() : e.key];
      if (!d) { if (e.key === " " && state !== "run") { e.preventDefault(); if (state === "over") reset(); state = "run"; } return; }
      e.preventDefault();
      if (state === "over") { reset(); state = "run"; last = performance.now(); }
      if (state === "ready") { state = "run"; last = performance.now(); }
      const prev = queue.length ? queue[queue.length - 1] : dir;
      if (d[0] !== -prev[0] || d[1] !== -prev[1]) if (queue.length < 3) queue.push(d);
    };
    document.addEventListener("keydown", onKey);
    const tick = () => {
      prev = snake.map((p) => [...p]);
      if (queue.length) dir = queue.shift();
      const head = [snake[0][0] + dir[0], snake[0][1] + dir[1]];
      if (head[0] < 0 || head[1] < 0 || head[0] >= N || head[1] >= N || snake.some(([x, y]) => x === head[0] && y === head[1])) { state = "over"; setBest("snake", score); return; }
      snake.unshift(head);
      if (head[0] === food[0] && head[1] === food[1]) { score++; step = Math.max(70, 140 - score * 3); placeFood(); } else snake.pop();
    };
    const draw = (now) => {
      const c = COLORS();
      // pas régulier, et entre deux pas chaque morceau glisse en douceur d'une case à l'autre
      if (state === "run") { if (now - last > step * 4) last = now - step; while (state === "run" && now - last >= step) { last += step; tick(); } }
      const t = state === "run" ? Math.min(1, (now - last) / step) : 1;
      const pos = (i) => { const a = prev[i] || snake[i], b = snake[i]; return [(a[0] + (b[0] - a[0]) * t) * S + S / 2, (a[1] + (b[1] - a[1]) * t) * S + S / 2]; };
      ctx.clearRect(0, 0, W, W);
      ctx.fillStyle = c.border; ctx.globalAlpha = 0.25;
      for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) if ((i + j) % 2) ctx.fillRect(i * S, j * S, S, S);
      ctx.globalAlpha = 1;
      // fichier à manger
      const [fx, fy, fc] = food;
      ctx.fillStyle = c.surface; ctx.strokeStyle = fc; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(fx * S + 5, fy * S + 3); ctx.lineTo(fx * S + 14, fy * S + 3); ctx.lineTo(fx * S + 18, fy * S + 7); ctx.lineTo(fx * S + 18, fy * S + 19); ctx.lineTo(fx * S + 5, fy * S + 19); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = fc; ctx.fillRect(fx * S + 8, fy * S + 11, 7, 4);
      // queue : les formes du logo à la suite
      for (let i = snake.length - 1; i >= 1; i--) {
        const [x, y] = pos(i);
        const k = kinds[i % 4];
        drawChar(ctx, k, x, y, S * 0.78, i % 2 ? c.teal : c.blue, [dir[0], dir[1]], false);
      }
      const [hx, hy] = pos(0);
      drawChar(ctx, "ci", hx, hy, S * 0.95, c.teal, dir, state === "over");
      ctx.textAlign = "center"; ctx.fillStyle = c.text; ctx.font = "800 16px Manrope Variable, sans-serif";
      if (state === "ready") ctx.fillText("Une flèche pour commencer", W / 2, W / 2 - 40);
      if (state === "over") { ctx.fillText(`Perdu ! ${score} fichier${score > 1 ? "s" : ""} mangé${score > 1 ? "s" : ""}`, W / 2, W / 2 - 40); ctx.font = "600 13px Manrope Variable, sans-serif"; ctx.fillStyle = c.muted; ctx.fillText("Une flèche pour rejouer", W / 2, W / 2 - 16); }
      api.score(`${score} · record ${best("snake")}`);
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    void timer;
    return () => { cancelAnimationFrame(raf); document.removeEventListener("keydown", onKey); };
  });
}

// =====================================================================
// Démineur (« boom ») : les mines sont des fichiers corrompus.
// =====================================================================
const LEVELS = { facile: [9, 9, 10], moyen: [14, 12, 28], difficile: [18, 14, 48] };
export function playMines() {
  gameWindow("Démineur", "Clic : ouvrir une case. Clic droit : poser un drapeau. Trouve tous les fichiers sains sans ouvrir un fichier corrompu.", (stage, api) => {
    let level = "facile";
    const bar = el(`<div class="mines-bar">${Object.keys(LEVELS).map((l) => `<button class="btn ghost small" data-l="${l}">${l[0].toUpperCase() + l.slice(1)}</button>`).join("")}<button class="btn ghost small again">${icon("RotateCcw", 14)}Rejouer</button></div>`);
    const grid = el(`<div class="mines"></div>`);
    const face = el(`<div class="mines-face chr-ui"></div>`);
    const wrap = el(`<div class="mines-wrap"></div>`);
    wrap.append(grid);
    stage.append(bar, face, wrap);
    let party = null;
    let cells, W, H, M, started, over, flags, tStart, tick;
    const setFace = (t, mood) => {
      face.innerHTML = `<canvas width="80" height="80" style="width:40px;height:40px"></canvas>`;
      const ctx = face.firstChild.getContext("2d"); ctx.scale(2, 2);
      drawChar(ctx, t, 20, 20, 30, t === "sq" ? COLORS().blue : COLORS().teal, mood === "look" ? [0, 1] : [0, 0], mood === "dead");
      if (mood === "win") { ctx.fillStyle = "#f2b33d"; ctx.font = "16px sans-serif"; ctx.fillText("★", 28, 12); }
    };
    const neighbors = (i) => { const x = i % W, y = (i / W) | 0, r = []; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { if (!dx && !dy) continue; const nx = x + dx, ny = y + dy; if (nx >= 0 && ny >= 0 && nx < W && ny < H) r.push(ny * W + nx); } return r; };
    const setup = () => {
      [W, H, M] = LEVELS[level];
      bar.querySelectorAll("[data-l]").forEach((b) => b.classList.toggle("on", b.dataset.l === level));
      cells = Array.from({ length: W * H }, () => ({ mine: false, open: false, flag: false, n: 0 }));
      started = false; over = false; flags = 0; clearInterval(tick);
      party?.(); party = null;
      grid.style.gridTemplateColumns = `repeat(${W}, 28px)`;
      grid.innerHTML = cells.map((_, i) => `<button class="mc" data-i="${i}"></button>`).join("");
      setFace("sq", "ok");
      api.score(`${M} fichiers corrompus`);
    };
    const plant = (safe) => {
      const banned = new Set([safe, ...neighbors(safe)]);
      let k = 0;
      while (k < M) { const i = Math.floor(Math.random() * W * H); if (!cells[i].mine && !banned.has(i)) { cells[i].mine = true; k++; } }
      cells.forEach((c, i) => (c.n = neighbors(i).filter((j) => cells[j].mine).length));
      tStart = Date.now();
      tick = setInterval(() => api.score(`${M - flags} restants · ${Math.floor((Date.now() - tStart) / 1000)} s`), 500);
    };
    const btn = (i) => grid.children[i];
    const reveal = (i) => {
      const c = cells[i];
      if (c.open || c.flag) return;
      c.open = true;
      const b = btn(i);
      b.classList.add("open");
      if (c.mine) return;
      if (c.n) { b.textContent = c.n; b.dataset.n = c.n; } else neighbors(i).forEach(reveal);
    };
    const end = (win) => {
      over = true; clearInterval(tick);
      cells.forEach((c, i) => { if (c.mine) { const b = btn(i); b.classList.add("mine"); b.innerHTML = c.flag ? "" : corrupted; } });
      setFace(win ? "ci" : "sq", win ? "win" : "dead");
      const s = Math.floor((Date.now() - tStart) / 1000);
      if (win) { api.score(`Gagné en ${s} s`); party = celebrate(wrap, s); } else api.score("Boum ! Un fichier corrompu");
    };
    grid.addEventListener("click", (e) => {
      const b = e.target.closest(".mc"); if (!b || over) return;
      const i = +b.dataset.i;
      if (!started) { started = true; plant(i); }
      if (cells[i].flag) return;
      if (cells[i].mine) { b.classList.add("boom"); cells[i].open = true; return end(false); }
      reveal(i);
      if (cells.every((c) => c.mine || c.open)) end(true);
    });
    grid.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      const b = e.target.closest(".mc"); if (!b || over) return;
      const c = cells[+b.dataset.i]; if (c.open) return;
      c.flag = !c.flag; flags += c.flag ? 1 : -1;
      b.classList.toggle("flag", c.flag);
      b.innerHTML = c.flag ? flagSvg : "";
    });
    grid.addEventListener("pointerdown", () => !over && setFace("sq", "look"));
    grid.addEventListener("pointerup", () => !over && setFace("sq", "ok"));
    bar.addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; if (b.dataset.l) level = b.dataset.l; setup(); });
    setup();
    return () => { clearInterval(tick); party?.(); };
  });
}

// Victoire au démineur : les 4 bonhommes sautent de joie, le triangle plante son drapeau, confettis.
// « Désactivées » ou « Discrètes » : la même scène, immobile.
function celebrate(wrap, secs) {
  const mode = settings.get("animations");
  const moving = mode === "fond";
  const r = wrap.getBoundingClientRect();
  const Wc = r.width, Hc = r.height;
  const cv = el(`<canvas class="mines-party" width="${Wc * 2}" height="${Hc * 2}"></canvas>`);
  wrap.append(cv);
  const ctx = cv.getContext("2d");
  ctx.scale(2, 2);
  const c = COLORS();
  const pal = [c.blue, c.teal, "#f2b33d", "#D9534F", "#7C5CD6"];
  const conf = Array.from({ length: moving ? 70 : 0 }, () => ({ x: Math.random() * Wc, y: -20 - Math.random() * Hc * 0.6, vx: (Math.random() - 0.5) * 1.2, vy: 1.2 + Math.random() * 1.8, r: Math.random() * 6, vr: (Math.random() - 0.5) * 0.3, col: pal[Math.floor(Math.random() * pal.length)], w: 5 + Math.random() * 4 }));
  const size = Math.min(54, Wc / 7);
  const chars = [["sq", c.blue], ["ci", c.teal], ["tr", c.teal], ["qu", c.blue]];
  const t0 = performance.now();
  let raf = 0;
  const frame = (now) => {
    const t = (now - t0) / 1000;
    ctx.clearRect(0, 0, Wc, Hc);
    ctx.fillStyle = c.surface; ctx.globalAlpha = Math.min(0.88, moving ? t * 2.5 : 0.88); ctx.fillRect(0, 0, Wc, Hc); ctx.globalAlpha = 1;
    const baseY = Hc / 2 + size * 0.55;
    chars.forEach(([k, col], i) => {
      const x = Wc / 2 + (i - 1.5) * size * 1.35;
      const ph = t * 6 - i * 0.7;
      const jump = moving ? Math.max(0, Math.sin(ph)) * size * 0.55 : 0;
      const squash = moving && jump < 2 ? 0.08 : 0;
      ctx.fillStyle = "rgba(0,0,0,.10)";
      ctx.beginPath(); ctx.ellipse(x, baseY + size * 0.48, size * (0.4 - jump / size * 0.25), size * 0.08, 0, 0, 7); ctx.fill();
      ctx.save(); ctx.translate(x, baseY - jump); ctx.scale(1 + squash, 1 - squash);
      drawChar(ctx, k, 0, 0, size, col, [0, -0.6], false);
      // le triangle plante son drapeau
      if (k === "tr") {
        const up = moving ? Math.min(1, t / 0.6) : 1;
        ctx.strokeStyle = c.text; ctx.lineWidth = 2.2; ctx.lineCap = "round";
        const px = size * 0.56, top = -size * 0.95 * up - size * 0.05;
        ctx.beginPath(); ctx.moveTo(px, size * 0.3); ctx.lineTo(px, top); ctx.stroke();
        const wave = moving ? Math.sin(t * 8) * 2 : 0;
        ctx.fillStyle = "#D9534F";
        ctx.beginPath(); ctx.moveTo(px + 1, top); ctx.quadraticCurveTo(px + size * 0.25, top + 3 + wave, px + size * 0.48, top + 2); ctx.lineTo(px + size * 0.34, top + size * 0.17); ctx.lineTo(px + size * 0.48, top + size * 0.32); ctx.quadraticCurveTo(px + size * 0.25, top + size * 0.32 + wave, px + 1, top + size * 0.3); ctx.closePath(); ctx.fill();
      }
      ctx.restore();
    });
    ctx.textAlign = "center"; ctx.fillStyle = c.text; ctx.font = "800 22px Manrope Variable, sans-serif";
    ctx.fillText("Gagné !", Wc / 2, Hc / 2 - size * 0.9);
    ctx.font = "600 13px Manrope Variable, sans-serif"; ctx.fillStyle = c.muted;
    ctx.fillText(`Tous les fichiers sains trouvés en ${secs} s`, Wc / 2, Hc / 2 - size * 0.9 + 22);
    for (const p of conf) {
      p.x += p.vx; p.y += p.vy; p.r += p.vr;
      if (p.y > Hc + 10 && t < 3) { p.y = -10; p.x = Math.random() * Wc; }
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r); ctx.fillStyle = p.col; ctx.fillRect(-p.w / 2, -2, p.w, 4); ctx.restore();
    }
    if (moving && t < 8) raf = requestAnimationFrame(frame);
  };
  if (moving) raf = requestAnimationFrame(frame); else frame(t0 + 2000);
  cv.addEventListener("click", () => cv.remove());
  return () => { cancelAnimationFrame(raf); cv.remove(); };
}
const flagSvg = `<svg viewBox="0 0 16 16" width="14" height="14"><path d="M4 14V2.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M4.5 3h7l-2 2.5 2 2.5h-7z" fill="#D9534F"/></svg>`;
const corrupted = `<svg viewBox="0 0 16 16" width="15" height="15"><path d="M3 1.5h7l3 3v10H3z" fill="#fff" stroke="#D9534F" stroke-width="1.3" stroke-linejoin="round"/><path d="M5 6l2 2-2 2M11 6 9 8l2 2" stroke="#D9534F" stroke-width="1.3" fill="none" stroke-linecap="round"/><path d="M6 12.5h4" stroke="#D9534F" stroke-width="1.3" stroke-linecap="round"/></svg>`;
