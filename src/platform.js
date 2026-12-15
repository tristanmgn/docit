// Couche "plateforme" : fait le lien entre l'interface et l'ordinateur.
// Dans l'application (Tauri), on lit/écrit de vrais fichiers.
// Dans un simple navigateur (aperçu), on utilise les téléchargements du navigateur.

import { settings } from "./settings.js";

export const isApp = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

// Un seul chargement partagé : avant, un appel fait pendant le chargement pouvait recevoir
// un objet incomplet (par exemple sans « event »), et l'écoute des fichiers ouverts depuis l'Explorateur échouait.
let loading = null;
function api() {
  if (!isApp) return Promise.resolve(null);
  loading ??= Promise.all([
    import("@tauri-apps/api/core"),
    import("@tauri-apps/plugin-dialog"),
    import("@tauri-apps/api/event"),
    import("@tauri-apps/api/webview"),
  ]).then(([core, dialog, event, webview]) => ({ core, dialog, event, webview }));
  return loading;
}

export async function invoke(cmd, args, options) {
  const a = await api();
  if (!a) throw new Error("Disponible uniquement dans l'application DocIt installée.");
  return a.core.invoke(cmd, args, options);
}

export async function listen(name, cb) {
  const a = await api();
  if (!a) return () => {};
  return a.event.listen(name, (e) => cb(e.payload));
}

export const baseName = (p) => p.split(/[\\/]/).pop();
export const extOf = (name) => (name.includes(".") ? name.split(".").pop().toLowerCase() : "");
export const stripExt = (name) => name.replace(/\.[^.]+$/, "");
export const joinPath = (dir, name) => {
  const sep = dir.includes("\\") ? "\\" : "/";
  return dir.replace(/[\\/]+$/, "") + sep + name;
};

/**
 * Nom de fichier sûr pour Windows : enlève les caractères interdits (\ / : * ? " < > |),
 * les noms réservés (CON, NUL…) et les points ou espaces en fin de nom.
 * Empêche aussi un nom venu d'un ZIP ou d'un e-mail (« ..\..\Démarrage\x.bat ») de sortir du dossier choisi.
 */
export function safeName(name, fallback = "fichier") {
  let n = String(name ?? "").replace(/[\x00-\x1f<>:"/\\|?*]/g, "_").replace(/[. ]+$/, "").trim();
  if (!n || /^\.+$/.test(n)) n = fallback;
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(n.split(".")[0])) n = `_${n}`;
  if (n.length > 180) { const e = extOf(n); n = e && e.length < 12 ? `${n.slice(0, 170)}.${e}` : n.slice(0, 180); }
  return n;
}

/** Ajoute des sous-dossiers à un chemin, sans jamais pouvoir remonter (« .. ») ni changer de disque. */
export function joinSubdir(dir, subdir) {
  for (const part of String(subdir || "").split(/[\\/]+/)) {
    if (!part || part === "." || part === "..") continue;
    dir = joinPath(dir, safeName(part, "dossier"));
  }
  return dir;
}

/** Un fichier choisi par l'utilisateur : { name, path?, file? } */
export function itemFromPath(path) {
  return { name: baseName(path), path };
}

/** Ouvre la fenêtre "Choisir des fichiers". */
export async function pickFiles({ accept = [], multiple = true, defaultPath } = {}) {
  const a = await api();
  if (a) {
    const exts = accept.map((e) => e.replace(/^\./, ""));
    const res = await a.dialog.open({
      multiple,
      defaultPath,
      filters: exts.length ? [{ name: "Fichiers acceptés", extensions: exts }] : undefined,
    });
    if (!res) return [];
    return (Array.isArray(res) ? res : [res]).map(itemFromPath);
  }
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = multiple;
    if (accept.length) input.accept = accept.join(",");
    input.onchange = () => resolve([...input.files].map((file) => ({ name: file.name, file, size: file.size })));
    input.click();
  });
}

/** Fenêtre « Enregistrer sous ». */
export async function saveDialog(opts = {}) {
  const a = await api();
  if (!a) return null;
  return a.dialog.save(opts);
}

export async function pickFolder(opts = {}) {
  const a = await api();
  if (!a) return null;
  return a.dialog.open({ directory: true, ...opts });
}

/**
 * Dossier où enregistrer les résultats. Si l'utilisateur a choisi « Demander à chaque fois »,
 * l'explorateur s'ouvre (une seule fois par traitement, même s'il crée plusieurs fichiers).
 */
let asked = null;
let destOverride = null;
/** Force le dossier d'enregistrement (enchaînements, dossier surveillé). null = normal. */
export const setDestOverride = (dir) => (destOverride = dir);
export async function destDir(name = "") {
  if (!isApp) return "";
  if (destOverride) return destOverride;
  if (!settings.get("askEachTime")) return dirForName(name);
  if (asked && Date.now() - asked.t < 20000) { asked.t = Date.now(); return asked.dir; }
  const dir = await pickFolder({ title: "Où enregistrer le résultat ?", defaultPath: asked?.dir || (await dirForName(name)) });
  if (!dir) throw new Error("Enregistrement annulé : aucun dossier choisi.");
  asked = { dir, t: Date.now() };
  return dir;
}

/** Types de fichiers, pour ranger les résultats dans un dossier par type. */
export const FILE_TYPES = [
  { id: "pdf", name: "PDF", icon: "FileText", exts: ["pdf"] },
  { id: "image", name: "Images", icon: "Image", exts: ["png", "jpg", "jpeg", "webp", "gif", "bmp", "tif", "tiff", "ico", "svg", "heic", "avif"] },
  { id: "video", name: "Vidéos", icon: "Film", exts: ["mp4", "mkv", "mov", "avi", "webm", "gif"] },
  { id: "audio", name: "Audio", icon: "Music", exts: ["mp3", "wav", "flac", "ogg", "m4a", "aac", "opus"] },
  { id: "office", name: "Documents", icon: "FileText", exts: ["docx", "doc", "xlsx", "xls", "csv", "pptx", "odt", "ods", "txt", "md", "html", "rtf"] },
  { id: "data", name: "Données et code", icon: "Code", exts: ["json", "yaml", "yml", "xml", "toml", "css", "js", "vcf", "b64"] },
  { id: "3d", name: "3D", icon: "Cube", exts: ["stl", "obj", "step", "stp", "iges", "igs", "3mf", "ply", "glb", "gltf", "off"] },
  { id: "archive", name: "Archives", icon: "FolderArchive", exts: ["zip", "7z", "rar"] },
];
export const typeOfExt = (ext) => FILE_TYPES.find((t) => t.exts.includes(ext));

/** Dossier d'enregistrement pour ce nom de fichier : dossier du format, sinon du type, sinon le dossier général. */
export async function dirForName(name = "") {
  const ext = extOf(name);
  const per = settings.get("saveDirs") || {};
  if (ext && per[`.${ext}`]) return per[`.${ext}`];
  const type = ext && typeOfExt(ext);
  if (type && per[type.id]) return per[type.id];
  return outputDir();
}

export async function readBytes(item) {
  const bytes = item.file ? new Uint8Array(await item.file.arrayBuffer()) : new Uint8Array(await invoke("read_file", { path: item.path }));
  // Un fichier de 0 octet ferait planter les outils avec un message incompréhensible.
  if (!bytes.length) throw new Error(`« ${item.name || baseName(item.path || "")} » : le fichier est vide (0 octet).`);
  return bytes;
}

export async function outputDir() {
  if (!isApp) return "";
  if (settings.get("outputDir")) return settings.get("outputDir");
  return invoke("default_output_dir");
}

/** Trouve un nom libre (fichier.pdf, fichier (2).pdf, …) */
async function freePath(dir, name) {
  let candidate = joinPath(dir, name);
  let i = 2;
  while (await invoke("path_exists", { path: candidate })) {
    const ext = extOf(name);
    candidate = joinPath(dir, ext ? `${stripExt(name)} (${i}).${ext}` : `${name} (${i})`);
    i++;
  }
  return candidate;
}

/** Enregistre un résultat. Renvoie le chemin (ou le nom dans le navigateur). */
export async function saveOutput(name, bytes, subdir = "") {
  if (!isApp) {
    const blob = new Blob([bytes]);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    return name;
  }
  name = safeName(name);
  const dir = joinSubdir(await destDir(name), subdir);
  const path = await freePath(dir, name);
  await invoke("write_file", bytes, { headers: { "x-path": encodeURIComponent(path) } });
  return path;
}

/** Écrit des octets à un chemin précis. */
export async function writeFileAt(path, bytes) {
  await invoke("write_file", bytes, { headers: { "x-path": encodeURIComponent(path) } });
  return path;
}

/** Chemin de sortie libre (pour les outils qui écrivent eux-mêmes, comme ffmpeg). */
export async function outputPath(name) {
  name = safeName(name);
  const dir = await destDir(name);
  await invoke("ensure_dir", { path: dir }).catch(() => {});
  return freePath(dir, name);
}

export async function openFolder(path) {
  return invoke("open_folder", { path: path || (await outputDir()) });
}

export async function revealFile(path) {
  try { return await invoke("reveal_file", { path }); }
  catch (e) {
    console.warn("reveal_file", e);
    // En dernier recours : ouvrir le dossier du fichier.
    const dir = String(path || "").replace(/[\\/][^\\/]+$/, "");
    return openFolder(dir || undefined);
  }
}

/** Glisser-déposer de fichiers depuis l'explorateur Windows. */
export async function onFileDrop(cb, hoverCb) {
  const a = await api();
  if (a) {
    return a.webview.getCurrentWebview().onDragDropEvent((e) => {
      const t = e.payload.type;
      if (t === "enter" || t === "over") hoverCb?.(true);
      else if (t === "leave") hoverCb?.(false);
      else if (t === "drop") {
        hoverCb?.(false);
        cb(e.payload.paths.map(itemFromPath));
      }
    });
  }
  const over = (e) => { e.preventDefault(); hoverCb?.(true); };
  const leave = (e) => { if (!e.relatedTarget) hoverCb?.(false); };
  const drop = (e) => {
    e.preventDefault();
    hoverCb?.(false);
    cb([...e.dataTransfer.files].map((file) => ({ name: file.name, file, size: file.size })));
  };
  window.addEventListener("dragover", over);
  window.addEventListener("dragleave", leave);
  window.addEventListener("drop", drop);
  return () => {
    window.removeEventListener("dragover", over);
    window.removeEventListener("dragleave", leave);
    window.removeEventListener("drop", drop);
  };
}

/** Ouvre un lien web dans le navigateur de l'ordinateur. */
export async function openUrl(url) {
  if (!isApp) return window.open(url, "_blank");
  return invoke("open_url", { url });
}

/** Adresse lisible par <video>/<audio>/<img> pour un fichier choisi (sans tout charger en mémoire). */
export function mediaSrc(item) {
  if (item?.file) return URL.createObjectURL(item.file);
  if (item?.path && isApp) return window.__TAURI_INTERNALS__.convertFileSrc(item.path, "asset");
  return "";
}
