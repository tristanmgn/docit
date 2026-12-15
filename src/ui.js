// Petites aides pour construire l'interface.

import { icon } from "./icons.js";
import { loadScene, prepareScene } from "./anim/index.js";
import { settings } from "./settings.js";

export const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

export function el(html) {
  const t = document.createElement("template");
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

export function toast(msg, ms = 3500, ic = "Info") {
  const t = el(`<div class="toast">${icon(ic, 16)}<span>${esc(msg)}</span></div>`);
  document.getElementById("toasts").append(t);
  setTimeout(() => { t.classList.add("out"); setTimeout(() => t.remove(), 260); }, ms);
}

/**
 * Message avec un bouton « Annuler » : l'action est faite tout de suite, et on peut revenir en arrière
 * pendant quelques secondes (au lieu de demander une confirmation avant).
 */
export function undoToast(msg, onUndo, ms = 6000) {
  const t = el(`<div class="toast">${icon("Check", 16)}<span>${esc(msg)}</span><button class="toast-btn">Annuler</button></div>`);
  document.getElementById("toasts").append(t);
  const close = () => { t.classList.add("out"); setTimeout(() => t.remove(), 260); };
  const timer = setTimeout(close, ms);
  t.querySelector("button").onclick = () => { clearTimeout(timer); close(); onUndo(); };
}

/** Toast avec un bouton d'action (ex. « Afficher »). */
export function actionToast(msg, label, action, ic = "Check", ms = 7000) {
  const t = el(`<div class="toast">${icon(ic, 16)}<span>${esc(msg)}</span><button class="toast-btn">${esc(label)}</button></div>`);
  document.getElementById("toasts").append(t);
  const close = () => { t.classList.add("out"); setTimeout(() => t.remove(), 260); };
  const timer = setTimeout(close, ms);
  t.querySelector("button").onclick = () => { clearTimeout(timer); close(); action(); };
}

/** Transforme une erreur technique en message clair qui dit quoi faire. */
export function friendlyError(e) {
  const raw = String(e?.message || e || "Erreur inconnue");
  const r = raw.toLowerCase();
  const tips = [
    [/permission denied|access is denied|accès refusé|os error 5\b/, "Windows refuse l'accès à ce fichier ou ce dossier. Choisis un autre dossier d'enregistrement, ou ferme le programme qui utilise le fichier."],
    [/being used by another process|utilisé par un autre processus|os error 32/, "Le fichier est ouvert dans un autre programme. Ferme-le puis réessaie."],
    [/no space|espace insuffisant|disk full|os error 112/, "Le disque est plein. Libère de la place ou choisis un autre dossier d'enregistrement."],
    [/file is empty|size is zero|fichier est vide/, "Ce fichier est vide (0 octet). Il a sans doute été mal copié ou mal téléchargé : reprends l'original."],
    [/could not be decoded|soi not found|heif image not found|unsupported image|image decode|decoding failed/, "DocIt n'arrive pas à lire cette image : elle est abîmée ou son format ne correspond pas à son extension. Essaie l'outil « Réparer une image » (rubrique Réparation)."],
    [/offset is outside the bounds|invalid typed array length|unexpected end of|is not valid json|json invalide|n'est pas valide/, "Le fichier semble abîmé, ou son contenu ne correspond pas à son extension (par exemple un .json qui n'en est pas un)."],
    [/not found|introuvable|cannot find|os error 2\b|os error 3\b/, "Un fichier est introuvable. Il a peut-être été déplacé ou renommé : ajoute-le à nouveau."],
    [/password|mot de passe|encrypted/, "Ce fichier est protégé par un mot de passe. Utilise d'abord l'outil « Déverrouiller PDF »."],
    [/network|dns|timed out|timeout|connexion|connection|error sending request/, "La connexion internet a coupé ou est trop lente. Vérifie ta connexion puis réessaie."],
    [/invalid pdf|failed to parse|no pdf header|corrupt|abîmé|invalidpdfexception/, "Le fichier semble abîmé. Essaie l'outil « Réparer un PDF » (rubrique Réparation)."],
    [/out of memory|allocation failed/, "L'ordinateur manque de mémoire pour ce fichier. Ferme d'autres programmes, ou traite moins de fichiers à la fois."],
    [/ffmpeg/, "Un composant vidéo a eu un souci. Dans Paramètres > Composants, clique sur « Réinstaller »."],
  ];
  const tip = tips.find(([re]) => re.test(r));
  return tip ? `${tip[1]}\n\nDétail : ${raw}` : raw;
}

/** Coche animée (écran "C'est prêt"). */
export const checkAnim = () =>
  `<svg class="check-anim" viewBox="0 0 56 56"><circle cx="28" cy="28" r="26"/><path d="M17 29l7 7 15-16"/></svg>`;

/** Zone "choisir / déposer des fichiers". */
export function dropzone(title, sub, button, ic = "Upload") {
  return el(`<div class="dropzone"><div class="dz-icon">${icon(ic, 22)}</div><div class="dz-txt"><h2>${esc(title)}</h2>
    <p>${esc(sub)}</p></div><button class="btn primary">${esc(button)}</button></div>`);
}

/** Petit bandeau d'information. */
export const banner = (text, ic = "Info") => el(`<div class="banner">${icon(ic, 20)}<p>${text}</p></div>`);

export const fmtSize = (n) =>
  n == null ? "" : n < 1024 ? `${n} o` : n < 1048576 ? `${(n / 1024).toFixed(0)} Ko` : `${(n / 1048576).toFixed(1)} Mo`;

/** Crée un champ de formulaire à partir de sa description. */
export function field(opt, value, onChange) {
  const id = `opt-${opt.id}`;
  let node;
  if (opt.type === "select") {
    node = el(`<div class="field"><label for="${id}">${esc(opt.label)}</label>
      <select id="${id}">${opt.choices.map(([v, l]) => `<option value="${esc(v)}" ${v == value ? "selected" : ""}>${esc(l)}</option>`).join("")}</select></div>`);
    node.querySelector("select").onchange = (e) => onChange(e.target.value);
  } else if (opt.type === "checkbox") {
    node = el(`<div class="field check"><input type="checkbox" id="${id}" ${value ? "checked" : ""}/><label for="${id}">${esc(opt.label)}</label></div>`);
    node.querySelector("input").onchange = (e) => onChange(e.target.checked);
  } else if (opt.type === "range") {
    node = el(`<div class="field"><label for="${id}">${esc(opt.label)}</label>
      <div class="range-row"><input type="range" id="${id}" min="${opt.min}" max="${opt.max}" value="${value}"/><span>${value}${opt.unit || ""}</span></div></div>`);
    const span = node.querySelector("span");
    node.querySelector("input").oninput = (e) => { span.textContent = e.target.value + (opt.unit || ""); onChange(Number(e.target.value)); };
  } else if (opt.type === "file") {
    // choisir un fichier (ex. une musique) : la valeur est son chemin
    node = el(`<div class="field"><label>${esc(opt.label)}</label><div class="row"><button class="btn ghost small pick" type="button">${icon("FolderOpen", 14)}Choisir</button>
      <span class="muted fname" style="font-size:var(--fs-xs);flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(value ? String(value).split(/[\\/]/).pop() : "Aucun")}</span>
      <button class="btn ghost small icon-only clear" type="button" title="Retirer" ${value ? "" : "hidden"}>${icon("X", 13)}</button></div></div>`);
    node.querySelector(".pick").onclick = async () => {
      const { pickFiles } = await import("./platform.js");
      const [f] = await pickFiles({ accept: opt.accept || [], multiple: false });
      if (f) { node.querySelector(".fname").textContent = f.name; node.querySelector(".clear").hidden = false; onChange(f.path || ""); }
    };
    node.querySelector(".clear").onclick = () => { node.querySelector(".fname").textContent = "Aucun"; node.querySelector(".clear").hidden = true; onChange(""); };
  } else if (opt.type === "textarea") {
    node = el(`<div class="field"><label for="${id}">${esc(opt.label)}</label><textarea class="input" id="${id}" rows="${opt.rows || 5}" placeholder="${esc(opt.placeholder || "")}"></textarea></div>`);
    node.querySelector("textarea").value = value || "";
    node.querySelector("textarea").oninput = (e) => onChange(e.target.value);
  } else if (opt.type === "color") {
    node = el(`<div class="field"><label for="${id}">${esc(opt.label)}</label><input type="color" id="${id}" value="${esc(value)}"/></div>`);
    node.querySelector("input").oninput = (e) => onChange(e.target.value);
  } else {
    const type = opt.type === "number" ? "number" : opt.type === "password" ? "password" : "text";
    node = el(`<div class="field"><label for="${id}">${esc(opt.label)}</label>
      <input type="${type}" id="${id}" value="${esc(value)}" placeholder="${esc(opt.placeholder || "")}" ${opt.min != null ? `min="${opt.min}"` : ""} ${opt.max != null ? `max="${opt.max}"` : ""}/></div>`);
    node.querySelector("input").oninput = (e) => onChange(e.target.value);
  }
  return node;
}

/**
 * Animation d'attente avec les 4 formes du logo.
 * compact = petit logo carré dont les formes changent de place (sens des aiguilles d'une montre) ;
 * sinon = les formes alignées qui sautent en vague (lancement, grands espaces).
 */
export function loaderHtml(compact = false) {
  const shapes = `<i class="s1"></i><i class="s2"></i><i class="s3"></i><i class="s4"></i>`;
  return compact ? `<span class="dl dl-swap" aria-hidden="true">${shapes}</span>` : `<span class="dl dl-wave" aria-hidden="true">${shapes}</span>`;
}

export function progressBox() {
  // Une petite scène par outil au-dessus de la barre (réglage Animations « À fond ! »).
  const scene = loadScene();
  const node = el(`<div class="pbox indet ${scene ? "has-scene" : ""}">${scene}<div class="pb-wait">${loaderHtml()}</div><div class="progress"><div></div></div><div class="status"></div></div>`);
  if (scene) requestAnimationFrame(() => prepareScene(node));
  const bar = node.querySelector(".progress");
  const shownAt = performance.now();
  return {
    node,
    /**
     * À appeler quand le travail est fini, avant d'afficher le résultat : la scène reste
     * visible un court instant (sinon un traitement rapide la fait disparaître avant
     * qu'on la voie), puis les formes font leur petit saut.
     */
    async finish() {
      const anim = settings.get("animations");
      if (anim === "desactivees" || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      const minShown = anim === "fond" ? 1200 : 500;
      const left = minShown - (performance.now() - shownAt);
      if (left > 0) await new Promise((r) => setTimeout(r, left));
      node.classList.remove("indet");
      bar.firstElementChild.style.width = "100%";
      node.classList.add("done");
      await new Promise((r) => setTimeout(r, anim === "fond" ? 650 : 250));
    },
    set(pct, msg) {
      // Avec un pourcentage connu : la barre se remplit. Sinon : les formes du logo.
      if (pct == null) node.classList.add("indet");
      else { node.classList.remove("indet"); bar.firstElementChild.style.width = `${Math.min(100, pct)}%`; }
      // À 100 %, les formes font un petit saut.
      if (pct >= 100 && !node.classList.contains("done")) node.classList.add("done");
      if (msg != null) node.querySelector(".status").textContent = msg;
    },
  };
}

/** Fenêtre de dialogue (remplace confirm/alert de Windows). */
export function modal({ title, icon: ic = "Info", body, actions = [], onClose, wide = false }) {
  const back = el(`<div class="modal-back"><div class="modal ${wide ? "wide" : ""}" role="dialog" aria-modal="true">
    <div class="modal-head">${icon(ic, 18)}<h2>${esc(title)}</h2><button class="btn ghost icon-only small close" title="Fermer">${icon("X", 16)}</button></div>
    <div class="modal-body"></div><div class="modal-actions"></div></div></div>`);
  const close = (fromAction) => {
    back.classList.add("out");
    document.removeEventListener("keydown", onKey, true);
    setTimeout(() => back.remove(), 180);
    if (!fromAction) onClose?.();
  };
  const onKey = (e) => { if (e.key === "Escape") { e.stopPropagation(); close(false); } };
  document.addEventListener("keydown", onKey, true);
  if (typeof body === "string") back.querySelector(".modal-body").innerHTML = body;
  else if (body) back.querySelector(".modal-body").append(body);
  const bar = back.querySelector(".modal-actions");
  for (const a of actions) {
    const b = el(`<button class="btn ${a.primary ? "primary" : a.danger ? "danger" : "ghost"}">${a.icon ? icon(a.icon, 16) : ""}${esc(a.label)}</button>`);
    b.onclick = async () => {
      const keep = await a.onClick?.();
      if (keep !== false) close(true);
    };
    bar.append(b);
  }
  back.querySelector(".close").onclick = () => close(false);
  back.addEventListener("mousedown", (e) => { if (e.target === back) close(false); });
  document.body.append(back);
  setTimeout(() => back.querySelector(".modal-actions .primary, .modal input, .modal select")?.focus(), 30);
  return { node: back, close: () => close(true) };
}
