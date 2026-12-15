// Page « Historique » : tous les traitements faits avec DocIt, pour retrouver un résultat ou le refaire.

import { foldAway } from "./anim/micro.js";
import { emptyState } from "./anim/index.js";
import { toolById, catById } from "./registry.js";
import { historyList, removeHistory, clearHistory } from "./history.js";
import { isApp, revealFile, openFolder, invoke, itemFromPath } from "./platform.js";
import { el, esc, toast, undoToast, fmtSize } from "./ui.js";
import { stats } from "./stats.js";
import { icon } from "./icons.js";
import { setMenu } from "./contextmenu.js";
import { workflowById } from "./workflows.js";

const DAY = 86400000;
function dayLabel(t) {
  const d = new Date(t); d.setHours(0, 0, 0, 0);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const diff = Math.round((today - d) / DAY);
  if (diff === 0) return "Aujourd'hui";
  if (diff === 1) return "Hier";
  return d.toLocaleDateString(document.documentElement.lang || "fr", { weekday: "long", day: "numeric", month: "long" });
}
const time = (t) => new Date(t).toLocaleTimeString(document.documentElement.lang || "fr", { hour: "2-digit", minute: "2-digit" });

/**
 * redo(entry) : rouvre l'outil avec les mêmes fichiers et options.
 */
export function renderHistory(view, redo) {
  const page = el(`<div class="page">
    <div class="tool-head"><div class="tile">${icon("Clock", 24)}</div><div><h1>Historique</h1>
      <p>Tout ce que tu as fait avec DocIt. Retrouve un fichier ou refais la même chose en un clic.</p></div></div>
    <div class="stats-row"></div>
    <div class="hist-bar"><div class="hist-search">${icon("Search", 16)}<input type="text" placeholder="Rechercher un fichier ou un outil"/></div>
      <button class="btn ghost small clear">${icon("Trash2", 14)}Effacer l'historique</button></div>
    <div class="hist"></div></div>`);
  view.append(page);
  drawStats(page.querySelector(".stats-row"));
  const box = page.querySelector(".hist");
  const input = page.querySelector("input");

  const draw = () => {
    box.innerHTML = "";
    const q = input.value.trim().toLowerCase();
    const items = historyList().filter((h) => {
      if (!q) return true;
      const name = entryName(h).toLowerCase();
      return name.includes(q) || [...h.inputs, ...h.outputs].some((f) => f.name.toLowerCase().includes(q));
    });
    if (!items.length) {
      box.append(q ? emptyState("search", { text: "Rien dans l'historique ne correspond. Essaie un autre mot." }) : emptyState("history"));
      return;
    }
    let lastDay = "";
    for (const h of items) {
      const d = dayLabel(h.at);
      if (d !== lastDay) { box.append(el(`<h3 class="hist-day">${esc(d)}</h3>`)); lastDay = d; }
      box.append(row(h));
    }
  };

  function row(h) {
    const tool = toolById(h.tool);
    const wf = h.workflow ? workflowById(h.workflow) : null;
    const color = tool ? catById(tool.cat).color : "var(--primary)";
    const ic = tool ? tool.icon : "Workflow";
    const out = h.outputs;
    const ins = h.inputs;
    const canRedo = (tool && ins.length && ins.every((f) => f.path)) || (wf && ins.length);
    const r = el(`<div class="hist-row" style="--c:${color}">
      <div class="tile">${icon(ic, 16)}</div>
      <div class="txt"><b>${esc(entryName(h))}</b>${h.source === "watch" ? `<span class="badge">Dossier surveillé</span>` : ""}
        <p class="muted">${ins.length ? `${esc(ins.slice(0, 2).map((f) => f.name).join(", "))}${ins.length > 2 ? ` +${ins.length - 2}` : ""} → ` : ""}
        <span class="no-i18n">${esc(out.slice(0, 2).map((f) => f.name).join(", "))}${out.length > 2 ? ` +${out.length - 2}` : ""}</span></p></div>
      <span class="time muted">${time(h.at)}</span>
      <div class="acts"></div></div>`);
    const acts = r.querySelector(".acts");
    if (isApp && out[0]?.path) {
      const show = el(`<button class="btn ghost small">${icon("FolderOpen", 14)}Afficher</button>`);
      show.onclick = () => revealFile(out[0].path);
      acts.append(show);
    }
    const del = el(`<button class="btn ghost small icon-only" title="Retirer de l'historique">${icon("Trash2", 14)}</button>`);
    // La ligne se replie dans la corbeille, avec « Annuler » pendant quelques secondes.
    const remove = () => foldAway(r, () => { const undo = removeHistory(h.id); undoToast("Retiré de l'historique", () => { undo(); draw(); }); setTimeout(draw, 360); });
    del.onclick = remove;
    if (canRedo) {
      const again = el(`<button class="btn ghost small">${icon("RotateCcw", 14)}Refaire</button>`);
      again.onclick = () => doRedo(h);
      acts.append(again);
    }
    setMenu(r, () => [
      { title: entryName(h) },
      ...(isApp && out[0]?.path ? [
        { label: "Ouvrir le fichier", icon: "ExternalLink", action: () => openFolder(out[0].path) },
        { label: "Afficher dans le dossier", icon: "FolderOpen", action: () => revealFile(out[0].path) },
      ] : []),
      ...(canRedo ? [{ label: "Refaire", icon: "RotateCcw", action: () => doRedo(h) }] : []),
      { label: "Retirer de l'historique", icon: "Trash2", danger: true, action: () => remove() },
    ]);
    acts.append(del);
    return r;
  }

  async function doRedo(h) {
    if (isApp) {
      const exist = await Promise.all(h.inputs.map((f) => invoke("path_exists", { path: f.path }).catch(() => false)));
      if (!exist.every(Boolean)) { toast("Certains fichiers d'origine ont été déplacés ou supprimés."); return; }
    }
    redo(h, h.inputs.map((f) => itemFromPath(f.path)));
  }

  input.oninput = draw;
  page.querySelector(".clear").onclick = () => {
    if (!historyList().length) return;
    const backup = localStorage.getItem("docit.history");
    clearHistory(); draw();
    undoToast("Historique effacé. Tes fichiers ne sont pas supprimés.", () => { localStorage.setItem("docit.history", backup); draw(); });
  };
  draw();
}

function entryName(h) {
  if (h.workflow) return workflowById(h.workflow)?.name || h.label || "Enchaînement";
  return toolById(h.tool)?.name || h.label || h.tool;
}

function drawStats(box) {
  const s = stats();
  if (!s.runs) { box.remove(); return; }
  const fav = Object.entries(s.tools).sort((a, b) => b[1] - a[1])[0];
  const favName = fav ? toolById(fav[0])?.name || "" : "";
  const since = new Date(s.since).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });
  box.innerHTML = `
    <div class="stat"><b>${s.files}</b><span>fichiers traités</span></div>
    <div class="stat"><b>${fmtSize(s.saved)}</b><span>de place gagnée</span></div>
    <div class="stat"><b>${s.runs}</b><span>traitements</span></div>
    ${favName ? `<div class="stat"><b>${esc(favName)}</b><span>outil le plus utilisé</span></div>` : ""}
    <p class="stats-since muted">Depuis le ${since}</p>`;
}
