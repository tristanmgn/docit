// Outils avec une interface sur mesure : organiser les pages, signer, QR code.

import Sortable from "sortablejs";
import QRCode from "qrcode";
import { settings } from "../settings.js";
import { isApp, pickFiles, saveOutput, revealFile, stripExt, extOf } from "../platform.js";
import { el, esc, field, progressBox, toast, dropzone } from "../ui.js";
import { icon } from "../icons.js";
import { setMenu } from "../contextmenu.js";
import { loadPdfJs, renderPage, applyPagePlan, stampImage } from "./pdf.js";

// =====================================================================
// Organiser les pages d'un PDF
// =====================================================================
function pdfOrganize(body, ctx) {
  let item = null;
  let plan = [];

  const drawEmpty = () => {
    body.innerHTML = "";
    const dz = dropzone("Choisis un PDF", "Tu pourras ensuite déplacer, pivoter ou supprimer les pages.", "Choisir un PDF", "LayoutGrid");
    dz.onclick = async () => open((await pickFiles({ accept: [".pdf"], multiple: false }))[0]);
    body.append(dz);
  };

  const open = async (it) => {
    if (!it || extOf(it.name) !== "pdf") return;
    item = it;
    body.innerHTML = "";
    const p = progressBox();
    body.append(p.node);
    p.set(null, "Chargement des pages");
    let pdf;
    try { pdf = await loadPdfJs(item); } catch { body.innerHTML = ""; body.append(el(`<div class="error">Impossible de lire ce PDF.</div>`)); return; }
    plan = [];
    const thumbs = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      p.set((n / pdf.numPages) * 100, `Page ${n} / ${pdf.numPages}`);
      thumbs.push(await renderPage(pdf, n, 0.3));
      plan.push({ index: n - 1, rotation: 0 });
    }
    body.innerHTML = "";
    const bar = el(`<div class="panel toolbar" style="padding:12px 16px">
      <b style="flex:1">${esc(item.name)} · <span class="count"></span></b>
      <button class="btn ghost small rot-all">${icon("RotateCw", 14)}Tout pivoter</button>
      <button class="btn ghost small change">Changer de fichier</button>
      <button class="btn primary save">${icon("Download", 15)}Enregistrer</button></div>`);
    const grid = el(`<div class="pages"></div>`);
    const count = () => (bar.querySelector(".count").textContent = `${grid.children.length} pages · glisse-les pour changer l'ordre`);
    plan.forEach((pl, i) => {
      const t = el(`<div class="thumb" data-i="${i}" style="--i:${i}"><div class="tools">
        <button title="Pivoter">${icon("RotateCw", 14)}</button><button title="Supprimer">${icon("Trash2", 14)}</button></div><div class="num">Page ${i + 1}</div></div>`);
      t.prepend(thumbs[i]);
      const [rot, del] = t.querySelectorAll("button");
      rot.onclick = () => { pl.rotation = (pl.rotation + 90) % 360; thumbs[i].style.transform = `rotate(${pl.rotation}deg)`; };
      del.onclick = () => { t.remove(); count(); };
      setMenu(t, () => [
        { label: "Pivoter à droite", icon: "RotateCw", action: () => rot.click() },
        { label: "Supprimer la page", icon: "Trash2", danger: true, action: () => del.click() },
      ]);
      grid.append(t);
    });
    Sortable.create(grid, { animation: 150, forceFallback: true, fallbackTolerance: 4 });
    count();
    bar.querySelector(".rot-all").onclick = () => grid.querySelectorAll(".thumb").forEach((t) => t.querySelector("button").click());
    bar.querySelector(".change").onclick = drawEmpty;
    bar.querySelector(".save").onclick = async (e) => {
      const finalPlan = [...grid.children].map((t) => plan[+t.dataset.i]);
      if (!finalPlan.length) { toast("Il faut garder au moins une page."); return; }
      e.target.disabled = true;
      try {
        const path = await saveOutput(`${stripExt(item.name)} (organisé).pdf`, await applyPagePlan(item, finalPlan));
        doneToast(path);
      } catch (err) { toast(String(err.message || err)); }
      e.target.disabled = false;
    };
    body.append(bar, grid);
  };

  ctx.setDropHandler((items) => open(items[0]));
  if (ctx.initialFiles?.length) open(ctx.initialFiles[0]); else drawEmpty();
}

function doneToast(path) {
  toast(`Enregistré : ${path.split(/[\\/]/).pop()}`, 3500, "Check");
  if (isApp) {
    if (settings.get("openAfter")) revealFile(path);
  }
}

// =====================================================================
// Signer un PDF
// =====================================================================
function pdfSign(body, ctx) {
  let item = null;

  const drawEmpty = () => {
    body.innerHTML = "";
    const dz = dropzone("Choisis le PDF à signer", "Tu dessineras ta signature puis tu la placeras où tu veux.", "Choisir un PDF", "PenLine");
    dz.onclick = async () => open((await pickFiles({ accept: [".pdf"], multiple: false }))[0]);
    body.append(dz);
  };

  const open = async (it) => {
    if (!it || extOf(it.name) !== "pdf") return;
    item = it;
    const pdf = await loadPdfJs(item);
    body.innerHTML = "";
    const layout = el(`<div class="tool-layout">
      <div class="panel"><div style="display:flex;gap:0.5rem;align-items:center;margin-bottom:0.8rem">
        <button class="btn ghost small icon-only prev">${icon("ChevronLeft", 16)}</button><span class="pg" style="font-size:var(--fs-sm)"></span><button class="btn ghost small icon-only next">${icon("ChevronRight", 16)}</button>
        <span style="color:var(--muted);font-size:0.85rem;margin-left:0.5rem">Fais glisser la signature pour la placer.</span></div>
        <div class="stage-wrap"><div class="stage sign-stage"></div></div></div>
      <div class="panel"><h3>1. Dessine ta signature</h3>
        <canvas class="sign-pad"></canvas>
        <div class="files-actions"><button class="btn ghost small clear">Effacer</button><button class="btn ghost small img">Utiliser une image</button></div>
        <h3 style="margin-top:1.2rem">2. Options</h3><div class="opts"></div>
        <button class="btn primary big save">Signer le PDF</button></div></div>`);
    body.append(layout);

    // Zone de dessin
    const pad = layout.querySelector(".sign-pad");
    let stampUrl = null;
    const setupPad = () => {
      pad.width = pad.clientWidth * 2; pad.height = pad.clientHeight * 2;
      const c = pad.getContext("2d");
      c.lineWidth = 5; c.lineCap = "round"; c.lineJoin = "round"; c.strokeStyle = opts.color;
    };
    const opts = { color: "#1a237e", size: 25, all: false };
    let drawing = false, dirty = false;
    const pos = (e) => { const r = pad.getBoundingClientRect(); return [(e.clientX - r.left) * 2, (e.clientY - r.top) * 2]; };
    pad.onpointerdown = (e) => { drawing = true; const c = pad.getContext("2d"); c.strokeStyle = opts.color; c.beginPath(); c.moveTo(...pos(e)); pad.setPointerCapture(e.pointerId); };
    pad.onpointermove = (e) => { if (!drawing) return; const c = pad.getContext("2d"); c.lineTo(...pos(e)); c.stroke(); dirty = true; };
    pad.onpointerup = () => { drawing = false; if (dirty) updateStamp(trimCanvas(pad).toDataURL("image/png")); };
    layout.querySelector(".clear").onclick = () => { pad.getContext("2d").clearRect(0, 0, pad.width, pad.height); dirty = false; updateStamp(null); };
    layout.querySelector(".img").onclick = async () => {
      const [f] = await pickFiles({ accept: [".png", ".jpg", ".jpeg"], multiple: false });
      if (!f) return;
      const { readBytes } = await import("../platform.js");
      const bmp = await createImageBitmap(new Blob([await readBytes(f)]));
      const c = document.createElement("canvas"); c.width = bmp.width; c.height = bmp.height;
      c.getContext("2d").drawImage(bmp, 0, 0);
      updateStamp(c.toDataURL("image/png"));
    };

    const o = layout.querySelector(".opts");
    o.append(field({ id: "color", label: "Couleur de l'encre", type: "color" }, opts.color, (v) => (opts.color = v)));
    o.append(field({ id: "size", label: "Taille de la signature", type: "range", min: 8, max: 60, unit: "%" }, opts.size, (v) => { opts.size = v; placeStamp(); }));
    o.append(field({ id: "all", label: "Signer toutes les pages", type: "checkbox" }, opts.all, (v) => (opts.all = v)));

    // Aperçu de la page
    const stage = layout.querySelector(".sign-stage");
    let pageN = 1;
    const stamp = el(`<img class="stamp" style="display:none" />`);
    let sx = 0.6, sy = 0.8; // position relative (coin haut-gauche)
    const placeStamp = () => {
      stamp.style.width = `${opts.size}%`;
      stamp.style.left = `${sx * 100}%`;
      stamp.style.top = `${sy * 100}%`;
    };
    const updateStamp = (url) => { stampUrl = url; stamp.src = url || ""; stamp.style.display = url ? "" : "none"; placeStamp(); };
    const showPage = async () => {
      const c = await renderPage(pdf, pageN, 1.3);
      c.classList.add("page");
      stage.innerHTML = "";
      stage.append(c, stamp);
      layout.querySelector(".pg").textContent = `Page ${pageN} / ${pdf.numPages}`;
    };
    layout.querySelector(".prev").onclick = () => { if (pageN > 1) { pageN--; showPage(); } };
    layout.querySelector(".next").onclick = () => { if (pageN < pdf.numPages) { pageN++; showPage(); } };
    stamp.onpointerdown = (e) => {
      e.preventDefault();
      const r = stage.getBoundingClientRect();
      const ox = e.clientX - stamp.getBoundingClientRect().left, oy = e.clientY - stamp.getBoundingClientRect().top;
      const move = (ev) => {
        sx = Math.min(0.98, Math.max(0, (ev.clientX - r.left - ox) / r.width));
        sy = Math.min(0.98, Math.max(0, (ev.clientY - r.top - oy) / r.height));
        placeStamp();
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", () => window.removeEventListener("pointermove", move), { once: true });
    };
    await showPage();
    setupPad();
    sy = 0.8;
    placeStamp();

    layout.querySelector(".save").onclick = async (e) => {
      if (!stampUrl) { toast("Dessine d'abord ta signature."); return; }
      e.target.disabled = true;
      try {
        const png = new Uint8Array(await (await fetch(stampUrl)).arrayBuffer());
        const bytes = await stampImage(item, png, { pageIndex: opts.all ? "all" : pageN - 1, xRatio: sx, yRatio: sy, widthRatio: opts.size / 100 });
        doneToast(await saveOutput(`${stripExt(item.name)} (signé).pdf`, bytes));
      } catch (err) { toast(String(err.message || err)); }
      e.target.disabled = false;
    };
  };

  ctx.setDropHandler((items) => open(items[0]));
  if (ctx.initialFiles?.length) open(ctx.initialFiles[0]); else drawEmpty();
}

/** Recadre un canvas autour du dessin. */
function trimCanvas(c) {
  const ctx = c.getContext("2d");
  const { data, width, height } = ctx.getImageData(0, 0, c.width, c.height);
  let x0 = width, y0 = height, x1 = 0, y1 = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (data[(y * width + x) * 4 + 3] > 0) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  }
  if (x1 <= x0) return c;
  const out = document.createElement("canvas");
  out.width = x1 - x0 + 10; out.height = y1 - y0 + 10;
  out.getContext("2d").drawImage(c, x0 - 5, y0 - 5, out.width, out.height, 0, 0, out.width, out.height);
  return out;
}

// =====================================================================
// Créer un QR code
// =====================================================================
function qrMake(body) {
  const s = { kind: "url", text: "https://", ssid: "", pass: "", sec: "WPA", color: "#17293b", size: 512 };
  const layout = el(`<div class="tool-layout"><div class="panel"><div class="qr-out"><canvas></canvas></div></div><div class="panel right"></div></div>`);
  const canvas = layout.querySelector("canvas");
  const right = layout.querySelector(".right");
  const content = () => s.kind === "wifi" ? `WIFI:T:${s.sec};S:${s.ssid};P:${s.pass};;` : s.text;
  const draw = async () => {
    try { await QRCode.toCanvas(canvas, content() || " ", { width: 320, margin: 2, color: { dark: s.color, light: "#ffffff" } }); } catch {}
  };
  const form = () => {
    right.innerHTML = "<h3>Contenu</h3>";
    right.append(field({ id: "kind", label: "Type", type: "select", choices: [["url", "Lien / site web"], ["text", "Texte libre"], ["wifi", "Réseau Wi-Fi"]] }, s.kind, (v) => { s.kind = v; if (v === "text" && s.text === "https://") s.text = ""; form(); draw(); }));
    if (s.kind === "wifi") {
      right.append(field({ id: "ssid", label: "Nom du Wi-Fi", type: "text" }, s.ssid, (v) => { s.ssid = v; draw(); }));
      right.append(field({ id: "pass", label: "Mot de passe", type: "text" }, s.pass, (v) => { s.pass = v; draw(); }));
    } else {
      right.append(field({ id: "text", label: s.kind === "url" ? "Adresse" : "Texte", type: "text" }, s.text, (v) => { s.text = v; draw(); }));
    }
    right.append(field({ id: "color", label: "Couleur", type: "color" }, s.color, (v) => { s.color = v; draw(); }));
    right.append(field({ id: "size", label: "Taille de l'image", type: "select", choices: [["256", "Petite (256 px)"], ["512", "Moyenne (512 px)"], ["1024", "Grande (1024 px)"]] }, s.size, (v) => (s.size = +v)));
    const btns = el(`<div class="files-actions"><button class="btn primary png">Enregistrer en PNG</button><button class="btn ghost svg">SVG</button></div>`);
    btns.querySelector(".png").onclick = async () => {
      const c = document.createElement("canvas");
      await QRCode.toCanvas(c, content(), { width: s.size, margin: 2, color: { dark: s.color, light: "#ffffff" } });
      const blob = await new Promise((r) => c.toBlob(r, "image/png"));
      doneToast(await saveOutput("qrcode.png", new Uint8Array(await blob.arrayBuffer())));
    };
    btns.querySelector(".svg").onclick = async () => {
      const svg = await QRCode.toString(content(), { type: "svg", margin: 2, color: { dark: s.color, light: "#ffffff" } });
      doneToast(await saveOutput("qrcode.svg", new TextEncoder().encode(svg)));
    };
    right.append(btns);
  };
  form();
  draw();
  body.append(layout);
}

export const customTools = {
  "pdf-organize": pdfOrganize,
  "pdf-sign": pdfSign,
  "qr-make": qrMake,
};
