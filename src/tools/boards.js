// Créateur de diagrammes (organigrammes, schémas d'étapes) et tableau blanc (dessiner, annoter, exporter en PDF).

import { PDFDocument } from "pdf-lib";
import { saveOutput, pickFiles, readBytes, extOf } from "../platform.js";
import { el, esc, toast, modal } from "../ui.js";
import { icon } from "../icons.js";

const PALETTE = ["#2e86de", "#14a89a", "#2E9E77", "#D98E1A", "#D9534F", "#7C5CD6", "#C2508A", "#617089", "#ffffff"];
const canvasBytes = (c, type = "image/png", q) => new Promise((r) => c.toBlob(async (b) => r(new Uint8Array(await b.arrayBuffer())), type, q));
async function savedResult(body, out, again) {
  const path = await saveOutput(out.name, out.bytes);
  const { showResult } = await import("../toolpage.js");
  const back = el(`<div></div>`);
  modal({ title: "Export terminé", icon: "Check", body: back, wide: true, actions: [{ label: "Continuer à modifier" }] });
  showResult(back, [{ ...out, path }], null, {});
  void body; void again;
}
async function pdfFromCanvas(cv) {
  const doc = await PDFDocument.create();
  const png = await doc.embedPng(await canvasBytes(cv));
  const k = Math.min(842 / cv.width, 595 / cv.height, 1);
  const land = cv.width >= cv.height;
  const W = land ? 842 : 595, H = land ? 595 : 842;
  const s = Math.min(W / cv.width, H / cv.height) * 0.94;
  void k;
  const page = doc.addPage([W, H]);
  page.drawImage(png, { x: (W - cv.width * s) / 2, y: (H - cv.height * s) / 2, width: cv.width * s, height: cv.height * s });
  return doc.save();
}

// =====================================================================
// Diagrammes
// =====================================================================
const SHAPES = [["rect", "Rectangle", "Rectangle"], ["round", "Arrondi", "SquareIc"], ["diamond", "Losange (question)", "DiamondIc"], ["ellipse", "Ovale", "CircleShape"]];
let nid = 0;
const id = () => `n${++nid}`;

function diagram(body) {
  const st = { nodes: [], links: [], sel: null, linkFrom: null, color: PALETTE[0] };
  const hist = [];
  const snap = () => { hist.push(JSON.stringify({ nodes: st.nodes, links: st.links })); if (hist.length > 50) hist.shift(); };
  const undo = () => { const h = hist.pop(); if (!h) return; const d = JSON.parse(h); st.nodes = d.nodes; st.links = d.links; st.sel = null; draw(); };
  const ui = el(`<div class="dgm">
    <div class="panel dgm-bar">
      ${SHAPES.map(([k, n, ic]) => `<button class="btn ghost small add" data-k="${k}" title="Ajouter : ${n}">${icon(ic, 15)}</button>`).join("")}
      <span class="sep"></span>
      <button class="btn ghost small link" title="Relier deux cases : clique sur la première puis la seconde">${icon("ArrowRight", 14)}Relier</button>
      <div class="dgm-colors">${PALETTE.slice(0, 8).map((c) => `<button style="background:${c}" data-c="${c}" title="Couleur"></button>`).join("")}</div>
      <span class="sep"></span>
      <button class="btn ghost small tpl-org">${icon("Diagram", 14)}Organigramme</button>
      <button class="btn ghost small tpl-flow">${icon("ListOrdered", 14)}Étapes</button>
      <span class="grow"></span>
      <button class="btn ghost small icon-only undo" title="Annuler (Ctrl+Z)">${icon("Undo2", 14)}</button>
      <button class="btn ghost small icon-only del" title="Supprimer (Suppr)">${icon("Trash2", 14)}</button>
      <button class="btn primary small export">${icon("Download", 14)}Exporter</button>
    </div>
    <div class="panel dgm-stage"><svg class="dgm-svg" xmlns="http://www.w3.org/2000/svg"><defs><marker id="dgm-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="#617089"/></marker></defs><g class="links"></g><g class="nodes"></g></svg></div>
    <p class="muted small-p">Double-clic sur une case pour écrire dedans, ou double-clic dans le vide pour en créer une. Glisse les cases pour les ranger. Clic sur un trait puis Suppr pour l'enlever.</p></div>`);
  body.append(ui);
  const $ = (s) => ui.querySelector(s);
  const svg = $(".dgm-svg"), gN = svg.querySelector(".nodes"), gL = svg.querySelector(".links");
  const W = 1600, H = 1000;
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);

  const add = (kind, x, y, text = "Texte", color = st.color) => { const n = { id: id(), kind, x, y, w: 180, h: kind === "diamond" ? 110 : 70, text, color }; st.nodes.push(n); return n; };
  const node = (k) => st.nodes.find((n) => n.id === k);
  function edge(a, b) {
    // point de sortie au bord de la case, vers l'autre
    const dx = b.x - a.x, dy = b.y - a.y;
    const k = Math.min(Math.abs(a.w / 2 / (dx || 1e-6)), Math.abs(a.h / 2 / (dy || 1e-6)));
    return [a.x + dx * k, a.y + dy * k];
  }
  const shapeSvg = (n) => {
    const { w, h } = n, x = -w / 2, y = -h / 2;
    const fill = n.color, stroke = "rgba(0,0,0,.12)";
    if (n.kind === "rect") return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="4" fill="${fill}" stroke="${stroke}"/>`;
    if (n.kind === "round") return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${h / 2}" fill="${fill}" stroke="${stroke}"/>`;
    if (n.kind === "ellipse") return `<ellipse rx="${w / 2}" ry="${h / 2}" fill="${fill}" stroke="${stroke}"/>`;
    return `<path d="M0 ${y} L${w / 2} 0 L0 ${h / 2} L${x} 0 Z" fill="${fill}" stroke="${stroke}"/>`;
  };
  const light = (c) => { const n = parseInt(c.slice(1), 16); return ((n >> 16) * 299 + ((n >> 8) & 255) * 587 + (n & 255) * 114) / 1000 > 170; };
  function wrapText(t, max) {
    const words = String(t).split(/\s+/); const lines = []; let cur = "";
    for (const w of words) { if ((cur + " " + w).trim().length > max && cur) { lines.push(cur); cur = w; } else cur = (cur + " " + w).trim(); }
    if (cur) lines.push(cur);
    return lines.slice(0, 4);
  }
  function draw() {
    gL.innerHTML = st.links.map((l, i) => {
      const a = node(l.a), b = node(l.b); if (!a || !b) return "";
      const [x1, y1] = edge(a, b), [x2, y2] = edge(b, a);
      return `<line data-i="${i}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${st.sel === `l${i}` ? "#2e86de" : "#617089"}" stroke-width="${st.sel === `l${i}` ? 4 : 2.5}" marker-end="url(#dgm-arrow)"/><line data-i="${i}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="transparent" stroke-width="16"/>`;
    }).join("");
    gN.innerHTML = st.nodes.map((n) => {
      const lines = wrapText(n.text, Math.max(8, Math.round(n.w / 13)));
      const tc = light(n.color) ? "#141a24" : "#ffffff";
      return `<g class="dn ${st.sel === n.id ? "sel" : ""} ${st.linkFrom === n.id ? "from" : ""}" data-id="${n.id}" transform="translate(${n.x} ${n.y})">${shapeSvg(n)}
        <text text-anchor="middle" font-family="Manrope Variable, Segoe UI, sans-serif" font-size="22" font-weight="650" fill="${tc}">${lines.map((l, i) => `<tspan x="0" y="${(i - (lines.length - 1) / 2) * 26 + 8}">${esc(l)}</tspan>`).join("")}</text>
        ${st.sel === n.id ? `<rect class="rs" x="${n.w / 2 - 7}" y="${n.h / 2 - 7}" width="14" height="14" rx="3" fill="#fff" stroke="#2e86de" stroke-width="2"/>` : ""}</g>`;
    }).join("");
  }
  const pt = (e) => { const p = svg.createSVGPoint(); p.x = e.clientX; p.y = e.clientY; return p.matrixTransform(svg.getScreenCTM().inverse()); };
  svg.addEventListener("pointerdown", (e) => {
    const ln = e.target.closest("line");
    if (ln) { st.sel = `l${ln.dataset.i}`; draw(); return; }
    const g = e.target.closest(".dn");
    if (!g) { st.sel = null; st.linkFrom = null; draw(); return; }
    const n = node(g.dataset.id);
    if (st.linking) {
      if (!st.linkFrom) st.linkFrom = n.id;
      else if (st.linkFrom !== n.id) { snap(); st.links.push({ a: st.linkFrom, b: n.id }); st.linkFrom = null; st.linking = false; $(".link").classList.remove("on"); }
      draw(); return;
    }
    st.sel = n.id;
    const resize = e.target.classList.contains("rs");
    const p0 = pt(e), o = { x: n.x, y: n.y, w: n.w, h: n.h };
    let moved = false;
    const mv = (ev) => {
      const p = pt(ev);
      if (!moved) { moved = true; snap(); }
      if (resize) { n.w = Math.max(60, o.w + (p.x - p0.x) * 2); n.h = Math.max(36, o.h + (p.y - p0.y) * 2); }
      else { n.x = Math.round((o.x + p.x - p0.x) / 10) * 10; n.y = Math.round((o.y + p.y - p0.y) / 10) * 10; }
      draw();
    };
    const up = () => { removeEventListener("pointermove", mv); removeEventListener("pointerup", up); };
    addEventListener("pointermove", mv); addEventListener("pointerup", up);
    draw();
  });
  svg.addEventListener("dblclick", (e) => {
    const g = e.target.closest(".dn");
    if (!g) { snap(); const p = pt(e); const n = add("round", Math.round(p.x), Math.round(p.y)); st.sel = n.id; draw(); editText(n); return; }
    editText(node(g.dataset.id));
  });
  function editText(n) {
    const r = svg.getBoundingClientRect(), k = r.width / W;
    const ta = el(`<textarea class="dgm-edit" style="left:${(n.x - n.w / 2) * k}px;top:${(n.y - 20) * k}px;width:${n.w * k}px"></textarea>`);
    ta.value = n.text;
    $(".dgm-stage").append(ta);
    ta.focus(); ta.select();
    const done = () => { if (ta.value !== n.text) { snap(); n.text = ta.value; } ta.remove(); draw(); };
    ta.onblur = done;
    ta.onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); ta.blur(); } if (e.key === "Escape") { ta.value = n.text; ta.blur(); } };
  }
  ui.querySelectorAll(".add").forEach((b) => (b.onclick = () => { snap(); const n = add(b.dataset.k, W / 2 + (st.nodes.length % 5) * 30 - 60, H / 2 + (st.nodes.length % 5) * 24 - 50); st.sel = n.id; draw(); }));
  $(".link").onclick = (e) => { st.linking = !st.linking; st.linkFrom = null; e.currentTarget.classList.toggle("on", st.linking); draw(); };
  ui.querySelectorAll(".dgm-colors button").forEach((b) => (b.onclick = () => { st.color = b.dataset.c; const n = node(st.sel); if (n) { snap(); n.color = st.color; draw(); } }));
  const del = () => {
    if (!st.sel) return; snap();
    if (st.sel.startsWith("l")) st.links.splice(+st.sel.slice(1), 1);
    else { st.nodes = st.nodes.filter((n) => n.id !== st.sel); st.links = st.links.filter((l) => l.a !== st.sel && l.b !== st.sel); }
    st.sel = null; draw();
  };
  $(".del").onclick = del;
  $(".undo").onclick = undo;
  $(".tpl-org").onclick = () => {
    snap(); st.nodes = []; st.links = [];
    const boss = add("round", W / 2, 140, "Direction", PALETTE[0]);
    const mids = ["Équipe A", "Équipe B", "Équipe C"].map((t, i) => add("rect", W / 2 + (i - 1) * 420, 380, t, PALETTE[1]));
    mids.forEach((m) => st.links.push({ a: boss.id, b: m.id }));
    mids.forEach((m, i) => [0, 1].forEach((j) => { const c = add("rect", m.x + (j - 0.5) * 200, 620, `Personne ${i * 2 + j + 1}`, "#e9f2fc"); st.links.push({ a: m.id, b: c.id }); }));
    draw();
  };
  $(".tpl-flow").onclick = () => {
    snap(); st.nodes = []; st.links = [];
    const a = add("ellipse", 220, 500, "Début", PALETTE[2]);
    const b = add("rect", 560, 500, "Étape 1", PALETTE[0]);
    const c = add("diamond", 900, 500, "Ça marche ?", PALETTE[3]);
    const d = add("rect", 1240, 500, "Étape 2", PALETTE[0]);
    const e2 = add("ellipse", 1240, 760, "Fin", PALETTE[4]);
    st.links.push({ a: a.id, b: b.id }, { a: b.id, b: c.id }, { a: c.id, b: d.id }, { a: d.id, b: e2.id }, { a: c.id, b: b.id });
    draw();
  };
  const onKey = (e) => {
    if (!document.body.contains(ui)) { removeEventListener("keydown", onKey); return; }
    if (e.target.closest("input, textarea, select")) return;
    if (e.key === "Delete" || e.key === "Backspace") del();
    if (e.key.toLowerCase() === "z" && e.ctrlKey) { e.preventDefault(); undo(); }
  };
  addEventListener("keydown", onKey);

  $(".export").onclick = async () => {
    if (!st.nodes.length) return toast("Ajoute d'abord des cases.", 3000);
    const fm = await new Promise((res) => modal({ title: "Exporter le diagramme", icon: "Download",
      body: `<div class="field"><label>Format</label><select class="fm"><option value="png">Image PNG</option><option value="pdf">PDF</option><option value="svg">SVG (pour l'agrandir sans flou)</option></select></div>`,
      actions: [{ label: "Annuler", onClick: () => res(null) }, { label: "Exporter", primary: true, onClick: () => res(document.querySelector(".modal .fm").value) }], onClose: () => res(null) }));
    if (!fm) return;
    const was = st.sel; st.sel = null; draw();
    // on recadre sur le contenu
    const pad = 40;
    const x0 = Math.min(...st.nodes.map((n) => n.x - n.w / 2)) - pad, y0 = Math.min(...st.nodes.map((n) => n.y - n.h / 2)) - pad;
    const x1 = Math.max(...st.nodes.map((n) => n.x + n.w / 2)) + pad, y1 = Math.max(...st.nodes.map((n) => n.y + n.h / 2)) + pad;
    const clone = svg.cloneNode(true);
    clone.setAttribute("viewBox", `${x0} ${y0} ${x1 - x0} ${y1 - y0}`);
    clone.setAttribute("width", (x1 - x0) * 2); clone.setAttribute("height", (y1 - y0) * 2);
    clone.insertAdjacentHTML("afterbegin", `<rect x="${x0}" y="${y0}" width="${x1 - x0}" height="${y1 - y0}" fill="#ffffff"/>`);
    const text = new XMLSerializer().serializeToString(clone);
    st.sel = was; draw();
    if (fm === "svg") return savedResult(body, { name: "Diagramme.svg", bytes: new TextEncoder().encode(text) });
    const img = new Image();
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(text);
    await img.decode();
    const cv = document.createElement("canvas"); cv.width = img.width; cv.height = img.height;
    cv.getContext("2d").drawImage(img, 0, 0);
    if (fm === "png") return savedResult(body, { name: "Diagramme.png", bytes: await canvasBytes(cv) });
    savedResult(body, { name: "Diagramme.pdf", bytes: await pdfFromCanvas(cv) });
  };
  $(".tpl-flow").click();
  hist.length = 0;
}

// =====================================================================
// Tableau blanc
// =====================================================================
function whiteboard(body, ctx) {
  const W = 1920, H = 1080;
  const st = { tool: "pen", color: "#141a24", size: 4, bg: "#ffffff", grid: "none" };
  const strokes = [], redo = [];
  let bgImg = null;
  const ui = el(`<div class="wb">
    <div class="panel wb-bar">
      <div class="seg tools">
        <button data-t="pen" title="Stylo">${icon("PencilLine", 16)}</button>
        <button data-t="hl" title="Surligneur">${icon("Highlighter", 16)}</button>
        <button data-t="line" title="Trait">${icon("Line", 16)}</button>
        <button data-t="arrow" title="Flèche">${icon("ArrowRight", 16)}</button>
        <button data-t="rect" title="Rectangle">${icon("SquareIc", 16)}</button>
        <button data-t="ellipse" title="Cercle">${icon("CircleShape", 16)}</button>
        <button data-t="text" title="Texte">${icon("Type", 16)}</button>
        <button data-t="erase" title="Gomme (efface un trait entier)">${icon("Eraser", 16)}</button>
      </div>
      <div class="dgm-colors">${["#141a24", ...PALETTE.slice(0, 8)].map((c) => `<button style="background:${c}" data-c="${c}"></button>`).join("")}</div>
      <label class="wb-size">${icon("Sliders", 14)}<input type="range" min="1" max="40" value="4"/></label>
      <select class="grid" title="Fond"><option value="none">Fond uni</option><option value="dots">Points</option><option value="lines">Lignes</option><option value="squares">Quadrillage</option></select>
      <button class="btn ghost small open">${icon("Image", 14)}Annoter une image ou un PDF</button>
      <span class="grow"></span>
      <button class="btn ghost small icon-only undo" title="Annuler (Ctrl+Z)">${icon("Undo2", 14)}</button>
      <button class="btn ghost small icon-only redo" title="Rétablir (Ctrl+Y)">${icon("Redo", 14)}</button>
      <button class="btn ghost small clear">Tout effacer</button>
      <button class="btn primary small export">${icon("Download", 14)}Exporter</button>
    </div>
    <div class="panel wb-stage"><canvas></canvas></div></div>`);
  body.append(ui);
  const $ = (s) => ui.querySelector(s);
  const cv = $("canvas"), g = cv.getContext("2d");
  cv.width = W; cv.height = H;
  ui.querySelectorAll(".tools button").forEach((b) => (b.onclick = () => { st.tool = b.dataset.t; ui.querySelectorAll(".tools button").forEach((x) => x.classList.toggle("on", x === b)); }));
  ui.querySelector('[data-t="pen"]').classList.add("on");
  ui.querySelectorAll(".dgm-colors button").forEach((b) => (b.onclick = () => { st.color = b.dataset.c; ui.querySelectorAll(".dgm-colors button").forEach((x) => x.classList.toggle("on", x === b)); }));
  $(".wb-size input").oninput = (e) => (st.size = +e.target.value);
  $(".grid").onchange = (e) => { st.grid = e.target.value; draw(); };

  function bgPaint(gg) {
    gg.fillStyle = st.bg; gg.fillRect(0, 0, W, H);
    if (bgImg) { const k = Math.min(W / bgImg.width, H / bgImg.height); gg.drawImage(bgImg, (W - bgImg.width * k) / 2, (H - bgImg.height * k) / 2, bgImg.width * k, bgImg.height * k); }
    gg.fillStyle = gg.strokeStyle = "rgba(97,112,137,.28)"; gg.lineWidth = 1;
    if (st.grid === "dots") for (let x = 30; x < W; x += 40) for (let y = 30; y < H; y += 40) { gg.beginPath(); gg.arc(x, y, 1.6, 0, 7); gg.fill(); }
    if (st.grid === "lines") for (let y = 60; y < H; y += 44) { gg.beginPath(); gg.moveTo(0, y); gg.lineTo(W, y); gg.stroke(); }
    if (st.grid === "squares") { for (let y = 40; y < H; y += 40) { gg.beginPath(); gg.moveTo(0, y); gg.lineTo(W, y); gg.stroke(); } for (let x = 40; x < W; x += 40) { gg.beginPath(); gg.moveTo(x, 0); gg.lineTo(x, H); gg.stroke(); } }
  }
  function paint(gg, s) {
    gg.save();
    gg.strokeStyle = gg.fillStyle = s.color; gg.lineWidth = s.size; gg.lineCap = gg.lineJoin = "round";
    if (s.tool === "hl") { gg.globalAlpha = 0.35; gg.lineWidth = s.size * 4; gg.globalCompositeOperation = "multiply"; }
    const [a, b] = [s.pts[0], s.pts[s.pts.length - 1]];
    if (s.tool === "pen" || s.tool === "hl") {
      gg.beginPath(); gg.moveTo(...s.pts[0]);
      for (let i = 1; i < s.pts.length - 1; i++) { const m = [(s.pts[i][0] + s.pts[i + 1][0]) / 2, (s.pts[i][1] + s.pts[i + 1][1]) / 2]; gg.quadraticCurveTo(...s.pts[i], ...m); }
      gg.lineTo(...b); gg.stroke();
    } else if (s.tool === "line" || s.tool === "arrow") {
      gg.beginPath(); gg.moveTo(...a); gg.lineTo(...b); gg.stroke();
      if (s.tool === "arrow") { const ang = Math.atan2(b[1] - a[1], b[0] - a[0]), L = 14 + s.size * 2.5; gg.beginPath(); gg.moveTo(...b); gg.lineTo(b[0] - L * Math.cos(ang - 0.45), b[1] - L * Math.sin(ang - 0.45)); gg.moveTo(...b); gg.lineTo(b[0] - L * Math.cos(ang + 0.45), b[1] - L * Math.sin(ang + 0.45)); gg.stroke(); }
    } else if (s.tool === "rect") { gg.strokeRect(a[0], a[1], b[0] - a[0], b[1] - a[1]); }
    else if (s.tool === "ellipse") { gg.beginPath(); gg.ellipse((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, Math.abs(b[0] - a[0]) / 2, Math.abs(b[1] - a[1]) / 2, 0, 0, 7); gg.stroke(); }
    else if (s.tool === "text") { gg.font = `600 ${24 + s.size * 4}px "Manrope Variable", sans-serif`; gg.textBaseline = "top"; s.text.split("\n").forEach((l, i) => gg.fillText(l, a[0], a[1] + i * (27 + s.size * 4.6))); }
    gg.restore();
  }
  function draw(live) { bgPaint(g); for (const s of strokes) paint(g, s); if (live) paint(g, live); }
  const pt = (e) => { const r = cv.getBoundingClientRect(); return [((e.clientX - r.left) / r.width) * W, ((e.clientY - r.top) / r.height) * H]; };
  const near = (s, p) => s.pts.some((q, i) => { const r = s.pts[i + 1] || q; const dx = r[0] - q[0], dy = r[1] - q[1], L = dx * dx + dy * dy || 1; const t = Math.max(0, Math.min(1, ((p[0] - q[0]) * dx + (p[1] - q[1]) * dy) / L)); return Math.hypot(p[0] - q[0] - t * dx, p[1] - q[1] - t * dy) < 12 + s.size; });
  cv.addEventListener("pointerdown", (e) => {
    const p = pt(e);
    if (st.tool === "erase") {
      const er = (q) => { const i = strokes.findLastIndex((s) => near(s, q)); if (i >= 0) { redo.length = 0; strokes.splice(i, 1); draw(); } };
      er(p);
      const mv = (ev) => er(pt(ev));
      const up = () => { removeEventListener("pointermove", mv); removeEventListener("pointerup", up); };
      addEventListener("pointermove", mv); addEventListener("pointerup", up);
      return;
    }
    if (st.tool === "text") {
      e.preventDefault();
      const open = ui.querySelector(".wb-text");
      if (open) { open.blur(); return; }
      const r = cv.getBoundingClientRect(), k = r.width / W;
      const ta = el(`<textarea class="wb-text" style="left:${p[0] * k}px;top:${p[1] * k}px;color:${st.color};font-size:${(24 + st.size * 4) * k}px"></textarea>`);
      $(".wb-stage").append(ta);
      ta.focus();
      ta.onkeydown = (ev) => { if (ev.key === "Escape") { ta.value = ""; ta.blur(); } };
      ta.onblur = () => { if (ta.value.trim()) { strokes.push({ tool: "text", color: st.color, size: st.size, pts: [p], text: ta.value }); redo.length = 0; draw(); } ta.remove(); };
      return;
    }
    const s = { tool: st.tool, color: st.color, size: st.size, pts: [p] };
    const mv = (ev) => { const q = pt(ev); if (s.tool === "pen" || s.tool === "hl") s.pts.push(q); else s.pts[1] = q; draw(s); };
    const up = () => { removeEventListener("pointermove", mv); removeEventListener("pointerup", up); if (s.pts.length < 2) s.pts.push([p[0] + 0.1, p[1]]); strokes.push(s); redo.length = 0; draw(); };
    addEventListener("pointermove", mv); addEventListener("pointerup", up);
  });
  $(".undo").onclick = () => { if (strokes.length) { redo.push(strokes.pop()); draw(); } };
  $(".redo").onclick = () => { if (redo.length) { strokes.push(redo.pop()); draw(); } };
  $(".clear").onclick = async () => {
    const { undoToast } = await import("../ui.js");
    const before = strokes.splice(0), img = bgImg; bgImg = null; draw();
    undoToast("Tableau effacé", () => { strokes.push(...before); bgImg = img; draw(); });
  };
  async function openBg(f) {
    if (!f) return;
    const ext = extOf(f.name);
    if (ext === "pdf") {
      const { loadPdfJs, renderPage } = await import("./pdf.js");
      const pdf = await loadPdfJs(f);
      bgImg = await renderPage(pdf, 1, 2);
    } else bgImg = await createImageBitmap(new Blob([await readBytes(f)]));
    draw();
  }
  $(".open").onclick = async () => openBg((await pickFiles({ accept: [".png", ".jpg", ".jpeg", ".webp", ".pdf"], multiple: false }))[0]);
  ctx.setDropHandler((list) => openBg(list[0]));
  const onKey = (e) => {
    if (!document.body.contains(ui)) { removeEventListener("keydown", onKey); return; }
    if (e.target.closest("input, textarea, select")) return;
    if (e.key.toLowerCase() === "z" && e.ctrlKey) { e.preventDefault(); $(".undo").click(); }
    if (e.key.toLowerCase() === "y" && e.ctrlKey) { e.preventDefault(); $(".redo").click(); }
  };
  addEventListener("keydown", onKey);
  $(".export").onclick = async () => {
    const fm = await new Promise((res) => modal({ title: "Exporter le tableau", icon: "Download",
      body: `<div class="field"><label>Format</label><select class="fm"><option value="pdf">PDF</option><option value="png">Image PNG</option></select></div>`,
      actions: [{ label: "Annuler", onClick: () => res(null) }, { label: "Exporter", primary: true, onClick: () => res(document.querySelector(".modal .fm").value) }], onClose: () => res(null) }));
    if (!fm) return;
    draw();
    if (fm === "png") return savedResult(body, { name: "Tableau blanc.png", bytes: await canvasBytes(cv) });
    savedResult(body, { name: "Tableau blanc.pdf", bytes: await pdfFromCanvas(cv) });
  };
  draw();
  if (ctx.initialFiles?.length) openBg(ctx.initialFiles[0]);
}

export const boardsCustom = { diagram: (b) => diagram(b), whiteboard };
