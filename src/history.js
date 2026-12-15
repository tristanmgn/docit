// Historique des traitements : ce qui a été fait, quand, avec quels fichiers.
// Permet de retrouver un résultat et de « refaire » la même chose.

const KEY = "docit.history";
const MAX = 300;
const listeners = new Set();

function load() {
  try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch { return []; }
}
let list = load();

function save() {
  localStorage.setItem(KEY, JSON.stringify(list));
  listeners.forEach((fn) => fn());
}

/** Les entrées, de la plus récente à la plus ancienne. */
export const historyList = () => list;
export const onHistoryChange = (fn) => listeners.add(fn);

/**
 * Ajoute une entrée.
 * tool : id de l'outil (ou de l'enchaînement), inputs/outputs : [{ name, path }], opts : options utilisées.
 */
export function addHistory({ tool, label, inputs = [], outputs = [], opts = null, workflow = null, source = "" }) {
  const clean = (arr) => arr.filter(Boolean).slice(0, 50).map((f) => ({ name: f.name, path: f.path || "" }));
  list = [{ id: `h${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, at: Date.now(), tool, label: label || "",
    inputs: clean(inputs), outputs: clean(outputs), opts, workflow, source }, ...list].slice(0, MAX);
  save();
}

export function removeHistory(id) {
  const before = list;
  list = list.filter((h) => h.id !== id);
  save();
  return () => { list = before; save(); }; // pour « Annuler »
}

export function clearHistory() {
  list = [];
  save();
}
