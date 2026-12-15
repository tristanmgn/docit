// Outils avec éditeur visuel : modifier/annoter un PDF, caviarder, recadrer une image,
// renommer des fichiers en lot, récupérer des fichiers supprimés.

import { PDFDocument, rgb, StandardFonts } from "pdf-lib";
import Sortable from "sortablejs";
import { isApp, invoke, pickFiles, pickFolder, readBytes, saveOutput, stripExt, extOf, baseName, joinPath } from "../platform.js";
import { el, esc, toast, dropzone, field, banner, progressBox } from "../ui.js";
import { icon } from "../icons.js";
import { loadPdfJs, renderPage } from "./pdf.js";
import { showResult } from "../toolpage.js";
import { setMenu } from "../contextmenu.js";

const hexRgb = (c) => { const n = parseInt(c.slice(1), 16); return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255); };
// Les polices standard des PDF ne connaissent pas certains caractères (émojis…) : on les remplace.
const winAnsi = (s) => s.replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, "-").replace(/…/g, "...").replace(/[^\x20-\x7E\xA0-\xFF\n€]/g, "?");

function waitFile(body, ctx, title, sub, accept, onFile, ic = "Upload") {
  body.innerHTML = "";
  const dz = dropzone(title, sub, "Choisir un fichier", ic);
  dz.onclick = async () => { const [f] = await pickFiles({ accept, multiple: false }); if (f) onFile(f); };
  body.append(dz);
  ctx.setDropHandler((items) => { const f = items.find((i) => accept.includes(`.${extOf(i.name)}`)); if (f) onFile(f); });
}

// =====================================================================
// Éditeur PDF (modifier / annoter, caviarder)
// =====================================================================
function pdfEditor(body, ctx, mode) {
  const redact = mode === "redact";
  const open = async (item) => {
    body.innerHTML = "";
    const p = progressBox(); body.append(p.node); p.set(null, "Ouverture du PDF");
    let pdf, formFields = [];
    try {
      pdf = await loadPdfJs(item);
      if (!redact) {
        const doc = await PDFDocument.load(await readBytes(item), { ignoreEncryption: true });
        formFields = doc.getForm().getFields().map((f) => {
          const type = f.constructor.name;
          const o = { name: f.getName(), type };
          try {
            if (type === "PDFTextField") o.value = f.getText() || "";
            else if (type === "PDFCheckBox") o.value = f.isChecked();
            else if (type === "PDFDropdown" || type === "PDFOptionList") { o.options = f.getOptions(); o.value = f.getSelected()[0] || ""; }
            else if (type === "PDFRadioGroup") { o.options = f.getOptions(); o.value = f.getSelected() || ""; }
          } catch {}
          return o;
        }).filter((f) => ["PDFTextField", "PDFCheckBox", "PDFDropdown", "PDFOptionList", "PDFRadioGroup"].includes(f.type));
      }
    } catch { body.innerHTML = ""; body.append(el(`<div class="error">Impossible d'ouvrir ce PDF.</div>`)); return; }
    body.innerHTML = "";

    const annos = {}; // page → liste
    let pageN = 1, tool = redact ? "redact" : "select", color = redact ? "#000000" : "#16191d", size = 14;
    const TOOLS = redact
      ? [["redact", "SquareDashed", "Zone à masquer"]]
      : [["select", "MousePointer2", "Déplacer"], ["text", "Type", "Texte"], ["highlight", "Highlighter", "Surligner"], ["rect", "RectangleHorizontal", "Cacher (rectangle)"], ["draw", "Pencil", "Dessin libre"]];

    const wrap = el(`<div>
      <div class="panel" style="padding:12px 14px">
        <div class="toolbar">
          <button class="btn ghost small icon-only prev" title="Page précédente">${icon("ChevronLeft", 16)}</button>
          <span class="pg" style="font-size:var(--fs-sm);min-width:90px;text-align:center"></span>
          <button class="btn ghost small icon-only next" title="Page suivante">${icon("ChevronRight", 16)}</button>
          <span class="sep"></span><div class="seg tools"></div>
          ${redact ? "" : `<span class="sep"></span><input type="color" class="color" value="${color}" title="Couleur" style="width:34px;height:30px;border:1px solid var(--border-strong);border-radius:8px;padding:2px;background:var(--surface)">
          <select class="size input" style="width:auto;padding:6px 8px" title="Taille du texte">${[10, 12, 14, 18, 24, 32, 48].map((s) => `<option ${s === size ? "selected" : ""}>${s}</option>`).join("")}</select>`}
          <span class="grow"></span>
          <button class="btn ghost small change">Changer de fichier</button>
          <button class="btn primary save">${icon("Download", 15)}${redact ? "Caviarder et enregistrer" : "Enregistrer"}</button>
        </div>
      </div>
      <div class="${formFields.length ? "tool-layout" : ""}" style="margin-top:16px">
        <div class="stage-wrap"><div class="stage"><canvas class="page"></canvas><div class="layer"></div><svg class="layer draw-svg" style="pointer-events:none;overflow:visible"></svg></div></div>
        ${formFields.length ? `<div class="panel form"><h3>Formulaire</h3></div>` : ""}
      </div>
    </div>`);
    body.append(wrap);
    if (redact) wrap.querySelector(".panel").after(el(`<div class="hint" style="margin-top:12px">${icon("Info", 16)}<span>Trace des zones sur tout ce qui doit disparaître. À l'enregistrement, les pages concernées sont transformées en images : le texte caché est réellement supprimé, pas seulement recouvert.</span></div>`));

    const stage = wrap.querySelector(".stage");
    const canvas = wrap.querySelector("canvas.page");
    const layer = wrap.querySelector(".layer");
    const svg = wrap.querySelector(".draw-svg");
    let pageW = 1;

    const segTools = wrap.querySelector(".tools");
    const drawTools = () => {
      segTools.innerHTML = "";
      for (const [id, ic, label] of TOOLS) {
        const b = el(`<button class="${tool === id ? "on" : ""}" title="${esc(label)}" style="display:flex;gap:6px;align-items:center">${icon(ic, 15)}<span>${esc(label)}</span></button>`);
        b.onclick = () => { tool = id; drawTools(); layer.classList.toggle("drawing", tool !== "select"); };
        segTools.append(b);
      }
      layer.classList.toggle("drawing", tool !== "select");
    };
    drawTools();
    wrap.querySelector(".color")?.addEventListener("input", (e) => (color = e.target.value));
    wrap.querySelector(".size")?.addEventListener("change", (e) => (size = +e.target.value));

    const list = () => (annos[pageN] ??= []);
    const px = () => canvas.clientWidth / pageW; // pixels écran par point PDF

    function drawAnnos() {
      let toFocus = null;
      layer.innerHTML = "";
      svg.innerHTML = "";
      svg.setAttribute("viewBox", `0 0 ${canvas.clientWidth} ${canvas.clientHeight}`);
      svg.setAttribute("width", canvas.clientWidth); svg.setAttribute("height", canvas.clientHeight);
      for (const a of list()) {
        if (a.type === "draw") {
          const d = a.points.map((p, i) => `${i ? "L" : "M"}${p[0] * canvas.clientWidth} ${p[1] * canvas.clientHeight}`).join(" ");
          svg.insertAdjacentHTML("beforeend", `<path d="${d}" stroke="${a.color}" stroke-width="${a.width * px()}" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`);
          const minX = Math.min(...a.points.map((p) => p[0])), minY = Math.min(...a.points.map((p) => p[1]));
          const maxX = Math.max(...a.points.map((p) => p[0])), maxY = Math.max(...a.points.map((p) => p[1]));
          const box = el(`<div class="anno rect" style="left:${minX * 100}%;top:${minY * 100}%;width:${(maxX - minX) * 100}%;height:${(maxY - minY) * 100}%"><button class="del">${icon("X", 12)}</button></div>`);
          box.querySelector(".del").onclick = () => { list().splice(list().indexOf(a), 1); drawAnnos(); };
          movable(box, a);
          layer.append(box);
          continue;
        }
        const d = el(`<div class="anno ${a.type === "text" ? "text" : "rect"}"><button class="del" title="Supprimer">${icon("X", 12)}</button></div>`);
        d.style.left = `${a.x * 100}%`; d.style.top = `${a.y * 100}%`;
        if (a.type === "text") {
          const span = el(`<span contenteditable="true" spellcheck="false" style="outline:none;display:inline-block;min-width:8px"></span>`);
          span.textContent = a.text;
          d.style.fontSize = `${a.size * px()}px`; d.style.color = a.color;
          span.oninput = () => (a.text = span.innerText);
          span.onblur = () => { if (!a.text.trim()) { list().splice(list().indexOf(a), 1); drawAnnos(); } };
          d.prepend(span);
          if (a.focus) { delete a.focus; toFocus = span; }
        } else {
          d.style.width = `${a.w * 100}%`; d.style.height = `${a.h * 100}%`;
          d.style.background = a.type === "highlight" ? "rgba(255, 221, 0, 0.4)" : a.color;
          if (a.type === "highlight") d.style.mixBlendMode = "multiply";
        }
        d.querySelector(".del").onclick = (e) => { e.stopPropagation(); list().splice(list().indexOf(a), 1); drawAnnos(); };
        setMenu(d, () => [{ label: "Supprimer", icon: "Trash2", danger: true, action: () => { list().splice(list().indexOf(a), 1); drawAnnos(); } }]);
        movable(d, a);
        layer.append(d);
      }
      toFocus?.focus();
    }

    function movable(node, a) {
      node.addEventListener("pointerdown", (e) => {
        if (e.target.closest(".del") || (e.target.isContentEditable && document.activeElement === e.target)) return;
        e.stopPropagation();
        const r = stage.getBoundingClientRect();
        const sx = e.clientX, sy = e.clientY;
        const ox = a.x ?? 0, oy = a.y ?? 0, pts = a.points?.map((p) => [...p]);
        let moved = false;
        const move = (ev) => {
          const dx = (ev.clientX - sx) / r.width, dy = (ev.clientY - sy) / r.height;
          if (Math.abs(dx) + Math.abs(dy) > 0.003) moved = true;
          if (!moved) return;
          if (pts) a.points = pts.map((p) => [p[0] + dx, p[1] + dy]);
          else { a.x = ox + dx; a.y = oy + dy; }
          drawAnnos();
        };
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", () => {
          window.removeEventListener("pointermove", move);
          if (!moved && a.type === "text") node.querySelector("[contenteditable]")?.focus();
        }, { once: true });
      });
    }

    // Création des annotations
    layer.addEventListener("pointerdown", (e) => {
      if (e.target !== layer || tool === "select") return;
      const r = stage.getBoundingClientRect();
      const pos = (ev) => [Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)), Math.max(0, Math.min(1, (ev.clientY - r.top) / r.height))];
      const [x0, y0] = pos(e);
      if (tool === "text") {
        e.preventDefault(); // garde le curseur dans la nouvelle zone de texte
        list().push({ type: "text", x: x0, y: y0, text: "", size, color, focus: true });
        drawAnnos();
        return;
      }
      if (tool === "draw") {
        const a = { type: "draw", points: [[x0, y0]], color, width: Math.max(1.5, size / 6) };
        list().push(a);
        const move = (ev) => { a.points.push(pos(ev)); drawAnnos(); };
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", () => { window.removeEventListener("pointermove", move); if (a.points.length < 2) list().pop(); drawAnnos(); }, { once: true });
        return;
      }
      const a = { type: tool, x: x0, y: y0, w: 0, h: 0, color: tool === "rect" ? "#ffffff" : tool === "redact" ? "#000000" : color };
      if (tool === "rect") a.color = "#ffffff";
      list().push(a);
      const move = (ev) => {
        const [x1, y1] = pos(ev);
        a.x = Math.min(x0, x1); a.y = Math.min(y0, y1); a.w = Math.abs(x1 - x0); a.h = Math.abs(y1 - y0);
        drawAnnos();
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", () => { window.removeEventListener("pointermove", move); if (a.w < 0.005 || a.h < 0.005) list().pop(); drawAnnos(); }, { once: true });
    });

    async function showPage() {
      const c = await renderPage(pdf, pageN, 1.6);
      const vp = (await pdf.getPage(pageN)).getViewport({ scale: 1 });
      pageW = vp.width;
      canvas.width = c.width; canvas.height = c.height;
      canvas.getContext("2d").drawImage(c, 0, 0);
      wrap.querySelector(".pg").textContent = `Page ${pageN} / ${pdf.numPages}`;
      requestAnimationFrame(drawAnnos);
    }
    wrap.querySelector(".prev").onclick = () => { if (pageN > 1) { pageN--; showPage(); } };
    wrap.querySelector(".next").onclick = () => { if (pageN < pdf.numPages) { pageN++; showPage(); } };
    wrap.querySelector(".change").onclick = () => waitFile(body, ctx, "Choisis un PDF", "", [".pdf"], open, "FileText");
    let lastW = 0;
    new ResizeObserver(() => {
      if (canvas.clientWidth === lastW || layer.contains(document.activeElement)) return;
      lastW = canvas.clientWidth;
      drawAnnos();
    }).observe(canvas);
    await showPage();

    // Formulaire
    const formPanel = wrap.querySelector(".form");
    for (const f of formFields) {
      if (f.type === "PDFCheckBox") formPanel.append(field({ id: f.name, label: f.name, type: "checkbox" }, f.value, (v) => (f.value = v)));
      else if (f.options) formPanel.append(field({ id: f.name, label: f.name, type: "select", choices: [["", "(vide)"], ...f.options.map((o) => [o, o])] }, f.value, (v) => (f.value = v)));
      else formPanel.append(field({ id: f.name, label: f.name, type: "text" }, f.value, (v) => (f.value = v)));
    }

    wrap.querySelector(".save").onclick = async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      try {
        const src = await readBytes(item);
        let bytes;
        if (redact) {
          const pages = Object.keys(annos).filter((k) => annos[k].length).map(Number);
          if (!pages.length) throw new Error("Trace au moins une zone à masquer.");
          const orig = await PDFDocument.load(src, { ignoreEncryption: true });
          const out = await PDFDocument.create();
          for (let n = 1; n <= pdf.numPages; n++) {
            if (!annos[n]?.length) { const [cp] = await out.copyPages(orig, [n - 1]); out.addPage(cp); continue; }
            const vp = (await pdf.getPage(n)).getViewport({ scale: 1 });
            const c = await renderPage(pdf, n, 2.5);
            const g = c.getContext("2d");
            g.fillStyle = "#000";
            for (const a of annos[n]) g.fillRect(a.x * c.width, a.y * c.height, a.w * c.width, a.h * c.height);
            const blob = await new Promise((r) => c.toBlob(r, "image/png"));
            const img = await out.embedPng(new Uint8Array(await blob.arrayBuffer()));
            out.addPage([vp.width, vp.height]).drawImage(img, { x: 0, y: 0, width: vp.width, height: vp.height });
          }
          bytes = await out.save();
        } else {
          const doc = await PDFDocument.load(src, { ignoreEncryption: true });
          const font = await doc.embedFont(StandardFonts.Helvetica);
          const pages = doc.getPages();
          for (const [n, list] of Object.entries(annos)) {
            const page = pages[n - 1];
            const { width: W, height: H } = page.getSize();
            for (const a of list) {
              if (a.type === "text" && a.text.trim()) {
                winAnsi(a.text).split("\n").forEach((line, i) =>
                  page.drawText(line, { x: a.x * W, y: H - a.y * H - a.size * (0.85 + i * 1.15), size: a.size, font, color: hexRgb(a.color) }));
              } else if (a.type === "highlight") {
                page.drawRectangle({ x: a.x * W, y: H - (a.y + a.h) * H, width: a.w * W, height: a.h * H, color: rgb(1, 0.87, 0), opacity: 0.4 });
              } else if (a.type === "rect") {
                page.drawRectangle({ x: a.x * W, y: H - (a.y + a.h) * H, width: a.w * W, height: a.h * H, color: hexRgb(a.color) });
              } else if (a.type === "draw") {
                const d = a.points.map((p, i) => `${i ? "L" : "M"}${(p[0] * W).toFixed(2)} ${(p[1] * H).toFixed(2)}`).join(" ");
                page.drawSvgPath(d, { x: 0, y: H, borderColor: hexRgb(a.color), borderWidth: a.width });
              }
            }
          }
          if (formFields.length) {
            const form = doc.getForm();
            for (const f of formFields) {
              try {
                if (f.type === "PDFTextField") form.getTextField(f.name).setText(f.value || "");
                else if (f.type === "PDFCheckBox") f.value ? form.getCheckBox(f.name).check() : form.getCheckBox(f.name).uncheck();
                else if (f.type === "PDFDropdown" && f.value) form.getDropdown(f.name).select(f.value);
                else if (f.type === "PDFOptionList" && f.value) form.getOptionList(f.name).select(f.value);
                else if (f.type === "PDFRadioGroup" && f.value) form.getRadioGroup(f.name).select(f.value);
              } catch {}
            }
          }
          bytes = await doc.save();
        }
        const path = await saveOutput(`${stripExt(item.name)} (${redact ? "caviardé" : "modifié"}).pdf`, bytes);
        showResult(body, [{ name: baseName(path), path, bytes }], () => waitFile(body, ctx, "Choisis un PDF", "", [".pdf"], open, "FileText"));
      } catch (err) { toast(String(err.message || err), 4000, "TriangleAlert"); }
      btn.disabled = false;
    };
  };

  if (ctx.initialFiles?.[0]) open(ctx.initialFiles[0]);
  else waitFile(body, ctx, redact ? "Choisis le PDF à caviarder" : "Choisis le PDF à modifier",
    redact ? "Tu pourras masquer définitivement des passages." : "Ajoute du texte, surligne, cache, dessine ou remplis un formulaire.", [".pdf"], open, "FileText");
}

// =====================================================================
// Recadrer une image
// =====================================================================
function imgCrop(body, ctx) {
  const ACCEPT = [".jpg", ".jpeg", ".png", ".webp", ".bmp"];
  const open = async (item) => {
    body.innerHTML = "";
    let bmp = await createImageBitmap(new Blob([await readBytes(item)]));
    let ratio = 0, box = { x: 0.1, y: 0.1, w: 0.8, h: 0.8 }, format = "same";
    const wrap = el(`<div class="tool-layout">
      <div class="panel"><div class="stage-wrap"><div class="stage"><canvas class="page"></canvas><div class="crop-box"></div></div></div></div>
      <div class="panel right"><h3>Recadrage</h3>
        <div class="opt-label">Proportions</div><div class="seg ratios" style="margin-bottom:16px"></div>
        <div class="opt-label">Rotation</div>
        <div class="row" style="margin-bottom:16px"><button class="btn ghost small rl">${icon("RotateCcw", 14)}Gauche</button><button class="btn ghost small rr">${icon("RotateCw", 14)}Droite</button></div>
        <div class="fmt"></div><p class="dims muted" style="font-size:var(--fs-xs)"></p>
        <button class="btn primary big save">Recadrer</button></div></div>`);
    body.append(wrap);
    const canvas = wrap.querySelector("canvas");
    const cb = wrap.querySelector(".crop-box");
    ["nw", "ne", "sw", "se"].forEach((h) => cb.insertAdjacentHTML("beforeend", `<div class="h" data-h="${h}" style="${h[0] === "n" ? "top:-7px" : "bottom:-7px"};${h[1] === "w" ? "left:-7px" : "right:-7px"};cursor:${h}-resize"></div>`));
    const draw = () => {
      canvas.width = bmp.width; canvas.height = bmp.height;
      canvas.getContext("2d").drawImage(bmp, 0, 0);
      place();
    };
    const place = () => {
      Object.assign(cb.style, { left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.w * 100}%`, height: `${box.h * 100}%` });
      wrap.querySelector(".dims").textContent = `${Math.round(box.w * bmp.width)} × ${Math.round(box.h * bmp.height)} pixels`;
    };
    const applyRatio = () => {
      if (!ratio) return place();
      const imgR = bmp.width / bmp.height;
      let w = box.w, h = (w * imgR) / ratio;
      if (h > 1) { h = 1; w = (h * ratio) / imgR; }
      box = { x: Math.min(box.x, 1 - w), y: Math.min(box.y, 1 - h), w, h };
      place();
    };
    const ratios = wrap.querySelector(".ratios");
    const drawRatios = () => {
      ratios.innerHTML = "";
      for (const [v, l] of [[0, "Libre"], [1, "1:1"], [4 / 3, "4:3"], [16 / 9, "16:9"], [3 / 2, "3:2"], [9 / 16, "9:16"]]) {
        const b = el(`<button class="${ratio === v ? "on" : ""}">${l}</button>`);
        b.onclick = () => { ratio = v; drawRatios(); applyRatio(); };
        ratios.append(b);
      }
    };
    drawRatios();
    wrap.querySelector(".fmt").append(field({ id: "fmt", label: "Format", type: "select", choices: [["same", "Garder le format"], ["png", "PNG"], ["jpg", "JPG"], ["webp", "WEBP"]] }, format, (v) => (format = v)));
    const rotate = async (dir) => {
      const c = document.createElement("canvas");
      c.width = bmp.height; c.height = bmp.width;
      const g = c.getContext("2d");
      g.translate(c.width / 2, c.height / 2); g.rotate((dir * Math.PI) / 2); g.drawImage(bmp, -bmp.width / 2, -bmp.height / 2);
      bmp = await createImageBitmap(c);
      box = { x: 0.1, y: 0.1, w: 0.8, h: 0.8 };
      draw(); applyRatio();
    };
    wrap.querySelector(".rl").onclick = () => rotate(-1);
    wrap.querySelector(".rr").onclick = () => rotate(1);
    cb.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      const r = canvas.getBoundingClientRect();
      const h = e.target.dataset.h;
      const sx = e.clientX, sy = e.clientY, b0 = { ...box };
      const imgR = bmp.width / bmp.height;
      const move = (ev) => {
        const dx = (ev.clientX - sx) / r.width, dy = (ev.clientY - sy) / r.height;
        if (!h) { box.x = Math.min(1 - b0.w, Math.max(0, b0.x + dx)); box.y = Math.min(1 - b0.h, Math.max(0, b0.y + dy)); }
        else {
          let { x, y, w, hh } = { x: b0.x, y: b0.y, w: b0.w, hh: b0.h };
          if (h.includes("e")) w = b0.w + dx;
          if (h.includes("w")) { w = b0.w - dx; x = b0.x + dx; }
          if (h.includes("s")) hh = b0.h + dy;
          if (h.includes("n")) { hh = b0.h - dy; y = b0.y + dy; }
          if (ratio) { const nh = (w * imgR) / ratio; if (h.includes("n")) y += hh - nh; hh = nh; }
          if (w > 0.02 && hh > 0.02 && x >= 0 && y >= 0 && x + w <= 1.0001 && y + hh <= 1.0001) box = { x, y, w, h: hh };
        }
        place();
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", () => window.removeEventListener("pointermove", move), { once: true });
    });
    wrap.querySelector(".save").onclick = async () => {
      const c = document.createElement("canvas");
      c.width = Math.round(box.w * bmp.width); c.height = Math.round(box.h * bmp.height);
      let fmt = format === "same" ? extOf(item.name).replace("jpeg", "jpg") : format;
      if (!["png", "jpg", "webp"].includes(fmt)) fmt = "png";
      const g = c.getContext("2d");
      if (fmt === "jpg") { g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); }
      g.drawImage(bmp, box.x * bmp.width, box.y * bmp.height, c.width, c.height, 0, 0, c.width, c.height);
      const blob = await new Promise((r) => c.toBlob(r, { jpg: "image/jpeg", png: "image/png", webp: "image/webp" }[fmt], 0.93));
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const path = await saveOutput(`${stripExt(item.name)} (recadrée).${fmt}`, bytes);
      showResult(body, [{ name: baseName(path), path, bytes }], () => imgCrop(body, ctx));
    };
    draw();
  };
  ctx.initialFiles?.[0] ? open(ctx.initialFiles[0]) : waitFile(body, ctx, "Choisis une image", "JPG, PNG, WEBP", ACCEPT, open, "Crop");
}

// =====================================================================
// Renommer en lot
// =====================================================================
function batchRename(body, ctx) {
  let files = [];
  const o = { find: "", replace: "", prefix: "", suffix: "", number: false, base: "Fichier", start: 1, digits: 2, case: "keep" };
  if (!isApp) body.append(banner("Ici tu peux voir l'aperçu ; le renommage réel fonctionne dans l'application installée."));
  const layout = el(`<div class="tool-layout"><div class="panel left"></div><div class="panel right"><h3>Règles</h3></div></div>`);
  body.append(layout);
  const left = layout.querySelector(".left"), right = layout.querySelector(".right");

  const newName = (f, i) => {
    let stem = stripExt(f.name);
    const ext = f.name.includes(".") ? "." + f.name.split(".").pop() : "";
    if (o.number) stem = `${o.base}${o.base ? " " : ""}${String(+o.start + i).padStart(+o.digits, "0")}`;
    if (o.find) stem = stem.split(o.find).join(o.replace);
    stem = o.prefix + stem + o.suffix;
    if (o.case === "lower") stem = stem.toLowerCase();
    else if (o.case === "upper") stem = stem.toUpperCase();
    else if (o.case === "title") stem = stem.toLowerCase().replace(/(^|[\s_-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase());
    return stem.replace(/[\\/:*?"<>|]/g, "-") + ext;
  };

  const add = (items) => { files.push(...items.filter((i) => !files.some((f) => (f.path || f.name) === (i.path || i.name)))); draw(); };
  ctx.setDropHandler(add);

  function draw() {
    left.innerHTML = "";
    if (!files.length) {
      const dz = dropzone("Choisis les fichiers à renommer", "ou dépose-les ici, n'importe quel type", "Choisir des fichiers", "TextCursorInput");
      dz.onclick = async () => add(await pickFiles({ multiple: true }));
      left.append(dz);
      return;
    }
    const head = el(`<div class="toolbar" style="margin-bottom:10px"><h3 class="grow" style="margin:0">${files.length} fichier(s) · aperçu</h3>
      <button class="btn ghost small sort">Trier par nom</button><button class="btn ghost small addm">${icon("Plus", 14)}Ajouter</button><button class="btn ghost small clr">Tout retirer</button></div>`);
    head.querySelector(".sort").onclick = () => { files.sort((a, b) => a.name.localeCompare(b.name, "fr", { numeric: true })); draw(); };
    head.querySelector(".addm").onclick = async () => add(await pickFiles({ multiple: true }));
    head.querySelector(".clr").onclick = () => { files = []; draw(); };
    left.append(head);
    const table = el(`<table class="table"><thead><tr><th></th><th>Nom actuel</th><th>Nouveau nom</th></tr></thead><tbody></tbody></table>`);
    const tb = table.querySelector("tbody");
    files.forEach((f, i) => {
      const n = newName(f, i);
      const tr = el(`<tr data-i="${i}"><td style="width:24px;cursor:grab" class="muted">${icon("GripVertical", 14)}</td><td title="${esc(f.name)}">${esc(f.name)}</td><td class="${n !== f.name ? "new" : ""}" title="${esc(n)}">${esc(n)}</td></tr>`);
      setMenu(tr, () => [{ label: "Retirer de la liste", icon: "X", action: () => { files.splice(i, 1); draw(); } }]);
      tb.append(tr);
    });
    Sortable.create(tb, { animation: 150, forceFallback: true, fallbackTolerance: 4, onEnd: () => { files = [...tb.children].map((r) => files[+r.dataset.i]); draw(); } });
    left.append(table);
  }

  const rules = [
    { id: "number", label: "Numéroter les fichiers (remplace le nom)", type: "checkbox" },
    { id: "base", label: "Nom de base", type: "text", showIf: () => o.number },
    { id: "start", label: "Commencer à", type: "number", min: 0, showIf: () => o.number },
    { id: "digits", label: "Nombre de chiffres", type: "select", choices: [["1", "1, 2, 3"], ["2", "01, 02, 03"], ["3", "001, 002"]], showIf: () => o.number },
    { id: "find", label: "Texte à remplacer", type: "text", placeholder: "texte à chercher" },
    { id: "replace", label: "Remplacer par", type: "text", placeholder: "nouveau texte (vide = supprimer)" },
    { id: "prefix", label: "Ajouter au début", type: "text" },
    { id: "suffix", label: "Ajouter à la fin", type: "text" },
    { id: "case", label: "Majuscules / minuscules", type: "select", choices: [["keep", "Ne pas changer"], ["lower", "tout en minuscules"], ["upper", "TOUT EN MAJUSCULES"], ["title", "Première Lettre En Majuscule"]] },
  ];
  function drawRules() {
    right.innerHTML = "<h3>Règles</h3>";
    for (const r of rules) if (!r.showIf || r.showIf()) right.append(field(r, o[r.id], (v) => { o[r.id] = v; if (r.id === "number") drawRules(); draw(); }));
    const go = el(`<button class="btn primary big">Renommer</button>`);
    go.onclick = async () => {
      if (!files.length) return toast("Ajoute d'abord des fichiers.");
      if (!isApp) return toast("Le renommage fonctionne dans l'application installée.");
      const pairs = files.map((f, i) => [f.path, joinPath(f.path.replace(/[\\/][^\\/]+$/, ""), newName(f, i))]);
      const names = pairs.map((p) => p[1].toLowerCase());
      if (new Set(names).size !== names.length) return toast("Deux fichiers auraient le même nom : ajoute la numérotation.", 4500, "TriangleAlert");
      go.disabled = true;
      try {
        const n = await invoke("rename_files", { pairs });
        files = files.map((f, i) => ({ ...f, path: pairs[i][1], name: baseName(pairs[i][1]) }));
        toast(`${n} fichier(s) renommé(s).`, 3500, "Check");
        draw();
      } catch (e) { toast(String(e), 5000, "TriangleAlert"); }
      go.disabled = false;
    };
    right.append(go);
  }
  drawRules();
  draw();
  if (ctx.initialFiles?.length) add(ctx.initialFiles);
}

// =====================================================================
// Récupérer des fichiers supprimés (avec l'outil gratuit de Microsoft)
// =====================================================================
function recoverFiles(body) {
  if (!isApp) { body.append(banner("Cet outil fonctionne uniquement dans l'application DocIt installée, sous Windows.")); return; }
  const TYPES = [
    ["docs", "Documents (Word, Excel, PowerPoint, PDF, texte)", ["*.docx", "*.doc", "*.xlsx", "*.xls", "*.pptx", "*.pdf", "*.txt", "*.odt"]],
    ["photos", "Photos et images", ["*.jpg", "*.jpeg", "*.png", "*.heic", "*.gif", "*.webp", "*.bmp"]],
    ["videos", "Vidéos", ["*.mp4", "*.mov", "*.avi", "*.mkv"]],
    ["audio", "Musique et sons", ["*.mp3", "*.wav", "*.m4a", "*.flac"]],
    ["zip", "Archives", ["*.zip", "*.rar", "*.7z"]],
  ];
  const s = { drive: "", dest: "", mode: "regular", types: { docs: true, photos: true }, name: "" };
  const wrap = el(`<div class="tool-layout"><div class="panel left"></div><div class="panel right"></div></div>`);
  body.append(wrap);
  const left = wrap.querySelector(".left"), right = wrap.querySelector(".right");
  left.innerHTML = `<h3>Comment ça marche</h3>
    <div class="hint">${icon("Info", 16)}<span>DocIt utilise <b>Windows File Recovery</b>, l'outil gratuit et officiel de Microsoft. Il fouille le disque pour retrouver les fichiers effacés (même vidés de la corbeille), tant qu'ils n'ont pas été écrasés.</span></div>
    <ol style="font-size:var(--fs-sm);line-height:1.7;padding-left:18px;margin:0">
      <li>Choisis le disque où se trouvaient les fichiers.</li>
      <li>Choisis un dossier de récupération <b>sur un autre disque</b> (une clé USB par exemple), pour ne pas écraser ce que tu cherches.</li>
      <li>Windows va demander l'autorisation, puis une fenêtre noire s'ouvre : tape <b>Y</b> puis <b>Entrée</b> pour lancer la recherche.</li>
    </ol>
    <p class="muted" style="font-size:var(--fs-xs)">Conseil : moins tu utilises l'ordinateur après la suppression, plus tu as de chances de tout retrouver.</p>`;
  (async () => {
    const winfr = await invoke("find_program", { name: "winfr" });
    if (!winfr) {
      right.innerHTML = `<h3>Installer l'outil de Microsoft</h3><p class="muted" style="font-size:var(--fs-sm)">Windows File Recovery n'est pas encore installé. Il est gratuit et s'installe depuis le Microsoft Store (2 minutes).</p>`;
      const b = el(`<button class="btn primary big">${icon("ExternalLink", 16)}Ouvrir le Microsoft Store</button>`);
      b.onclick = () => invoke("run_program", { name: "powershell", args: ["-NoProfile", "-Command", "Start-Process 'ms-windows-store://pdp/?productid=9N26S50LN705'"] });
      const again = el(`<button class="btn ghost" style="width:100%;margin-top:8px">J'ai installé l'outil</button>`);
      again.onclick = () => { body.innerHTML = ""; recoverFiles(body); };
      right.append(b, again);
      return;
    }
    const drives = await invoke("list_drives");
    s.drive = drives.find((d) => d.startsWith("C")) || drives[0];
    const draw = () => {
      right.innerHTML = "<h3>Recherche</h3>";
      right.append(field({ id: "drive", label: "Disque à fouiller", type: "select", choices: drives.map((d) => [d, d]) }, s.drive, (v) => { s.drive = v; draw(); }));
      const destRow = el(`<div class="field"><label>Dossier de récupération</label><div class="row"><input class="input" readonly style="flex:1" value="${esc(s.dest)}" placeholder="Choisis un dossier sur un autre disque"/><button class="btn ghost small">Choisir</button></div></div>`);
      destRow.querySelector("button").onclick = async () => { const d = await pickFolder(); if (d) { s.dest = d; draw(); } };
      right.append(destRow);
      if (s.dest && s.dest[0].toUpperCase() === s.drive[0].toUpperCase()) right.append(el(`<div class="error" style="margin:0 0 14px">Le dossier de récupération doit être sur un autre disque que ${esc(s.drive)}.</div>`));
      right.append(field({ id: "mode", label: "Type de recherche", type: "select", choices: [["regular", "Rapide (suppression récente)"], ["extensive", "Approfondie (formatage, suppression ancienne)"]] }, s.mode, (v) => (s.mode = v)));
      right.append(el(`<div class="opt-label">Types de fichiers</div>`));
      for (const [id, label] of TYPES) right.append(field({ id: `t-${id}`, label, type: "checkbox" }, !!s.types[id], (v) => (s.types[id] = v)));
      right.append(field({ id: "name", label: "Ou un nom précis (facultatif)", type: "text", placeholder: "Ex. : rapport" }, s.name, (v) => (s.name = v)));
      const go = el(`<button class="btn primary big">${icon("Search", 16)}Lancer la recherche</button>`);
      go.onclick = async () => {
        if (!s.dest) return toast("Choisis un dossier de récupération.");
        if (s.dest[0].toUpperCase() === s.drive[0].toUpperCase()) return toast("Le dossier doit être sur un autre disque.", 4000, "TriangleAlert");
        const filters = s.name.trim() ? [`*${s.name.trim()}*`] : TYPES.filter(([id]) => s.types[id]).flatMap((t) => t[2]);
        if (!filters.length) return toast("Choisis au moins un type de fichier.");
        const args = [s.drive.slice(0, 2), s.dest, `/${s.mode}`, ...filters.flatMap((f) => ["/n", f])];
        const q = (x) => `'${x.replace(/['‘’‚‛]/g, "$&$&")}'`;
        const script = `Start-Process -FilePath ${q(winfr)} -ArgumentList ${args.map((a) => q(a.includes(" ") ? `"${a}"` : a)).join(",")} -Verb RunAs`;
        try {
          const r = await invoke("run_program", { name: "powershell", args: ["-NoProfile", "-Command", script] });
          if (r.code !== 0) throw new Error(/annul|cancel/i.test(r.stderr) ? "Autorisation refusée." : r.stderr);
          toast("Recherche lancée dans une nouvelle fenêtre : tape Y puis Entrée.", 7000, "Info");
        } catch (e) { toast(String(e.message || e), 5000, "TriangleAlert"); }
      };
      right.append(go);
    };
    draw();
  })();
}

export const editorTools = {
  "pdf-edit": (body, ctx) => pdfEditor(body, ctx, "edit"),
  "pdf-redact": (body, ctx) => pdfEditor(body, ctx, "redact"),
  "img-crop": imgCrop,
  "batch-rename": batchRename,
  "recover-files": recoverFiles,
};
