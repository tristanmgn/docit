// Outils PDF supplémentaires : conversions Office, OCR, mot de passe, comparaison, réparation.

import { PDFDocument } from "pdf-lib";
import tesseractWorkerUrl from "tesseract.js/dist/worker.min.js?url";
import { Document, Packer, Paragraph, TextRun, HeadingLevel, ImageRun, PageBreak } from "docx";
import * as XLSX from "xlsx";
import PptxGenJS from "pptxgenjs";
import { diffWords } from "diff";
import { isApp, invoke, readBytes, stripExt, extOf, outputPath, saveOutput, joinPath } from "../platform.js";
import { loadPdfJs, renderPage, parseRanges } from "./pdf.js";
import { el, esc } from "../ui.js";
import { icon } from "../icons.js";

const appOnly = () => { if (!isApp) throw new Error("Cet outil fonctionne uniquement dans l'application DocIt installée."); };
const canvasBytes = (canvas, type = "image/jpeg", q = 0.85) =>
  new Promise((res) => canvas.toBlob(async (b) => res(new Uint8Array(await b.arrayBuffer())), type, q));

/** Récupère les lignes de texte d'une page (groupées par hauteur). */
async function pageLines(pdf, n) {
  const page = await pdf.getPage(n);
  const vp = page.getViewport({ scale: 1 });
  const content = await page.getTextContent();
  const items = content.items
    .filter((it) => it.str.trim())
    .map((it) => ({ str: it.str, x: it.transform[4], y: vp.height - it.transform[5], h: Math.hypot(it.transform[2], it.transform[3]) || 10, w: it.width }));
  items.sort((a, b) => a.y - b.y || a.x - b.x);
  const lines = [];
  for (const it of items) {
    const last = lines.at(-1);
    if (last && Math.abs(last.y - it.y) < Math.max(2, it.h * 0.4)) last.items.push(it);
    else lines.push({ y: it.y, h: it.h, items: [it] });
  }
  lines.forEach((l) => l.items.sort((a, b) => a.x - b.x));
  return { lines, width: vp.width, height: vp.height };
}

const lineText = (l) => {
  let s = "";
  let prevEnd = null;
  for (const it of l.items) {
    if (prevEnd !== null && it.x - prevEnd > it.h * 0.25 && !s.endsWith(" ") && !it.str.startsWith(" ")) s += " ";
    s += it.str;
    prevEnd = it.x + it.w;
  }
  return s.trim();
};

function toNumber(s) {
  const t = s.replace(/[\s  ]/g, "").replace(/€|\$|%$/g, "");
  if (/^-?\d+([.,]\d+)?$/.test(t)) return parseFloat(t.replace(",", "."));
  return s;
}

export const pdfTools2 = {
  "pdf-to-word": {
    accept: [".pdf"], multiple: true, action: "Convertir en Word",
    options: [
      { id: "mode", label: "Type de conversion", type: "select", default: "text", choices: [
        ["text", "Texte modifiable (recommandé)"],
        ["image", "Copie fidèle (pages en images, non modifiables)"],
      ] },
    ],
    hint: "Le mode « Texte modifiable » récupère le texte, les titres et les paragraphes. La mise en page complexe (colonnes, tableaux) peut être simplifiée.",
    async run({ files, opts, progress }) {
      const outputs = [];
      for (const f of files) {
        const pdf = await loadPdfJs(f);
        const children = [];
        for (let n = 1; n <= pdf.numPages; n++) {
          progress(((n - 1) / pdf.numPages) * 100, `${f.name} : page ${n} / ${pdf.numPages}`);
          if (n > 1) children.push(new Paragraph({ children: [new PageBreak()] }));
          if (opts.mode === "image") {
            const canvas = await renderPage(pdf, n, 2);
            const ratio = canvas.height / canvas.width;
            children.push(new Paragraph({ children: [new ImageRun({ type: "jpg", data: await canvasBytes(canvas), transformation: { width: 600, height: 600 * ratio } })] }));
            continue;
          }
          const { lines } = await pageLines(pdf, n);
          const sizes = lines.map((l) => l.h).sort((a, b) => a - b);
          const body = sizes[Math.floor(sizes.length / 2)] || 11;
          let para = [];
          let prev = null;
          const flush = () => {
            if (para.length) children.push(new Paragraph({ children: [new TextRun({ text: para.join(" "), size: Math.round(body * 2) })], spacing: { after: 120 } }));
            para = [];
          };
          for (const l of lines) {
            const text = lineText(l);
            if (!text) continue;
            if (l.h > body * 1.35) {
              flush();
              children.push(new Paragraph({ text, heading: l.h > body * 1.8 ? HeadingLevel.HEADING_1 : HeadingLevel.HEADING_2 }));
            } else {
              if (prev && l.y - prev.y > prev.h * 1.9) flush();
              para.push(text);
            }
            prev = l;
          }
          flush();
        }
        const doc = new Document({ creator: "DocIt", sections: [{ children }] });
        const bytes = new Uint8Array(await (await Packer.toBlob(doc)).arrayBuffer());
        outputs.push({ name: `${stripExt(f.name)}.docx`, bytes });
      }
      return outputs;
    },
  },

  "pdf-to-excel": {
    accept: [".pdf"], multiple: false, action: "Convertir en Excel",
    options: [
      { id: "sheets", label: "Organisation", type: "select", default: "page", choices: [["page", "Une feuille par page"], ["one", "Tout dans une seule feuille"]] },
      { id: "ranges", label: "Pages (vide = toutes)", type: "text", placeholder: "Ex. : 1-3", default: "" },
    ],
    hint: "DocIt repère les colonnes grâce aux espaces entre les textes. Ça marche très bien avec les tableaux bien alignés (relevés, factures).",
    async run({ files, opts, progress }) {
      const pdf = await loadPdfJs(files[0]);
      const sel = opts.ranges ? parseRanges(opts.ranges, pdf.numPages) : [...Array(pdf.numPages).keys()];
      const wb = XLSX.utils.book_new();
      const all = [];
      for (let k = 0; k < sel.length; k++) {
        progress((k / sel.length) * 100, `Page ${sel[k] + 1}`);
        const { lines } = await pageLines(pdf, sel[k] + 1);
        // Positions des colonnes : on regroupe les débuts de texte proches.
        const rows = lines.map((l) => {
          const cells = [];
          let cur = null;
          for (const it of l.items) {
            if (cur && it.x - (cur.x + cur.w) < it.h * 0.9) { cur.str += (it.x - (cur.x + cur.w) > it.h * 0.2 ? " " : "") + it.str; cur.w = it.x + it.w - cur.x; }
            else { cur = { ...it }; cells.push(cur); }
          }
          return cells;
        });
        const starts = [...new Set(rows.flat().map((c) => Math.round(c.x / 8) * 8))].sort((a, b) => a - b);
        const cols = [];
        for (const x of starts) if (!cols.length || x - cols.at(-1) > 14) cols.push(x);
        const aoa = rows.map((cells) => {
          const r = [];
          for (const c of cells) {
            let idx = cols.findIndex((x, i) => c.x < (cols[i + 1] ?? Infinity) - 7);
            if (idx < 0) idx = cols.length - 1;
            while (r[idx] !== undefined) idx++;
            r[idx] = toNumber(c.str.trim());
          }
          return Array.from(r, (v) => v ?? "");
        });
        if (opts.sheets === "one") all.push(...aoa, []);
        else XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), `Page ${sel[k] + 1}`);
      }
      if (opts.sheets === "one") XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(all), "Données");
      const bytes = new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" }));
      return [{ name: `${stripExt(files[0].name)}.xlsx`, bytes }];
    },
  },

  "pdf-to-ppt": {
    accept: [".pdf"], multiple: false, action: "Convertir en PowerPoint",
    hint: "Chaque page devient une diapositive. Tu peux ensuite ajouter du texte, des animations, etc.",
    async run({ files, progress }) {
      const pdf = await loadPdfJs(files[0]);
      const first = (await pdf.getPage(1)).getViewport({ scale: 1 });
      const pptx = new PptxGenJS();
      pptx.defineLayout({ name: "PDF", width: first.width / 72, height: first.height / 72 });
      pptx.layout = "PDF";
      for (let n = 1; n <= pdf.numPages; n++) {
        progress(((n - 1) / pdf.numPages) * 100, `Page ${n} / ${pdf.numPages}`);
        const canvas = await renderPage(pdf, n, 2);
        const slide = pptx.addSlide();
        slide.addImage({ data: canvas.toDataURL("image/jpeg", 0.88), x: 0, y: 0, w: first.width / 72, h: first.height / 72 });
      }
      const bytes = new Uint8Array(await pptx.write({ outputType: "uint8array" }));
      return [{ name: `${stripExt(files[0].name)}.pptx`, bytes }];
    },
  },

  "office-to-pdf": {
    accept: [".docx", ".doc", ".odt", ".rtf", ".txt", ".xlsx", ".xls", ".ods", ".csv", ".pptx", ".ppt", ".odp"],
    multiple: true, action: "Convertir en PDF",
    hint: "DocIt utilise Microsoft Office s'il est installé, sinon LibreOffice (gratuit). Si tu n'as ni l'un ni l'autre, DocIt t'indiquera quoi faire.",
    async run({ files, progress }) {
      appOnly();
      const outputs = [];
      const soffice = await invoke("find_program", { name: "soffice" });
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        progress((i / files.length) * 100, `Conversion de ${f.name}`);
        const out = await outputPath(`${stripExt(f.name)}.pdf`);
        let ok = await convertWithMsOffice(f.path, out);
        if (!ok && soffice) {
          const tmp = await invoke("temp_dir");
          const r = await invoke("run_program", { name: "soffice", args: ["--headless", "--convert-to", "pdf", "--outdir", tmp, f.path] });
          const produced = joinPath(tmp, `${stripExt(f.name)}.pdf`);
          if (r.code === 0 && (await invoke("path_exists", { path: produced }))) {
            const bytes = new Uint8Array(await invoke("read_file", { path: produced }));
            await invoke("remove_file", { path: produced });
            outputs.push({ name: `${stripExt(f.name)}.pdf`, bytes });
            continue;
          }
        }
        if (!ok) {
          throw new Error("Impossible de convertir ce document : ni Microsoft Office ni LibreOffice n'ont été trouvés.\n\nInstalle LibreOffice (gratuit) depuis https://fr.libreoffice.org puis réessaie.");
        }
        outputs.push({ path: out, name: out.split(/[\\/]/).pop() });
      }
      return outputs;
    },
  },

  "html-to-pdf": {
    accept: [".html", ".htm"], multiple: false, action: "Créer le PDF", minFiles: 0,
    options: [{ id: "url", label: "Adresse de la page web (ou choisis un fichier .html)", type: "text", placeholder: "https://", default: "" }],
    hint: "DocIt ouvre la page en arrière-plan avec Microsoft Edge et l'enregistre en PDF, comme une impression.",
    async run({ files, opts, progress }) {
      appOnly();
      let target = files[0]?.path || opts.url.trim();
      if (!target) throw new Error("Indique une adresse web ou choisis un fichier.");
      if (!files[0] && !/^https?:\/\//i.test(target)) target = `https://${target}`;
      const edge = await invoke("find_program", { name: "msedge" });
      if (!edge) throw new Error("Microsoft Edge est introuvable sur cet ordinateur.");
      progress(null, "Chargement de la page");
      let name = files[0] ? stripExt(files[0].name) : target.replace(/^https?:\/\//, "").replace(/[\\/:*?"<>|]+/g, "-").slice(0, 60);
      const out = await outputPath(`${name}.pdf`);
      const tmp = await invoke("temp_dir");
      const r = await invoke("run_program", { name: "msedge", args: [
        "--headless=new", "--disable-gpu", "--no-first-run", "--no-pdf-header-footer", `--user-data-dir=${joinPath(tmp, "edge")}`,
        "--virtual-time-budget=8000", `--print-to-pdf=${out}`, target] });
      if (!(await invoke("path_exists", { path: out }))) throw new Error(`La page n'a pas pu être enregistrée.\n${r.stderr.slice(-400)}`);
      return [{ path: out, name: out.split(/[\\/]/).pop() }];
    },
  },

  "pdf-ocr": {
    accept: [".pdf", ".jpg", ".jpeg", ".png"], multiple: false, action: "Lancer la reconnaissance",
    options: [
      { id: "lang", label: "Langue du document", type: "select", default: "fra", choices: [["fra", "Français"], ["eng", "Anglais"], ["fra+eng", "Français + anglais"], ["spa", "Espagnol"], ["deu", "Allemand"], ["ita", "Italien"]] },
      { id: "output", label: "Résultat", type: "select", default: "pdf", choices: [["pdf", "PDF avec texte sélectionnable"], ["txt", "Texte seul (.txt)"]] },
    ],
    hint: "La première utilisation télécharge le dictionnaire de la langue (quelques Mo, connexion Internet nécessaire). Ensuite tout se fait sur ton ordinateur.",
    async run({ files, opts, progress }) {
      const { createWorker } = await import("tesseract.js");
      progress(null, "Préparation de la reconnaissance");
      const worker = await createWorker(opts.lang, 1, {
        // moteur de lecture : programme local + cœur téléchargé à une adresse fixe (autorisée par la sécurité de DocIt)
        workerPath: tesseractWorkerUrl, workerBlobURL: false, corePath: TESSERACT_CORE,
        logger: (m) => m.status === "recognizing text" && progress(null, `Lecture du texte ${Math.round(m.progress * 100)} %`),
      });
      try {
        const f = files[0];
        const canvases = [];
        if (extOf(f.name) === "pdf") {
          const pdf = await loadPdfJs(f);
          for (let n = 1; n <= pdf.numPages; n++) canvases.push(await renderPage(pdf, n, 2.2));
        } else {
          const bmp = await createImageBitmap(new Blob([await readBytes(f)]));
          const c = document.createElement("canvas");
          c.width = bmp.width; c.height = bmp.height;
          c.getContext("2d").drawImage(bmp, 0, 0);
          canvases.push(c);
        }
        const out = await PDFDocument.create();
        let text = "";
        for (let i = 0; i < canvases.length; i++) {
          progress((i / canvases.length) * 100, `Page ${i + 1} / ${canvases.length}`);
          const { data } = await worker.recognize(canvases[i], {}, { text: true, pdf: opts.output === "pdf" });
          text += `--- Page ${i + 1} ---\n${data.text}\n\n`;
          if (opts.output === "pdf" && data.pdf) {
            const one = await PDFDocument.load(new Uint8Array(data.pdf));
            const [p] = await out.copyPages(one, [0]);
            out.addPage(p);
          }
        }
        if (opts.output === "txt") return [{ name: `${stripExt(f.name)} (texte).txt`, bytes: new TextEncoder().encode(text) }];
        return [{ name: `${stripExt(f.name)} (OCR).pdf`, bytes: await out.save() }];
      } finally {
        await worker.terminate();
      }
    },
  },

  "pdf-protect": {
    accept: [".pdf"], multiple: true, action: "Protéger", requires: ["pdf"],
    options: [
      { id: "pass", label: "Mot de passe", type: "password", default: "" },
      { id: "pass2", label: "Confirme le mot de passe", type: "password", default: "" },
      { id: "noprint", label: "Interdire l'impression", type: "checkbox", default: false },
      { id: "nocopy", label: "Interdire le copier-coller du texte", type: "checkbox", default: false },
    ],
    hint: "Garde bien ce mot de passe : sans lui, impossible d'ouvrir le PDF.",
    async run({ files, opts, progress }) {
      appOnly();
      if (!opts.pass) throw new Error("Choisis un mot de passe.");
      if (opts.pass !== opts.pass2) throw new Error("Les deux mots de passe ne sont pas identiques.");
      const outputs = [];
      for (let i = 0; i < files.length; i++) {
        progress((i / files.length) * 100, files[i].name);
        const out = await outputPath(`${stripExt(files[i].name)} (protégé).pdf`);
        const owner = opts.pass + "#docit-" + Math.random().toString(36).slice(2);
        const args = ["--encrypt", opts.pass, owner, "256"];
        if (opts.noprint) args.push("--print=none");
        if (opts.nocopy) args.push("--extract=n");
        args.push("--", files[i].path, out);
        await qpdf(args);
        outputs.push({ path: out, name: out.split(/[\\/]/).pop() });
      }
      return outputs;
    },
  },

  "pdf-unlock": {
    accept: [".pdf"], multiple: false, action: "Déverrouiller", requires: ["pdf"],
    options: [{ id: "pass", label: "Mot de passe actuel du PDF", type: "password", default: "" }],
    hint: "Retire le mot de passe et les restrictions (impression, copie). Il faut connaître le mot de passe d'ouverture s'il y en a un.",
    async run({ files, opts }) {
      appOnly();
      const out = await outputPath(`${stripExt(files[0].name)} (déverrouillé).pdf`);
      const args = ["--decrypt"];
      if (opts.pass) args.push(`--password=${opts.pass}`);
      args.push(files[0].path, out);
      try { await qpdf(args); }
      catch (e) {
        if (/password/i.test(String(e.message))) throw new Error("Mot de passe incorrect.");
        throw e;
      }
      return [{ path: out, name: out.split(/[\\/]/).pop() }];
    },
  },

  "pdf-compare": {
    accept: [".pdf"], multiple: true, minFiles: 2, sortable: true, action: "Comparer",
    hint: "Ajoute l'ancienne version en premier, puis la nouvelle. Le texte ajouté apparaît en vert, le texte retiré en rouge.",
    async run({ files, progress }) {
      if (files.length !== 2) throw new Error("Choisis exactement deux PDF.");
      const texts = [];
      for (const f of files) {
        progress(null, `Lecture de ${f.name}`);
        const pdf = await loadPdfJs(f);
        let t = "";
        for (let n = 1; n <= pdf.numPages; n++) {
          const { lines } = await pageLines(pdf, n);
          t += lines.map(lineText).join("\n") + "\n\n";
        }
        texts.push(t);
      }
      const parts = diffWords(texts[0], texts[1]);
      const added = parts.filter((p) => p.added).reduce((a, p) => a + p.value.split(/\s+/).filter(Boolean).length, 0);
      const removed = parts.filter((p) => p.removed).reduce((a, p) => a + p.value.split(/\s+/).filter(Boolean).length, 0);
      const html = parts.map((p) => (p.added ? `<ins>${esc(p.value)}</ins>` : p.removed ? `<del>${esc(p.value)}</del>` : esc(p.value))).join("");
      return { html, added, removed, names: files.map((f) => f.name) };
    },
    custom(body, r, again) {
      body.innerHTML = "";
      const doc = `<!doctype html><meta charset="utf-8"><title>Comparaison</title><style>body{font-family:system-ui;max-width:900px;margin:40px auto;line-height:1.6;white-space:pre-wrap}ins{background:#c9f2dc;text-decoration:none}del{background:#fbd3d3}</style><h2>${esc(r.names[0])} → ${esc(r.names[1])}</h2>${r.html}`;
      const p = el(`<div class="panel">
        <div class="toolbar" style="margin-bottom:14px"><div class="grow"><h3 style="margin:0">${r.added || r.removed ? `${r.added} mot(s) ajouté(s), ${r.removed} mot(s) retiré(s)` : "Les deux documents ont le même texte"}</h3>
        <span class="muted" style="font-size:var(--fs-xs)">${esc(r.names[0])} → ${esc(r.names[1])}</span></div>
        <button class="btn ghost small save">${icon("Download", 14)}Enregistrer le rapport</button><button class="btn ghost small again">${icon("RotateCcw", 14)}Recommencer</button></div>
        <div class="report">${r.html}</div></div>`);
      p.querySelector(".save").onclick = async () => { await saveOutput("comparaison.html", new TextEncoder().encode(doc)); p.querySelector(".save").textContent = "Enregistré"; };
      p.querySelector(".again").onclick = again;
      body.append(p);
    },
  },

  "repair-pdf": {
    accept: [".pdf"], multiple: true, action: "Réparer",
    hint: "DocIt essaie plusieurs méthodes, de la plus douce à la plus radicale. En dernier recours, les pages sont reconstruites en images.",
    async run({ files, progress }) {
      const outputs = [];
      for (const f of files) {
        const name = `${stripExt(f.name)} (réparé).pdf`;
        progress(null, `${f.name} : analyse`);
        // 1. qpdf (le plus efficace), s'il est installé
        if (isApp && (await invoke("tools_status")).qpdf) {
          const out = await outputPath(name);
          try { await qpdf([f.path, out]); outputs.push({ path: out, name: out.split(/[\\/]/).pop(), note: "réparé" }); continue; } catch {}
        }
        const bytes = await readBytes(f);
        // 2. Relecture tolérante
        try {
          const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, throwOnInvalidObject: false });
          if (doc.getPageCount() > 0) {
            const clean = await PDFDocument.create();
            const pages = await clean.copyPages(doc, doc.getPageIndices());
            pages.forEach((p) => clean.addPage(p));
            outputs.push({ name, bytes: await clean.save(), note: "réparé" });
            continue;
          }
        } catch {}
        // 3. Reconstruction page par page
        try {
          const pdf = await loadPdfJs(f);
          const out = await PDFDocument.create();
          let ok = 0;
          for (let n = 1; n <= pdf.numPages; n++) {
            progress((n / pdf.numPages) * 100, `${f.name} : page ${n}`);
            try {
              const vp = (await pdf.getPage(n)).getViewport({ scale: 1 });
              const img = await out.embedJpg(await canvasBytes(await renderPage(pdf, n, 2), "image/jpeg", 0.9));
              out.addPage([vp.width, vp.height]).drawImage(img, { x: 0, y: 0, width: vp.width, height: vp.height });
              ok++;
            } catch {}
          }
          if (!ok) throw new Error();
          outputs.push({ name, bytes: await out.save(), note: `${ok}/${pdf.numPages} pages` });
        } catch {
          throw new Error(`« ${f.name} » est trop abîmé : aucune page n'a pu être récupérée.`);
        }
      }
      return outputs;
    },
  },
};

/** Adresse fixe du cœur de l'OCR (la même version que la bibliothèque, autorisée dans la CSP). */
export const TESSERACT_CORE = "https://cdn.jsdelivr.net/npm/tesseract.js-core@7.0.0";

async function qpdf(args) {
  const r = await invoke("run_program", { name: "qpdf", args });
  if (r.code !== 0 && r.code !== 3) throw new Error(r.stderr.trim() || "qpdf a échoué");
  return r;
}

/** Conversion avec Microsoft Office (si installé), via PowerShell. */
async function convertWithMsOffice(input, output) {
  const ext = extOf(input);
  const q = (s) => `'${s.replace(/['‘’‚‛]/g, "$&$&")}'`;
  let script;
  if (["docx", "doc", "odt", "rtf", "txt"].includes(ext)) {
    script = `$a=New-Object -ComObject Word.Application;$a.Visible=$false;$d=$a.Documents.Open(${q(input)},$false,$true);$d.ExportAsFixedFormat(${q(output)},17);$d.Close($false);$a.Quit()`;
  } else if (["xlsx", "xls", "ods", "csv"].includes(ext)) {
    script = `$a=New-Object -ComObject Excel.Application;$a.DisplayAlerts=$false;$w=$a.Workbooks.Open(${q(input)});$w.ExportAsFixedFormat(0,${q(output)});$w.Close($false);$a.Quit()`;
  } else if (["pptx", "ppt", "odp"].includes(ext)) {
    script = `$a=New-Object -ComObject PowerPoint.Application;$p=$a.Presentations.Open(${q(input)},$true,$false,$false);$p.SaveAs(${q(output)},32);$p.Close();$a.Quit()`;
  } else return false;
  try {
    await invoke("run_program", { name: "powershell", args: ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script] });
    return await invoke("path_exists", { path: output });
  } catch {
    return false;
  }
}
