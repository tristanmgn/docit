// Éditeur d'images (façon Pixlr) : calques, déplacer et redimensionner, filtres, textes, formes,
// pinceau et gomme, détourage par l'IA d'images. Le même éditeur sert au créateur de miniatures YouTube
// (modèles prêts à l'emploi, détourage du visage en un clic avec contour blanc).

import { pickFiles, readBytes, saveOutput, extOf, stripExt, isApp } from "../platform.js";
import { el, esc, toast, modal, progressBox, friendlyError } from "../ui.js";
import { icon } from "../icons.js";
import { editorFonts } from "../fontpack.js";
import { packStatus, installPack } from "../packs.js";

const IMG = [".jpg", ".jpeg", ".png", ".webp", ".bmp", ".gif"];
let uid = 0;
const nid = () => `L${++uid}`;
const FILTERS = [
  ["bright", "Luminosité", 0, 200, 100, "%"], ["contrast", "Contraste", 0, 200, 100, "%"], ["sat", "Saturation", 0, 200, 100, "%"],
  ["hue", "Teinte", -180, 180, 0, "°"], ["blur", "Flou", 0, 20, 0, " px"], ["gray", "Noir et blanc", 0, 100, 0, "%"], ["sepia", "Sépia", 0, 100, 0, "%"],
];
const PRESET_FX = [
  ["Aucun", {}], ["Éclatant", { sat: 140, contrast: 115 }], ["Doux", { contrast: 90, bright: 108, sat: 90 }], ["Noir et blanc", { gray: 100, contrast: 115 }],
  ["Vintage", { sepia: 45, contrast: 95, sat: 85 }], ["Froid", { hue: -12, sat: 110 }], ["Chaud", { hue: 10, sat: 115, bright: 104 }], ["Dramatique", { contrast: 150, sat: 80, bright: 92 }],
];
const filterCss = (f = {}) => `brightness(${f.bright ?? 100}%) contrast(${f.contrast ?? 100}%) saturate(${f.sat ?? 100}%) hue-rotate(${f.hue ?? 0}deg) blur(${f.blur ?? 0}px) grayscale(${f.gray ?? 0}%) sepia(${f.sepia ?? 0}%)`;

// Modèles de miniatures (1280 x 720)
const TEMPLATES = [
  { name: "Gros titre", bg: ["#ff3d3d", "#ffb800"], title: "TITRE CHOC", sub: "", tc: "#ffffff", font: "Anton", accent: "#111111" },
  { name: "Tuto", bg: ["#1d4ed8", "#22d3ee"], title: "COMMENT FAIRE", sub: "en 5 minutes", tc: "#ffffff", font: "Bebas Neue", accent: "#facc15" },
  { name: "Gaming", bg: ["#7c3aed", "#db2777"], title: "INCROYABLE !", sub: "", tc: "#fef08a", font: "Bangers", accent: "#111827" },
  { name: "Vlog", bg: ["#fde68a", "#f97316"], title: "MA JOURNÉE", sub: "vlog", tc: "#1f2937", font: "Luckiest Guy", accent: "#ffffff" },
  { name: "Sobre", bg: ["#0f172a", "#334155"], title: "Le guide complet", sub: "tout ce qu'il faut savoir", tc: "#ffffff", font: "Montserrat", accent: "#38bdf8" },
  { name: "Avant / après", bg: ["#16a34a", "#065f46"], title: "AVANT / APRÈS", sub: "", tc: "#ffffff", font: "Archivo Black", accent: "#fde047" },
];

function editor(body, ctx, mode = "image") {
  const thumbMode = mode === "thumb";
  const st = { W: 1280, H: 720, bg: "#ffffff", layers: [], sel: null, tool: "move", brush: { size: 18, color: "#e5484d" } };
  const hist = [];
  const snap = () => { hist.push(st.layers.map((l) => ({ ...l, f: { ...l.f } }))); if (hist.length > 40) hist.shift(); };
  const undo = () => { const h = hist.pop(); if (h) { st.layers = h; st.sel = null; draw(); } };

  const ui = el(`<div class="ied">
    <div class="ied-bar panel">
      <div class="seg tools">
        <button data-t="move" title="Déplacer, agrandir (glisser les coins)">${icon("Cursor", 16)}</button>
        <button data-t="brush" title="Pinceau">${icon("Brush", 16)}</button>
        <button data-t="erase" title="Gomme (sur le calque choisi)">${icon("Eraser", 16)}</button>
      </div>
      <button class="btn ghost small add-img">${icon("Image", 14)}Image</button>
      <button class="btn ghost small add-text">${icon("Type", 14)}Texte</button>
      <button class="btn ghost small add-rect">${icon("SquareIc", 14)}Forme</button>
      <button class="btn ghost small cutout">${icon("WandSparkles", 14)}${thumbMode ? "Détourer le visage" : "Détourer"}</button>
      <span class="grow"></span>
      <button class="btn ghost small icon-only undo" title="Annuler (Ctrl+Z)">${icon("Undo2", 14)}</button>
      <select class="size-sel" title="Taille de l'image"></select>
      <button class="btn primary small save">${icon("Download", 14)}Enregistrer</button>
    </div>
    <div class="ied-main">
      <div class="panel ied-stage"><canvas class="ied-cv"></canvas></div>
      <div class="panel ied-side">
        ${thumbMode ? `<h3>Modèles</h3><div class="tpl-grid"></div>` : ""}
        <h3>Calques</h3><div class="ied-layers"></div>
        <div class="ied-props"></div>
      </div>
    </div></div>`);
  body.append(ui);
  const $ = (s) => ui.querySelector(s);
  const cv = $(".ied-cv"), g = cv.getContext("2d");
  let fonts = ["Manrope Variable", "Arial", "Impact"];
  editorFonts().then((f) => { fonts = f; drawProps(); draw(); });

  const SIZES = thumbMode ? [["1280x720", "Miniature YouTube (1280 x 720)"]] : [["fit", "Taille de la 1re image"], ["1920x1080", "1920 x 1080 (16:9)"], ["1080x1080", "1080 x 1080 (carré)"], ["1080x1920", "1080 x 1920 (story)"], ["1280x720", "1280 x 720 (miniature)"], ["2480x3508", "A4 (300 ppp)"]];
  $(".size-sel").innerHTML = SIZES.map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join("");
  $(".size-sel").onchange = (e) => { if (e.target.value === "fit") { const im = st.layers.find((l) => l.type === "image"); if (im) { st.W = im.w0; st.H = im.h0; } } else [st.W, st.H] = e.target.value.split("x").map(Number); fit(); draw(); };

  // ---------- Calques ----------
  const selL = () => st.layers.find((l) => l.id === st.sel);
  async function addImage(item, opts = {}) {
    if (!item) return;
    const bmp = await createImageBitmap(new Blob([await readBytes(item)]));
    const c = document.createElement("canvas"); c.width = bmp.width; c.height = bmp.height; c.getContext("2d").drawImage(bmp, 0, 0);
    snap();
    const first = !st.layers.some((l) => l.type === "image") && !thumbMode;
    if (first) { st.W = bmp.width; st.H = bmp.height; $(".size-sel").value = "fit"; fit(); }
    const k = first ? 1 : Math.min(1, (st.W * 0.7) / bmp.width, (st.H * 0.7) / bmp.height);
    const l = { id: nid(), type: "image", name: item.name, src: c, x: st.W / 2, y: st.H / 2, w: bmp.width * k, h: bmp.height * k, w0: bmp.width, h0: bmp.height, rot: 0, op: 100, f: {}, outline: 0, ...opts };
    st.layers.push(l); st.sel = l.id; draw();
    return l;
  }
  function addText(text = "Ton texte", o = {}) {
    snap();
    const l = { id: nid(), type: "text", name: "Texte", text, x: st.W / 2, y: st.H / 2, size: Math.round(st.H / 9), color: "#ffffff", font: "Manrope Variable", bold: true, stroke: 6, strokeColor: "#111111", shadow: true, rot: 0, op: 100, f: {}, ...o };
    st.layers.push(l); st.sel = l.id; draw(); return l;
  }
  function addRect(o = {}) {
    snap();
    const l = { id: nid(), type: "rect", name: "Forme", x: st.W / 2, y: st.H / 2, w: st.W / 3, h: st.H / 5, color: "#2e86de", radius: 24, rot: 0, op: 100, f: {}, ...o };
    st.layers.push(l); st.sel = l.id; draw(); return l;
  }
  $(".add-img").onclick = async () => { for (const f of await pickFiles({ accept: IMG, multiple: true })) await addImage(f); };
  $(".add-text").onclick = () => addText();
  $(".add-rect").onclick = () => addRect();
  $(".undo").onclick = undo;
  ui.querySelectorAll(".tools button").forEach((b) => (b.onclick = () => { st.tool = b.dataset.t; ui.querySelectorAll(".tools button").forEach((x) => x.classList.toggle("on", x === b)); drawProps(); }));
  ui.querySelector('.tools [data-t="move"]').classList.add("on");

  // ---------- Dessin ----------
  function fit() {
    const box = $(".ied-stage");
    const k = Math.min((box.clientWidth - 24) / st.W, (box.clientHeight - 24) / st.H, 1);
    cv.width = st.W; cv.height = st.H;
    cv.style.width = `${st.W * k}px`; cv.style.height = `${st.H * k}px`;
  }
  new ResizeObserver(() => { fit(); draw(); }).observe($(".ied-stage"));
  const textBox = (gg, l) => { gg.font = `${l.bold ? 800 : 500} ${l.size}px "${l.font}", sans-serif`; const lines = l.text.split("\n"); const w = Math.max(...lines.map((s) => gg.measureText(s).width)); return { w: w + l.size * 0.2, h: lines.length * l.size * 1.15 }; };
  function paint(gg, l, forExport = false) {
    gg.save();
    gg.globalAlpha = l.op / 100;
    gg.translate(l.x, l.y); gg.rotate((l.rot * Math.PI) / 180);
    gg.filter = filterCss(l.f);
    if (l.type === "image") {
      if (l.outline) {
        // contour blanc autour du détourage (effet autocollant)
        gg.save(); gg.filter = "none";
        const o = l.outline;
        for (let a = 0; a < 16; a++) gg.drawImage(l.whiteSrc ??= whiteOf(l.src), -l.w / 2 + Math.cos((a / 16) * Math.PI * 2) * o, -l.h / 2 + Math.sin((a / 16) * Math.PI * 2) * o, l.w, l.h);
        gg.restore();
      }
      if (l.shadow) { gg.shadowColor = "rgba(0,0,0,.45)"; gg.shadowBlur = 24; gg.shadowOffsetY = 8; }
      gg.drawImage(l.src, -l.w / 2, -l.h / 2, l.w, l.h);
    } else if (l.type === "rect") {
      gg.fillStyle = l.color; gg.beginPath(); gg.roundRect(-l.w / 2, -l.h / 2, l.w, l.h, l.radius); gg.fill();
    } else if (l.type === "text") {
      gg.font = `${l.bold ? 800 : 500} ${l.size}px "${l.font}", sans-serif`;
      gg.textAlign = "center"; gg.textBaseline = "middle"; gg.lineJoin = "round";
      const lines = l.text.split("\n"), lh = l.size * 1.15;
      lines.forEach((s, i) => {
        const y = (i - (lines.length - 1) / 2) * lh;
        if (l.shadow) { gg.shadowColor = "rgba(0,0,0,.5)"; gg.shadowBlur = l.size / 6; gg.shadowOffsetY = l.size / 14; }
        if (l.stroke) { gg.lineWidth = l.stroke * 2; gg.strokeStyle = l.strokeColor; gg.strokeText(s, 0, y); }
        gg.shadowColor = "transparent";
        gg.fillStyle = l.color; gg.fillText(s, 0, y);
      });
    } else if (l.type === "paint") {
      gg.filter = "none";
      gg.drawImage(l.src, -l.w / 2, -l.h / 2, l.w, l.h);
    }
    gg.restore();
    void forExport;
  }
  function whiteOf(src) {
    const c = document.createElement("canvas"); c.width = src.width; c.height = src.height;
    const x = c.getContext("2d"); x.drawImage(src, 0, 0); x.globalCompositeOperation = "source-in"; x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height);
    return c;
  }
  const bbox = (l) => (l.type === "text" ? textBox(g, l) : { w: l.w, h: l.h });
  function draw(forExport = false) {
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, st.W, st.H);
    if (st.bg) {
      if (Array.isArray(st.bg)) { const gr = g.createLinearGradient(0, 0, st.W, st.H); gr.addColorStop(0, st.bg[0]); gr.addColorStop(1, st.bg[1]); g.fillStyle = gr; }
      else g.fillStyle = st.bg;
      g.fillRect(0, 0, st.W, st.H);
    }
    for (const l of st.layers) if (!l.hidden) paint(g, l, forExport);
    const s = selL();
    if (s && !forExport && st.tool === "move") {
      const b = bbox(s);
      g.save(); g.translate(s.x, s.y); g.rotate((s.rot * Math.PI) / 180);
      const lw = Math.max(1.5, st.W / 700);
      g.strokeStyle = "#2e86de"; g.lineWidth = lw; g.setLineDash([lw * 4, lw * 3]); g.strokeRect(-b.w / 2, -b.h / 2, b.w, b.h); g.setLineDash([]);
      g.fillStyle = "#fff";
      const hs = lw * 6;
      for (const [hx, hy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { g.beginPath(); g.rect((hx * b.w) / 2 - hs / 2, (hy * b.h) / 2 - hs / 2, hs, hs); g.fill(); g.stroke(); }
      g.restore();
    }
    drawLayers();
  }

  // ---------- Souris : déplacer, redimensionner, peindre ----------
  const pt = (e) => { const r = cv.getBoundingClientRect(); return [((e.clientX - r.left) / r.width) * st.W, ((e.clientY - r.top) / r.height) * st.H]; };
  const local = (l, [x, y]) => { const a = (-l.rot * Math.PI) / 180, dx = x - l.x, dy = y - l.y; return [dx * Math.cos(a) - dy * Math.sin(a), dx * Math.sin(a) + dy * Math.cos(a)]; };
  const hit = (l, p) => { const b = bbox(l); const [x, y] = local(l, p); return Math.abs(x) <= b.w / 2 && Math.abs(y) <= b.h / 2; };
  cv.addEventListener("pointerdown", (e) => {
    const p = pt(e);
    if (st.tool === "brush" || st.tool === "erase") return paintStroke(e, p);
    const s = selL();
    let mode2 = "move";
    if (s) {
      const b = bbox(s), [lx, ly] = local(s, p), tol = Math.max(14, st.W / 60);
      if (Math.abs(Math.abs(lx) - b.w / 2) < tol && Math.abs(Math.abs(ly) - b.h / 2) < tol) mode2 = "resize";
    }
    const target = mode2 === "resize" ? s : [...st.layers].reverse().find((l) => !l.hidden && !l.locked && hit(l, p));
    st.sel = target?.id || null;
    draw(); drawProps();
    if (!target) return;
    snap();
    const o = { x: target.x, y: target.y, w: target.w, h: target.h, size: target.size };
    const d0 = Math.hypot(...local(target, p));
    const mv = (ev) => {
      const q = pt(ev);
      if (mode2 === "move") { target.x = o.x + q[0] - p[0]; target.y = o.y + q[1] - p[1]; }
      else {
        const k = Math.max(0.05, Math.hypot(...local({ ...target, x: o.x, y: o.y }, q)) / (d0 || 1));
        if (target.type === "text") target.size = Math.max(6, o.size * k); else { target.w = o.w * k; target.h = o.h * k; }
      }
      draw();
    };
    const up = () => { removeEventListener("pointermove", mv); removeEventListener("pointerup", up); drawProps(); };
    addEventListener("pointermove", mv); addEventListener("pointerup", up);
  });
  function paintStroke(e, p) {
    let l = selL();
    if (st.tool === "brush" && (!l || l.type !== "paint")) {
      const c = document.createElement("canvas"); c.width = st.W; c.height = st.H;
      snap();
      l = { id: nid(), type: "paint", name: "Dessin", src: c, x: st.W / 2, y: st.H / 2, w: st.W, h: st.H, rot: 0, op: 100, f: {} };
      st.layers.push(l); st.sel = l.id;
    } else snap();
    if (!l || (l.type !== "image" && l.type !== "paint")) return toast("Choisis d'abord un calque image ou dessin à gommer.", 3000);
    // l'image du calque est peinte dans son propre repère
    if (l.type === "image" && !l.own) { const c = document.createElement("canvas"); c.width = l.src.width; c.height = l.src.height; c.getContext("2d").drawImage(l.src, 0, 0); l.src = c; l.own = true; l.whiteSrc = null; }
    const pc = l.src.getContext("2d");
    const toSrc = (q) => { const [x, y] = local(l, q); return [((x + l.w / 2) / l.w) * l.src.width, ((y + l.h / 2) / l.h) * l.src.height]; };
    const scale = l.src.width / l.w;
    pc.lineCap = pc.lineJoin = "round";
    pc.lineWidth = st.brush.size * scale;
    pc.strokeStyle = st.brush.color;
    pc.globalCompositeOperation = st.tool === "erase" ? "destination-out" : "source-over";
    let last = toSrc(p);
    pc.beginPath(); pc.moveTo(...last); pc.lineTo(last[0] + 0.1, last[1]); pc.stroke();
    const mv = (ev) => { const q = toSrc(pt(ev)); pc.beginPath(); pc.moveTo(...last); pc.lineTo(...q); pc.stroke(); last = q; draw(); };
    const up = () => { pc.globalCompositeOperation = "source-over"; removeEventListener("pointermove", mv); removeEventListener("pointerup", up); l.whiteSrc = null; draw(); };
    addEventListener("pointermove", mv); addEventListener("pointerup", up);
    draw();
  }

  // ---------- Panneau des calques ----------
  function drawLayers() {
    const box = $(".ied-layers");
    box.innerHTML = "";
    if (!st.layers.length) { box.append(el(`<p class="muted small-p">Ajoute une image, un texte ou une forme.</p>`)); return; }
    [...st.layers].reverse().forEach((l) => {
      const r = el(`<div class="ied-layer ${l.id === st.sel ? "on" : ""}"><span class="li">${icon(l.type === "text" ? "Type" : l.type === "rect" ? "SquareIc" : l.type === "paint" ? "Brush" : "Image", 14)}</span>
        <span class="ln">${esc(l.type === "text" ? l.text.split("\n")[0] : l.name)}</span>
        <button class="up" title="Monter">${icon("ArrowUp", 12)}</button><button class="dn" title="Descendre">${icon("ArrowDown", 12)}</button>
        <button class="vis" title="Afficher ou masquer">${icon(l.hidden ? "EyeOff" : "Eye2", 13)}</button><button class="rm" title="Supprimer">${icon("Trash2", 13)}</button></div>`);
      r.onclick = (e) => { if (e.target.closest("button")) return; st.sel = l.id; draw(); drawProps(); };
      const i = st.layers.indexOf(l);
      r.querySelector(".up").onclick = () => { if (i < st.layers.length - 1) { snap(); [st.layers[i], st.layers[i + 1]] = [st.layers[i + 1], st.layers[i]]; draw(); } };
      r.querySelector(".dn").onclick = () => { if (i > 0) { snap(); [st.layers[i], st.layers[i - 1]] = [st.layers[i - 1], st.layers[i]]; draw(); } };
      r.querySelector(".vis").onclick = () => { l.hidden = !l.hidden; draw(); };
      r.querySelector(".rm").onclick = () => { snap(); st.layers = st.layers.filter((x) => x !== l); if (st.sel === l.id) st.sel = null; draw(); drawProps(); };
      box.append(r);
    });
  }
  function drawProps() {
    const box = $(".ied-props");
    box.innerHTML = "";
    const add = (h) => { const n = el(h); box.append(n); return n; };
    if (st.tool !== "move") {
      add(`<h3>${st.tool === "brush" ? "Pinceau" : "Gomme"}</h3>`);
      add(`<div class="field"><label>Taille</label><input type="range" min="2" max="200" value="${st.brush.size}" class="bs"/></div>`).querySelector("input").oninput = (e) => (st.brush.size = +e.target.value);
      if (st.tool === "brush") add(`<div class="field"><label>Couleur</label><input type="color" value="${st.brush.color}"/></div>`).querySelector("input").oninput = (e) => (st.brush.color = e.target.value);
      return;
    }
    const l = selL();
    if (!l) {
      add(`<h3>Fond</h3>`);
      const c = add(`<div class="field"><label>Couleur du fond</label><input type="color" value="${Array.isArray(st.bg) ? st.bg[0] : st.bg || "#ffffff"}"/></div>`);
      c.querySelector("input").oninput = (e) => { st.bg = e.target.value; draw(); };
      const tr = add(`<div class="field check"><input type="checkbox" id="ied-tr" ${st.bg ? "" : "checked"}/><label for="ied-tr">Fond transparent (PNG)</label></div>`);
      tr.querySelector("input").onchange = (e) => { st.bg = e.target.checked ? null : "#ffffff"; draw(); drawProps(); };
      return;
    }
    const ch = (fn) => (e) => { fn(e.target); draw(); };
    add(`<h3>${l.type === "text" ? "Texte" : l.type === "rect" ? "Forme" : l.type === "paint" ? "Dessin" : "Image"}</h3>`);
    if (l.type === "text") {
      const t = add(`<div class="field"><textarea class="input" rows="2"></textarea></div>`).querySelector("textarea");
      t.value = l.text; t.oninput = ch((x) => (l.text = x.value));
      add(`<div class="field"><label>Police</label><select>${fonts.map((f) => `<option ${f === l.font ? "selected" : ""}>${esc(f)}</option>`).join("")}</select></div>`).querySelector("select").onchange = ch((x) => (l.font = x.value));
      const row = add(`<div class="row2"><div class="field"><label>Couleur</label><input type="color" class="c1" value="${l.color}"/></div><div class="field"><label>Contour</label><input type="color" class="c2" value="${l.strokeColor}"/></div></div>`);
      row.querySelector(".c1").oninput = ch((x) => (l.color = x.value));
      row.querySelector(".c2").oninput = ch((x) => (l.strokeColor = x.value));
      add(`<div class="field"><label>Épaisseur du contour</label><input type="range" min="0" max="30" value="${l.stroke}"/></div>`).querySelector("input").oninput = ch((x) => (l.stroke = +x.value));
      add(`<div class="field check"><input type="checkbox" id="ied-b" ${l.bold ? "checked" : ""}/><label for="ied-b">Gras</label></div>`).querySelector("input").onchange = ch((x) => (l.bold = x.checked));
      add(`<div class="field check"><input type="checkbox" id="ied-s" ${l.shadow ? "checked" : ""}/><label for="ied-s">Ombre</label></div>`).querySelector("input").onchange = ch((x) => (l.shadow = x.checked));
    }
    if (l.type === "rect") {
      add(`<div class="field"><label>Couleur</label><input type="color" value="${l.color}"/></div>`).querySelector("input").oninput = ch((x) => (l.color = x.value));
      add(`<div class="field"><label>Arrondi</label><input type="range" min="0" max="300" value="${l.radius}"/></div>`).querySelector("input").oninput = ch((x) => (l.radius = +x.value));
    }
    if (l.type === "image") {
      add(`<div class="fx-row">${PRESET_FX.map(([n], i) => `<button class="btn ghost small" data-i="${i}">${esc(n)}</button>`).join("")}</div>`)
        .addEventListener("click", (e) => { const b = e.target.closest("[data-i]"); if (!b) return; snap(); l.f = { ...PRESET_FX[+b.dataset.i][1] }; draw(); drawProps(); });
      for (const [k, name, min, max, def, unit] of FILTERS) {
        const n = add(`<div class="field"><label>${name} <span class="muted">${l.f[k] ?? def}${unit}</span></label><input type="range" min="${min}" max="${max}" value="${l.f[k] ?? def}"/></div>`);
        n.querySelector("input").oninput = (e) => { l.f[k] = +e.target.value; n.querySelector("span").textContent = `${e.target.value}${unit}`; draw(); };
      }
      add(`<div class="field"><label>Contour blanc (autocollant)</label><input type="range" min="0" max="40" value="${l.outline || 0}"/></div>`).querySelector("input").oninput = ch((x) => (l.outline = +x.value));
      add(`<div class="field check"><input type="checkbox" id="ied-sh" ${l.shadow ? "checked" : ""}/><label for="ied-sh">Ombre</label></div>`).querySelector("input").onchange = ch((x) => (l.shadow = x.checked));
      const fl = add(`<div class="row" style="gap:6px;margin:6px 0"><button class="btn ghost small fh">${icon("FlipH", 14)}Miroir</button><button class="btn ghost small full">Remplir l'image</button></div>`);
      fl.querySelector(".fh").onclick = () => { snap(); const c = document.createElement("canvas"); c.width = l.src.width; c.height = l.src.height; const x = c.getContext("2d"); x.scale(-1, 1); x.drawImage(l.src, -c.width, 0); l.src = c; l.own = true; l.whiteSrc = null; draw(); };
      fl.querySelector(".full").onclick = () => { snap(); const k = Math.max(st.W / l.src.width, st.H / l.src.height); l.w = l.src.width * k; l.h = l.src.height * k; l.x = st.W / 2; l.y = st.H / 2; l.rot = 0; draw(); };
    }
    add(`<div class="field"><label>Rotation</label><input type="range" min="-180" max="180" value="${l.rot}"/></div>`).querySelector("input").oninput = ch((x) => (l.rot = +x.value));
    add(`<div class="field"><label>Opacité</label><input type="range" min="5" max="100" value="${l.op}"/></div>`).querySelector("input").oninput = ch((x) => (l.op = +x.value));
  }

  // ---------- Détourage (IA d'images) ----------
  $(".cutout").onclick = async () => {
    const l = selL()?.type === "image" ? selL() : [...st.layers].reverse().find((x) => x.type === "image");
    if (!l) return toast(thumbMode ? "Ajoute d'abord ta photo avec « Image »." : "Ajoute ou choisis d'abord une image.", 3500);
    if (!isApp) return toast("Le détourage fonctionne dans l'application DocIt installée.", 4000);
    if (!packStatus().image) {
      const ok = await new Promise((res) => modal({ title: "IA d'images", icon: "WandSparkles", body: `<p>Pour détourer, DocIt a besoin de l'IA d'images (environ 430 Mo, une seule fois). Elle fonctionne sur ton PC.</p>`,
        actions: [{ label: "Plus tard", onClick: () => res(false) }, { label: "Installer", primary: true, onClick: () => res(true) }], onClose: () => res(false) }));
      if (!ok) return;
    }
    const p = progressBox();
    $(".ied-props").prepend(p.node);
    try {
      if (!packStatus().image) await installPack("image", (pct, m) => p.set(pct ?? null, m));
      const { removeBackground } = await import("./aiImage.js");
      const cut = await removeBackground(l.src, (pct, m) => p.set(pct ?? null, m));
      snap();
      l.src = cut; l.own = true; l.whiteSrc = null;
      if (thumbMode) { l.outline = 10; l.shadow = true; }
      p.set(100, "Détouré");
      draw(); drawProps();
    } catch (e) { toast(friendlyError(e), 6000, "TriangleAlert"); }
    finally { setTimeout(() => p.node.remove(), 900); }
  };

  // ---------- Modèles de miniatures ----------
  function applyTemplate(t) {
    snap();
    st.W = 1280; st.H = 720; fit();
    const photos = st.layers.filter((l) => l.type === "image");
    st.bg = [...t.bg];
    st.layers = [...photos];
    addRect({ x: 1280 * 0.33, y: 720 * 0.78, w: 760, h: 130, color: t.accent, radius: 18, rot: -2, name: "Bandeau" });
    addText(t.title, { x: 1280 * 0.33, y: 720 * 0.36, size: 150, color: t.tc, font: t.font, stroke: 10, strokeColor: "#111111", shadow: true, rot: -3 });
    if (t.sub) addText(t.sub, { x: 1280 * 0.33, y: 720 * 0.78, size: 64, color: t.accent === "#111111" || t.accent === "#111827" ? "#ffffff" : "#111111", font: "Montserrat", stroke: 0, shadow: false, rot: -2 });
    else st.layers = st.layers.filter((l) => l.name !== "Bandeau");
    // le titre ne doit jamais sortir de l'image (police pas encore installée = plus large)
    const mg = document.createElement("canvas").getContext("2d");
    for (const l of st.layers.filter((x) => x.type === "text")) {
      const max = 2 * Math.min(l.x, 1280 - l.x) - 40;
      while (textBox(mg, l).w > max && l.size > 24) l.size -= 4;
    }
    for (const ph of photos) { ph.x = 1280 * 0.76; ph.y = 720 * 0.55; const k = (720 * 0.95) / ph.src.height; ph.w = ph.src.width * k; ph.h = ph.src.height * k; }
    st.sel = null;
    draw(); drawProps();
  }
  if (thumbMode) {
    const grid = $(".tpl-grid");
    TEMPLATES.forEach((t) => {
      const b = el(`<button class="tpl" style="background:linear-gradient(135deg,${t.bg[0]},${t.bg[1]});color:${t.tc};font-family:'${t.font}',sans-serif">${esc(t.title)}<small>${esc(t.name)}</small></button>`);
      b.onclick = () => applyTemplate(t);
      grid.append(b);
    });
  }

  // ---------- Enregistrer ----------
  $(".save").onclick = async () => {
    const was = st.sel; st.sel = null; draw(true);
    const transparent = !st.bg;
    const ask = await new Promise((res) => modal({ title: "Enregistrer l'image", icon: "Download",
      body: `<div class="field"><label>Nom</label><input class="input nm" value="${esc(thumbMode ? "Miniature" : stripExt(st.layers.find((l) => l.type === "image")?.name || "Image") + " (modifiée)")}"/></div>
        <div class="field"><label>Format</label><select class="fm"><option value="png">PNG${transparent ? " (garde la transparence)" : ""}</option><option value="jpg" ${thumbMode ? "selected" : ""}>JPG (plus léger)</option><option value="webp">WEBP</option></select></div>`,
      actions: [{ label: "Annuler", onClick: () => res(null) }, { label: "Enregistrer", primary: true, onClick: () => res({ name: document.querySelector(".modal .nm").value, fm: document.querySelector(".modal .fm").value }) }], onClose: () => res(null) }));
    if (!ask) { st.sel = was; draw(); return; }
    let out = cv;
    if (ask.fm === "jpg" && transparent) { out = document.createElement("canvas"); out.width = st.W; out.height = st.H; const x = out.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, st.W, st.H); x.drawImage(cv, 0, 0); }
    const mime = { png: "image/png", jpg: "image/jpeg", webp: "image/webp" }[ask.fm];
    const blob = await new Promise((r) => out.toBlob(r, mime, 0.92));
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const name = `${(ask.name || "Image").replace(/[\\/:*?"<>|]/g, "-")}.${ask.fm}`;
    const path = await saveOutput(name, bytes);
    const { showResult } = await import("../toolpage.js");
    const back = el(`<div></div>`);
    modal({ title: "Image enregistrée", icon: "Check", body: back, actions: [{ label: "Continuer à modifier" }] });
    showResult(back, [{ name, path, bytes }], null, {});
    st.sel = was; draw();
  };

  const onKey = (e) => {
    if (!document.body.contains(ui)) { removeEventListener("keydown", onKey); return; }
    if (e.target.closest("input, textarea, select")) return;
    if (e.key.toLowerCase() === "z" && e.ctrlKey) { e.preventDefault(); undo(); }
    if (e.key === "Delete" && selL()) { snap(); st.layers = st.layers.filter((l) => l.id !== st.sel); st.sel = null; draw(); drawProps(); }
    const l = selL();
    if (l && e.key.startsWith("Arrow")) { e.preventDefault(); const d = e.shiftKey ? 10 : 1; if (e.key === "ArrowLeft") l.x -= d; if (e.key === "ArrowRight") l.x += d; if (e.key === "ArrowUp") l.y -= d; if (e.key === "ArrowDown") l.y += d; draw(); }
  };
  addEventListener("keydown", onKey);

  if (thumbMode) { st.bg = [...TEMPLATES[0].bg]; }
  fit(); draw(); drawProps();
  if (thumbMode) applyTemplate(TEMPLATES[0]);
  return { addImage };
}

const mk = (mode) => (body, ctx) => {
  const ed = editor(body, ctx, mode);
  ctx.setDropHandler(async (list) => { for (const f of list.filter((i) => IMG.includes(`.${extOf(i.name)}`))) await ed.addImage(f); });
  (async () => { for (const f of ctx.initialFiles || []) await ed.addImage(f); })();
};
export const imgEditCustom = { "image-editor": mk("image"), "yt-thumbnail": mk("thumb") };
