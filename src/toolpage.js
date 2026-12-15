// Page d'un outil : choix des fichiers, options, bouton d'action, résultat.

import { copyPulse, bigSavingHtml } from "./anim/micro.js";
import Sortable from "sortablejs";
import { catById, toolById } from "./registry.js";
import { settings } from "./settings.js";
import { cloudPickButton, cloudSendButton } from "./cloud.js";
import { isApp, pickFiles, saveOutput, openFolder, revealFile, invoke, listen, extOf, readBytes } from "./platform.js";
import { setSceneTool, emptyState, errorKind } from "./anim/index.js";
import { el, esc, field, progressBox, toast, undoToast, friendlyError, fmtSize, checkAnim, dropzone, banner, loaderHtml, modal } from "./ui.js";
import { addTask } from "./tasks.js";
import { thumbnail } from "./thumbs.js";
import { icon } from "./icons.js";
import { setMenu } from "./contextmenu.js";
import { copyText } from "./clipboard.js";
import { packStatus, refreshPacks, installPack } from "./packs.js";
import { addHistory } from "./history.js";
import { recordRun } from "./stats.js";
import { localAiNotice } from "./aiNotice.js";

let currentTool = null; // outil affiché (pour l'historique)

export const IMPLS = {};
const CUSTOM = {};
let loading = null;
/** Charge le code des outils la première fois qu'on en a besoin (l'accueil s'ouvre plus vite). */
export function loadTools() {
  return (loading ??= import("./tools/index.js").then((m) => { Object.assign(IMPLS, m.IMPLS); Object.assign(CUSTOM, m.CUSTOM); }));
}

const COMPONENT_INFO = {
  video: { name: "les outils vidéo", size: "environ 190 Mo", check: (s) => s.ffmpeg },
  pdf: { name: "les outils PDF avancés", size: "environ 10 Mo", check: (s) => s.qpdf },
  "ai-image": { name: "l'IA d'images", size: "environ 430 Mo", check: () => packStatus().image, pack: "image" },
  "ai-subtitles": { name: "l'IA de sous-titres", size: "environ 500 Mo", check: () => packStatus().subtitles, pack: "subtitles" },
};

export function renderToolPage(view, tool, ctx) {
  let cleanup = null;
  let gone = false;
  const wait = el(`<div class="page-loading">${loaderHtml()}</div>`);
  const t = setTimeout(() => view.append(wait), 150);
  loadTools().then(() => {
    clearTimeout(t);
    wait.remove();
    if (!gone) cleanup = renderToolPageNow(view, tool, ctx);
  });
  return () => { gone = true; if (typeof cleanup === "function") cleanup(); };
}

function renderToolPageNow(view, tool, ctx) {
  currentTool = tool.id;
  setSceneTool(tool.id);
  const cat = catById(tool.cat);
  const page = el(`<div class="page">
    <a class="back" href="#/cat/${cat.id}">${icon("ChevronLeft", 16)}${esc(cat.name)}</a>
    <div class="tool-head" style="--c:${cat.color}"><div class="tile">${icon(tool.icon, 24)}</div>
      <div><h1>${esc(tool.name)}</h1><p>${esc(tool.desc)}</p></div></div>
    <div class="body"></div></div>`);
  view.append(page);
  const body = page.querySelector(".body");

  const impl = IMPLS[tool.id];
  const requires = impl?.requires || CUSTOM[tool.id]?.requires || (tool.ffmpeg || impl?.ffmpeg ? ["video"] : []);
  const start0 = () => (CUSTOM[tool.id] ? CUSTOM[tool.id](body, ctx) : genericTool(body, impl, ctx));
  // Outils qui ont besoin d'internet : écran « Pas de connexion » avec « Réessayer ».
  const start = () => {
    if (!tool.online || navigator.onLine) return start0();
    body.innerHTML = "";
    body.append(emptyState("offline", { actions: [{ label: "Réessayer", icon: "RotateCcw", primary: false, onClick: () => { body.innerHTML = ""; start(); } }] }));
  };
  if (requires.length && isApp) {
    Promise.all([invoke("tools_status"), refreshPacks()]).then(([st]) => {
      const missing = requires.filter((r) => !COMPONENT_INFO[r].check(st));
      if (!missing.length) return start();
      body.append(installPanel(missing, () => { body.innerHTML = ""; start(); }));
    });
    return;
  }
  if (requires.length && !isApp) body.append(banner("Cet outil fonctionne uniquement dans l'application DocIt installée."));
  return start();
}

/** Installe des composants en affichant la progression. */
export async function installComponents(components, onProgress) {
  const packs = components.filter((c) => COMPONENT_INFO[c]?.pack);
  const tools = components.filter((c) => !COMPONENT_INFO[c]?.pack);
  if (tools.length) {
    const un = await listen("tools-progress", (e) => onProgress?.(e.percent, e.message));
    try { await invoke("install_tools", { components: tools }); } finally { un(); }
  }
  for (const c of packs) await installPack(COMPONENT_INFO[c].pack, onProgress);
  return invoke("tools_status");
}

export function installPanel(components, onDone) {
  const names = components.map((c) => COMPONENT_INFO[c].name).join(" et ");
  const size = components.map((c) => COMPONENT_INFO[c].size).join(" + ");
  const node = el(`<div class="panel" style="text-align:center;padding:40px 24px">
    <div class="dz-icon" style="width:52px;height:52px;border-radius:14px;margin:0 auto 14px;display:grid;place-items:center;background:var(--primary-soft);color:var(--primary)">${icon("HardDrive", 24)}</div>
    <h2 style="font-size:var(--fs-lg)">Un composant est nécessaire</h2>
    <p class="muted" style="max-width:480px;margin:8px auto 20px">Pour cet outil, DocIt a besoin d'installer ${esc(names)} (gratuit, ${esc(size)}). Cela ne se fait qu'une seule fois.</p>
    <button class="btn primary">Installer maintenant</button><div class="prog" style="max-width:420px;margin:16px auto 0"></div></div>`);
  const btn = node.querySelector("button");
  btn.onclick = async () => {
    btn.disabled = true;
    const p = progressBox();
    node.querySelector(".prog").append(p.node);
    try {
      await installComponents(components, (pct, msg) => p.set(pct, msg));
      toast("Composant installé.", 3500, "Check");
      onDone();
    } catch (e) {
      node.querySelector(".prog").append(el(`<div class="error">${esc(e)}</div>`));
      btn.disabled = false;
    }
  };
  return node;
}

/** Écran d'erreur illustré : ce qui s'est passé, quoi faire, et le détail technique à la demande. */
export function errorScreen(e, retry) {
  const msg = friendlyError(e);
  const [tip, raw] = msg.includes("\n\nDétail : ") ? msg.split("\n\nDétail : ") : [null, msg];
  const kind = errorKind(e);
  const box = el(`<div class="error error-ill"></div>`);
  box.append(emptyState(kind, {
    small: true,
    text: tip || undefined,
    detail: raw,
    actions: retry ? [{ label: "Réessayer", icon: "RotateCcw", onClick: retry }] : [],
  }));
  return box;
}

export function showResult(body, saved, again, meta = {}) {
  if (currentTool && saved.length && !meta.skipHistory) { addHistory({ tool: currentTool, outputs: saved, inputs: meta.inputs, opts: meta.opts }); recordRun(currentTool, meta.inputs || [], saved); }
  body.innerHTML = "";
  const r = el(`<div class="panel result">${checkAnim()}<h2>C'est prêt</h2>
    <p class="muted">${saved.length > 1 ? `${saved.length} fichiers enregistrés` : "Fichier enregistré"} ${isApp ? "dans ton dossier DocIt." : "dans tes téléchargements."}</p>
    <ul class="files" style="max-width:620px;margin:18px auto 0;text-align:left"></ul><div class="actions"></div>
    ${isApp ? `<p class="muted result-tip">Astuce : « Copier » puis Ctrl+V pour coller le fichier sur le bureau, dans un dossier ou dans un e-mail.</p>` : ""}</div>`);
  const ul = r.querySelector("ul");
  // Gros gain de place (plus de 70 %) : le carré saute de joie.
  const sz = (f) => f?.size ?? f?.bytes?.length ?? f?.bytes?.byteLength ?? 0;
  const inSize = (meta.inputs || []).reduce((a, f) => a + sz(f), 0), outSize = saved.reduce((a, f) => a + sz(f), 0);
  if (inSize && outSize && (meta.inputs || []).length === saved.length && outSize < inSize * 0.3) {
    const pct = Math.round((1 - outSize / inSize) * 100);
    r.querySelector("h2").after(el(bigSavingHtml(pct, `${fmtSize(inSize)} devenus ${fmtSize(outSize)}`)));
  }
  saved.slice(0, 30).forEach((s, i) => {
    const li = el(`<li class="file">${fileIconHtml(s.name)}<span class="name">${esc(s.name)}</span>
      ${s.note ? `<span class="note">${esc(s.note)}</span>` : ""}${s.bytes ? `<span class="size">${fmtSize(s.bytes.length)}</span>` : ""}
      ${isApp && s.path ? `<button class="btn ghost small open">Ouvrir</button><button class="btn ghost small copy" title="Copier le fichier (puis Ctrl+V ailleurs)">Copier</button><button class="btn ghost small icon-only show" title="Afficher dans le dossier">${icon("FolderOpen", 14)}</button>` : ""}</li>`);
    li.querySelector(".open")?.addEventListener("click", () => openFolder(s.path));
    li.querySelector(".show")?.addEventListener("click", () => revealFile(s.path));
    li.querySelector(".copy")?.addEventListener("click", (e) => copyFiles([s.path], e.currentTarget));
    if (isApp && s.path) setMenu(li, () => [
      { title: s.name },
      { label: "Ouvrir le fichier", icon: "ExternalLink", action: () => openFolder(s.path) },
      { label: "Afficher dans le dossier", icon: "FolderOpen", action: () => revealFile(s.path) },
      { label: "Copier le fichier", icon: "Copy", action: () => copyFiles([s.path]) },
      { label: "Copier le chemin", icon: "Copy", action: () => copyText(s.path) },
    ]);
    ul.append(li);
  });
  if (saved.length > 30) ul.append(el(`<li class="file">Et ${saved.length - 30} autres</li>`));
  const actions = r.querySelector(".actions");
  if (isApp && saved[0]?.path) {
    const open = el(`<button class="btn primary">${icon("FolderOpen", 16)}Ouvrir le dossier</button>`);
    const dir = saved[0].path.replace(/[\\/][^\\/]+$/, "");
    open.onclick = () => openFolder(dir);
    actions.append(open);
    if (saved.length > 1) {
      const all = el(`<button class="btn ghost">${icon("Copy", 16)}Copier les ${Math.min(saved.length, 30)} fichiers</button>`);
      all.onclick = () => copyFiles(saved.slice(0, 30).map((x) => x.path).filter(Boolean), all);
      actions.append(all);
    }
    if (settings.get("openAfter")) openFolder(dir);
  }
  const send = cloudSendButton(saved);
  if (send) actions.append(send);
  if (again) {
    const b = el(`<button class="btn ghost">${icon("RotateCcw", 16)}Recommencer</button>`);
    b.onclick = again;
    actions.append(b);
  }
  body.append(r);
}

/** Copie des fichiers dans le presse-papiers de Windows (à coller avec Ctrl+V). */
export async function copyFiles(paths, btn) {
  try { await invoke("copy_files_clipboard", { paths }); if (btn) copyPulse(btn); toast(paths.length > 1 ? "Fichiers copiés. Colle-les avec Ctrl+V." : "Fichier copié. Colle-le avec Ctrl+V.", 3500, "Check"); }
  catch (e) { toast(friendlyError(e), 6000, "TriangleAlert"); }
}

/** Enregistre les résultats d'un outil (fichiers en mémoire ou déjà écrits). */
export async function saveAll(outputs) {
  const saved = [];
  for (const o of outputs) {
    const path = o.path || (await saveOutput(o.name, o.bytes, o.subdir));
    saved.push({ ...o, path });
  }
  return saved;
}

/** Réglages retenus pour un outil (« Se souvenir de mon choix »). */
const prefsOf = (id) => (settings.get("toolPrefs") || {})[id];
function savePrefs(id, opts) {
  const all = { ...(settings.get("toolPrefs") || {}) };
  if (opts) all[id] = opts; else delete all[id];
  settings.set("toolPrefs", all);
}

function genericTool(body, impl, ctx) {
  const toolId = currentTool;
  const tool = toolById(toolId);
  let files = [];
  let running = false; // un traitement est en cours : le bouton reste grisé même si la page se redessine
  const opts = {};
  (impl.options || []).forEach((o) => (opts[o.id] = o.default));
  const remembered = prefsOf(toolId);
  if (remembered) Object.assign(opts, remembered);
  if (ctx.initialOpts) Object.assign(opts, ctx.initialOpts);
  // Traitement par lot : un outil prévu pour un seul fichier accepte quand même plusieurs fichiers,
  // et les traite un par un avec les mêmes réglages.
  const batch = !impl.multiple && !impl.noFiles && !impl.noBatch;
  const many = impl.multiple || batch;

  const layout = el(`<div class="tool-layout"><div class="panel left"></div><div class="panel right"></div></div>`);
  body.append(layout);
  const left = layout.querySelector(".left");
  const right = layout.querySelector(".right");

  const accepted = (items) => {
    if (!impl.accept?.length) return items;
    const ok = items.filter((i) => impl.accept.includes(`.${extOf(i.name)}`));
    if (ok.length < items.length) toast(`Fichier(s) ignoré(s). Formats acceptés : ${impl.accept.join(", ")}`);
    return ok;
  };
  const addFiles = (items) => {
    items = accepted(items);
    if (!items.length) return;
    files = many ? [...files, ...items] : [items[0]];
    drawLeft();
  };
  ctx.setDropHandler(addFiles);

  function drawLeft() {
    left.innerHTML = "";
    if (impl.noFiles) { left.append(impl.noFiles(opts)); return; }
    if (!files.length) {
      const dz = dropzone(
        many ? "Choisis tes fichiers" : "Choisis ton fichier",
        `ou dépose-${many ? "les" : "le"} ici · ${(impl.accept || []).join(" ")}`,
        many ? "Choisir des fichiers" : "Choisir un fichier",
      );
      dz.onclick = async () => addFiles(await pickFiles({ accept: impl.accept, multiple: many }));
      left.append(dz, cloudPickButton({ accept: impl.accept, multiple: many }, addFiles));
      drawRight();
      return;
    }
    left.append(el(`<h3>${files.length} fichier${files.length > 1 ? "s" : ""}${batch && files.length > 1 ? ` <span class="muted" style="font-weight:500;font-size:var(--fs-sm)">· traités un par un</span>` : ""}</h3>`));
    const list = el(`<ul class="files ${files.length <= 12 ? "with-thumbs" : ""}"></ul>`);
    files.forEach((f, i) => {
      const li = el(`<li class="file" data-i="${i}">${impl.sortable ? `<span class="handle">${icon("GripVertical", 16)}</span>` : ""}
        <span class="thumb-box">${fileIconHtml(f.name)}</span><span class="name" title="${esc(f.path || f.name)}">${esc(f.name)}</span>
        <span class="size">${fmtSize(f.size)}</span><button class="x" title="Retirer">${icon("X", 15)}</button></li>`);
      li.querySelector(".x").onclick = () => { files.splice(i, 1); drawLeft(); };
      if (files.length <= 12) thumbnail(f).then((src) => { if (src) li.querySelector(".thumb-box").innerHTML = `<img src="${src}" alt=""/>`; });
      setMenu(li, () => [
        { title: f.name },
        ...(isApp && f.path ? [{ label: "Afficher dans le dossier", icon: "FolderOpen", action: () => revealFile(f.path) }] : []),
        ...(impl.sortable && i > 0 ? [{ label: "Mettre en premier", icon: "ChevronLeft", action: () => { files.unshift(...files.splice(i, 1)); drawLeft(); } }] : []),
        { label: "Retirer de la liste", icon: "X", danger: true, action: () => { files.splice(i, 1); drawLeft(); } },
      ]);
      list.append(li);
    });
    left.append(list);
    if (impl.sortable && files.length > 1) {
      Sortable.create(list, {
        handle: ".handle", animation: 160, forceFallback: true, fallbackTolerance: 4,
        onEnd: () => { files = [...list.children].map((li) => files[+li.dataset.i]); drawLeft(); },
      });
    }
    const actions = el(`<div class="files-actions"></div>`);
    if (many) {
      const add = el(`<button class="btn ghost small">${icon("Plus", 14)}Ajouter des fichiers</button>`);
      add.onclick = async () => addFiles(await pickFiles({ accept: impl.accept, multiple: true }));
      actions.append(add);
      if (isApp) { const c = cloudPickButton({ accept: impl.accept, multiple: true }, addFiles); c.textContent = "Depuis un compte"; actions.append(c); }
    }
    const clear = el(`<button class="btn ghost small">Tout retirer</button>`);
    clear.onclick = () => {
      const old = files;
      files = [];
      drawLeft();
      undoToast(`${old.length} fichier${old.length > 1 ? "s" : ""} retiré${old.length > 1 ? "s" : ""}`, () => { files = old; drawLeft(); });
    };
    actions.append(clear);
    left.append(actions);
    drawRight();
  }

  function drawRight() {
    right.innerHTML = "";
    right.append(el(`<h3>Options</h3>`));
    if (impl.hint) right.append(el(`<div class="hint">${icon("Info", 16)}<span>${esc(impl.hint)}</span></div>`));
    for (const o of impl.options || []) {
      if (o.showIf && !o.showIf(opts)) continue;
      right.append(field(o, opts[o.id], (v) => {
        const shown = () => (impl.options || []).map((x) => !x.showIf || !!x.showIf(opts)).join();
        const before = shown();
        opts[o.id] = v;
        if (prefsOf(toolId)) savePrefs(toolId, { ...opts });
        // Ne redessine que si un réglage apparaît ou disparaît (sinon un champ texte perd le focus à chaque lettre).
        if (shown() !== before) drawRight();
        if (impl.noFiles) drawLeft();
      }));
    }
    if ((impl.options || []).length) {
      const rem = el(`<label class="field check remember"><input type="checkbox" ${prefsOf(toolId) ? "checked" : ""}/><span>Se souvenir de mon choix</span></label>`);
      rem.querySelector("input").onchange = (e) => { savePrefs(toolId, e.target.checked ? { ...opts } : null); toast(e.target.checked ? "Ces réglages seront repris la prochaine fois." : "Réglages par défaut la prochaine fois.", 2500, "Check"); };
      right.append(rem);
    }
    if (!(impl.options || []).length && !impl.hint) right.append(el(`<p class="hint">Aucune option : il suffit de cliquer.</p>`));
    const min = impl.noFiles ? 0 : impl.minFiles ?? 1;
    const label = batch && files.length > 1 ? `${impl.action || "Lancer"} (${files.length} fichiers)` : impl.action || "Lancer";
    const btn = el(`<button class="btn primary big" ${files.length < min || running ? "disabled" : ""}>${esc(label)}<kbd>Ctrl ⏎</kbd></button>`);
    if (files.length < min && files.length) right.append(el(`<p class="hint">Ajoute au moins ${min} fichiers.</p>`));
    btn.onclick = run;
    right.append(btn);
    if (impl.preview && files.length >= Math.max(1, min)) {
      const pv = el(`<button class="btn ghost preview-btn">${icon("Eye", 16)}Voir un aperçu</button>`);
      pv.onclick = () => previewResult(impl, files, opts, pv);
      right.append(pv);
    }
  }

  // Ctrl+Entrée : lancer
  const onKey = (e) => {
    if (!document.body.contains(layout)) { document.removeEventListener("keydown", onKey); return; }
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      const b = right.querySelector(".btn.big");
      if (b && !b.disabled) { e.preventDefault(); b.click(); }
    }
  };
  document.addEventListener("keydown", onKey);

  async function run() {
    if (running) return;
    if (impl.requires?.some((r) => r.startsWith("ai-")) && !(await localAiNotice())) return;
    const btn = right.querySelector(".btn.big");
    btn.disabled = true;
    running = true;
    right.querySelector(".error")?.remove();
    const p = progressBox();
    right.append(p.node);
    p.node.scrollIntoView({ block: "nearest", behavior: "smooth" });
    let jobId = null;
    let stopped = false;
    const route = location.hash;
    const runFiles = [...files];
    const runOpts = { ...opts };
    const abort = new AbortController();
    const cancelFn = () => { stopped = true; abort.abort(); impl.stop?.(); if (jobId) invoke("cancel_job", { id: jobId }); };
    const canCancel = impl.ffmpeg || impl.stop || (batch && runFiles.length > 1);
    const task = addTask({ title: tool?.name || "Traitement", icon: tool?.icon, color: catById(tool?.cat)?.color, route,
      cancel: canCancel ? cancelFn : null });
    const cancel = el(`<button class="btn ghost small" style="margin-top:8px">Annuler</button>`);
    if (canCancel) {
      cancel.onclick = cancelFn;
      right.append(cancel);
    }
    const prog = (pct, msg) => { p.set(pct, msg); task.set(pct, msg); };
    try {
      let outputs = [];
      if (batch && runFiles.length > 1) {
        for (const [i, f] of runFiles.entries()) {
          if (stopped) throw new Error("Annulé.");
          const part = (pct, msg) => prog(((i + (pct ?? 0) / 100) / runFiles.length) * 100, `${i + 1}/${runFiles.length} · ${msg || f.name}`);
          outputs.push(...(await impl.run({ files: [f], opts: { ...runOpts }, progress: part, setJob: (id) => (jobId = id), signal: abort.signal })));
        }
      } else {
        outputs = await impl.run({ files: runFiles, opts: { ...runOpts }, progress: prog, setJob: (id) => (jobId = id), signal: abort.signal });
      }
      prog(100, "Enregistrement");
      await p.finish();
      if (impl.custom) {
        task.done([]);
        impl.custom(body, outputs, () => { body.innerHTML = ""; genericTool(body, impl, ctx); }, { inputs: runFiles, opts: runOpts });
        return;
      }
      const saved = await saveAll(outputs);
      task.done(saved);
      showResult(body, saved, () => { body.innerHTML = ""; genericTool(body, impl, { ...ctx, initialFiles: null, initialOpts: null }); },
        { inputs: runFiles, opts: runOpts });
    } catch (e) {
      running = false;
      console.error(e);
      if (stopped) task.cancelled(); else task.fail(e);
      p.node.remove();
      cancel.remove();
      if (stopped) right.append(el(`<div class="error">Traitement annulé.</div>`));
      else right.append(errorScreen(e, () => { right.querySelector(".error")?.remove(); btn.click(); }));
      btn.disabled = false;
      right.querySelectorAll(".btn.big").forEach((b) => (b.disabled = files.length < (impl.noFiles ? 0 : impl.minFiles ?? 1)));
    } finally {
      running = false;
    }
  }

  drawLeft();
  drawRight();
  if (ctx.initialFiles?.length) addFiles(ctx.initialFiles);
}

/** Aperçu du résultat sur le premier fichier, sans rien enregistrer. */
async function previewResult(impl, files, opts, btn) {
  btn.disabled = true;
  const old = btn.innerHTML;
  btn.innerHTML = `${loaderHtml(true)}Préparation de l'aperçu`;
  try {
    const outs = await impl.run({ files: [files[0]], opts: { ...opts }, progress: () => {}, setJob: () => {} });
    const out = outs?.[0];
    if (!out?.bytes) throw new Error("Pas d'aperçu possible pour ce réglage.");
    const src = files[0];
    const before = await readBytes(src);
    const pic = async (bytes, name) => {
      const ext = extOf(name);
      if (ext === "pdf") {
        const { loadPdfJsBytes, renderPage } = await import("./tools/pdf.js");
        const pdf = await loadPdfJsBytes(bytes.slice());
        const c = await renderPage(pdf, 1, 1.1);
        return c;
      }
      const img = new Image();
      img.src = URL.createObjectURL(new Blob([bytes]));
      await img.decode().catch(() => {});
      return img;
    };
    const body = el(`<div class="preview-cmp"><figure><div class="pv a"></div><figcaption>Avant · ${fmtSize(before.length)}</figcaption></figure>
      <figure><div class="pv b"></div><figcaption>Après · <b>${fmtSize(out.bytes.length)}</b>${out.note ? ` · ${esc(out.note)}` : ""}</figcaption></figure></div>`);
    body.querySelector(".pv.a").append(await pic(before, src.name));
    body.querySelector(".pv.b").append(await pic(out.bytes, out.name));
    modal({ title: "Aperçu du résultat", icon: "Eye", body, wide: true, actions: [{ label: "Fermer" }] });
  } catch (e) {
    toast(friendlyError(e), 5000, "TriangleAlert");
  } finally {
    btn.disabled = false;
    btn.innerHTML = old;
  }
}

/** Couleur d'un type de fichier (icônes colorées, désactivable dans les Paramètres). */
const FILE_COLORS = { pdf: "#D9534F", image: "#2E9E77", video: "#7C5CD6", audio: "#C2508A", archive: "#B7791F", word: "#2F6FD6", sheet: "#1F8A4C", slides: "#D46A2E" };
function fileKind(name) {
  const e = extOf(name);
  if (e === "pdf") return "pdf";
  if (["jpg", "jpeg", "png", "webp", "gif", "bmp", "heic", "heif", "svg", "tif", "tiff", "ico"].includes(e)) return "image";
  if (["mp4", "mkv", "mov", "avi", "webm", "m4v", "wmv"].includes(e)) return "video";
  if (["mp3", "wav", "flac", "ogg", "m4a", "aac", "opus"].includes(e)) return "audio";
  if (["zip", "7z", "rar"].includes(e)) return "archive";
  if (["docx", "doc", "odt", "rtf"].includes(e)) return "word";
  if (["xlsx", "xls", "csv", "ods"].includes(e)) return "sheet";
  if (["pptx", "ppt", "odp"].includes(e)) return "slides";
  return "";
}
export const fileIconHtml = (name, size = 16) => `<span class="fi" style="--fc:${FILE_COLORS[fileKind(name)] || "var(--muted)"}">${icon(fileIcon(name), size)}</span>`;

export function fileIcon(name) {
  const e = extOf(name);
  if (e === "pdf") return "FileText";
  if (["jpg", "jpeg", "png", "webp", "gif", "bmp", "heic", "heif", "svg"].includes(e)) return "Image";
  if (["mp4", "mkv", "mov", "avi", "webm"].includes(e)) return "Film";
  if (["mp3", "wav", "flac", "ogg", "m4a"].includes(e)) return "Music";
  if (["zip", "7z", "rar"].includes(e)) return "FileArchive";
  if (["docx", "doc", "odt", "txt", "rtf"].includes(e)) return "FileText";
  if (["xlsx", "xls", "csv", "ods"].includes(e)) return "Sheet";
  if (["pptx", "ppt", "odp"].includes(e)) return "Presentation";
  return "FileText";
}
