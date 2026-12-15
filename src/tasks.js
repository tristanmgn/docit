// File des tâches : tout ce que DocIt est en train de faire, visible à tout moment.
// Une tâche continue même si on change de page ; à la fin, un message permet d'ouvrir le résultat.

import { el, esc, actionToast, friendlyError, loaderHtml } from "./ui.js";
import { icon } from "./icons.js";
import { settings } from "./settings.js";
import { isApp, revealFile, openFolder } from "./platform.js";

const tasks = [];
let panel = null;
let btn = null;
let seq = 0;

export function mountTasks(container) {
  btn = el(`<button class="nav-item tasks-btn" hidden>${icon("ListChecks")}<span>Tâches</span><span class="tasks-n"></span></button>`);
  btn.onclick = () => toggle();
  container.prepend(btn);
}

function toggle(force) {
  const open = force ?? !panel;
  if (!open) { panel?.remove(); panel = null; return; }
  if (!panel) {
    panel = el(`<div class="tasks-panel"><div class="tp-head"><b>Tâches</b><button class="btn ghost small clear">Effacer les terminées</button><button class="tb-x" title="Fermer">${icon("X", 15)}</button></div><div class="tp-list"></div></div>`);
    panel.querySelector(".tb-x").onclick = () => toggle(false);
    panel.querySelector(".clear").onclick = () => { for (let i = tasks.length - 1; i >= 0; i--) if (tasks[i].status !== "running") tasks.splice(i, 1); draw(); };
    document.body.append(panel);
  }
  draw();
}

// Petit indicateur à côté de « Tâches » : les formes du logo tournent pendant le travail,
// puis une coche apparaît quelques secondes quand tout est fini.
// Il n'est reconstruit que lorsque son état change, pour que l'animation ne reparte pas à zéro
// à chaque pourcentage.
let badgeState = "";
let badgeTimer = null;
function drawBadge() {
  const n = btn.querySelector(".tasks-n");
  const running = tasks.filter((t) => t.status === "running").length;
  if (running) {
    clearTimeout(badgeTimer);
    badgeTimer = null;
    if (badgeState !== "run") { n.innerHTML = `${loaderHtml(true)}<b></b>`; badgeState = "run"; }
    n.querySelector("b").textContent = running;
    return;
  }
  if (badgeState === "run") {
    const last = tasks.filter((t) => t.status !== "running").sort((a, b) => (b.end || 0) - (a.end || 0))[0];
    const ok = last?.status === "done";
    n.innerHTML = `<span class="tasks-end ${ok ? "ok" : "ko"}">${icon(ok ? "Check" : "TriangleAlert", 14)}</span>`;
    badgeState = "end";
    badgeTimer = setTimeout(() => { n.innerHTML = ""; badgeState = ""; }, 3000);
  }
}

function rowFor(t) {
  const row = el(`<div class="tp-row"><div class="tile" style="--c:${t.color || "var(--primary)"}">${icon(t.icon || "FileText", 15)}</div>
    <div class="tp-txt"><b>${esc(t.title)}</b><span class="muted st"></span><div class="tp-prog"></div></div>
    <div class="tp-acts"></div></div>`);
  row._status = null;
  return row;
}

function updateRow(row, t) {
  const st = t.status === "running" ? t.msg || "En cours" : t.status === "done" ? `Terminé${t.outputs?.length > 1 ? ` : ${t.outputs.length} fichiers` : ""}` : t.status === "cancelled" ? "Annulé" : "Erreur";
  row.querySelector(".st").textContent = st;
  const prog = row.querySelector(".tp-prog");
  const mode = t.status !== "running" ? "" : t.pct == null ? "wait" : "bar";
  if (prog.dataset.mode !== mode) {
    prog.dataset.mode = mode;
    prog.innerHTML = mode === "wait" ? `<div class="tp-wait">${loaderHtml()}</div>` : mode === "bar" ? `<div class="progress"><div></div></div>` : "";
  }
  if (mode === "bar") prog.querySelector(".progress > div").style.width = `${t.pct}%`;
  if (row._status === t.status) return;
  row._status = t.status;
  row.className = `tp-row ${t.status}`;
  const acts = row.querySelector(".tp-acts");
  acts.innerHTML = "";
  if (t.status === "running" && t.cancel) {
    const c = el(`<button class="btn ghost small">Annuler</button>`);
    c.onclick = () => t.cancel();
    acts.append(c);
  }
  if (t.status === "done" && isApp && t.outputs?.[0]?.path) {
    const o = el(`<button class="btn ghost small">${t.outputs.length > 1 ? "Dossier" : "Ouvrir"}</button>`);
    o.onclick = () => (t.outputs.length > 1 ? openFolder(t.outputs[0].path.replace(/[\\/][^\\/]+$/, "")) : openFolder(t.outputs[0].path));
    const s = el(`<button class="btn ghost small icon-only" title="Afficher dans le dossier">${icon("FolderOpen", 14)}</button>`);
    s.onclick = () => revealFile(t.outputs[0].path);
    acts.append(o, s);
  }
  if (t.status === "error") row.querySelector(".tp-txt").append(el(`<p class="tp-err">${esc(friendlyError(t.error).split("\n")[0])}</p>`));
}

function draw() {
  if (btn) {
    btn.hidden = !tasks.length;
    drawBadge();
  }
  if (!panel) return;
  const list = panel.querySelector(".tp-list");
  if (!tasks.length) {
    list.innerHTML = `<p class="muted" style="padding:14px;margin:0;font-size:var(--fs-sm)">Aucune tâche.</p>`;
    return;
  }
  list.querySelector("p.muted")?.remove();
  const rows = [...tasks].reverse().map((t) => {
    t.row ??= rowFor(t);
    updateRow(t.row, t);
    return t.row;
  });
  // Les lignes ne sont déplacées que si l'ordre a changé : déplacer un élément relance ses animations.
  const same = rows.length === list.children.length && rows.every((r, i) => list.children[i] === r);
  if (!same) list.replaceChildren(...rows);
}

/**
 * Ajoute une tâche. Renvoie { set(pct, msg), done(outputs), fail(err), cancelled() }.
 * opts : { title, icon, color, cancel, route } ; route = page où voir le résultat.
 */
export function addTask(opts) {
  const t = { id: ++seq, status: "running", pct: null, msg: "", start: Date.now(), ...opts };
  tasks.push(t);
  if (tasks.length > 30) tasks.splice(0, tasks.findIndex((x) => x.status !== "running") + 1 || 0);
  draw();
  const away = () => !t.route || location.hash !== t.route;
  return {
    set(pct, msg) { if (pct != null) t.pct = pct; if (msg != null) t.msg = msg; draw(); },
    done(outputs = []) {
      t.status = "done"; t.end = Date.now(); t.outputs = outputs; draw();
      if (settings.get("sound")) chime();
      const long = Date.now() - t.start > 15000;
      if (away()) actionToast(`${t.title} : terminé`, "Voir", () => toggle(true));
      if (long) notify(`${t.title} : terminé`, outputs.length > 1 ? `${outputs.length} fichiers enregistrés` : outputs[0]?.name || "");
    },
    fail(err) {
      t.status = "error"; t.end = Date.now(); t.error = err; draw();
      if (away()) actionToast(`${t.title} : erreur`, "Voir", () => toggle(true), "TriangleAlert");
      if (Date.now() - t.start > 15000) notify(`${t.title} : erreur`, String(err?.message || err).slice(0, 120));
    },
    cancelled() { t.status = "cancelled"; t.end = Date.now(); draw(); },
  };
}

/** Notification Windows (désactivée par défaut, voir Paramètres). */
async function notify(title, body) {
  if (!settings.get("notify") || document.hasFocus()) return;
  try {
    if (isApp) {
      const n = await import("@tauri-apps/plugin-notification");
      if (!(await n.isPermissionGranted()) && (await n.requestPermission()) !== "granted") return;
      n.sendNotification({ title, body });
    } else if ("Notification" in window && Notification.permission === "granted") new Notification(title, { body });
  } catch (e) { console.warn("notification", e); }
}

/** Petit son de fin (désactivé par défaut, voir Paramètres). */
export function chime() {
  try {
    const ac = new AudioContext(); let t = ac.currentTime + 0.01;
    for (const [f, d] of [[880, 0.09], [1318.5, 0.22]]) {
      const o = ac.createOscillator(), g = ac.createGain();
      o.type = "sine"; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.12, t + 0.015); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
      o.connect(g).connect(ac.destination); o.start(t); o.stop(t + d + 0.02); t += 0.08;
    }
    setTimeout(() => ac.close(), 800);
  } catch {}
}
