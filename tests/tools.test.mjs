// Tests automatiques des outils de DocIt (lancés par GitHub avant chaque construction).
// Ce dossier n'est jamais inclus dans l'installateur ni dans la version portable :
// seul le code importé par src/ part dans l'application.
//
// Usage : serveur Vite lancé (npx vite --port 1420), puis : node tests/tools.test.mjs
// Chaque outil qui marche sans l'application Windows est lancé sur des fichiers d'exemple
// créés à la volée. Le temps de chaque outil est affiché, pour repérer les outils lents.
import fs from "node:fs";
import { createRequire } from "node:module";
import { withCsp } from "./csp.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");

const BASE = process.env.DOCIT_URL || "http://localhost:1420/";
const SLOW_MS = 20000; // au-delà, l'outil est considéré comme trop lent
const font = ["/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", "C:/Windows/Fonts/arial.ttf"].find((p) => fs.existsSync(p));

const browser = await chromium.launch();
const page = await browser.newPage();
// même protection anti-script que l'application (CSP de tauri.conf.json)
const cspViolations = await withCsp(page, BASE);
const pageErrors = [];
page.on("pageerror", (e) => { if (!/importScripts|NetworkError/.test(String(e))) pageErrors.push(String(e)); });
await page.goto(BASE);
await page.waitForTimeout(1000);

const results = await page.evaluate(async ({ fontB64, SLOW_MS }) => {
  const { IMPLS, loadTools } = await import("/src/toolpage.js");
  const { TOOLS } = await import("/src/registry.js");
  const H = await import("/tests/helpers.js");
  const { PDFDocument, StandardFonts, rgb } = H.pdflib;
  await loadTools();
  const enc = (s) => new TextEncoder().encode(s);

  // ---------- Fichiers d'exemple ----------
  const canvas = (w, h) => {
    const c = new OffscreenCanvas(w, h), g = c.getContext("2d");
    g.fillStyle = "#fff"; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 60; i++) { g.fillStyle = `hsl(${i * 23},70%,50%)`; g.fillRect((i * 37) % w, (i * 53) % h, 80, 60); }
    g.fillStyle = "#000"; g.font = "40px sans-serif"; g.fillText("DocIt test 123", 40, 80);
    return c;
  };
  const blob = async (c, type, q) => new Uint8Array(await (await c.convertToBlob({ type, quality: q })).arrayBuffer());
  const pdf = async (pages = 3) => {
    const d = await PDFDocument.create(), f = await d.embedFont(StandardFonts.Helvetica);
    const img = await d.embedJpg(await blob(canvas(1200, 900), "image/jpeg", 0.95));
    for (let i = 0; i < pages; i++) {
      const p = d.addPage([595, 842]);
      p.drawText(`Page ${i + 1} : Bonjour DocIt`, { x: 50, y: 780, size: 18, font: f });
      p.drawText("Nom    Prix    Quantité", { x: 50, y: 700, size: 12, font: f });
      p.drawText("Pomme  1,20    3", { x: 50, y: 684, size: 12, font: f });
      p.drawImage(img, { x: 50, y: 300, width: 400, height: 300 });
      p.drawRectangle({ x: 50, y: 200, width: 100, height: 40, color: rgb(0.2, 0.5, 0.9) });
    }
    return d.save();
  };
  const xlsx = async () => {
    const XLSX = H.XLSX;
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["Nom", "Prix"], ["Pomme", 1.2], ["Poire", 2]]), "Feuille1");
    return new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" }));
  };
  const stl = "solid t\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 0 1 0\nvertex 0 0 1\nendloop\nendfacet\nendsolid t\n";
  const FIX = {
    pdf: await pdf(), jpg: await blob(canvas(1600, 1200), "image/jpeg", 0.92), jpeg: null,
    png: await blob(canvas(800, 600), "image/png"), webp: await blob(canvas(800, 600), "image/webp", 0.9),
    svg: enc('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" rx="10" fill="#2E86DE"/></svg>'),
    json: enc(JSON.stringify([{ nom: "A", ville: { nom: "Paris" } }, { nom: "B", ville: { nom: "Lyon" } }])),
    yaml: enc("a: 1\nb: [x, y]\n"), xml: enc("<r><a>1</a><b>2</b></r>"), toml: enc('a = 1\n[b]\nc = "x"\n'),
    csv: enc("nom;prix\nPomme;1,2\nPoire;2\n"), txt: enc("Bonjour DocIt.\nDeuxième ligne.\n"), md: enc("# Titre\n\nUn **texte** en *Markdown*.\n\n- un\n- deux\n"),
    html: enc("<!doctype html><html><body><h1>Titre</h1><p>Texte</p></body></html>"), css: enc("a{color:red;margin:0}"), js: enc("function f(a){return a+1}"),
    xlsx: await xlsx(), vcf: enc("BEGIN:VCARD\nVERSION:3.0\nFN:Jean Dupont\nN:Dupont;Jean;;;\nTEL;TYPE=CELL:0601020304\nEMAIL:j@x.fr\nEND:VCARD\n"),
    eml: enc("From: A <a@x.fr>\r\nTo: b@x.fr\r\nSubject: Bonjour\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nSalut\r\n"),
    dxf: enc("0\nSECTION\n2\nENTITIES\n0\nLINE\n8\n0\n10\n0\n20\n0\n30\n0\n11\n100\n21\n50\n31\n0\n0\nCIRCLE\n8\n0\n10\n50\n20\n25\n30\n0\n40\n10\n0\nENDSEC\n0\nEOF\n"),
    stl: enc(stl), obj: enc("v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n"),
    ttf: fontB64 ? Uint8Array.from(atob(fontB64), (c) => c.charCodeAt(0)) : null,
  };
  FIX.jpeg = FIX.jpg;
  // Un vrai QR code pour l'outil de lecture
  const qrPng = (await (await fetch(await H.QRCode.toDataURL("https://example.com", { width: 300 }))).arrayBuffer());
  const QR = { name: "qr.png", size: qrPng.byteLength, file: new File([qrPng], "qr.png") };
  const file = (ext, n = "exemple") => ({ name: `${n}.${ext}`, size: FIX[ext].length, file: new File([FIX[ext]], `${n}.${ext}`) });

  // Réglages à imposer pour certains outils (champs obligatoires)
  const OVERRIDE = {
    "pdf-split": { ranges: "1-2" }, "pdf-extract": { ranges: "1" }, "pdf-remove": { ranges: "2" },
    "pdf-protect": { password: "test1234" }, "pdf-watermark": { text: "TEST" }, "pdf-sign-request": { who: "Jean\nMarie" },
    "qr-make": { text: "https://example.com" }, "tts": { text: "Bonjour" },
  };
  const out = [];
  for (const t of TOOLS.filter((t) => t.ready)) {
    const impl = IMPLS[t.id];
    if (!impl?.run) { out.push({ id: t.id, status: "interface" }); continue; } // outil avec sa propre page : vérifié par l'ouverture des pages
    const exts = (impl.accept || []).map((a) => a.replace(/^\./, "").toLowerCase());
    const ext = impl.noFiles ? null : exts.find((e) => FIX[e]);
    if (!impl.noFiles && !ext) { out.push({ id: t.id, status: "sans exemple", exts: exts.join(" ") }); continue; }
    const opts = {};
    for (const o of impl.options || []) if (o.default !== undefined) opts[o.id] = o.default;
    Object.assign(opts, OVERRIDE[t.id] || {});
    let files = impl.noFiles ? [] : impl.multiple ? [file(ext, "a"), file(ext, "b")] : [file(ext)];
    if (t.id === "qr-read") files = [QR];
    const t0 = performance.now();
    try {
      const res = await Promise.race([
        impl.run({ files, opts, progress: () => {}, signal: new AbortController().signal }),
        new Promise((_, rej) => setTimeout(() => rej(new Error("délai dépassé (60 s)")), 60000)),
      ]);
      const ms = Math.round(performance.now() - t0);
      const list = Array.isArray(res) ? res : res ? [res] : [];
      const empty = list.some((o) => o && typeof o === "object" && "bytes" in o && !(o.bytes?.length || o.bytes?.byteLength));
      out.push({ id: t.id, status: empty ? "fichier vide" : ms > SLOW_MS ? "lent" : "ok", ms, n: list.length });
    } catch (e) {
      const msg = String(e?.message || e);
      if (/NetworkError|Failed to fetch|importScripts/i.test(msg)) { out.push({ id: t.id, status: "réseau", msg: "téléchargement en ligne impossible ici" }); continue; }
      const app = /application DocIt|installée|Windows uniquement|__TAURI|ffmpeg|qpdf|IA intégrée|Aucune IA|composant/i.test(msg);
      out.push({ id: t.id, status: app ? "app seulement" : "erreur", ms: Math.round(performance.now() - t0), msg: msg.slice(0, 160) });
    }
  }
  return out;
}, { fontB64: font ? fs.readFileSync(font).toString("base64") : "", SLOW_MS });

// Ouverture de chaque page d'outil (vérifie qu'aucune ne plante à l'affichage)
const ids = results.map((r) => r.id);
for (const id of ids) {
  await page.evaluate((id) => (location.hash = `#/tool/${id}`), id);
  await page.waitForTimeout(250);
}
await browser.close();

const pad = (s, n) => String(s).padEnd(n);
let bad = 0;
for (const r of results) {
  const isBad = r.status === "erreur" || r.status === "fichier vide" || r.status === "lent";
  if (isBad) bad++;
  console.log(`${isBad ? "✗" : "·"} ${pad(r.id, 22)} ${pad(r.status, 14)} ${r.ms != null ? pad(r.ms + " ms", 9) : pad("", 9)} ${r.msg || r.exts || ""}`);
}
if (pageErrors.length) { console.log("\nErreurs de page :"); pageErrors.forEach((e) => console.log("  " + e)); }
// une violation de la CSP = une fonction qui serait bloquée dans l'application
const csp = [...new Set(cspViolations)];
if (csp.length) { console.log("\nBloqué par la protection anti-script (CSP) :"); csp.forEach((v) => console.log("  " + v)); }
const ok = results.filter((r) => r.status === "ok").length;
console.log(`\n${ok} outils testés avec succès, ${bad} en échec, ${results.length - ok - bad} non testables hors de Windows.`);
process.exit(bad || pageErrors.length || csp.length ? 1 : 0);
