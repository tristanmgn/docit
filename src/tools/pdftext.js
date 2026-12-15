// Modifier le texte d'un PDF comme dans Word : on clique sur un texte de la page, on le réécrit,
// et DocIt remplace l'ancien texte par le nouveau au même endroit (même taille, style proche).
// On peut aussi ajouter de nouveaux blocs de texte.

import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { readBytes, saveOutput, stripExt, pickFiles, extOf } from "../platform.js";
import { el, esc, toast, dropzone, progressBox, friendlyError } from "../ui.js";
import { icon } from "../icons.js";
import { loadPdfJsBytes } from "./pdf.js";

const SCALE = 1.5;
const winAnsi = (s) => s.replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, "-").replace(/…/g, "...").replace(/[^\x20-\x7E\xA0-\xFF\n€œŒ]/g, "?");
const hex = (c) => { const n = parseInt(c.slice(1), 16); return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255); };

function pdfText(body, ctx) {
  let item = null, bytes = null, pdf = null;
  const edits = new Map(); // clé page:index -> { page, x, y, w, h, size, text, bold, serif, bg, color }
  const added = [];        // nouveaux textes { page, x, y, size, text, color }
  let addMode = false;

  const start = () => {
    body.innerHTML = "";
    const dz = dropzone("Choisis un PDF à modifier", "Clique ensuite sur n'importe quel texte de la page pour le réécrire, comme dans Word.", "Choisir un PDF", "TextEdit");
    dz.onclick = async () => open((await pickFiles({ accept: [".pdf"], multiple: false }))[0]);
    body.append(dz);
  };
  ctx.setDropHandler((list) => { const f = list.find((i) => extOf(i.name) === "pdf"); if (f) open(f); });

  async function open(f) {
    if (!f) return;
    item = f; edits.clear(); added.length = 0;
    body.innerHTML = "";
    const ui = el(`<div class="ptx">
      <div class="panel ptx-bar">
        <span class="ptx-name">${icon("FilePdf", 16)}<b>${esc(f.name)}</b></span>
        <button class="btn ghost small add">${icon("Plus", 14)}Ajouter un texte</button>
        <span class="muted ptx-count"></span>
        <span class="grow"></span>
        <button class="btn ghost small other">Autre PDF</button>
        <button class="btn primary small save">${icon("Download", 14)}Enregistrer le PDF</button>
      </div>
      <p class="muted ptx-help">Clique sur un texte pour le modifier. Les textes changés sont surlignés. Échap annule la modification en cours.</p>
      <div class="ptx-pages"></div></div>`);
    body.append(ui);
    const pages = ui.querySelector(".ptx-pages");
    ui.querySelector(".other").onclick = start;
    ui.querySelector(".add").onclick = (e) => { addMode = !addMode; e.currentTarget.classList.toggle("on", addMode); ui.classList.toggle("adding", addMode); };
    const count = () => { const n = [...edits.values()].filter((x) => x.changed).length + added.filter((a) => a.text.trim()).length; ui.querySelector(".ptx-count").textContent = n ? `${n} modification${n > 1 ? "s" : ""}` : ""; };
    try {
      bytes = await readBytes(f);
      pdf = await loadPdfJsBytes(bytes.slice());
    } catch (e) { pages.append(el(`<div class="error">${esc(friendlyError(e))}</div>`)); return; }
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const vp = page.getViewport({ scale: SCALE });
      const wrap = el(`<div class="ptx-page" style="width:${vp.width}px;height:${vp.height}px"><canvas></canvas><div class="ptx-layer"></div><span class="ptx-num">${n}</span></div>`);
      pages.append(wrap);
      const cv = wrap.querySelector("canvas");
      cv.width = vp.width; cv.height = vp.height;
      const g = cv.getContext("2d", { willReadFrequently: true });
      g.fillStyle = "#fff"; g.fillRect(0, 0, cv.width, cv.height);
      await page.render({ canvasContext: g, viewport: vp }).promise;
      const tc = await page.getTextContent();
      const layer = wrap.querySelector(".ptx-layer");
      const ph = page.getViewport({ scale: 1 }).height;
      tc.items.forEach((it, i) => {
        if (!it.str?.trim()) return;
        const [a, b, , , e, fy] = it.transform;
        const size = Math.hypot(a, b) || 10;
        const x = e, yBase = fy; // en points PDF (origine en bas)
        const w = it.width || size * it.str.length * 0.5;
        const style = tc.styles[it.fontName] || {};
        const fam = `${style.fontFamily || ""} ${it.fontName}`.toLowerCase();
        const bold = /bold|black|heavy|semibold/.test(fam);
        const serif = /serif|times|georgia|garamond/.test(fam) && !/sans/.test(fam);
        const left = x * SCALE, top = (ph - yBase - size * 0.85) * SCALE;
        const span = el(`<span class="ptx-t" contenteditable="false" spellcheck="false" style="left:${left}px;top:${top}px;font-size:${size * SCALE}px;min-width:${w * SCALE}px;height:${size * 1.15 * SCALE}px;font-weight:${bold ? 700 : 400};font-family:${serif ? "Georgia, 'Times New Roman', serif" : "Arial, Helvetica, sans-serif"}"></span>`);
        span.textContent = it.str;
        // couleur du fond sous le texte (pour bien recouvrir l'ancien)
        const px = g.getImageData(Math.max(0, left - 2), Math.max(0, top - 1), 1, 1).data;
        const bg = [px[0], px[1], px[2]];
        const key = `${n}:${i}`;
        span.onclick = (ev) => {
          if (addMode) return;
          ev.stopPropagation();
          if (span.isContentEditable) return;
          span.contentEditable = "true";
          span.classList.add("editing");
          span.dataset.orig = span.textContent;
          span.focus();
          document.getSelection()?.selectAllChildren(span);
        };
        span.onkeydown = (ev) => {
          if (ev.key === "Escape") { span.textContent = edits.get(key)?.text ?? it.str; span.blur(); }
          if (ev.key === "Enter") { ev.preventDefault(); span.blur(); }
        };
        span.onblur = () => {
          span.contentEditable = "false";
          span.classList.remove("editing");
          const text = span.textContent;
          const changed = text !== it.str;
          edits.set(key, { page: n, x, y: yBase, w, size, text, bold, serif, bg, changed, orig: it.str });
          span.classList.toggle("changed", changed);
          count();
        };
        layer.append(span);
      });
      // ajouter un nouveau texte en cliquant sur la page
      layer.addEventListener("click", (ev) => {
        if (!addMode || ev.target.closest(".ptx-t, .ptx-new")) return;
        const r = layer.getBoundingClientRect();
        const lx = ev.clientX - r.left, ly = ev.clientY - r.top;
        const a = { page: n, x: lx / SCALE, y: ph - ly / SCALE - 9, size: 12, text: "", color: "#111111" };
        added.push(a);
        const box = el(`<span class="ptx-new" contenteditable="true" spellcheck="false" style="left:${lx}px;top:${ly - 12 * SCALE * 0.85}px;font-size:${12 * SCALE}px"></span>`);
        box.oninput = () => { a.text = box.innerText; count(); };
        layer.append(box);
        box.focus();
        addMode = false; ui.classList.remove("adding"); ui.querySelector(".add").classList.remove("on");
      });
    }

    ui.querySelector(".save").onclick = async () => {
      document.activeElement?.blur?.();
      const changes = [...edits.values()].filter((x) => x.changed);
      const news = added.filter((a) => a.text.trim());
      if (!changes.length && !news.length) return toast("Aucune modification pour l'instant. Clique sur un texte pour le changer.", 3500);
      const p = progressBox();
      ui.querySelector(".ptx-bar").after(p.node);
      try {
        p.set(10, "Préparation");
        const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
        const F = {
          sans: await doc.embedFont(StandardFonts.Helvetica), sansB: await doc.embedFont(StandardFonts.HelveticaBold),
          serif: await doc.embedFont(StandardFonts.TimesRoman), serifB: await doc.embedFont(StandardFonts.TimesRomanBold),
        };
        const pg = doc.getPages();
        changes.forEach((c, i) => {
          p.set(10 + (i / changes.length) * 80, "Remplacement des textes");
          const page = pg[c.page - 1];
          const font = c.serif ? (c.bold ? F.serifB : F.serif) : (c.bold ? F.sansB : F.sans);
          const text = winAnsi(c.text);
          const newW = text ? font.widthOfTextAtSize(text, c.size) : 0;
          // on recouvre l'ancien texte avec la couleur du fond, puis on écrit le nouveau
          page.drawRectangle({ x: c.x - 1, y: c.y - c.size * 0.25, width: Math.max(c.w, newW) + 2, height: c.size * 1.18, color: rgb(c.bg[0] / 255, c.bg[1] / 255, c.bg[2] / 255) });
          if (text) page.drawText(text, { x: c.x, y: c.y, size: c.size, font, color: rgb(0.07, 0.08, 0.1) });
        });
        for (const a of news) {
          const page = pg[a.page - 1];
          const lines = winAnsi(a.text).split("\n");
          lines.forEach((l, k) => page.drawText(l, { x: a.x, y: a.y - k * a.size * 1.25, size: a.size, font: F.sans, color: hex(a.color) }));
        }
        p.set(95, "Enregistrement");
        const out = await doc.save();
        const name = `${stripExt(item.name)} (modifié).pdf`;
        const path = await saveOutput(name, out);
        const { showResult } = await import("../toolpage.js");
        showResult(body, [{ name, path, bytes: out }], () => open(item), { inputs: [item] });
      } catch (e) { p.node.remove(); toast(friendlyError(e), 7000, "TriangleAlert"); }
    };
  }
  if (ctx.initialFiles?.length) open(ctx.initialFiles[0]); else start();
}

export const pdfTextCustom = { "pdf-text-edit": pdfText };
