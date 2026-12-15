// Outils IA : résumer, traduire, discuter avec un document.

import { unzipSync, strFromU8 } from "fflate";
import { Document, Packer, Paragraph, TextRun, HeadingLevel } from "docx";
import { isApp, pickFiles, readBytes, saveOutput, revealFile, stripExt, extOf } from "../platform.js";
import { el, esc, field, progressBox, toast, dropzone, banner } from "../ui.js";
import { icon } from "../icons.js";
import { copyText } from "../clipboard.js";
import { loadPdfJs } from "./pdf.js";
import { currentLang } from "../i18n/index.js";
import { providers, providerPicker, noProviderPanel, withFallback, chat, maxChars, mdToHtml, isLocal } from "../ai.js";

const ACCEPT = [".pdf", ".docx", ".txt", ".md", ".html", ".htm", ".csv", ".rtf"];

// ---------------------------------------------------------------------
// Lecture du texte d'un document (avec les titres, pour garder la structure)
// ---------------------------------------------------------------------

/** Renvoie une liste de blocs { text, heading } (heading = 1, 2 ou 0). */
export async function extractBlocks(item, progress) {
  const ext = extOf(item.name).toLowerCase();
  if (ext === "pdf") return pdfBlocks(item, progress);
  const bytes = await readBytes(item);
  if (ext === "docx") return docxBlocks(bytes);
  let text = new TextDecoder().decode(bytes);
  if (ext === "html" || ext === "htm") {
    const doc = new DOMParser().parseFromString(text, "text/html");
    return [...doc.body.querySelectorAll("h1,h2,h3,p,li,td,pre,blockquote")]
      .map((n) => ({ text: n.textContent.replace(/\s+/g, " ").trim(), heading: /^H[12]$/.test(n.tagName) ? 1 : n.tagName === "H3" ? 2 : 0 }))
      .filter((b) => b.text);
  }
  if (ext === "rtf") text = text.replace(/\\par[d]?/g, "\n").replace(/\{\*?\\[^{}]+}|[{}]|\\[A-Za-z]+-?\d* ?/g, "");
  return text.split(/\n\s*\n/).map((t) => t.trim()).filter(Boolean).map((t) => {
    const m = t.match(/^(#{1,3})\s+(.*)/);
    return m ? { text: m[2], heading: m[1].length === 1 ? 1 : 2 } : { text: t, heading: 0 };
  });
}

async function pdfBlocks(item, progress) {
  const pdf = await loadPdfJs(item);
  const lines = [];
  const sizes = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    progress?.(null, `Lecture de la page ${n} / ${pdf.numPages}`);
    const page = await pdf.getPage(n);
    const content = await page.getTextContent();
    let cur = null;
    for (const it of content.items) {
      if (!it.str) continue;
      const h = Math.hypot(it.transform[2], it.transform[3]) || 10;
      const y = it.transform[5];
      if (!cur || Math.abs(cur.y - y) > h * 0.6) {
        if (cur) lines.push(cur);
        cur = { y, h, text: it.str, page: n, gap: cur ? Math.abs(cur.y - y) / h : 0 };
      } else cur.text += (cur.text.endsWith(" ") || it.str.startsWith(" ") ? "" : " ") + it.str;
      sizes.push(Math.round(h));
    }
    if (cur) lines.push({ ...cur, last: true });
  }
  if (!lines.length) return [];
  sizes.sort((a, b) => a - b);
  const body = sizes[Math.floor(sizes.length / 2)] || 10;
  const blocks = [];
  let para = null;
  for (const l of lines) {
    const t = l.text.replace(/\s+/g, " ").trim();
    if (!t) continue;
    const heading = l.h > body * 1.5 ? 1 : l.h > body * 1.15 && t.length < 120 ? 2 : 0;
    const newPara = !para || heading || para.heading || l.gap > 1.8 || l.page !== para.page || /[.!?:»"]$/.test(para.text) && l.gap > 1.55;
    if (newPara) { para = { text: t, heading, page: l.page }; blocks.push(para); }
    else para.text = para.text.endsWith("-") ? para.text.slice(0, -1) + t : `${para.text} ${t}`;
  }
  return blocks;
}

function docxBlocks(bytes) {
  const files = unzipSync(bytes, { filter: (f) => f.name === "word/document.xml" });
  const xml = files["word/document.xml"];
  if (!xml) throw new Error("Ce fichier Word semble abîmé.");
  const doc = new DOMParser().parseFromString(strFromU8(xml), "application/xml");
  const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
  return [...doc.getElementsByTagNameNS(W, "p")].map((p) => {
    const style = p.getElementsByTagNameNS(W, "pStyle")[0]?.getAttributeNS(W, "val") || "";
    const text = [...p.getElementsByTagNameNS(W, "t")].map((t) => t.textContent).join("").trim();
    const heading = /^(Heading1|Titre1|Title|Titre)$/i.test(style) ? 1 : /^(Heading[2-9]|Titre[2-9])$/i.test(style) ? 2 : 0;
    return { text, heading };
  }).filter((b) => b.text);
}

const blocksToText = (blocks) => blocks.map((b) => (b.heading ? `${"#".repeat(b.heading)} ${b.text}` : b.text)).join("\n\n");

/** Coupe une liste de blocs en morceaux qui tiennent dans la limite de l'IA. */
function chunkBlocks(blocks, limit) {
  const chunks = [];
  let cur = [];
  let size = 0;
  for (const b of blocks) {
    const parts = b.text.length > limit ? b.text.match(new RegExp(`[\\s\\S]{1,${limit}}(?=\\s|$)`, "g")) || [b.text] : [b.text];
    for (const t of parts) {
      if (size + t.length > limit && cur.length) { chunks.push(cur); cur = []; size = 0; }
      cur.push({ ...b, text: t });
      size += t.length + 2;
    }
  }
  if (cur.length) chunks.push(cur);
  return chunks;
}

// ---------------------------------------------------------------------
// Mise en page commune
// ---------------------------------------------------------------------

function aiShell(body, ctx, { title, sub, ic, onFile }) {
  if (!isApp) body.append(banner("Les outils IA fonctionnent uniquement dans l'application DocIt installée."));
  if (!providers().length) { body.append(noProviderPanel()); return null; }
  const dz = dropzone(title, sub, "Choisir un document", ic);
  dz.onclick = async () => { const f = (await pickFiles({ accept: ACCEPT, multiple: false }))[0]; if (f) onFile(f); };
  body.append(dz);
  const ok = (f) => ACCEPT.includes(`.${extOf(f.name).toLowerCase()}`);
  ctx?.setDropHandler?.((items) => { const f = items.find(ok); if (f) onFile(f); else toast("Ce type de fichier n'est pas pris en charge."); });
  const first = ctx?.initialFiles?.find(ok);
  if (first) { ctx.initialFiles = null; setTimeout(() => onFile(first), 0); }
  return { dz };
}

function fileHeader(file, onChange) {
  const n = el(`<div class="panel" style="display:flex;align-items:center;gap:10px">${icon("FileText", 18)}
    <b style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(file.name)}</b>
    <button class="btn ghost small">Changer de document</button></div>`);
  n.querySelector("button").onclick = onChange;
  return n;
}

function resultActions(getText, baseName, extra = []) {
  const bar = el(`<div class="ai-actions"></div>`);
  const add = (label, ic, fn, primary) => { const b = el(`<button class="btn ${primary ? "primary" : "ghost"} small">${icon(ic, 15)}${esc(label)}</button>`); b.onclick = fn; bar.append(b); };
  add("Copier", "Copy", async () => { await copyText(getText()); toast("Copié.", 2500, "Check"); });
  add("Enregistrer en Word", "Save", async () => {
    const path = await saveOutput(`${baseName}.docx`, await mdToDocx(getText()));
    toast("Enregistré dans ton dossier DocIt.", 3500, "Check");
    if (isApp) revealFile(path);
  }, true);
  add("Enregistrer en texte", "FileText", async () => {
    const path = await saveOutput(`${baseName}.txt`, new TextEncoder().encode(getText()));
    toast("Enregistré dans ton dossier DocIt.", 3500, "Check");
    if (isApp) revealFile(path);
  });
  extra.forEach((x) => add(...x));
  return bar;
}

async function mdToDocx(md) {
  const children = md.split(/\n+/).filter((l) => l.trim()).map((l) => {
    let m;
    const runs = (s) => s.split(/(\*\*[^*]+\*\*)/).filter(Boolean).map((p) => (p.startsWith("**") ? new TextRun({ text: p.slice(2, -2), bold: true }) : new TextRun(p)));
    if ((m = l.match(/^(#{1,4})\s+(.*)/))) return new Paragraph({ heading: m[1].length === 1 ? HeadingLevel.HEADING_1 : HeadingLevel.HEADING_2, children: runs(m[2]) });
    if ((m = l.match(/^\s*[-*•]\s+(.*)/))) return new Paragraph({ bullet: { level: 0 }, children: runs(m[1]) });
    return new Paragraph({ children: runs(l), spacing: { after: 120 } });
  });
  return new Uint8Array(await (await Packer.toBlob(new Document({ sections: [{ children }] }))).arrayBuffer());
}

function streamingOut() {
  const out = el(`<div class="ai-out streaming"></div>`);
  let text = "";
  let raf = 0;
  return {
    node: out,
    push(d) { text += d; if (!raf) raf = requestAnimationFrame(() => { raf = 0; out.innerHTML = mdToHtml(text); }); },
    set(t) { text = t; out.innerHTML = mdToHtml(text); },
    done() { out.classList.remove("streaming"); out.innerHTML = mdToHtml(text); },
    get text() { return text; },
  };
}

/** Langue de l'interface, au format attendu par les consignes données à l'IA. */
export const uiLangName = () => ({ en: "anglais", es: "espagnol" })[currentLang()] || "français";

const LANGS = [
  ["français", "Français"], ["anglais", "Anglais"], ["espagnol", "Espagnol"], ["allemand", "Allemand"], ["italien", "Italien"],
  ["portugais", "Portugais"], ["néerlandais", "Néerlandais"], ["arabe", "Arabe"], ["chinois simplifié", "Chinois"], ["japonais", "Japonais"],
  ["russe", "Russe"], ["turc", "Turc"], ["polonais", "Polonais"], ["coréen", "Coréen"],
];

// ---------------------------------------------------------------------
// Résumer
// ---------------------------------------------------------------------

function aiSummary(body, ctx) {
  const opts = { length: "medium", style: "mixed", lang: uiLangName() };
  const start = (file) => {
    body.innerHTML = "";
    body.append(fileHeader(file, () => { body.innerHTML = ""; aiSummary(body, ctx); }));
    const panel = el(`<div class="panel"><div class="opts" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:0 16px"></div>
      <button class="btn primary go">${icon("Sparkles", 16)}Résumer</button><div class="prog" style="margin-top:14px"></div><div class="res"></div></div>`);
    const grid = panel.querySelector(".opts");
    const picker = providerPicker();
    grid.append(picker.node);
    grid.append(field({ id: "length", label: "Longueur", type: "select", choices: [["short", "Court (quelques lignes)"], ["medium", "Moyen (une page)"], ["long", "Détaillé"]] }, opts.length, (v) => (opts.length = v)));
    grid.append(field({ id: "style", label: "Présentation", type: "select", choices: [["mixed", "Paragraphes et points clés"], ["bullets", "Points clés seulement"], ["prose", "Texte suivi"]] }, opts.style, (v) => (opts.style = v)));
    grid.append(field({ id: "lang", label: "Langue du résumé", type: "select", choices: [["same", "Celle du document"], ...LANGS] }, opts.lang, (v) => (opts.lang = v)));
    body.append(panel);
    const go = panel.querySelector(".go");
    let ctrl;
    go.onclick = async () => {
      if (ctrl) { ctrl.abort(); return; }
      ctrl = new AbortController();
      go.innerHTML = `${icon("CircleStop", 16)}Arrêter`;
      const prog = progressBox();
      panel.querySelector(".prog").replaceChildren(prog.node);
      const res = panel.querySelector(".res");
      res.innerHTML = "";
      const out = streamingOut();
      try {
        prog.set(null, "Lecture du document");
        const blocks = await extractBlocks(file, prog.set);
        if (!blocks.length) throw new Error("Aucun texte trouvé dans ce document. Si c'est un scan, passe-le d'abord dans l'outil OCR.");
        const lengthTxt = { short: "en 5 à 8 lignes", medium: "en une page environ", long: "de façon détaillée, section par section" }[opts.length];
        const styleTxt = { mixed: "Commence par un court paragraphe, puis liste les points clés avec des tirets.", bullets: "Uniquement une liste de points clés avec des tirets.", prose: "En texte suivi, sans liste." }[opts.style];
        const langTxt = opts.lang === "same" ? "dans la langue du document" : `en ${opts.lang}`;
        const system = "Tu es un assistant qui résume fidèlement des documents. N'invente rien. Réponds directement par le résumé, sans phrase d'introduction.";
        await withFallback(picker.get(), async (p) => {
          const chunks = chunkBlocks(blocks, maxChars(p));
          let source = blocksToText(chunks[0]);
          if (chunks.length > 1) {
            // Long document : on résume chaque partie, puis on fait le résumé des résumés.
            const parts = [];
            for (let i = 0; i < chunks.length; i++) {
              prog.set((i / chunks.length) * 90, `Lecture par l'IA : partie ${i + 1} / ${chunks.length}`);
              parts.push(await chat(p, { system, signal: ctrl.signal, messages: [{ role: "user", content: `Voici la partie ${i + 1} sur ${chunks.length} d'un document. Résume-la en gardant tous les faits importants (chiffres, noms, dates, conclusions), ${langTxt}.\n\n<document>\n${blocksToText(chunks[i])}\n</document>` }] }));
            }
            source = parts.map((t, i) => `## Partie ${i + 1}\n${t}`).join("\n\n");
          }
          prog.set(chunks.length > 1 ? 92 : null, `Rédaction du résumé avec ${p.name}`);
          res.replaceChildren(out.node);
          out.set("");
          await chat(p, { system, signal: ctrl.signal, onDelta: out.push, messages: [{ role: "user", content: `Résume ce document ${lengthTxt}, ${langTxt}. ${styleTxt}\n\n<document>\n${source}\n</document>` }] });
        }, (p) => { picker.set(p); toast(`On continue avec ${p.name}.`, 3500, "ArrowLeftRight"); });
        out.done();
        prog.node.remove();
        res.append(resultActions(() => out.text, `${stripExt(file.name)} - résumé`));
      } catch (e) {
        out.done();
        prog.node.remove();
        if (!ctrl.signal.aborted) res.append(el(`<div class="error">${esc(e.message || e)}</div>`));
      } finally {
        ctrl = null;
        go.innerHTML = `${icon("Sparkles", 16)}Résumer à nouveau`;
      }
    };
  };
  aiShell(body, ctx, { title: "Choisis le document à résumer", sub: "PDF, Word, texte ou page web. L'IA en extrait l'essentiel.", ic: "AlignLeft", onFile: start });
}

// ---------------------------------------------------------------------
// Traduire
// ---------------------------------------------------------------------

function aiTranslate(body, ctx) {
  const opts = { lang: uiLangName() === "anglais" ? "français" : "anglais", tone: "same" };
  const start = (file) => {
    body.innerHTML = "";
    body.append(fileHeader(file, () => { body.innerHTML = ""; aiTranslate(body, ctx); }));
    const panel = el(`<div class="panel"><div class="opts" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:0 16px"></div>
      <p class="muted" style="font-size:var(--fs-xs);margin:-4px 0 14px">Le document traduit est créé en Word, avec ses titres et ses paragraphes. Les images et la mise en page complexe (colonnes, tableaux) ne sont pas reprises.</p>
      <button class="btn primary go">${icon("Languages", 16)}Traduire</button><div class="prog" style="margin-top:14px"></div><div class="res"></div></div>`);
    const grid = panel.querySelector(".opts");
    const picker = providerPicker();
    grid.append(picker.node);
    grid.append(field({ id: "lang", label: "Traduire en", type: "select", choices: LANGS }, opts.lang, (v) => (opts.lang = v)));
    grid.append(field({ id: "tone", label: "Ton", type: "select", choices: [["same", "Garder le ton d'origine"], ["formal", "Plus formel"], ["simple", "Plus simple"]] }, opts.tone, (v) => (opts.tone = v)));
    body.append(panel);
    const go = panel.querySelector(".go");
    let ctrl;
    go.onclick = async () => {
      if (ctrl) { ctrl.abort(); return; }
      ctrl = new AbortController();
      go.innerHTML = `${icon("CircleStop", 16)}Arrêter`;
      const prog = progressBox();
      panel.querySelector(".prog").replaceChildren(prog.node);
      const res = panel.querySelector(".res");
      res.innerHTML = "";
      try {
        prog.set(null, "Lecture du document");
        const blocks = await extractBlocks(file, prog.set);
        if (!blocks.length) throw new Error("Aucun texte trouvé dans ce document. Si c'est un scan, passe-le d'abord dans l'outil OCR.");
        const toneTxt = { same: "Garde le ton et le registre d'origine.", formal: "Utilise un ton plus formel.", simple: "Utilise des phrases simples et claires." }[opts.tone];
        const system = `Tu es un traducteur professionnel. Tu traduis en ${opts.lang}. ${toneTxt} Chaque paragraphe commence par un repère comme [[12]] : recopie chaque repère tel quel au début de sa traduction, dans le même ordre, sans en ajouter ni en retirer. Ne réponds que par la traduction.`;
        const translated = new Array(blocks.length);
        const indexed = blocks.map((b, i) => ({ ...b, i }));
        let done = 0;
        await withFallback(picker.get(), async (p) => {
          // Sur le PC, de petits morceaux : la progression avance régulièrement et l'IA reste légère.
          const limit = Math.min(maxChars(p), isLocal(p) ? 1500 : 12000);
          const todo = indexed.filter((b) => translated[b.i] == null);
          const chunks = chunkBlocks(todo, limit);
          for (const chunk of chunks) {
            const text = chunk.map((b) => `[[${b.i}]] ${b.text}`).join("\n\n");
            // Avancement estimé pendant que l'IA écrit (sa réponse fait à peu près la longueur du texte).
            let got = 0;
            const show = () => {
              const part = Math.min(0.95, got / text.length) * chunk.length;
              const pct = ((done + part) / blocks.length) * 100;
              prog.set(pct, `Traduction avec ${p.name} : ${Math.floor(pct)} %`);
            };
            show();
            const answer = await chat(p, { system, signal: ctrl.signal, messages: [{ role: "user", content: text }], onDelta: (d) => { got += d.length; show(); } });
            const parts = answer.split(/\[\[(\d+)\]\]/);
            for (let k = 1; k < parts.length; k += 2) {
              const idx = +parts[k];
              if (idx in blocks) translated[idx] = (translated[idx] ? translated[idx] + " " : "") + parts[k + 1].trim();
            }
            // Un paragraphe oublié par l'IA : on le traduit seul.
            for (const b of chunk) {
              if (translated[b.i] == null) translated[b.i] = (await chat(p, { system: `Traduis en ${opts.lang}. ${toneTxt} Ne réponds que par la traduction.`, signal: ctrl.signal, messages: [{ role: "user", content: b.text }] })).trim();
            }
            done = translated.filter((t) => t != null).length;
          }
        }, (p) => { picker.set(p); toast(`On continue avec ${p.name}.`, 3500, "ArrowLeftRight"); });
        prog.set(100, "Création du document Word");
        const children = blocks.map((b, i) => new Paragraph({
          heading: b.heading === 1 ? HeadingLevel.HEADING_1 : b.heading === 2 ? HeadingLevel.HEADING_2 : undefined,
          children: [new TextRun(translated[i] || b.text)],
          spacing: { after: 120 },
        }));
        const bytes = new Uint8Array(await (await Packer.toBlob(new Document({ sections: [{ children }] }))).arrayBuffer());
        const name = `${stripExt(file.name)} (${opts.lang}).docx`;
        const path = await saveOutput(name, bytes);
        prog.node.remove();
        const preview = translated.slice(0, 6).filter(Boolean).map((t) => `<p>${esc(t)}</p>`).join("");
        const ok = el(`<div class="ai-out"><div class="banner" style="margin-bottom:12px">${icon("Check", 18)}<p>Traduction terminée : <b>${esc(name)}</b> est dans ton dossier DocIt.</p></div>${preview}${translated.length > 6 ? `<p class="muted"></p>` : ""}</div>`);
        res.append(ok, resultActions(() => translated.join("\n\n"), `${stripExt(file.name)} (${opts.lang})`, [["Afficher le fichier", "FolderOpen", () => revealFile(path)]]));
      } catch (e) {
        prog.node.remove();
        if (!ctrl.signal.aborted) res.append(el(`<div class="error">${esc(e.message || e)}</div>`));
      } finally {
        ctrl = null;
        go.innerHTML = `${icon("Languages", 16)}Traduire`;
      }
    };
  };
  aiShell(body, ctx, { title: "Choisis le document à traduire", sub: "PDF, Word, texte ou page web, dans presque toutes les langues.", ic: "Languages", onFile: start });
}

// ---------------------------------------------------------------------
// Discuter avec un document
// ---------------------------------------------------------------------

/** Quantité de texte du document envoyée à une IA sur le PC pour chaque question. */
export const LOCAL_CONTEXT = 3000;

const words = (s) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").match(/[a-z0-9]{3,}/g) || [];

/** Choisit les passages du document les plus utiles pour une question. */
// Mots trop courants pour aider à trouver le bon passage.
const STOP = new Set("les des une est sont pour par avec dans sur qui que quoi quel quelle quels quelles comment pourquoi combien elle ils elles nous vous leur leurs ses son sa mes mon tes ton cette ces cet aux pas plus mais donc car ainsi tout tous toute toutes fait faire etre avoir peux peut dit dire the and for with what which this that are was from have has how why".split(" "));

export function pickContext(chunks, question, limit) {
  const q = new Set(words(question).filter((w) => !STOP.has(w)));
  const scored = chunks.map((c, i) => {
    const w = words(c.text);
    let s = 0;
    for (const x of w) if (q.has(x)) s++;
    return { i, s: s / Math.sqrt(w.length + 1), c };
  });
  const picked = [];
  let size = 0;
  for (const x of [...scored].sort((a, b) => b.s - a.s)) {
    if (size + x.c.text.length > limit) continue;
    picked.push(x);
    size += x.c.text.length;
  }
  return picked.sort((a, b) => a.i - b.i).map((x) => x.c);
}

function aiChat(body, ctx) {
  const start = async (file) => {
    body.innerHTML = "";
    body.append(fileHeader(file, () => { body.innerHTML = ""; aiChat(body, ctx); }));
    const panel = el(`<div class="panel"><div class="pick"></div><div class="chat-log"></div>
      <div class="chat-input"><textarea rows="1" placeholder="Pose une question sur le document"></textarea>
      <button class="btn primary icon-only send" title="Envoyer">${icon("Send", 16)}</button></div>
      <p class="muted" style="font-size:var(--fs-xs);margin-top:8px">L'IA répond à partir du document. Vérifie les informations importantes.</p></div>`);
    const picker = providerPicker();
    panel.querySelector(".pick").append(picker.node);
    body.append(panel);
    const log = panel.querySelector(".chat-log");
    const ta = panel.querySelector("textarea");
    const send = panel.querySelector(".send");
    const say = (cls, html) => { const m = el(`<div class="chat-msg ${cls}">${html}</div>`); log.append(m); log.scrollTop = log.scrollHeight; return m; };

    const wait = say("bot", `<span class="muted">Lecture du document</span>`);
    let blocks;
    try {
      blocks = await extractBlocks(file);
      if (!blocks.length) throw new Error("Aucun texte trouvé dans ce document. Si c'est un scan, passe-le d'abord dans l'outil OCR.");
    } catch (e) {
      wait.innerHTML = `<span style="color:var(--danger)">${esc(e.message || e)}</span>`;
      return;
    }
    const full = blocksToText(blocks);
    wait.innerHTML = mdToHtml(`J'ai lu **${file.name}** (${blocks.length} paragraphes). Pose-moi ta question : je peux résumer, expliquer, retrouver une information ou comparer des passages.`);
    const pieces = chunkBlocks(blocks, 1500).map((c) => ({ text: blocksToText(c) }));
    // IA sur le PC : petits passages, pour n'envoyer que les plus utiles (bien plus rapide)
    const small = chunkBlocks(blocks, 600).map((c) => ({ text: blocksToText(c) }));
    const history = [];
    let ctrl;

    const ask = async () => {
      if (ctrl) { ctrl.abort(); return; }
      const q = ta.value.trim();
      if (!q) return;
      ta.value = "";
      ta.style.height = "";
      say("user", esc(q));
      const bot = say("bot", "");
      const out = streamingOut();
      bot.append(out.node);
      ctrl = new AbortController();
      send.innerHTML = icon("CircleStop", 16);
      try {
        const answer = await withFallback(picker.get(), async (p) => {
          out.set("");
          // Une IA sur le PC lit lentement : on ne lui donne qu'environ 3 000 caractères,
          // les passages du document qui répondent le mieux à la question.
          const local = isLocal(p);
          const limit = local ? LOCAL_CONTEXT : maxChars(p);
          const about = q + " " + history.slice(-2).map((h) => h.content).join(" ");
          const ctx = full.length <= limit * (local ? 1 : 0.8) ? full : pickContext(local ? small : pieces, about, local ? limit : limit * 0.7).map((c) => c.text).join("\n\n[…]\n\n");
          const system = `Tu réponds aux questions de l'utilisateur sur le document ci-dessous, en ${uiLangName()} sauf demande contraire. Appuie-toi uniquement sur le document ; si l'information n'y est pas, dis-le simplement. Sois clair et concis.\n\n<document nom="${file.name}">\n${ctx}\n</document>`;
          return chat(p, { system, signal: ctrl.signal, maxTokens: local ? 900 : undefined, onDelta: (d) => { out.push(d); log.scrollTop = log.scrollHeight; }, messages: [...history.slice(local ? -4 : -8), { role: "user", content: q }] });
        }, (p) => { picker.set(p); toast(`On continue avec ${p.name}.`, 3500, "ArrowLeftRight"); });
        out.done();
        history.push({ role: "user", content: q }, { role: "assistant", content: answer });
      } catch (e) {
        out.done();
        if (!ctrl.signal.aborted) bot.innerHTML = `<span style="color:var(--danger)">${esc(e.message || e)}</span>`;
        else if (!out.text) bot.remove();
      } finally {
        ctrl = null;
        send.innerHTML = icon("Send", 16);
      }
    };
    send.onclick = ask;
    ta.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); ask(); } });
    ta.addEventListener("input", () => { ta.style.height = "auto"; ta.style.height = `${Math.min(160, ta.scrollHeight)}px`; });
    setTimeout(() => ta.focus(), 50);
  };
  aiShell(body, ctx, { title: "Choisis le document", sub: "Ensuite, pose tes questions à l'IA comme dans une discussion.", ic: "MessageSquare", onFile: start });
}

export const aiTools = {
  "ai-summary": aiSummary,
  "ai-translate": aiTranslate,
  "ai-chat": aiChat,
};
