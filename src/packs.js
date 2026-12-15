// IA intégrées à DocIt (téléchargées une fois, elles fonctionnent sans compte ni Internet).

import { isApp, invoke, listen } from "./platform.js";

export const PACKS = [
  { id: "image", name: "IA d'images", size: "environ 430 Mo", icon: "WandSparkles",
    desc: "Supprimer l'arrière-plan, gomme magique, agrandir une image sans flou." },
  { id: "subtitles", name: "IA de sous-titres", size: "environ 500 Mo", icon: "Captions",
    desc: "Transcrire une vidéo ou un audio et créer les sous-titres, dans presque toutes les langues." },
  { id: "text", name: "IA de texte", size: "environ 2,6 Go", icon: "MessageSquare",
    desc: "Résumer, traduire et discuter avec un document sans compte ni Internet (plus lente que les IA en ligne)." },
];

let status = { image: false, subtitles: false, text: false };
const listeners = new Set();

export const packStatus = () => status;
export const onPacksChange = (fn) => (listeners.add(fn), () => listeners.delete(fn));

export async function refreshPacks() {
  if (!isApp) return status;
  try { status = await invoke("ai_packs_status"); } catch {}
  listeners.forEach((fn) => fn(status));
  return status;
}

/** Installe une IA intégrée, avec la progression. */
export async function installPack(id, onProgress) {
  const un = await listen("tools-progress", (e) => onProgress?.(e.percent, e.message));
  try {
    status = await invoke("install_ai_pack", { pack: id });
    listeners.forEach((fn) => fn(status));
    return status;
  } finally { un(); }
}

export async function removePack(id) {
  status = await invoke("remove_ai_pack", { pack: id });
  listeners.forEach((fn) => fn(status));
  return status;
}

/** L'IA de texte intégrée, présentée comme les autres IA. */
export const BUILTIN_PROVIDER = {
  id: "docit-local", type: "builtin", name: "IA intégrée DocIt", kind: "openai",
  baseUrl: "http://127.0.0.1:39281/v1", model: "qwen3-4b", maxChars: 14000, builtin: true,
};

/** Packs cochés dans l'installateur : installés au premier lancement, en arrière-plan (panneau des tâches). */
// Packs cochés dans l'installateur : lus une seule fois (l'écran de bienvenue et l'installation partagent la liste).
let pendingP = null;
export const pendingPacks = () => (pendingP ||= isApp ? invoke("take_pending_packs").catch(() => []) : Promise.resolve([]));

export async function installPendingPacks() {
  if (!isApp) return;
  const list = await pendingPacks();
  if (!list.length) return;
  const { addTask } = await import("./tasks.js");
  for (const id of list) {
    const p = PACKS.find((x) => x.id === id);
    const title = id === "fonts" ? "Polices pour les éditeurs" : p?.name || id;
    const task = addTask({ title, icon: id === "fonts" ? "TextAa" : p?.icon || "Download", color: "#2E86DE" });
    try {
      if (id === "fonts") { const { installFontPack } = await import("./fontpack.js"); await installFontPack((pct, msg) => task.set(pct, msg)); }
      else if (p) await installPack(id, (pct, msg) => task.set(pct ?? null, msg));
      task.done([]);
    } catch (e) { task.fail(e); }
  }
}
