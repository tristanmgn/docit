// Raccourcis clavier, modifiables dans les paramètres.
import { settings } from "./settings.js";

export const ACTIONS = [
  { id: "search", name: "Rechercher un outil", def: "Ctrl+K", run: () => { if (location.hash !== "#/" && location.hash !== "") location.hash = "#/"; setTimeout(() => document.querySelector(".composer input")?.focus(), 60); } },
  { id: "home", name: "Accueil", def: "Alt+Home", run: () => (location.hash = "#/") },
  { id: "settings", name: "Paramètres", def: "Ctrl+,", run: () => (location.hash = "#/settings") },
  { id: "history", name: "Historique", def: "Ctrl+H", run: () => (location.hash = "#/history") },
  { id: "auto", name: "Automatisations", def: "Ctrl+Shift+A", run: () => (location.hash = "#/auto") },
  { id: "tasks", name: "Afficher les tâches", def: "Ctrl+J", run: () => document.querySelector(".tasks-btn")?.click() },
  { id: "open", name: "Choisir des fichiers", def: "Ctrl+O", run: () => document.querySelector("#view .dropzone")?.click() },
  { id: "back", name: "Revenir en arrière", def: "Alt+ArrowLeft", run: () => history.back() },
];

/** Texte d'un raccourci à partir d'un événement clavier, ex. « Ctrl+Shift+K ». */
export function comboOf(e) {
  const k = e.key.length === 1 ? e.key.toUpperCase() : e.key;
  if (["Control", "Shift", "Alt", "Meta"].includes(k)) return "";
  return [e.ctrlKey || e.metaKey ? "Ctrl" : "", e.altKey ? "Alt" : "", e.shiftKey ? "Shift" : "", k].filter(Boolean).join("+");
}

export const keyFor = (id) => (settings.get("shortcuts") || {})[id] || ACTIONS.find((a) => a.id === id)?.def || "";
export const prettyKey = (k) => k.replace("ArrowLeft", "←").replace("ArrowRight", "→").replace("Enter", "⏎");

export function startShortcuts() {
  // Boutons latéraux de la souris : précédent / suivant
  const side = (e) => { if (e.button === 3 || e.button === 4) { e.preventDefault(); return true; } return false; };
  window.addEventListener("mousedown", side, true);
  window.addEventListener("mouseup", (e) => {
    if (!side(e) || document.querySelector(".modal-back")) return;
    if (e.button === 3) history.back(); else history.forward();
  }, true);
  document.addEventListener("keydown", (e) => {
    if (document.querySelector(".modal-back") || window.__capturingKey) return;
    const combo = comboOf(e);
    if (!combo) return;
    // dans un champ de texte, seules les combinaisons avec Ctrl ou Alt comptent
    const typing = /input|textarea|select/i.test(e.target.tagName) || e.target.isContentEditable;
    if (typing && !/Ctrl|Alt/.test(combo)) return;
    const a = ACTIONS.find((x) => keyFor(x.id).toUpperCase() === combo.toUpperCase());
    if (!a) return;
    e.preventDefault();
    a.run();
  });
}
