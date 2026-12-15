// Menu clic droit personnalisé de DocIt (remplace celui de Windows).
// Chaque élément peut déclarer son propre menu avec setMenu(element, (event) => [...]).

import { switchTheme } from "./anim/micro.js";
import { icon } from "./icons.js";
import { esc } from "./ui.js";
import { settings } from "./settings.js";
import { isApp, openFolder } from "./platform.js";
import { isEditable, pasteInto, copyFrom, cutFrom, selectedText, copyText } from "./clipboard.js";

const menus = new WeakMap();
export const setMenu = (el, fn) => { menus.set(el, fn); return el; };

let current = null;
function close() {
  if (!current) return;
  const m = current;
  current = null;
  m.classList.add("out");
  setTimeout(() => m.remove(), 120);
}

function show(x, y, items) {
  close();
  const menu = document.createElement("div");
  menu.className = "ctx-menu";
  const list = items.filter((it, i, a) => it !== "sep" || (i > 0 && a[i - 1] !== "sep" && i < a.length - 1));
  for (const it of list) {
    if (it === "sep") { menu.insertAdjacentHTML("beforeend", `<div class="ctx-sep"></div>`); continue; }
    if (it.title) { menu.insertAdjacentHTML("beforeend", `<div class="ctx-title">${esc(it.title)}</div>`); continue; }
    const b = document.createElement("button");
    b.className = `ctx-item${it.danger ? " danger" : ""}`;
    b.disabled = !!it.disabled;
    b.innerHTML = `${icon(it.icon || "Square", 15)}<span>${esc(it.label)}</span>${it.hint ? `<kbd>${esc(it.hint)}</kbd>` : ""}`;
    if (!it.icon) b.querySelector("svg").style.visibility = "hidden";
    b.onclick = () => { close(); it.action?.(); };
    menu.append(b);
  }
  document.body.append(menu);
  const r = menu.getBoundingClientRect();
  menu.style.left = `${Math.min(x, innerWidth - r.width - 8)}px`;
  menu.style.top = `${Math.min(y, innerHeight - r.height - 8)}px`;
  menu.style.transformOrigin = `${x > innerWidth - r.width - 8 ? "right" : "left"} ${y > innerHeight - r.height - 8 ? "bottom" : "top"}`;
  current = menu;
  menu.querySelector(".ctx-item:not(:disabled)")?.focus({ preventScroll: true });
}

function baseItems() {
  const dark = document.documentElement.dataset.theme === "sombre";
  return [
    { label: "Retour", icon: "ChevronLeft", action: () => history.back(), disabled: location.hash === "" || location.hash === "#/" },
    { label: "Accueil", icon: "House", action: () => (location.hash = "#/") },
    { label: "Rechercher un outil", icon: "Search", hint: "Ctrl K", action: () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true })) },
    "sep",
    // Le nouveau thème s'étend en cercle depuis l'endroit du clic droit.
    { label: dark ? "Passer en thème clair" : "Passer en thème sombre", icon: dark ? "Sun" : "Moon", action: () => switchTheme(() => settings.set("theme", dark ? "bleu-clair" : "sombre"), lastClick) },
    isApp ? { label: "Ouvrir le dossier DocIt", icon: "FolderOpen", action: () => openFolder() } : null,
    { label: "Paramètres", icon: "Settings", action: () => (location.hash = "#/settings") },
  ].filter(Boolean);
}

let lastClick = null;
document.addEventListener("contextmenu", (e) => {
  e.preventDefault();
  lastClick = { x: e.clientX, y: e.clientY };
  const t = e.target;
  let items = [];
  if (isEditable(t)) {
    const sel = selectedText(t);
    items = [
      { label: "Couper", icon: "Scissors", hint: "Ctrl X", disabled: !sel, action: () => cutFrom(t) },
      { label: "Copier", icon: "Clipboard", hint: "Ctrl C", disabled: !sel, action: () => copyFrom(t) },
      { label: "Coller", icon: "ClipboardPaste", hint: "Ctrl V", action: () => pasteInto(t) },
      "sep",
      { label: "Tout sélectionner", icon: "TextCursorInput", hint: "Ctrl A", action: () => { t.focus(); t.select(); } },
      { label: "Effacer", icon: "X", disabled: !t.value, action: () => { t.value = ""; t.dispatchEvent(new Event("input", { bubbles: true })); } },
    ];
  } else {
    const sel = window.getSelection()?.toString().trim();
    if (sel) {
      items.push({ label: "Copier", icon: "Clipboard", hint: "Ctrl C", action: () => copyText(sel) }, "sep");
    }
    let node = t;
    while (node && node !== document.body) {
      const fn = menus.get(node);
      if (fn) { items.push(...fn(e), "sep"); break; }
      node = node.parentElement;
    }
    items.push(...baseItems());
  }
  show(e.clientX, e.clientY, items);
});

document.addEventListener("mousedown", (e) => { if (current && !current.contains(e.target)) close(); });
document.addEventListener("wheel", close, { passive: true });
window.addEventListener("blur", close);
window.addEventListener("resize", close);
document.addEventListener("keydown", (e) => {
  if (!current) return;
  if (e.key === "Escape") { close(); return; }
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    const btns = [...current.querySelectorAll(".ctx-item:not(:disabled)")];
    const i = btns.indexOf(document.activeElement);
    btns[(i + (e.key === "ArrowDown" ? 1 : -1) + btns.length) % btns.length]?.focus();
  }
});
