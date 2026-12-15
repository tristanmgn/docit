// Presse-papiers : copier / coller qui marche partout (Ctrl+C, Ctrl+V, bouton « Coller », clic droit).

import { isApp } from "./platform.js";

let plugin;
async function cb() {
  if (!isApp) return null;
  plugin ??= await import("@tauri-apps/plugin-clipboard-manager");
  return plugin;
}

export async function readText() {
  const p = await cb();
  if (p) return (await p.readText()) ?? "";
  return navigator.clipboard.readText();
}

export async function copyText(text) {
  const p = await cb();
  if (p) return p.writeText(text);
  return navigator.clipboard.writeText(text);
}

const isEditable = (t) =>
  t && ((t.tagName === "INPUT" && !["checkbox", "radio", "range", "color", "file", "button"].includes(t.type)) || t.tagName === "TEXTAREA") && !t.readOnly && !t.disabled;

/** Insère du texte à la place de la sélection dans un champ. */
export function insertText(input, text) {
  input.focus();
  const s = input.selectionStart ?? input.value.length;
  const e = input.selectionEnd ?? input.value.length;
  input.setRangeText(text, s, e, "end");
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

export const selectedText = (input) =>
  input && "selectionStart" in input && input.selectionStart != null
    ? input.value.slice(input.selectionStart, input.selectionEnd)
    : window.getSelection()?.toString() || "";

export async function pasteInto(input) {
  const text = await readText();
  if (text) insertText(input, text);
}
export async function copyFrom(input) {
  const t = selectedText(input);
  if (t) await copyText(t);
}
export async function cutFrom(input) {
  const t = selectedText(input);
  if (!t) return;
  await copyText(t);
  insertText(input, "");
}

// Raccourcis clavier, gérés par DocIt pour être sûrs qu'ils marchent dans l'application installée.
if (isApp) {
  document.addEventListener("keydown", (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
    const k = e.key.toLowerCase();
    const t = e.target;
    if (k === "v" && isEditable(t)) { e.preventDefault(); pasteInto(t); }
    else if (k === "c" && (isEditable(t) || window.getSelection()?.toString())) { e.preventDefault(); copyFrom(isEditable(t) ? t : null); }
    else if (k === "x" && isEditable(t)) { e.preventDefault(); cutFrom(t); }
  });
}

export { isEditable };
