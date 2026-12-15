// Assistant DocIt (l'IA choisit les outils à partir d'une phrase), recherche dans les documents,
// demande de signature.

import { PDFDocument, rgb, StandardFonts } from "pdf-lib";
import { TOOLS, toolById, catById } from "../registry.js";
import { settings } from "../settings.js";
import { isApp, invoke, pickFolder, pickFiles, readBytes, revealFile, openFolder, stripExt, extOf } from "../platform.js";
import { el, esc, toast, banner, fmtSize, loaderHtml } from "../ui.js";
import { icon } from "../icons.js";
import { providers, providerPicker, noProviderPanel, chat, mdToHtml } from "../ai.js";
import { extractBlocks, uiLangName } from "./ai.js";
import { IMPLS } from "../toolpage.js";

const norm = (s) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

// ---------------------------------------------------------------------
// Assistant DocIt
// ---------------------------------------------------------------------

function assistant(body, ctx) {
  if (!providers().length) { body.append(noProviderPanel()); return; }
  let files = ctx.initialFiles || [];
  const picker = providerPicker();
  const ui = el(`<div class="tool-layout"><div class="panel">
      <div class="field"><label>Que veux-tu faire ?</label><textarea class="input q" rows="3" placeholder="Par exemple : réduis ces photos à 1080 pixels puis mets-les dans un PDF"></textarea></div>
      <div class="row"><button class="btn ghost small add">${icon("Plus", 14)}Ajouter des fichiers</button><span class="muted fl" style="font-size:var(--fs-xs);flex:1"></span><button class="btn primary go">${icon("Send", 15)}Demander</button></div>
      <div class="as-out"></div></div>
    <div class="panel"><h3>Comment ça marche</h3><p class="muted" style="font-size:var(--fs-sm)">Décris ce que tu veux en une phrase. L'assistant choisit le ou les outils DocIt qui conviennent et prépare tout. Tu vérifies avant de lancer.</p></div></div>`);
  ui.querySelector(".panel:last-child").prepend(picker.node);
  body.append(ui);
  const fl = ui.querySelector(".fl"), out = ui.querySelector(".as-out");
  const showFiles = () => (fl.textContent = files.length ? `${files.length} fichier${files.length > 1 ? "s" : ""} : ${files.map((f) => f.name).slice(0, 3).join(", ")}${files.length > 3 ? ", etc." : ""}` : "");
  const addF = (items) => { files = [...files, ...items]; showFiles(); };
  ctx.setDropHandler(addF);
  ui.querySelector(".add").onclick = async () => addF(await pickFiles({ multiple: true }));
  showFiles();
  const catalog = TOOLS.filter((t) => t.ready && t.id !== "ai-assistant").map((t) => `${t.id} : ${t.name} (${t.desc})${IMPLS[t.id]?.options?.length ? ` [options : ${IMPLS[t.id].options.map((o) => `${o.id}${o.choices ? `=${o.choices.map((c) => c[0]).join("|")}` : ""}`).join(", ")}]` : ""}`).join("\n");
  const go = ui.querySelector(".go");
  go.onclick = async () => {
    const q = ui.querySelector(".q").value.trim();
    if (!q) return toast("Écris ce que tu veux faire.");
    go.disabled = true;
    out.innerHTML = `<p class="muted" style="margin-top:16px">${loaderHtml(true)} L'assistant réfléchit</p>`;
    const system = `Tu es l'assistant de DocIt, une application de bureau d'outils de fichiers. Voici les outils disponibles (identifiant : nom (description) [options]) :\n${catalog}\n\nRéponds UNIQUEMENT avec un objet JSON, sans texte autour, de la forme :\n{"etapes":[{"outil":"identifiant","options":{"id":"valeur"}}],"explication":"une ou deux phrases simples en français, en tutoyant"}\nUtilise 1 à 4 étapes, dans l'ordre. Si aucun outil ne convient, renvoie "etapes":[] et explique pourquoi.`;
    const user = `${q}${files.length ? `\nFichiers choisis : ${files.map((f) => f.name).join(", ")}` : ""}`;
    try {
      const text = String(await chat(picker.get(), { system, messages: [{ role: "user", content: user }], maxTokens: 600 }));
      const json = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
      const steps = (json.etapes || []).filter((s) => toolById(s.outil)?.ready);
      out.innerHTML = "";
      out.append(el(`<div class="ai-out" style="margin-top:16px">${mdToHtml(json.explication || "")}</div>`));
      if (!steps.length) return;
      const chain = el(`<div class="auto-card" style="margin-top:12px"><div class="steps"></div><div class="row" style="margin-top:12px"></div></div>`);
      steps.forEach((s, i) => {
        const t = toolById(s.outil);
        if (i) chain.querySelector(".steps").append(el(`<span class="muted">${icon("ChevronRight", 14)}</span>`));
        chain.querySelector(".steps").append(el(`<span class="step" style="--c:${catById(t.cat).color}">${icon(t.icon, 14)}${esc(t.name)}</span>`));
      });
      const acts = chain.querySelector(".row");
      const first = el(`<button class="btn primary small">${icon("Play", 14)}${steps.length > 1 ? "Ouvrir le premier outil" : "Ouvrir l'outil"}</button>`);
      first.onclick = () => ctx.openTool(steps[0].outil, files.length ? files : null, steps[0].options);
      acts.append(first);
      const chainable = steps.every((s) => IMPLS[s.outil] && !IMPLS[s.outil].noFiles && (!IMPLS[s.outil].custom || IMPLS[s.outil].chainable));
      if (steps.length > 1 && chainable) {
        const save = el(`<button class="btn ghost small">${icon("Workflow", 14)}Créer cet enchaînement</button>`);
        save.onclick = () => {
          const wf = { id: `wf${Date.now().toString(36)}`, name: q.slice(0, 50), steps: steps.map((s) => ({ tool: s.outil, opts: s.options || {} })) };
          settings.set("workflows", [...(settings.get("workflows") || []), wf]);
          toast("Enchaînement créé. Retrouve-le dans Automatisations.", 4000, "Check");
          location.hash = "#/auto";
        };
        acts.append(save);
      }
      out.append(chain);
    } catch (e) {
      out.innerHTML = `<div class="error">L'assistant n'a pas pu répondre. ${esc(String(e?.message || e).slice(0, 200))}</div>`;
    } finally { go.disabled = false; }
  };
}

// ---------------------------------------------------------------------
// Rechercher dans mes documents
// ---------------------------------------------------------------------

const DOCS = ["pdf", "docx", "txt", "md", "html", "htm", "rtf", "csv"];

function docSearch(body) {
  if (!isApp) { body.append(banner("Cet outil fonctionne uniquement dans l'application DocIt installée.")); return; }
  let index = [], folder = "";
  const ui = el(`<div><div class="panel">
      <div class="row"><button class="btn primary pick">${icon("FolderOpen", 16)}Choisir un dossier</button><span class="muted st" style="font-size:var(--fs-sm);flex:1">DocIt lit les PDF, Word, textes et pages web du dossier (et des sous-dossiers).</span></div>
      <label class="composer" style="margin-top:16px">${icon("Search", 18)}<input class="q" placeholder="Mots à chercher, ou une question" disabled/></label>
      <div class="row" style="margin-top:10px"><button class="btn ghost small ask" disabled>${icon("Sparkles", 14)}Demander à l'IA</button><span class="muted" style="font-size:var(--fs-xs)">L'IA répond à partir des passages trouvés.</span></div></div>
    <div class="ds-ai"></div><div class="ds-res" style="margin-top:16px"></div></div>`);
  body.append(ui);
  const st = ui.querySelector(".st"), q = ui.querySelector(".q"), res = ui.querySelector(".ds-res");
  ui.querySelector(".ask").hidden = !providers().length;
  ui.querySelector(".pick").onclick = async () => {
    const d = await pickFolder({ title: "Dossier où chercher" });
    if (!d) return;
    folder = d; index = [];
    const list = (await invoke("scan_files", { path: d })).filter((f) => DOCS.includes(extOf(f.name)) && f.size < 60e6).slice(0, 400);
    for (const [i, f] of list.entries()) {
      st.textContent = `Lecture ${i + 1} / ${list.length} : ${f.name}`;
      try {
        const blocks = await extractBlocks({ name: f.name, path: f.path });
        index.push({ f, blocks: blocks.map((b) => b.text), low: blocks.map((b) => norm(b.text)) });
      } catch {}
    }
    st.textContent = `${index.length} documents lus dans ${d.split(/[\\/]/).pop()}.`;
    q.disabled = false; ui.querySelector(".ask").disabled = false;
    q.focus();
  };
  const search = () => {
    const words = norm(q.value).split(/\s+/).filter((w) => w.length > 2);
    res.innerHTML = "";
    if (!words.length) return [];
    const hits = [];
    for (const d of index) {
      let score = 0;
      const passages = [];
      d.low.forEach((t, i) => {
        const s = words.reduce((n, w) => n + (t.split(w).length - 1), 0);
        if (s) { score += s; passages.push({ i, s }); }
      });
      if (norm(d.f.name).includes(words.join(" "))) score += 5;
      if (score) hits.push({ d, score, passages: passages.sort((a, b) => b.s - a.s).slice(0, 3) });
    }
    hits.sort((a, b) => b.score - a.score);
    if (!hits.length) res.append(el(`<div class="empty">Rien trouvé pour « ${esc(q.value)} ».</div>`));
    for (const h of hits.slice(0, 50)) {
      const mark = (t) => { let s = esc(t.length > 260 ? t.slice(0, 260) + " (suite)" : t); for (const w of words) s = s.replace(new RegExp(`(${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "gi"), "<mark>$1</mark>"); return s; };
      const r = el(`<div class="hist-row" style="align-items:flex-start"><div class="txt"><b class="no-i18n">${esc(h.d.f.name)}</b> <span class="muted" style="font-size:var(--fs-xs)">${fmtSize(h.d.f.size)}</span>
        ${h.passages.map((p) => `<p class="muted no-i18n" style="white-space:normal">${mark(h.d.blocks[p.i])}</p>`).join("")}</div>
        <div class="acts"><button class="btn ghost small open">Ouvrir</button><button class="btn ghost small icon-only show" title="Afficher">${icon("FolderOpen", 13)}</button></div></div>`);
      r.querySelector(".open").onclick = () => openFolder(h.d.f.path);
      r.querySelector(".show").onclick = () => revealFile(h.d.f.path);
      res.append(r);
    }
    return hits;
  };
  let t;
  q.oninput = () => { clearTimeout(t); t = setTimeout(search, 200); };
  ui.querySelector(".ask").onclick = async () => {
    const hits = search();
    const box = ui.querySelector(".ds-ai");
    if (!hits.length) return toast("Aucun passage trouvé pour répondre.");
    const p = providers()[0] && providerPicker().get();
    const context = hits.slice(0, 8).flatMap((h) => h.passages.map((x) => `[${h.d.f.name}] ${h.d.blocks[x.i]}`)).join("\n\n").slice(0, 12000);
    box.innerHTML = `<div class="panel" style="margin-top:16px"><div class="ai-out streaming"></div></div>`;
    const outEl = box.querySelector(".ai-out");
    let acc = "";
    try {
      await chat(p, { system: `Réponds en ${uiLangName()}, simplement, à partir des passages fournis. Cite le nom du document entre crochets. Si la réponse n'y est pas, dis-le.`, messages: [{ role: "user", content: `Question : ${q.value}\n\nPassages :\n${context}` }], onDelta: (d) => { acc += d; outEl.innerHTML = mdToHtml(acc); } });
    } catch (e) { outEl.innerHTML = `<div class="error">${esc(String(e?.message || e).slice(0, 200))}</div>`; }
    outEl.classList.remove("streaming");
  };
}

// ---------------------------------------------------------------------
// Demande de signature : zones à signer dans le PDF
// ---------------------------------------------------------------------

const signRequest = {
  accept: [".pdf"], multiple: false, action: "Préparer le PDF",
  options: [
    { id: "who", label: "Personnes qui doivent signer (une par ligne)", type: "textarea", default: "", rows: 3, placeholder: "Marie Dupont\nJean Martin" },
    { id: "page", label: "Page des signatures", type: "select", default: "last", choices: [["last", "Dernière page"], ["first", "Première page"], ["all", "Toutes les pages (paraphe)"]] },
    { id: "pos", label: "Emplacement", type: "select", default: "br", choices: [["br", "En bas à droite"], ["bl", "En bas à gauche"], ["row", "En bas, côte à côte"]] },
    { id: "date", label: "Ajouter un champ « Date » et « Lu et approuvé »", type: "checkbox", default: true },
  ],
  hint: "DocIt ajoute des zones à remplir pour chaque personne. Envoie ensuite le PDF par e-mail : chacun le signe avec DocIt (Signer PDF), Adobe Reader ou le navigateur, puis te le renvoie.",
  async run({ files, opts }) {
    const names = (opts.who || "").split(/\n|,/).map((s) => s.trim()).filter(Boolean);
    if (!names.length) throw new Error("Indique au moins une personne qui doit signer.");
    const doc = await PDFDocument.load(await readBytes(files[0]), { ignoreEncryption: true });
    const form = doc.getForm();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const pages = doc.getPages();
    const targets = opts.page === "all" ? pages.map((_, i) => i) : [opts.page === "first" ? 0 : pages.length - 1];
    const safe = (s) => s.replace(/[^\x20-\x7E\xA0-\xFF]/g, "?");
    for (const pi of targets) {
      const page = pages[pi];
      const { width } = page.getSize();
      const W = opts.page === "all" ? 120 : 190, H = opts.page === "all" ? 40 : 60, gap = 14, margin = 40;
      names.forEach((n, k) => {
        let x, y;
        if (opts.pos === "row") { x = margin + k * (W + gap); y = margin + (opts.date ? 30 : 0); }
        else { x = opts.pos === "br" ? width - margin - W : margin; y = margin + (opts.date ? 30 : 0) + k * (H + (opts.date ? 52 : 24)); }
        page.drawText(safe(`${opts.page === "all" ? "Paraphe" : "Signature"} : ${n}`), { x, y: y + H + 4, size: 8, font, color: rgb(0.35, 0.38, 0.45) });
        const f = form.createTextField(`signature_${pi + 1}_${k + 1}`);
        f.enableMultiline();
        f.addToPage(page, { x, y, width: W, height: H, borderColor: rgb(0.18, 0.53, 0.87), borderWidth: 1, backgroundColor: rgb(0.96, 0.98, 1) });
        if (opts.date && opts.page !== "all") {
          const d = form.createTextField(`date_${pi + 1}_${k + 1}`);
          d.addToPage(page, { x, y: y - 26, width: W, height: 18, borderColor: rgb(0.7, 0.74, 0.8), borderWidth: 0.5 });
          page.drawText("Date et « Lu et approuvé »", { x, y: y - 34, size: 6.5, font, color: rgb(0.45, 0.48, 0.55) });
        }
      });
    }
    return [{ name: `${stripExt(files[0].name)} (à signer).pdf`, bytes: await doc.save() }];
  },
};

export const assistTools = { "pdf-sign-request": signRequest };
export const assistCustom = { "ai-assistant": assistant, "doc-search": docSearch };
