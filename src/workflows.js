// Automatisations : enchaînements d'outils (ex. Word → PDF → compresser) et dossiers surveillés
// (chaque fichier déposé dans un dossier passe tout seul dans un enchaînement).

import { emptyState } from "./anim/index.js";
import { TOOLS, toolById, catById } from "./registry.js";
import { settings } from "./settings.js";
import { isApp, invoke, pickFiles, pickFolder, outputDir, joinPath, extOf, setDestOverride, revealFile, openFolder, itemFromPath } from "./platform.js";
import { el, esc, field, modal, toast, undoToast, progressBox, dropzone, banner } from "./ui.js";
import { icon } from "./icons.js";
import { IMPLS, saveAll, showResult, loadTools } from "./toolpage.js";
import { addHistory } from "./history.js";
import { setMenu } from "./contextmenu.js";

// ---------------------------------------------------------------------
// Données
// ---------------------------------------------------------------------

export const workflows = () => settings.get("workflows") || [];
export const workflowById = (id) => workflows().find((w) => w.id === id);
const saveWorkflows = (list) => settings.set("workflows", list);
export const watches = () => settings.get("watches") || [];
const saveWatches = (list) => settings.set("watches", list);

/** Outils utilisables dans un enchaînement (ceux qui prennent des fichiers et en créent). */
export const chainTools = () => TOOLS.filter((t) => t.ready && IMPLS[t.id] && !IMPLS[t.id].noFiles && (!IMPLS[t.id].custom || IMPLS[t.id].chainable));

const defaultsOf = (impl) => Object.fromEntries((impl.options || []).map((o) => [o.id, o.default]));
const accepts = (impl, name) => !impl.accept?.length || impl.accept.includes(`.${extOf(name)}`);

// ---------------------------------------------------------------------
// Exécution
// ---------------------------------------------------------------------

/**
 * Fait passer des fichiers dans toutes les étapes. Les fichiers intermédiaires vont dans un
 * dossier temporaire ; seuls les résultats de la dernière étape sont enregistrés.
 * finalDir : dossier des résultats (null = dossier habituel).
 */
export async function runWorkflow(wf, files, { progress = () => {}, finalDir = null } = {}) {
  await loadTools();
  const steps = wf.steps.filter((s) => IMPLS[s.tool]);
  if (!steps.length) throw new Error("Cet enchaînement n'a aucune étape.");
  const tmp = isApp ? joinPath(await invoke("temp_dir"), `chain-${Date.now()}`) : "";
  let current = files;
  let saved = [];
  try {
    for (const [i, step] of steps.entries()) {
      const impl = IMPLS[step.tool];
      const name = toolById(step.tool)?.name || step.tool;
      const ok = current.filter((f) => accepts(impl, f.name));
      if (!ok.length) throw new Error(`Étape ${i + 1} (${name}) : aucun fichier ne convient. Formats acceptés : ${(impl.accept || []).join(", ")}`);
      const opts = { ...defaultsOf(impl), ...(step.opts || {}) };
      const say = (p, m) => progress(((i + (p ?? 0) / 100) / steps.length) * 100, `${i + 1}/${steps.length} · ${name}${m ? ` : ${m}` : ""}`);
      // un outil qui ne prend qu'un fichier est lancé pour chaque fichier
      const groups = impl.multiple ? [ok] : ok.map((f) => [f]);
      const outputs = [];
      const last = i === steps.length - 1;
      // Le bon dossier dès le lancement : les outils vidéo (ffmpeg) écrivent eux-mêmes leur fichier pendant le traitement.
      setDestOverride(last ? finalDir : tmp);
      try {
        for (const g of groups) outputs.push(...(await impl.run({ files: g, opts, progress: say, setJob: () => {} })));
        saved = await saveAll(outputs);
      } finally { setDestOverride(null); }
      current = saved.map((s) => ({ name: s.name, path: s.path, size: s.bytes?.length || 0, file: !isApp && s.bytes ? new File([s.bytes], s.name) : undefined }));
    }
  } finally {
    setDestOverride(null);
  }
  return saved;
}

// ---------------------------------------------------------------------
// Dossiers surveillés (tant que DocIt est ouvert)
// ---------------------------------------------------------------------

const seen = new Map();    // id du dossier → Map(chemin → "taille:date")
const pending = new Map(); // chemin → { sig, n } : on attend que le fichier ne change plus
let timer = null;
let busy = false;
const queue = [];
const watchListeners = new Set();
export const onWatchActivity = (fn) => watchListeners.add(fn);

export function startWatching() {
  if (!isApp || timer) return;
  timer = setInterval(poll, 4000);
  poll(true);
}

async function poll(first = false) {
  for (const w of watches()) {
    if (!w.enabled || !w.folder || !workflowById(w.workflow)) continue;
    let list;
    try { list = await invoke("list_dir", { path: w.folder }); } catch { continue; }
    let known = seen.get(w.id);
    if (!known) {
      // au démarrage, les fichiers déjà présents ne sont pas traités
      known = new Map(list.map((f) => [f.path, `${f.size}:${f.modified}`]));
      seen.set(w.id, known);
      continue;
    }
    for (const f of list) {
      const sig = `${f.size}:${f.modified}`;
      if (known.get(f.path) === sig) continue;
      // résultat écrit par DocIt lui-même dans ce dossier : jamais retraité (sinon boucle sans fin)
      if (known.get(f.path) === "self") { known.set(f.path, sig); continue; }
      if (f.name.startsWith("~$") || /\.(part|crdownload|tmp)$/i.test(f.name)) continue;
      // le fichier doit être stable sur deux passages (copie terminée)
      const p = pending.get(f.path);
      if (!p || p.sig !== sig) { pending.set(f.path, { sig }); continue; }
      pending.delete(f.path);
      known.set(f.path, sig);
      queue.push({ w, f });
    }
  }
  if (!first) drain();
}

async function drain() {
  if (busy) return;
  busy = true;
  try {
    while (queue.length) {
      const { w, f } = queue.shift();
      const wf = workflowById(w.workflow);
      if (!wf) continue;
      const first = IMPLS[wf.steps[0]?.tool];
      if (first && !accepts(first, f.name)) continue;
      watchListeners.forEach((fn) => fn({ state: "start", file: f.name, watch: w }));
      try {
        const outDir = w.outDir || joinPath(await outputDir(), wf.name.replace(/[\\/:*?"<>|]/g, "-"));
        const saved = await runWorkflow(wf, [itemFromPath(f.path)], { finalDir: outDir });
        addHistory({ tool: wf.steps.length === 1 ? wf.steps[0].tool : "", workflow: wf.id, label: wf.name, inputs: [f], outputs: saved, source: "watch" });
        toast(`${f.name} : traité par « ${wf.name} ».`, 4000, "Check");
        watchListeners.forEach((fn) => fn({ state: "done", file: f.name, watch: w }));
        // le résultat ne doit pas être repris s'il est écrit dans le même dossier
        for (const s of saved) seen.get(w.id)?.set(s.path, "self");
      } catch (e) {
        toast(`${f.name} : ${e?.message || e}`, 8000, "TriangleAlert");
        watchListeners.forEach((fn) => fn({ state: "error", file: f.name, watch: w }));
      }
    }
  } finally {
    busy = false;
  }
}

// ---------------------------------------------------------------------
// Page « Automatisations »
// ---------------------------------------------------------------------

export function renderAutomations(view, rerun = null) {
  const page = el(`<div class="page" style="max-width:56rem">
    <div class="tool-head"><div class="tile">${icon("Workflow", 24)}</div>
      <div><h1>Automatisations</h1><p>Enchaîne plusieurs outils d'un coup, ou laisse DocIt traiter tout seul les fichiers d'un dossier.</p></div></div>
    <div class="section-head">${icon("Workflow", 18)}<h2>Enchaînements</h2></div>
    <p class="muted" style="margin:-6px 0 12px">Par exemple : Word en PDF, puis compresser, puis ajouter un filigrane.</p>
    <div class="wf-list"></div>
    <button class="btn primary new-wf">${icon("Plus", 16)}Créer un enchaînement</button>
    <div class="section-head" style="margin-top:32px">${icon("FolderSearch", 18)}<h2>Dossiers surveillés</h2></div>
    <p class="muted" style="margin:-6px 0 12px">Chaque nouveau fichier déposé dans le dossier passe tout seul dans l'enchaînement choisi, tant que DocIt est ouvert.</p>
    <div class="watch-list"></div>
    <button class="btn ghost new-watch">${icon("Plus", 16)}Surveiller un dossier</button></div>`);
  view.append(page);
  if (!isApp) page.querySelector(".new-watch").before(banner("Les dossiers surveillés fonctionnent uniquement dans l'application DocIt installée."));

  const drawWf = () => {
    const box = page.querySelector(".wf-list");
    box.innerHTML = "";
    if (!workflows().length) box.append(emptyState("automations", { small: true, actions: [{ label: "Créer une automatisation", icon: "Plus", onClick: () => editWorkflow(null, drawWf) }] }));
    for (const wf of workflows()) box.append(wfCard(wf));
    page.querySelector(".new-wf").hidden = !workflows().length;
  };
  const drawWatch = () => {
    const box = page.querySelector(".watch-list");
    box.innerHTML = "";
    if (!watches().length) box.append(el(`<div class="empty" style="margin-bottom:12px">Aucun dossier surveillé.</div>`));
    for (const w of watches()) box.append(watchCard(w));
  };

  function wfCard(wf) {
    const c = el(`<div class="auto-card"><div class="head">${icon("Workflow", 18)}<b class="no-i18n">${esc(wf.name)}</b>
      <button class="btn primary small run">${icon("Play", 14)}Lancer</button>
      <button class="btn ghost small edit">Modifier</button>
      <button class="btn ghost small icon-only del" title="Supprimer">${icon("Trash2", 15)}</button></div>
      <div class="steps"></div><div class="body"></div></div>`);
    const steps = c.querySelector(".steps");
    wf.steps.forEach((s, i) => {
      const t = toolById(s.tool);
      if (!t) return;
      if (i) steps.append(el(`<span class="muted">${icon("ChevronRight", 14)}</span>`));
      steps.append(el(`<span class="step" style="--c:${catById(t.cat).color}">${icon(t.icon, 14)}${esc(t.name)}</span>`));
    });
    c.querySelector(".run").onclick = () => runPanel(wf, c.querySelector(".body"));
    c.querySelector(".edit").onclick = () => editWorkflow(wf, () => { drawWf(); drawWatch(); });
    c.querySelector(".del").onclick = () => {
      const oldW = workflows(), oldWatch = watches();
      saveWorkflows(oldW.filter((x) => x.id !== wf.id));
      saveWatches(oldWatch.filter((w) => w.workflow !== wf.id));
      drawWf(); drawWatch();
      undoToast(`Enchaînement « ${wf.name} » supprimé`, () => { saveWorkflows(oldW); saveWatches(oldWatch); drawWf(); drawWatch(); });
    };
    return c;
  }

  function runPanel(wf, box) {
    box.innerHTML = "";
    const first = IMPLS[wf.steps[0]?.tool];
    const dz = dropzone("Choisis les fichiers", `ou dépose-les ici · ${(first?.accept || []).join(" ")}`, "Choisir des fichiers");
    dz.style.marginTop = "12px";
    const go = async (items) => {
      if (!items?.length) return;
      box.innerHTML = "";
      const p = progressBox();
      box.append(p.node);
      try {
        const saved = await runWorkflow(wf, items, { progress: (pct, m) => p.set(pct, m) });
        addHistory({ tool: wf.steps.length === 1 ? wf.steps[0].tool : "", workflow: wf.id, label: wf.name, inputs: items, outputs: saved });
        const res = el(`<div></div>`);
        box.innerHTML = "";
        box.append(res);
        showResult(res, saved, null, { skipHistory: true });
      } catch (e) {
        box.innerHTML = "";
        box.append(el(`<div class="error">${esc(e?.message || e)}</div>`));
      }
    };
    dz.onclick = async () => go(await pickFiles({ accept: first?.accept, multiple: true }));
    box.append(dz);
    box.__go = go;
    setDrop(go);
  }

  function watchCard(w) {
    const wf = workflowById(w.workflow);
    const c = el(`<div class="auto-card"><div class="head">${icon("FolderSearch", 18)}<b class="no-i18n">${esc(w.folder)}</b>
      <label class="switch" title="Activer"><input type="checkbox" ${w.enabled ? "checked" : ""}/><span></span></label>
      <button class="btn ghost small edit">Modifier</button>
      <button class="btn ghost small icon-only del" title="Supprimer">${icon("Trash2", 15)}</button></div>
      <div class="meta"><span>Enchaînement : </span><b class="no-i18n">${esc(wf?.name || "?")}</b></div>
      <div class="meta"><span>Résultats : </span><span class="no-i18n out"></span></div></div>`);
    (async () => { c.querySelector(".out").textContent = w.outDir || (isApp ? joinPath(await outputDir(), wf?.name || "") : ""); })();
    c.querySelector("input").onchange = (e) => { saveWatches(watches().map((x) => (x.id === w.id ? { ...x, enabled: e.target.checked } : x))); seen.delete(w.id); };
    c.querySelector(".edit").onclick = () => editWatch(w, drawWatch);
    c.querySelector(".del").onclick = () => { saveWatches(watches().filter((x) => x.id !== w.id)); seen.delete(w.id); drawWatch(); };
    return c;
  }

  page.querySelector(".new-wf").onclick = () => editWorkflow(null, drawWf);
  page.querySelector(".new-watch").onclick = () => {
    if (!workflows().length) { toast("Crée d'abord un enchaînement (il peut n'avoir qu'une seule étape)."); return; }
    editWatch(null, drawWatch);
  };
  drawWf();
  drawWatch();
  if (rerun) {
    const wf = workflowById(rerun.wf);
    const i = workflows().indexOf(wf);
    const card = page.querySelectorAll(".wf-list .auto-card")[i];
    if (wf && card) { runPanel(wf, card.querySelector(".body")); card.scrollIntoView({ block: "center" }); card.querySelector(".body").__go?.(rerun.files); }
  }
}

let setDrop = () => {};
/** La page reçoit les fichiers déposés (branché par main.js). */
export const setAutomationDrop = (fn) => (setDrop = fn);

/** Fenêtre de création / modification d'un enchaînement. */
function editWorkflow(existing, onSaved) {
  const wf = existing ? structuredClone(existing) : { id: `wf${Date.now().toString(36)}`, name: "", steps: [] };
  const tools = chainTools();
  const body = el(`<div>
    <label class="field"><span>Nom de l'enchaînement</span><input type="text" class="name" placeholder="Ex. : Factures en PDF léger"/></label>
    <div class="steps-edit"></div>
    <button class="btn ghost small add" type="button">${icon("Plus", 14)}Ajouter une étape</button></div>`);
  body.querySelector(".name").value = wf.name;
  body.querySelector(".name").oninput = (e) => (wf.name = e.target.value);

  const draw = () => {
    const box = body.querySelector(".steps-edit");
    box.innerHTML = "";
    wf.steps.forEach((s, i) => {
      const impl = IMPLS[s.tool];
      const st = el(`<div class="step-edit"><div class="top"><span class="n">${i + 1}</span>
        <select>${tools.map((t) => `<option value="${t.id}" ${t.id === s.tool ? "selected" : ""}>${esc(t.name)}</option>`).join("")}</select>
        <button class="btn ghost small icon-only up" title="Monter" ${i ? "" : "disabled"}>${icon("ChevronUp", 15)}</button>
        <button class="btn ghost small icon-only x" title="Retirer">${icon("X", 15)}</button></div><div class="opts"></div></div>`);
      st.querySelector("select").onchange = (e) => { s.tool = e.target.value; s.opts = defaultsOf(IMPLS[s.tool]); draw(); };
      st.querySelector(".x").onclick = () => { wf.steps.splice(i, 1); draw(); };
      st.querySelector(".up").onclick = () => { wf.steps.splice(i - 1, 0, ...wf.steps.splice(i, 1)); draw(); };
      const opts = st.querySelector(".opts");
      const drawOpts = () => {
        opts.innerHTML = "";
        for (const o of impl.options || []) {
          if (o.showIf && !o.showIf(s.opts)) continue;
          opts.append(field(o, s.opts[o.id], (v) => { s.opts[o.id] = v; if ((impl.options || []).some((x) => x.showIf)) drawOpts(); }));
        }
      };
      s.opts = { ...defaultsOf(impl), ...(s.opts || {}) };
      drawOpts();
      box.append(st);
    });
  };
  body.querySelector(".add").onclick = () => {
    const prev = wf.steps.at(-1);
    // propose un outil qui accepte ce que l'étape précédente produit (souvent du PDF)
    const pick = tools.find((t) => !prev || IMPLS[t.id].accept?.includes(".pdf")) || tools[0];
    wf.steps.push({ tool: pick.id, opts: defaultsOf(IMPLS[pick.id]) });
    draw();
  };
  if (!wf.steps.length) body.querySelector(".add").click();
  draw();

  modal({
    title: existing ? "Modifier l'enchaînement" : "Créer un enchaînement",
    icon: "Workflow",
    wide: true,
    body,
    actions: [
      { label: "Annuler" },
      { label: "Enregistrer", primary: true, onClick: () => {
        if (!wf.name.trim()) { toast("Donne un nom à l'enchaînement."); return false; }
        if (!wf.steps.length) { toast("Ajoute au moins une étape."); return false; }
        const list = workflows();
        const i = list.findIndex((x) => x.id === wf.id);
        if (i >= 0) list[i] = wf; else list.push(wf);
        saveWorkflows([...list]);
        onSaved();
      } },
    ],
  });
}

/** Fenêtre « Surveiller un dossier ». */
function editWatch(existing, onSaved) {
  const w = existing ? { ...existing } : { id: `w${Date.now().toString(36)}`, folder: "", workflow: workflows()[0]?.id, outDir: "", enabled: true };
  const body = el(`<div>
    <div class="field"><span>Dossier à surveiller</span><div class="dir-row"><code class="folder"></code><button class="btn ghost small pick" type="button">Choisir</button></div></div>
    <label class="field"><span>Enchaînement à appliquer</span><select class="wf no-i18n">${workflows().map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join("")}</select></label>
    <div class="field"><span>Où enregistrer les résultats</span><div class="dir-row"><code class="out"></code><button class="btn ghost small pick-out" type="button">Choisir</button></div></div>
    <p class="muted" style="font-size:var(--fs-xs)">Les fichiers déjà présents dans le dossier ne sont pas touchés : seuls les nouveaux sont traités. Les originaux sont gardés.</p></div>`);
  const $ = (s) => body.querySelector(s);
  const show = async () => {
    $(".folder").textContent = w.folder || "Aucun dossier choisi";
    $(".out").textContent = w.outDir || (isApp ? joinPath(await outputDir(), workflowById(w.workflow)?.name || "") : "");
  };
  $(".wf").value = w.workflow;
  $(".wf").onchange = (e) => { w.workflow = e.target.value; show(); };
  $(".pick").onclick = async () => { const d = await pickFolder({ title: "Dossier à surveiller", defaultPath: w.folder || undefined }); if (d) { w.folder = d; show(); } };
  $(".pick-out").onclick = async () => { const d = await pickFolder({ title: "Où enregistrer les résultats ?", defaultPath: w.outDir || undefined }); if (d) { w.outDir = d; show(); } };
  if (!isApp) { $(".pick").disabled = true; $(".pick-out").disabled = true; }
  show();
  modal({
    title: existing ? "Modifier le dossier surveillé" : "Surveiller un dossier",
    icon: "FolderSearch",
    wide: true,
    body,
    actions: [
      { label: "Annuler" },
      { label: "Enregistrer", primary: true, onClick: () => {
        if (!w.folder) { toast("Choisis le dossier à surveiller."); return false; }
        if (w.outDir && w.outDir.toLowerCase() === w.folder.toLowerCase()) { toast("Choisis un autre dossier pour les résultats."); return false; }
        const list = watches().filter((x) => x.id !== w.id);
        list.push(w);
        saveWatches(list);
        seen.delete(w.id);
        startWatching();
        onSaved();
      } },
    ],
  });
}
