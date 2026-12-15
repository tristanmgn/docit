// Conversions « pro » : données (JSON, YAML, XML, TOML, CSV), code, Base64, icônes, SVG,
// Markdown, Excel/CSV, vCard, e-mails, photos RAW, polices, plans DXF.

import * as XLSX from "xlsx";
import { zipSync, zlibSync, unzlibSync, strToU8 } from "fflate";
import { isApp, invoke, readBytes, writeFileAt, outputPath, stripExt, extOf, joinPath } from "../platform.js";
import { el, esc, toast } from "../ui.js";
import { icon } from "../icons.js";
import { copyText } from "../clipboard.js";

const dec = new TextDecoder();
const enc = new TextEncoder();
const readText = async (f) => dec.decode(await readBytes(f));
const appOnly = () => { if (!isApp) throw new Error("Disponible uniquement dans l'application DocIt installée."); };

// ---------------------------------------------------------------------
// Données : JSON, YAML, XML, TOML, CSV
// ---------------------------------------------------------------------

const DATA_EXT = [".json", ".yaml", ".yml", ".xml", ".toml", ".csv"];

async function parseData(text, ext) {
  if (ext === "json") return JSON.parse(text);
  if (ext === "yaml" || ext === "yml") return (await import("js-yaml")).load(text);
  if (ext === "toml") return (await import("smol-toml")).parse(text);
  if (ext === "xml") {
    const { XMLParser } = await import("fast-xml-parser");
    return new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@", parseTagValue: true }).parse(text);
  }
  if (ext === "csv") {
    const wb = XLSX.read(text, { type: "string", raw: true });
    return XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: "" });
  }
  throw new Error(`Format .${ext} non pris en charge.`);
}

/** Aplati un objet en lignes pour le CSV (a.b.c = valeur). */
function toRows(data) {
  const list = Array.isArray(data) ? data : Object.values(data).find(Array.isArray) || [data];
  const flat = (o, pre = "", out = {}) => {
    if (o === null || typeof o !== "object") { out[pre || "valeur"] = o; return out; }
    for (const [k, v] of Object.entries(o)) {
      const key = pre ? `${pre}.${k}` : k;
      if (v && typeof v === "object" && !Array.isArray(v)) flat(v, key, out);
      else out[key] = Array.isArray(v) ? v.map((x) => (typeof x === "object" ? JSON.stringify(x) : x)).join(", ") : v;
    }
    return out;
  };
  return list.map((x) => flat(x));
}

async function writeData(data, to) {
  if (to === "json") return JSON.stringify(data, null, 2);
  if (to === "yaml") return (await import("js-yaml")).dump(data, { lineWidth: 120 });
  if (to === "toml") {
    const obj = Array.isArray(data) ? { elements: data } : data;
    return (await import("smol-toml")).stringify(obj);
  }
  if (to === "xml") {
    const { XMLBuilder } = await import("fast-xml-parser");
    const root = Array.isArray(data) ? { racine: { element: data } } : Object.keys(data).length === 1 ? data : { racine: data };
    return `<?xml version="1.0" encoding="UTF-8"?>\n` + new XMLBuilder({ ignoreAttributes: false, attributeNamePrefix: "@", format: true }).build(root);
  }
  if (to === "csv") return XLSX.utils.sheet_to_csv(XLSX.utils.json_to_sheet(toRows(data)), { FS: ";" });
  throw new Error("Format inconnu");
}

const dataConvert = {
  accept: DATA_EXT, multiple: true, action: "Convertir",
  options: [{ id: "to", label: "Convertir en", type: "select", default: "json", choices: [["json", "JSON"], ["yaml", "YAML"], ["xml", "XML"], ["toml", "TOML"], ["csv", "CSV (Excel)"]] }],
  hint: "Les données imbriquées sont aplaties en colonnes pour le CSV (par exemple adresse.ville).",
  async run({ files, opts, progress }) {
    const out = [];
    for (const [i, f] of files.entries()) {
      progress((i / files.length) * 100, f.name);
      let data;
      try { data = await parseData(await readText(f), extOf(f.name)); }
      catch (e) { throw new Error(`${f.name} : le fichier n'est pas valide (${e.message}).`); }
      out.push({ name: `${stripExt(f.name)}.${opts.to}`, bytes: enc.encode(await writeData(data, opts.to)) });
    }
    return out;
  },
};

// ---------------------------------------------------------------------
// Code : mise en forme ou compression (JSON, HTML, CSS, JS)
// ---------------------------------------------------------------------

function minifyCss(s) {
  return s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " ").replace(/\s*([{}:;,>])\s*/g, "$1").replace(/;}/g, "}").trim();
}
function minifyHtml(s) {
  return s.replace(/<!--(?!\[if)[\s\S]*?-->/g, "").replace(/>\s+</g, "><").replace(/\s{2,}/g, " ").trim();
}

const codeFormat = {
  accept: [".json", ".html", ".htm", ".css", ".js", ".mjs"], multiple: true, action: "Transformer",
  options: [
    { id: "mode", label: "Que faire", type: "select", default: "format", choices: [["format", "Mettre en forme (lisible)"], ["minify", "Compresser (minifier)"]] },
    { id: "indent", label: "Indentation", type: "select", default: "2", choices: [["2", "2 espaces"], ["4", "4 espaces"], ["tab", "Tabulation"]], showIf: (o) => o.mode === "format" },
  ],
  async run({ files, opts }) {
    const beautify = opts.mode === "format" ? (await import("js-beautify")).default : null;
    const ind = opts.indent === "tab" ? { indent_with_tabs: true } : { indent_size: +opts.indent };
    const out = [];
    for (const f of files) {
      const ext = extOf(f.name);
      const t = await readText(f);
      let r;
      if (ext === "json") {
        let obj;
        try { obj = JSON.parse(t); } catch (e) { throw new Error(`${f.name} : JSON invalide (${e.message}).`); }
        r = opts.mode === "minify" ? JSON.stringify(obj) : JSON.stringify(obj, null, opts.indent === "tab" ? "\t" : +opts.indent);
      } else if (ext === "css") r = opts.mode === "minify" ? minifyCss(t) : beautify.css(t, ind);
      else if (ext === "html" || ext === "htm") r = opts.mode === "minify" ? minifyHtml(t) : beautify.html(t, ind);
      else r = opts.mode === "minify" ? t.replace(/^\s+/gm, "").replace(/\n{2,}/g, "\n") : beautify.js(t, ind);
      out.push({ name: `${stripExt(f.name)}${opts.mode === "minify" ? ".min" : ""}.${ext}`, bytes: enc.encode(r) });
    }
    return out;
  },
};

// ---------------------------------------------------------------------
// Encoder / décoder (Base64, URL) : texte à coller
// ---------------------------------------------------------------------

const b64encode = (bytes) => { let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
const b64decode = (s) => Uint8Array.from(atob(s.replace(/^data:[^,]+,/, "").replace(/\s+/g, "")), (c) => c.charCodeAt(0));

function encoderTool(body) {
  const ui = el(`<div class="tool-layout"><div class="panel">
      <div class="field"><label>Texte</label><textarea class="input src" rows="8" placeholder="Colle ton texte ici"></textarea></div>
      <div class="row">
        <button class="btn ghost small" data-a="b64e">Base64 : encoder</button>
        <button class="btn ghost small" data-a="b64d">Base64 : décoder</button>
        <button class="btn ghost small" data-a="urle">URL : encoder</button>
        <button class="btn ghost small" data-a="urld">URL : décoder</button>
      </div>
      <div class="field" style="margin-top:16px"><label>Résultat</label><textarea class="input dst" rows="8" readonly></textarea></div>
      <div class="row"><button class="btn primary small copy">${icon("Copy", 14)}Copier le résultat</button><button class="btn ghost small swap">Utiliser comme texte</button></div>
    </div>
    <div class="panel"><h3>Un fichier</h3><p class="muted" style="font-size:var(--fs-sm)">Transforme n'importe quel fichier en texte Base64, ou l'inverse.</p>
      <button class="btn ghost small f2b">${icon("FileText", 14)}Fichier vers Base64</button>
      <button class="btn ghost small b2f" style="margin-top:8px">${icon("Download", 14)}Base64 vers fichier</button></div></div>`);
  const src = ui.querySelector(".src"), dst = ui.querySelector(".dst");
  const ACT = {
    b64e: (t) => b64encode(enc.encode(t)),
    b64d: (t) => dec.decode(b64decode(t)),
    urle: (t) => encodeURIComponent(t),
    urld: (t) => decodeURIComponent(t.replace(/\+/g, " ")),
  };
  ui.querySelectorAll("[data-a]").forEach((b) => (b.onclick = () => {
    try { dst.value = ACT[b.dataset.a](src.value); } catch { dst.value = ""; toast("Ce texte ne peut pas être décodé. Vérifie qu'il est complet.", 4000, "TriangleAlert"); }
  }));
  ui.querySelector(".copy").onclick = () => copyText(dst.value).then(() => toast("Copié.", 2000, "Check"));
  ui.querySelector(".swap").onclick = () => { src.value = dst.value; dst.value = ""; };
  ui.querySelector(".f2b").onclick = async () => {
    const { pickFiles, saveOutput } = await import("../platform.js");
    const [f] = await pickFiles({ multiple: false });
    if (!f) return;
    const text = b64encode(await readBytes(f));
    if (text.length < 200000) { dst.value = text; toast("Le Base64 est dans « Résultat ».", 3000, "Check"); }
    else { await saveOutput(`${f.name}.b64.txt`, enc.encode(text)); toast("Fichier Base64 enregistré dans ton dossier DocIt.", 4000, "Check"); }
  };
  ui.querySelector(".b2f").onclick = async () => {
    const { saveOutput } = await import("../platform.js");
    const t = src.value.trim();
    if (!t) return toast("Colle d'abord le texte Base64 dans « Texte ».");
    const mime = t.match(/^data:([^;,]+)/)?.[1] || "";
    const ext = { "image/png": "png", "image/jpeg": "jpg", "application/pdf": "pdf", "image/svg+xml": "svg", "image/webp": "webp" }[mime] || "bin";
    try { await saveOutput(`fichier-decode.${ext}`, b64decode(t)); toast("Fichier enregistré dans ton dossier DocIt.", 4000, "Check"); }
    catch { toast("Ce texte n'est pas du Base64 valide.", 4000, "TriangleAlert"); }
  };
  body.append(ui);
}

// ---------------------------------------------------------------------
// Images : Base64, icônes et favicon, SVG en PNG
// ---------------------------------------------------------------------

const IMG = [".png", ".jpg", ".jpeg", ".webp", ".bmp", ".gif", ".svg"];
async function loadImage(f) {
  const bytes = await readBytes(f);
  const type = extOf(f.name) === "svg" ? "image/svg+xml" : "";
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const img = new Image();
  img.src = url;
  try { await img.decode(); } catch { throw new Error(`${f.name} : image illisible.`); }
  return { img, url, bytes };
}
function drawSquare(img, size) {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const ctx = c.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  const w = img.naturalWidth || img.width || size, h = img.naturalHeight || img.height || size;
  const r = Math.min(size / w, size / h);
  ctx.drawImage(img, (size - w * r) / 2, (size - h * r) / 2, w * r, h * r);
  return c;
}
const pngOf = (c) => new Promise((res) => c.toBlob(async (b) => res(new Uint8Array(await b.arrayBuffer())), "image/png"));

/** Fichier .ico contenant plusieurs tailles (images PNG intégrées). */
function buildIco(pngs) {
  const head = 6 + 16 * pngs.length;
  const total = head + pngs.reduce((n, p) => n + p.bytes.length, 0);
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint16(2, 1, true);
  dv.setUint16(4, pngs.length, true);
  let off = head;
  pngs.forEach((p, i) => {
    const e = 6 + i * 16;
    out[e] = p.size >= 256 ? 0 : p.size;
    out[e + 1] = p.size >= 256 ? 0 : p.size;
    dv.setUint16(e + 4, 1, true);
    dv.setUint16(e + 6, 32, true);
    dv.setUint32(e + 8, p.bytes.length, true);
    dv.setUint32(e + 12, off, true);
    out.set(p.bytes, off);
    off += p.bytes.length;
  });
  return out;
}

const imgIco = {
  accept: IMG, multiple: true, action: "Créer",
  options: [{ id: "what", label: "Créer", type: "select", default: "ico", choices: [["ico", "Icône Windows (.ico)"], ["favicon", "Pack favicon pour un site web (.zip)"]] }],
  hint: "Une image carrée donne le meilleur résultat. Les bords transparents sont conservés.",
  async run({ files, opts }) {
    const out = [];
    for (const f of files) {
      const { img, url } = await loadImage(f);
      const sizes = opts.what === "ico" ? [16, 24, 32, 48, 64, 128, 256] : [16, 32, 48];
      const pngs = [];
      for (const s of sizes) pngs.push({ size: s, bytes: await pngOf(drawSquare(img, s)) });
      const ico = buildIco(pngs);
      if (opts.what === "ico") out.push({ name: `${stripExt(f.name)}.ico`, bytes: ico });
      else {
        const files2 = { "favicon.ico": ico };
        for (const [n, s] of [["favicon-16x16.png", 16], ["favicon-32x32.png", 32], ["apple-touch-icon.png", 180], ["android-chrome-192x192.png", 192], ["android-chrome-512x512.png", 512]])
          files2[n] = await pngOf(drawSquare(img, s));
        files2["site.webmanifest"] = strToU8(JSON.stringify({ name: "", short_name: "", icons: [{ src: "/android-chrome-192x192.png", sizes: "192x192", type: "image/png" }, { src: "/android-chrome-512x512.png", sizes: "512x512", type: "image/png" }], display: "standalone" }, null, 2));
        files2["A-coller-dans-le-head.html"] = strToU8(`<link rel="icon" href="/favicon.ico" sizes="any">\n<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png">\n<link rel="apple-touch-icon" href="/apple-touch-icon.png">\n<link rel="manifest" href="/site.webmanifest">\n`);
        out.push({ name: `${stripExt(f.name)} favicon.zip`, bytes: zipSync(files2) });
      }
      URL.revokeObjectURL(url);
    }
    return out;
  },
};

const imgBase64 = {
  accept: IMG, multiple: true, action: "Convertir en Base64",
  options: [{ id: "uri", label: "Format", type: "select", default: "uri", choices: [["uri", "Data URI (à coller dans du HTML ou CSS)"], ["raw", "Base64 seul"]] }],
  async run({ files, opts }) {
    const out = [];
    for (const f of files) {
      const bytes = await readBytes(f);
      const ext = extOf(f.name);
      const mime = ext === "svg" ? "image/svg+xml" : ext === "jpg" ? "image/jpeg" : `image/${ext}`;
      const text = (opts.uri === "uri" ? `data:${mime};base64,` : "") + b64encode(bytes);
      if (files.length === 1 && text.length < 500000) { await copyText(text).catch(() => {}); toast("Le Base64 est aussi copié dans le presse-papiers.", 3500, "Check"); }
      out.push({ name: `${stripExt(f.name)} base64.txt`, bytes: enc.encode(text) });
    }
    return out;
  },
};

const svgPng = {
  accept: [".svg"], multiple: true, action: "Convertir en PNG",
  options: [{ id: "width", label: "Largeur en pixels", type: "number", default: 1024, min: 16, max: 16384 }],
  async run({ files, opts }) {
    const out = [];
    for (const f of files) {
      const { img, url } = await loadImage(f);
      const w0 = img.naturalWidth || 300, h0 = img.naturalHeight || 150;
      const W = Math.max(16, +opts.width || 1024), H = Math.round((h0 / w0) * W);
      const c = document.createElement("canvas");
      c.width = W; c.height = H;
      c.getContext("2d").drawImage(img, 0, 0, W, H);
      out.push({ name: `${stripExt(f.name)}.png`, bytes: await pngOf(c) });
      URL.revokeObjectURL(url);
    }
    return out;
  },
};

// ---------------------------------------------------------------------
// Photos RAW d'appareil photo : on récupère l'aperçu JPEG pleine taille qu'elles contiennent
// ---------------------------------------------------------------------

const RAW = [".cr2", ".cr3", ".nef", ".nrw", ".arw", ".srf", ".sr2", ".dng", ".orf", ".raf", ".rw2", ".pef", ".srw", ".3fr", ".kdc", ".mrw", ".x3f"];
function biggestJpeg(b) {
  let best = null;
  for (let i = 0; i < b.length - 3; i++) {
    if (b[i] !== 0xff || b[i + 1] !== 0xd8 || b[i + 2] !== 0xff) continue;
    // suit les segments JPEG jusqu'à la fin de l'image
    let j = i + 2;
    let ok = false;
    while (j < b.length - 4) {
      if (b[j] !== 0xff) break;
      const m = b[j + 1];
      if (m === 0xd9) { ok = true; j += 2; break; }
      if (m === 0xda) {
        // données compressées : chercher FFD9
        let k = j + 2 + ((b[j + 2] << 8) | b[j + 3]);
        while (k < b.length - 1 && !(b[k] === 0xff && b[k + 1] === 0xd9)) k++;
        if (k < b.length - 1) { ok = true; j = k + 2; }
        break;
      }
      if (m >= 0xd0 && m <= 0xd7) { j += 2; continue; }
      j += 2 + ((b[j + 2] << 8) | b[j + 3]);
    }
    if (ok && (!best || j - i > best[1] - best[0])) best = [i, j];
    if (ok) i = j - 1;
  }
  return best ? b.subarray(best[0], best[1]) : null;
}

const rawJpg = {
  accept: RAW, multiple: true, action: "Convertir en JPG",
  hint: "DocIt récupère la photo JPEG pleine taille que l'appareil a rangée dans le fichier RAW. Les couleurs sont celles de l'appareil. Pour un développement complet, utilise un logiciel photo.",
  async run({ files, progress }) {
    const out = [];
    for (const [i, f] of files.entries()) {
      progress((i / files.length) * 100, f.name);
      const jpg = biggestJpeg(await readBytes(f));
      if (!jpg || jpg.length < 50000) throw new Error(`${f.name} : ce fichier RAW ne contient pas d'aperçu JPEG assez grand.`);
      out.push({ name: `${stripExt(f.name)}.jpg`, bytes: jpg.slice() });
    }
    return out;
  },
};

// ---------------------------------------------------------------------
// Markdown en HTML ou PDF
// ---------------------------------------------------------------------

const DOC_CSS = `body{font-family:"Segoe UI",system-ui,sans-serif;max-width:46rem;margin:2.5rem auto;padding:0 1.5rem;line-height:1.6;color:#1b1f24}
h1,h2,h3{line-height:1.25}code{background:#f2f4f7;padding:.1em .35em;border-radius:4px}pre{background:#f2f4f7;padding:1em;border-radius:8px;overflow:auto}
pre code{background:none;padding:0}table{border-collapse:collapse}td,th{border:1px solid #d0d6df;padding:.35em .6em}blockquote{border-left:3px solid #d0d6df;margin:0;padding-left:1em;color:#555}img{max-width:100%}`;
const htmlDoc = (title, inner) => `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="script-src 'none'; object-src 'none'; frame-src 'none'; form-action 'none'"><title>${esc(title)}</title><style>${DOC_CSS}</style></head><body>${inner}</body></html>`;

/** Transforme du HTML en PDF avec Microsoft Edge (en arrière-plan). */
export async function htmlToPdf(html, name) {
  appOnly();
  const edge = await invoke("find_program", { name: "msedge" });
  if (!edge) throw new Error("Microsoft Edge est introuvable sur cet ordinateur : il sert à créer le PDF.");
  const tmp = await invoke("temp_dir");
  const src = joinPath(tmp, `docit-${Date.now()}.html`);
  await writeFileAt(src, enc.encode(html));
  const out = await outputPath(`${name}.pdf`);
  const r = await invoke("run_program", { name: "msedge", args: ["--headless=new", "--disable-gpu", "--no-first-run", "--no-pdf-header-footer", `--user-data-dir=${joinPath(tmp, "edge")}`, `--print-to-pdf=${out}`, src] });
  invoke("remove_file", { path: src }).catch(() => {});
  if (!(await invoke("path_exists", { path: out }))) throw new Error(`Le PDF n'a pas pu être créé.\n${r.stderr.slice(-300)}`);
  return { path: out, name: out.split(/[\\/]/).pop() };
}

const mdConvert = {
  accept: [".md", ".markdown", ".txt"], multiple: true, action: "Convertir",
  options: [{ id: "to", label: "Convertir en", type: "select", default: "pdf", choices: [["pdf", "PDF"], ["html", "Page web (HTML)"]] }],
  async run({ files, opts, progress }) {
    const { marked } = await import("marked");
    const out = [];
    for (const [i, f] of files.entries()) {
      progress((i / files.length) * 100, f.name);
      const html = htmlDoc(stripExt(f.name), await marked.parse(await readText(f)));
      if (opts.to === "html") out.push({ name: `${stripExt(f.name)}.html`, bytes: enc.encode(html) });
      else out.push(await htmlToPdf(html, stripExt(f.name)));
    }
    return out;
  },
};

// ---------------------------------------------------------------------
// Excel et CSV
// ---------------------------------------------------------------------

const SHEETS = [".xlsx", ".xls", ".xlsm", ".ods", ".csv"];
const readBook = async (f) => {
  const b = await readBytes(f);
  return extOf(f.name) === "csv" ? XLSX.read(dec.decode(b), { type: "string" }) : XLSX.read(b, { type: "array" });
};

const excelCsv = {
  accept: SHEETS, multiple: true, action: "Convertir",
  options: [
    { id: "to", label: "Convertir en", type: "select", default: "auto", choices: [["auto", "Automatique (Excel vers CSV, CSV vers Excel)"], ["csv", "CSV"], ["xlsx", "Excel (.xlsx)"]] },
    { id: "sep", label: "Séparateur du CSV", type: "select", default: ";", choices: [[";", "Point-virgule (Excel en français)"], [",", "Virgule"], ["\t", "Tabulation"]] },
  ],
  async run({ files, opts }) {
    const out = [];
    for (const f of files) {
      const wb = await readBook(f);
      const to = opts.to === "auto" ? (extOf(f.name) === "csv" ? "xlsx" : "csv") : opts.to;
      if (to === "xlsx") out.push({ name: `${stripExt(f.name)}.xlsx`, bytes: new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" })) });
      else for (const n of wb.SheetNames) {
        const csv = "﻿" + XLSX.utils.sheet_to_csv(wb.Sheets[n], { FS: opts.sep });
        out.push({ name: `${stripExt(f.name)}${wb.SheetNames.length > 1 ? ` - ${n}` : ""}.csv`, bytes: enc.encode(csv) });
      }
    }
    return out;
  },
};

const excelMerge = {
  accept: SHEETS, multiple: true, minFiles: 2, sortable: true, action: "Fusionner",
  options: [
    { id: "mode", label: "Comment fusionner", type: "select", default: "sheets", choices: [["sheets", "Une feuille par fichier"], ["stack", "Tout à la suite dans une seule feuille"]] },
    { id: "name", label: "Nom du fichier", type: "text", default: "Fusion" },
  ],
  hint: "Pour « tout à la suite », les fichiers doivent avoir les mêmes colonnes. Une colonne « Source » indique d'où vient chaque ligne.",
  async run({ files, opts }) {
    const out = XLSX.utils.book_new();
    const all = [];
    const used = new Set();
    for (const f of files) {
      const wb = await readBook(f);
      for (const n of wb.SheetNames) {
        if (opts.mode === "stack") { for (const r of XLSX.utils.sheet_to_json(wb.Sheets[n], { defval: "" })) all.push({ Source: f.name, ...r }); continue; }
        let name = (wb.SheetNames.length > 1 ? `${stripExt(f.name)} ${n}` : stripExt(f.name)).replace(/[\\/?*[\]:]/g, " ").slice(0, 31);
        for (let k = 2; used.has(name); k++) name = `${name.slice(0, 27)} (${k})`;
        used.add(name);
        XLSX.utils.book_append_sheet(out, wb.Sheets[n], name);
      }
    }
    if (opts.mode === "stack") XLSX.utils.book_append_sheet(out, XLSX.utils.json_to_sheet(all), "Fusion");
    return [{ name: `${opts.name || "Fusion"}.xlsx`, bytes: new Uint8Array(XLSX.write(out, { type: "array", bookType: "xlsx" })) }];
  },
};

// ---------------------------------------------------------------------
// Contacts vCard en Excel
// ---------------------------------------------------------------------

function parseVcf(text) {
  const lines = text.replace(/\r\n[ \t]/g, "").replace(/\n[ \t]/g, "").split(/\r?\n/);
  const cards = [];
  let c = null;
  const decodeQP = (s) => { try { return decodeURIComponent(s.replace(/=\r?\n/g, "").replace(/=([0-9A-F]{2})/gi, "%$1")); } catch { return s; } };
  for (const ln of lines) {
    if (/^BEGIN:VCARD/i.test(ln)) { c = { tel: [], email: [], adr: [] }; continue; }
    if (/^END:VCARD/i.test(ln)) { if (c) cards.push(c); c = null; continue; }
    if (!c) continue;
    const m = ln.match(/^([^:;]+)((?:;[^:]*)*):(.*)$/);
    if (!m) continue;
    const key = m[1].toUpperCase().replace(/^ITEM\d+\./, "");
    let val = /ENCODING=QUOTED-PRINTABLE/i.test(m[2]) ? decodeQP(m[3]) : m[3];
    val = val.replace(/\\n/gi, " ").replace(/\\([,;])/g, "$1");
    const type = (m[2].match(/TYPE=([^;:]+)/i)?.[1] || "").toLowerCase();
    if (key === "FN") c.fn = val;
    else if (key === "N") { const [last, first] = val.split(";"); c.last = last; c.first = first; }
    else if (key === "TEL") c.tel.push(type ? `${val} (${type})` : val);
    else if (key === "EMAIL") c.email.push(val);
    else if (key === "ORG") c.org = val.replace(/;/g, " ").trim();
    else if (key === "TITLE") c.title = val;
    else if (key === "ADR") c.adr.push(val.split(";").filter(Boolean).join(", "));
    else if (key === "BDAY") c.bday = val;
    else if (key === "NOTE") c.note = val;
  }
  return cards;
}

const vcardExcel = {
  accept: [".vcf", ".vcard"], multiple: true, action: "Créer le tableau",
  async run({ files }) {
    const rows = [];
    for (const f of files) for (const c of parseVcf(await readText(f))) rows.push({
      "Nom complet": c.fn || [c.first, c.last].filter(Boolean).join(" "), Prénom: c.first || "", Nom: c.last || "",
      Téléphones: c.tel.join(" / "), "E-mails": c.email.join(" / "), Société: c.org || "", Fonction: c.title || "",
      Adresse: c.adr.join(" / "), Anniversaire: c.bday || "", Note: c.note || "",
    });
    if (!rows.length) throw new Error("Aucun contact trouvé dans ce fichier.");
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(rows);
    ws["!cols"] = [28, 16, 16, 30, 32, 22, 18, 40, 12, 30].map((w) => ({ wch: w }));
    XLSX.utils.book_append_sheet(wb, ws, "Contacts");
    return [{ name: `${files.length > 1 ? "Contacts" : stripExt(files[0].name)}.xlsx`, bytes: new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" })) }];
  },
};

// ---------------------------------------------------------------------
// E-mails (.eml, .msg) en PDF
// ---------------------------------------------------------------------

async function readMail(f) {
  const bytes = await readBytes(f);
  if (extOf(f.name) === "msg") {
    const MsgReader = (await import("@kenjiuno/msgreader")).default;
    const r = new MsgReader(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    const d = r.getFileData();
    return {
      subject: d.subject || "", from: [d.senderName, d.senderEmail && `<${d.senderEmail}>`].filter(Boolean).join(" "),
      to: (d.recipients || []).map((x) => x.name || x.email).join(", "), date: d.messageDeliveryTime || d.clientSubmitTime || "",
      html: d.bodyHtml || (d.html ? dec.decode(d.html) : null), text: d.body || "",
      attachments: (d.attachments || []).map((a) => { const x = r.getAttachment(a); return { name: x.fileName, bytes: x.content }; }),
    };
  }
  const PostalMime = (await import("postal-mime")).default;
  const m = await new PostalMime().parse(bytes);
  const who = (a) => (a ? [a.name, a.address && `<${a.address}>`].filter(Boolean).join(" ") : "");
  return {
    subject: m.subject || "", from: who(m.from), to: (m.to || []).map(who).join(", "), date: m.date || "",
    html: m.html, text: m.text || "",
    attachments: (m.attachments || []).map((a) => ({ name: a.filename || "piece-jointe", bytes: new Uint8Array(a.content) })),
  };
}

const mailPdf = {
  accept: [".eml", ".msg"], multiple: true, action: "Convertir",
  options: [
    { id: "to", label: "Convertir en", type: "select", default: "pdf", choices: [["pdf", "PDF"], ["html", "Page web (HTML)"]] },
    { id: "att", label: "Enregistrer aussi les pièces jointes", type: "checkbox", default: true },
  ],
  async run({ files, opts, progress }) {
    const out = [];
    for (const [i, f] of files.entries()) {
      progress((i / files.length) * 100, f.name);
      const m = await readMail(f);
      const body = m.html ? m.html.replace(/<script[\s\S]*?<\/script>/gi, "") : `<pre style="white-space:pre-wrap;font:inherit">${esc(m.text)}</pre>`;
      const head = `<div style="border-bottom:1px solid #d0d6df;padding-bottom:12px;margin-bottom:18px"><h2 style="margin:0 0 8px">${esc(m.subject || "(sans objet)")}</h2>
        <div><b>De :</b> ${esc(m.from)}</div><div><b>À :</b> ${esc(m.to)}</div><div><b>Date :</b> ${esc(m.date ? new Date(m.date).toLocaleString("fr-FR") : "")}</div>
        ${m.attachments.length ? `<div><b>Pièces jointes :</b> ${m.attachments.map((a) => esc(a.name)).join(", ")}</div>` : ""}</div>`;
      const html = htmlDoc(m.subject || f.name, head + body);
      const base = stripExt(f.name);
      if (opts.to === "html") out.push({ name: `${base}.html`, bytes: enc.encode(html) });
      else out.push(await htmlToPdf(html, base));
      if (opts.att) for (const a of m.attachments) out.push({ name: a.name, bytes: a.bytes, subdir: `${base} - pièces jointes` });
    }
    return out;
  },
};

// ---------------------------------------------------------------------
// Polices : TTF/OTF en WOFF et WOFF en TTF/OTF
// ---------------------------------------------------------------------

function sfntToWoff(b) {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const flavor = dv.getUint32(0);
  const n = dv.getUint16(4);
  const tables = [];
  for (let i = 0; i < n; i++) {
    const o = 12 + i * 16;
    const tag = dv.getUint32(o), checksum = dv.getUint32(o + 4), off = dv.getUint32(o + 8), len = dv.getUint32(o + 12);
    const data = b.subarray(off, off + len);
    const z = zlibSync(data, { level: 9 });
    tables.push({ tag, checksum, orig: len, data: z.length < len ? z : data });
  }
  const pad4 = (x) => (x + 3) & ~3;
  let size = 44 + 20 * n;
  for (const t of tables) size += pad4(t.data.length);
  const out = new Uint8Array(size);
  const w = new DataView(out.buffer);
  w.setUint32(0, 0x774f4646); // wOFF
  w.setUint32(4, flavor);
  w.setUint32(8, size);
  w.setUint16(12, n);
  let total = 12 + 16 * n;
  for (const t of tables) total += pad4(t.orig);
  w.setUint32(16, total);
  let off = 44 + 20 * n;
  tables.forEach((t, i) => {
    const o = 44 + i * 20;
    w.setUint32(o, t.tag); w.setUint32(o + 4, off); w.setUint32(o + 8, t.data.length); w.setUint32(o + 12, t.orig); w.setUint32(o + 16, t.checksum);
    out.set(t.data, off);
    off += pad4(t.data.length);
  });
  return out;
}

function woffToSfnt(b) {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (dv.getUint32(0) !== 0x774f4646) throw new Error("Ce fichier n'est pas une police WOFF.");
  const flavor = dv.getUint32(4), n = dv.getUint16(12);
  const tables = [];
  for (let i = 0; i < n; i++) {
    const o = 44 + i * 20;
    const tag = dv.getUint32(o), off = dv.getUint32(o + 4), clen = dv.getUint32(o + 8), olen = dv.getUint32(o + 12), sum = dv.getUint32(o + 16);
    const raw = b.subarray(off, off + clen);
    tables.push({ tag, sum, data: clen < olen ? unzlibSync(raw) : raw });
  }
  const pad4 = (x) => (x + 3) & ~3;
  let size = 12 + 16 * n;
  for (const t of tables) size += pad4(t.data.length);
  const out = new Uint8Array(size);
  const w = new DataView(out.buffer);
  w.setUint32(0, flavor);
  w.setUint16(4, n);
  let p = 1, e = 0;
  while (p * 2 <= n) { p *= 2; e++; }
  w.setUint16(6, p * 16); w.setUint16(8, e); w.setUint16(10, n * 16 - p * 16);
  let off = 12 + 16 * n;
  tables.forEach((t, i) => {
    const o = 12 + i * 16;
    w.setUint32(o, t.tag); w.setUint32(o + 4, t.sum); w.setUint32(o + 8, off); w.setUint32(o + 12, t.data.length);
    out.set(t.data, off);
    off += pad4(t.data.length);
  });
  return { bytes: out, otf: flavor === 0x4f54544f };
}

const fontConvert = {
  accept: [".ttf", ".otf", ".woff"], multiple: true, action: "Convertir",
  hint: "TTF ou OTF deviennent WOFF (pour un site web) ; WOFF redevient TTF ou OTF (pour l'installer sur Windows). Le format WOFF2 n'est pas encore pris en charge.",
  async run({ files }) {
    const out = [];
    for (const f of files) {
      const b = await readBytes(f);
      if (extOf(f.name) === "woff") { const r = woffToSfnt(b); out.push({ name: `${stripExt(f.name)}.${r.otf ? "otf" : "ttf"}`, bytes: r.bytes }); }
      else out.push({ name: `${stripExt(f.name)}.woff`, bytes: sfntToWoff(b) });
    }
    return out;
  },
};

// ---------------------------------------------------------------------
// Plans DXF (et DWG avec LibreOffice) en SVG ou PDF
// ---------------------------------------------------------------------

function dxfToSvg(dxf) {
  const parts = [];
  const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  const grow = (x, y) => { box.x0 = Math.min(box.x0, x); box.y0 = Math.min(box.y0, y); box.x1 = Math.max(box.x1, x); box.y1 = Math.max(box.y1, y); };
  const ACI = { 1: "#e53935", 2: "#d4a400", 3: "#2e9e44", 4: "#00a0b0", 5: "#1e5bd8", 6: "#b03ab0", 7: "#111", 8: "#777", 9: "#aaa" };
  const color = (e) => ACI[e.colorIndex] || "#111";
  const draw = (e, tx = (p) => p) => {
    const st = `stroke="${color(e)}" fill="none"`;
    if (e.type === "LINE") { const [a, b] = e.vertices.map(tx); grow(a.x, a.y); grow(b.x, b.y); parts.push(`<line x1="${a.x}" y1="${-a.y}" x2="${b.x}" y2="${-b.y}" ${st}/>`); }
    else if (e.type === "LWPOLYLINE" || e.type === "POLYLINE") {
      const v = e.vertices.map(tx); v.forEach((p) => grow(p.x, p.y));
      parts.push(`<polyline points="${v.map((p) => `${p.x},${-p.y}`).join(" ")}${e.shape ? ` ${v[0].x},${-v[0].y}` : ""}" ${st}/>`);
    } else if (e.type === "CIRCLE") { const c = tx(e.center); grow(c.x - e.radius, c.y - e.radius); grow(c.x + e.radius, c.y + e.radius); parts.push(`<circle cx="${c.x}" cy="${-c.y}" r="${e.radius}" ${st}/>`); }
    else if (e.type === "ARC") {
      const c = tx(e.center), r = e.radius, a0 = e.startAngle, a1 = e.endAngle;
      const p0 = { x: c.x + r * Math.cos(a0), y: c.y + r * Math.sin(a0) }, p1 = { x: c.x + r * Math.cos(a1), y: c.y + r * Math.sin(a1) };
      let sweep = a1 - a0; if (sweep < 0) sweep += Math.PI * 2;
      grow(c.x - r, c.y - r); grow(c.x + r, c.y + r);
      parts.push(`<path d="M${p0.x},${-p0.y} A${r},${r} 0 ${sweep > Math.PI ? 1 : 0} 0 ${p1.x},${-p1.y}" ${st}/>`);
    } else if ((e.type === "TEXT" || e.type === "MTEXT") && (e.startPoint || e.position)) {
      const p = tx(e.startPoint || e.position); grow(p.x, p.y);
      const h = e.textHeight || e.height || 2.5;
      parts.push(`<text x="${p.x}" y="${-p.y}" font-size="${h}" fill="${color(e)}" font-family="Arial">${esc(String(e.text || "").replace(/\\P/g, " ").replace(/\{\\[^;]*;|\}/g, ""))}</text>`);
    }
  };
  for (const e of dxf.entities || []) {
    if (e.type === "INSERT" && dxf.blocks?.[e.name]) {
      const sx = e.xScale || 1, sy = e.yScale || 1, rot = ((e.rotation || 0) * Math.PI) / 180, P = e.position;
      const tx = (p) => ({ x: P.x + (p.x * sx * Math.cos(rot) - p.y * sy * Math.sin(rot)), y: P.y + (p.x * sx * Math.sin(rot) + p.y * sy * Math.cos(rot)) });
      for (const be of dxf.blocks[e.name].entities || []) draw(be, tx);
    } else draw(e);
  }
  if (!parts.length) throw new Error("Aucun élément dessinable trouvé dans ce plan.");
  const w = box.x1 - box.x0 || 1, h = box.y1 - box.y0 || 1, m = Math.max(w, h) * 0.03;
  const sw = Math.max(w, h) / 1200;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box.x0 - m} ${-box.y1 - m} ${w + 2 * m} ${h + 2 * m}" width="${Math.round(1200 * (w / Math.max(w, h)))}" height="${Math.round(1200 * (h / Math.max(w, h)))}"><g stroke-width="${sw}" stroke-linecap="round">${parts.join("")}</g></svg>`;
}

const cadConvert = {
  accept: [".dxf", ".dwg"], multiple: true, action: "Convertir",
  options: [{ id: "to", label: "Convertir en", type: "select", default: "pdf", choices: [["pdf", "PDF"], ["svg", "SVG (image vectorielle)"]] }],
  hint: "Les plans DXF sont convertis directement. Les DWG (format fermé d'AutoCAD) passent par LibreOffice s'il est installé ; sinon, enregistre-les en DXF depuis ton logiciel de dessin.",
  async run({ files, opts, progress }) {
    const out = [];
    for (const [i, f] of files.entries()) {
      progress((i / files.length) * 100, f.name);
      if (extOf(f.name) === "dwg") {
        appOnly();
        if (!(await invoke("find_program", { name: "soffice" }))) throw new Error("Pour les fichiers DWG, installe LibreOffice (gratuit) puis réessaie, ou enregistre le plan en DXF.");
        const dir = (await outputPath(`${stripExt(f.name)}.${opts.to}`)).replace(/[\\/][^\\/]+$/, "");
        await invoke("run_program", { name: "soffice", args: ["--headless", "--convert-to", opts.to === "svg" ? "svg:draw_svg_Export" : "pdf", "--outdir", dir, f.path] });
        const path = joinPath(dir, `${stripExt(f.name)}.${opts.to}`);
        if (!(await invoke("path_exists", { path }))) throw new Error(`${f.name} : LibreOffice n'a pas réussi à lire ce DWG. Enregistre-le en DXF puis réessaie.`);
        out.push({ path, name: path.split(/[\\/]/).pop() });
        continue;
      }
      const DxfParser = (await import("dxf-parser")).default;
      let dxf;
      try { dxf = new DxfParser().parseSync(await readText(f)); } catch (e) { throw new Error(`${f.name} : plan DXF illisible (${e.message}).`); }
      const svg = dxfToSvg(dxf);
      if (opts.to === "svg") out.push({ name: `${stripExt(f.name)}.svg`, bytes: enc.encode(svg) });
      else out.push(await htmlToPdf(`<!doctype html><html><head><meta charset="utf-8"><style>@page{size:A4 landscape;margin:10mm}html,body{margin:0;height:100%}svg{width:100%;height:100%}</style></head><body>${svg.replace(/ width="\d+" height="\d+"/, "")}</body></html>`, stripExt(f.name)));
    }
    return out;
  },
};

export const proTools = {
  "data-convert": dataConvert,
  "code-format": codeFormat,
  "img-ico": imgIco,
  "img-base64": imgBase64,
  "svg-png": svgPng,
  "raw-jpg": rawJpg,
  "md-convert": mdConvert,
  "excel-csv": excelCsv,
  "excel-merge": excelMerge,
  "vcard-excel": vcardExcel,
  "mail-pdf": mailPdf,
  "font-convert": fontConvert,
  "cad-convert": cadConvert,
};
export const proCustom = { "encode-text": encoderTool };
