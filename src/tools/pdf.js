// Outils PDF. Tout se fait sur l'ordinateur : aucun fichier n'est envoyé sur Internet.

import { PDFDocument, degrees, rgb, StandardFonts } from "pdf-lib";
import * as pdfjs from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { readBytes, stripExt } from "../platform.js";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

/** "1-3, 5, 8-" → [0,1,2,4,7,8,…] (index à partir de 0) */
export function parseRanges(text, total) {
  const out = new Set();
  const s = (text || "").replace(/\s/g, "");
  if (!s) return [];
  for (const part of s.split(/[,;]/)) {
    if (!part) continue;
    const m = part.match(/^(\d*)-(\d*)$/);
    if (m) {
      const a = m[1] ? parseInt(m[1]) : 1;
      const b = m[2] ? parseInt(m[2]) : total;
      for (let i = Math.max(1, a); i <= Math.min(total, b); i++) out.add(i - 1);
    } else if (/^\d+$/.test(part)) {
      const n = parseInt(part);
      if (n >= 1 && n <= total) out.add(n - 1);
    } else {
      throw new Error(`« ${part} » n'est pas compris. Exemple valide : 1-3, 5, 8-10`);
    }
  }
  return [...out].sort((x, y) => x - y);
}

async function load(item) {
  const bytes = await readBytes(item);
  try {
    return await PDFDocument.load(bytes, { ignoreEncryption: true });
  } catch (e) {
    throw new Error(`« ${item.name} » n'est pas un PDF valide ou est abîmé.`);
  }
}

async function copyPages(src, indexes) {
  const doc = await PDFDocument.create();
  const pages = await doc.copyPages(src, indexes);
  pages.forEach((p) => doc.addPage(p));
  return doc;
}

const save = (doc) => doc.save({ useObjectStreams: true });

export async function loadPdfJs(item) {
  const bytes = await readBytes(item);
  return pdfjs.getDocument({ data: bytes, isEvalSupported: false }).promise;
}

export const loadPdfJsBytes = (bytes) => pdfjs.getDocument({ data: bytes, isEvalSupported: false }).promise;

/** Dessine une page dans un canvas. */
export async function renderPage(pdf, n, scale) {
  const page = await pdf.getPage(n);
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport }).promise;
  return canvas;
}

const canvasBytes = (canvas, type, quality) =>
  new Promise((res) => canvas.toBlob(async (b) => res(new Uint8Array(await b.arrayBuffer())), type, quality));

const rangesOpt = (label, def = "") => ({ id: "ranges", label, type: "text", placeholder: "Ex. : 1-3, 5, 8-10", default: def });

export const pdfTools = {
  "pdf-merge": {
    accept: [".pdf"], multiple: true, minFiles: 2, sortable: true, action: "Fusionner",
    hint: "Fais glisser les fichiers dans la liste pour changer l'ordre.",
    options: [{ id: "name", label: "Nom du fichier", type: "text", default: "fusion" }],
    async run({ files, opts, progress }) {
      const out = await PDFDocument.create();
      for (let i = 0; i < files.length; i++) {
        progress((i / files.length) * 100, `Ajout de ${files[i].name}`);
        const src = await load(files[i]);
        const pages = await out.copyPages(src, src.getPageIndices());
        pages.forEach((p) => out.addPage(p));
      }
      return [{ name: `${opts.name || "fusion"}.pdf`, bytes: await save(out) }];
    },
  },

  "pdf-split": {
    accept: [".pdf"], multiple: false, action: "Diviser",
    options: [
      { id: "mode", label: "Comment diviser ?", type: "select", default: "each", choices: [
        ["each", "Une page par fichier"],
        ["every", "Tous les N pages"],
        ["ranges", "Selon des plages (ex. 1-3, 4-10)"],
      ] },
      { id: "n", label: "Nombre de pages par fichier", type: "number", default: 2, min: 1, showIf: (o) => o.mode === "every" },
      { id: "ranges", label: "Plages (une par fichier)", type: "text", placeholder: "Ex. : 1-3, 4-10, 11-", default: "", showIf: (o) => o.mode === "ranges" },
    ],
    async run({ files, opts, progress }) {
      const src = await load(files[0]);
      const total = src.getPageCount();
      const base = stripExt(files[0].name);
      let groups = [];
      if (opts.mode === "each") groups = [...Array(total).keys()].map((i) => [i]);
      else if (opts.mode === "every") {
        const n = Math.max(1, parseInt(opts.n) || 1);
        for (let i = 0; i < total; i += n) groups.push([...Array(Math.min(n, total - i)).keys()].map((k) => i + k));
      } else {
        groups = opts.ranges.split(/[,;]/).map((r) => parseRanges(r, total)).filter((g) => g.length);
        if (!groups.length) throw new Error("Indique au moins une plage de pages.");
      }
      const outputs = [];
      for (let g = 0; g < groups.length; g++) {
        progress((g / groups.length) * 100, `Fichier ${g + 1} / ${groups.length}`);
        const doc = await copyPages(src, groups[g]);
        const label = groups[g].length === 1 ? `page ${groups[g][0] + 1}` : `pages ${groups[g][0] + 1}-${groups[g].at(-1) + 1}`;
        outputs.push({ name: `${base} - ${label}.pdf`, bytes: await save(doc), subdir: base });
      }
      return outputs;
    },
  },

  "pdf-remove": {
    accept: [".pdf"], multiple: false, action: "Supprimer les pages",
    options: [rangesOpt("Pages à supprimer")],
    async run({ files, opts }) {
      const src = await load(files[0]);
      const total = src.getPageCount();
      const remove = new Set(parseRanges(opts.ranges, total));
      if (!remove.size) throw new Error("Indique les pages à supprimer.");
      const keep = src.getPageIndices().filter((i) => !remove.has(i));
      if (!keep.length) throw new Error("Tu ne peux pas supprimer toutes les pages.");
      const doc = await copyPages(src, keep);
      return [{ name: `${stripExt(files[0].name)} (pages supprimées).pdf`, bytes: await save(doc) }];
    },
  },

  "pdf-extract": {
    accept: [".pdf"], multiple: false, action: "Extraire",
    options: [rangesOpt("Pages à garder")],
    async run({ files, opts }) {
      const src = await load(files[0]);
      const keep = parseRanges(opts.ranges, src.getPageCount());
      if (!keep.length) throw new Error("Indique les pages à extraire.");
      const doc = await copyPages(src, keep);
      return [{ name: `${stripExt(files[0].name)} (extrait).pdf`, bytes: await save(doc) }];
    },
  },

  "pdf-rotate": {
    preview: true,
    accept: [".pdf"], multiple: true, action: "Pivoter",
    options: [
      { id: "angle", label: "Rotation", type: "select", default: "90", choices: [["90", "¼ de tour à droite (90°)"], ["180", "Demi-tour (180°)"], ["270", "¼ de tour à gauche (270°)"]] },
      rangesOpt("Pages à pivoter (vide = toutes)"),
    ],
    async run({ files, opts }) {
      const outputs = [];
      for (const f of files) {
        const doc = await load(f);
        const pages = doc.getPages();
        const sel = opts.ranges ? parseRanges(opts.ranges, pages.length) : pages.map((_, i) => i);
        sel.forEach((i) => pages[i].setRotation(degrees((pages[i].getRotation().angle + parseInt(opts.angle)) % 360)));
        outputs.push({ name: `${stripExt(f.name)} (pivoté).pdf`, bytes: await save(doc) });
      }
      return outputs;
    },
  },

  "pdf-compress": {
    accept: [".pdf"], multiple: true, action: "Compresser", preview: "size",
    options: [
      { id: "level", label: "Niveau de compression", type: "select", default: "normal", choices: [
        ["light", "Légère : images un peu allégées, qualité quasi identique"],
        ["normal", "Recommandée : images allégées, texte intact"],
        ["strong", "Forte : fichier très léger, images moins nettes"],
        ["extreme", "Maximale : pages transformées en images (texte non sélectionnable)"],
      ] },
    ],
    hint: "Les trois premiers niveaux gardent le texte sélectionnable : seules les images sont allégées. DocIt garde toujours le résultat le plus léger.",
    async run({ files, opts, progress }) {
      const { shrinkImages } = await import("./pdfshrink.js");
      const LEVELS = { light: { maxSide: 2400, quality: 0.82 }, normal: { maxSide: 1700, quality: 0.68 }, strong: { maxSide: 1150, quality: 0.5 } };
      const outputs = [];
      for (const f of files) {
        const original = await readBytes(f);
        const candidates = [];
        progress(null, `${f.name} : analyse`);
        try {
          const doc = await PDFDocument.load(original, { ignoreEncryption: true, updateMetadata: false });
          if (opts.level !== "extreme") await shrinkImages(doc, LEVELS[opts.level] || LEVELS.normal, (r) => progress(r * 90, `${f.name} : images`));
          candidates.push(await save(doc));
        } catch (e) { console.warn("compression images", e); }
        if (opts.level === "extreme" || opts.level === "strong") {
          const [scale, quality] = opts.level === "extreme" ? [1.15, 0.5] : [1.5, 0.6];
          // Pour « Forte », la version en images n'est gardée que si elle est nettement plus légère.
          const pdf = await pdfjs.getDocument({ data: original.slice(), isEvalSupported: false }).promise;
          const doc = await PDFDocument.create();
          for (let n = 1; n <= pdf.numPages; n++) {
            progress(((n - 1) / pdf.numPages) * 100, `${f.name} : page ${n} / ${pdf.numPages}`);
            const page = await pdf.getPage(n);
            const vp = page.getViewport({ scale: 1 });
            const canvas = await renderPage(pdf, n, scale);
            const img = await doc.embedJpg(await canvasBytes(canvas, "image/jpeg", quality));
            const p = doc.addPage([vp.width, vp.height]);
            p.drawImage(img, { x: 0, y: 0, width: vp.width, height: vp.height });
          }
          const flat = await save(doc);
          if (opts.level === "extreme" || !candidates.length || flat.length < candidates[0].length * 0.6) candidates.push(flat);
        }
        // Rien n'a pu être lu (fichier vide ou abîmé) : on le dit au lieu d'enregistrer une copie inutile.
        if (!candidates.length) throw new Error(original.length ? `« ${f.name} » : Invalid PDF, le fichier semble abîmé.` : `« ${f.name} » : le fichier est vide.`);
        let bytes = original;
        for (const c of candidates) if (c.length < bytes.length) bytes = c;
        const gain = Math.round((1 - bytes.length / original.length) * 100);
        outputs.push({ name: `${stripExt(f.name)} (compressé).pdf`, bytes, note: gain > 0 ? `−${gain} %` : "déjà optimisé : ce PDF contient surtout du texte" });
      }
      return outputs;
    },
  },

  "img-to-pdf": {
    accept: [".jpg", ".jpeg", ".png"], multiple: true, sortable: true, action: "Créer le PDF",
    options: [
      { id: "size", label: "Format des pages", type: "select", default: "a4", choices: [["a4", "A4"], ["letter", "Lettre US"], ["fit", "Taille de l'image"]] },
      { id: "orientation", label: "Orientation", type: "select", default: "auto", choices: [["auto", "Automatique"], ["portrait", "Portrait"], ["landscape", "Paysage"]], showIf: (o) => o.size !== "fit" },
      { id: "margin", label: "Marges", type: "select", default: "small", choices: [["none", "Aucune"], ["small", "Petites"], ["big", "Grandes"]] },
      { id: "name", label: "Nom du fichier", type: "text", default: "images" },
    ],
    async run({ files, opts, progress }) {
      const doc = await PDFDocument.create();
      const margin = { none: 0, small: 20, big: 50 }[opts.margin];
      for (let i = 0; i < files.length; i++) {
        progress((i / files.length) * 100, files[i].name);
        const bytes = await readBytes(files[i]);
        const isPng = bytes[0] === 0x89 && bytes[1] === 0x50;
        const img = isPng ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
        let w, h;
        if (opts.size === "fit") { w = img.width + margin * 2; h = img.height + margin * 2; }
        else {
          [w, h] = opts.size === "a4" ? [595.28, 841.89] : [612, 792];
          const land = opts.orientation === "landscape" || (opts.orientation === "auto" && img.width > img.height);
          if (land) [w, h] = [h, w];
        }
        const page = doc.addPage([w, h]);
        const s = Math.min((w - margin * 2) / img.width, (h - margin * 2) / img.height);
        const dw = img.width * s, dh = img.height * s;
        page.drawImage(img, { x: (w - dw) / 2, y: (h - dh) / 2, width: dw, height: dh });
      }
      return [{ name: `${opts.name || "images"}.pdf`, bytes: await save(doc) }];
    },
  },

  "pdf-to-img": {
    accept: [".pdf"], multiple: false, action: "Convertir en images",
    options: [
      { id: "format", label: "Format", type: "select", default: "jpg", choices: [["jpg", "JPG (léger)"], ["png", "PNG (qualité maximale)"]] },
      { id: "quality", label: "Résolution", type: "select", default: "2", choices: [["1", "Normale (72 dpi)"], ["2", "Haute (144 dpi)"], ["4", "Très haute (288 dpi)"]] },
      rangesOpt("Pages (vide = toutes)"),
    ],
    async run({ files, opts, progress }) {
      const pdf = await loadPdfJs(files[0]);
      const sel = opts.ranges ? parseRanges(opts.ranges, pdf.numPages) : [...Array(pdf.numPages).keys()];
      const base = stripExt(files[0].name);
      const outputs = [];
      for (let k = 0; k < sel.length; k++) {
        progress((k / sel.length) * 100, `Page ${sel[k] + 1}`);
        const canvas = await renderPage(pdf, sel[k] + 1, parseFloat(opts.quality));
        const type = opts.format === "png" ? "image/png" : "image/jpeg";
        outputs.push({ name: `${base} - page ${sel[k] + 1}.${opts.format}`, bytes: await canvasBytes(canvas, type, 0.9), subdir: base });
      }
      return outputs;
    },
  },

  "pdf-to-text": {
    accept: [".pdf"], multiple: true, action: "Extraire le texte",
    async run({ files, progress }) {
      const outputs = [];
      for (const f of files) {
        const pdf = await loadPdfJs(f);
        let text = "";
        for (let n = 1; n <= pdf.numPages; n++) {
          progress(((n - 1) / pdf.numPages) * 100, `${f.name} : page ${n}`);
          const content = await (await pdf.getPage(n)).getTextContent();
          let line = "";
          for (const it of content.items) {
            line += it.str + (it.hasEOL ? "\n" : "");
          }
          text += `--- Page ${n} ---\n${line.trim()}\n\n`;
        }
        if (!text.replace(/--- Page \d+ ---/g, "").trim()) text += "(Aucun texte trouvé : ce PDF est peut-être un scan. L'outil OCR arrivera bientôt.)";
        outputs.push({ name: `${stripExt(f.name)}.txt`, bytes: new TextEncoder().encode(text) });
      }
      return outputs;
    },
  },

  "pdf-watermark": {
    preview: true,
    accept: [".pdf"], multiple: true, action: "Ajouter le filigrane",
    options: [
      { id: "text", label: "Texte", type: "text", default: "CONFIDENTIEL" },
      { id: "position", label: "Position", type: "select", default: "diagonal", choices: [["diagonal", "En diagonale, au centre"], ["center", "Au centre"], ["bottom", "En bas"], ["top", "En haut"]] },
      { id: "size", label: "Taille du texte", type: "number", default: 60, min: 8, max: 200 },
      { id: "opacity", label: "Transparence", type: "range", default: 25, min: 5, max: 100, unit: "%" },
      { id: "color", label: "Couleur", type: "color", default: "#EF5350" },
    ],
    async run({ files, opts }) {
      const outputs = [];
      const [r, g, b] = hex(opts.color);
      for (const f of files) {
        const doc = await load(f);
        const font = await doc.embedFont(StandardFonts.HelveticaBold);
        const size = parseFloat(opts.size) || 60;
        for (const page of doc.getPages()) {
          const { width, height } = page.getSize();
          const tw = font.widthOfTextAtSize(opts.text, size);
          let x = (width - tw) / 2, y = height / 2 - size / 3, rotate = degrees(0);
          if (opts.position === "diagonal") {
            const a = Math.atan2(height, width);
            rotate = degrees((a * 180) / Math.PI);
            x = width / 2 - (Math.cos(a) * tw) / 2;
            y = height / 2 - (Math.sin(a) * tw) / 2;
          } else if (opts.position === "bottom") y = 30;
          else if (opts.position === "top") y = height - size - 20;
          page.drawText(opts.text, { x, y, size, font, color: rgb(r, g, b), opacity: opts.opacity / 100, rotate });
        }
        outputs.push({ name: `${stripExt(f.name)} (filigrane).pdf`, bytes: await save(doc) });
      }
      return outputs;
    },
  },

  "pdf-numbers": {
    preview: true,
    accept: [".pdf"], multiple: true, action: "Numéroter",
    options: [
      { id: "position", label: "Position", type: "select", default: "bottom-center", choices: [
        ["bottom-center", "En bas au centre"], ["bottom-right", "En bas à droite"], ["bottom-left", "En bas à gauche"],
        ["top-center", "En haut au centre"], ["top-right", "En haut à droite"], ["top-left", "En haut à gauche"]] },
      { id: "format", label: "Format", type: "select", default: "n", choices: [["n", "1"], ["page", "Page 1"], ["of", "1 / 10"], ["pageof", "Page 1 sur 10"]] },
      { id: "start", label: "Commencer à la page", type: "number", default: 1, min: 1 },
      { id: "size", label: "Taille du texte", type: "number", default: 11, min: 6, max: 40 },
    ],
    async run({ files, opts }) {
      const outputs = [];
      for (const f of files) {
        const doc = await load(f);
        const font = await doc.embedFont(StandardFonts.Helvetica);
        const pages = doc.getPages();
        const start = Math.max(1, parseInt(opts.start) || 1);
        const total = pages.length - start + 1;
        const size = parseFloat(opts.size) || 11;
        pages.forEach((page, i) => {
          if (i + 1 < start) return;
          const n = i + 2 - start;
          const label = { n: `${n}`, page: `Page ${n}`, of: `${n} / ${total}`, pageof: `Page ${n} sur ${total}` }[opts.format];
          const { width, height } = page.getSize();
          const tw = font.widthOfTextAtSize(label, size);
          const [v, h] = opts.position.split("-");
          const x = h === "left" ? 36 : h === "right" ? width - 36 - tw : (width - tw) / 2;
          const y = v === "top" ? height - 30 - size : 24;
          page.drawText(label, { x, y, size, font, color: rgb(0.2, 0.2, 0.2) });
        });
        outputs.push({ name: `${stripExt(f.name)} (numéroté).pdf`, bytes: await save(doc) });
      }
      return outputs;
    },
  },

  "pdf-meta": {
    accept: [".pdf"], multiple: false, action: "Enregistrer",
    options: [
      { id: "clear", label: "Effacer toutes les infos (auteur, logiciel, dates)", type: "checkbox", default: false },
      { id: "title", label: "Titre", type: "text", default: "", showIf: (o) => !o.clear },
      { id: "author", label: "Auteur", type: "text", default: "", showIf: (o) => !o.clear },
      { id: "subject", label: "Sujet", type: "text", default: "", showIf: (o) => !o.clear },
    ],
    async run({ files, opts }) {
      const doc = await PDFDocument.load(await readBytes(files[0]), { ignoreEncryption: true, updateMetadata: false });
      if (opts.clear) {
        ["Title", "Author", "Subject", "Keywords", "Creator", "Producer"].forEach((k) => doc[`set${k}`](k === "Keywords" ? [] : ""));
        doc.setCreationDate(new Date(0));
        doc.setModificationDate(new Date(0));
      } else {
        if (opts.title) doc.setTitle(opts.title);
        if (opts.author) doc.setAuthor(opts.author);
        if (opts.subject) doc.setSubject(opts.subject);
        doc.setProducer("DocIt");
        doc.setModificationDate(new Date());
      }
      return [{ name: `${stripExt(files[0].name)} (infos).pdf`, bytes: await save(doc) }];
    },
  },
};

function hex(c) {
  const n = parseInt(c.replace("#", ""), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/** Applique un plan de pages (ordre + rotations) : utilisé par "Organiser". */
export async function applyPagePlan(item, plan) {
  const src = await load(item);
  const doc = await copyPages(src, plan.map((p) => p.index));
  doc.getPages().forEach((page, i) => {
    if (plan[i].rotation) page.setRotation(degrees((page.getRotation().angle + plan[i].rotation) % 360));
  });
  return save(doc);
}

/** Pose une image (signature) sur une page. */
export async function stampImage(item, pngBytes, { pageIndex, xRatio, yRatio, widthRatio }) {
  const doc = await load(item);
  const img = await doc.embedPng(pngBytes);
  const pages = pageIndex === "all" ? doc.getPages() : [doc.getPages()[pageIndex]];
  for (const page of pages) {
    const { width, height } = page.getSize();
    const w = width * widthRatio;
    const h = (img.height / img.width) * w;
    page.drawImage(img, { x: width * xRatio, y: height - height * yRatio - h, width: w, height: h });
  }
  return save(doc);
}
