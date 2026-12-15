// Traduction de l'interface (français → anglais, espagnol).
// L'interface est écrite en français ; ce module remplace les textes affichés
// par leur traduction, au fur et à mesure qu'ils apparaissent à l'écran.
// Les contenus de l'utilisateur (noms de fichiers, réponses de l'IA, champs) ne sont jamais touchés.

import t1 from "./table1.js";
import t2 from "./table2.js";
import t3 from "./table3.js";
import t4 from "./table4.js";
import t5 from "./table5.js";
import t6 from "./table6.js";
import t7 from "./table7.js";
import t8 from "./table8.js";
import t9 from "./table9.js";
import t10 from "./table10.js";
import { settings } from "../settings.js";

export const LANGUAGES = [
  ["fr", "Français"],
  ["en", "English"],
  ["es", "Español"],
];

const COL = { en: 1, es: 2 };
let lang = "fr";
const exact = new Map();     // texte français → [en, es]
const patterns = [];         // { re, row } pour les textes avec un morceau variable « {} » (ou un nombre « {n} »)

for (let row of [...t1, ...t2, ...t3, ...t4, ...t5, ...t6, ...t7, ...t8, ...t9, ...t10]) {
  if (row[0].includes("{}") || row[0].includes("{n}")) {
    const src = row[0].split(/(\{\}|\{n\})/).map((p) => (p === "{}" ? "([\\s\\S]+?)" : p === "{n}" ? "([\\d\\s.,]+)" : p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))).join("");
    row = row.map((x) => x.replaceAll("{n}", "{}"));
    patterns.push({ re: new RegExp(`^${src}$`), row });
  } else if (!exact.has(row[0])) exact.set(row[0], row);
}

/** Langue choisie : réglage, sinon langue de Windows (anglais/espagnol), sinon français. */
export function currentLang() {
  const s = settings.get("lang");
  if (s && (s === "fr" || COL[s])) return s;
  const nav = (navigator.language || "fr").slice(0, 2);
  return COL[nav] ? nav : "fr";
}

/** Traduit un texte français dans la langue choisie (texte inconnu = renvoyé tel quel). */
export function t(text) {
  if (lang === "fr" || !text) return text;
  const trimmed = text.trim();
  if (!trimmed) return text;
  const out = lookup(trimmed);
  if (out == null) return text;
  // garde les espaces autour du texte d'origine
  const start = text.slice(0, text.indexOf(trimmed));
  const end = text.slice(text.indexOf(trimmed) + trimmed.length);
  return start + out + end;
}

function lookup(s) {
  const c = COL[lang];
  const row = exact.get(s);
  if (row) return row[c];
  const flat = s.replace(/\s+/g, " ");
  if (flat !== s && exact.has(flat)) return exact.get(flat)[c];
  for (const { re, row } of patterns) {
    const m = flat.match(re);
    if (!m) continue;
    let i = 1;
    // les morceaux variables connus (ex. « les outils vidéo ») sont traduits eux aussi
    return row[c].replace(/\{\}/g, () => { const part = m[i++] ?? ""; return exact.has(part) ? exact.get(part)[c] : part; });
  }
  return null;
}

// ---------------------------------------------------------------------
// Traduction de la page affichée
// ---------------------------------------------------------------------

const SKIP = "script,style,textarea,code,pre,.ai-out,.chat-msg,.file .name,.no-i18n,[contenteditable]";
// Pour les attributs (placeholder, title) : le texte tapé dans un champ n'est jamais traduit, mais son aide oui.
const SKIP_ATTRS = "script,style,code,pre,.ai-out,.chat-msg,.file .name,.no-i18n";
const ATTRS = ["placeholder", "title", "aria-label"];
const original = new WeakMap(); // nœud → texte français d'origine (pour revenir au français)

function skip(node) {
  const elt = node.nodeType === 1 ? node : node.parentElement;
  return !elt || !!elt.closest(SKIP);
}

function translateText(node) {
  if (skip(node)) return;
  const cur = node.nodeValue;
  const known = original.get(node);
  // si le texte a changé depuis notre traduction, c'est un nouveau texte français
  const fr = known && known.out === cur ? known.fr : cur;
  const out = t(fr);
  if (out !== cur) { original.set(node, { fr, out }); node.nodeValue = out; }
  else if (!known || known.out !== cur) original.set(node, { fr, out: cur });
}

function translateAttrs(elt) {
  if (elt.closest(SKIP_ATTRS)) return;
  for (const a of ATTRS) {
    if (!elt.hasAttribute(a)) continue;
    const key = `data-i18n-${a}`;
    const cur = elt.getAttribute(a);
    const fr = elt.getAttribute(key + "-out") === cur ? elt.getAttribute(key) : cur;
    const out = t(fr);
    elt.setAttribute(key, fr);
    elt.setAttribute(key + "-out", out);
    if (out !== cur) elt.setAttribute(a, out);
  }
}

function walk(root) {
  if (root.nodeType === 3) return translateText(root);
  if (root.nodeType !== 1) return;
  if (root.closest && root.closest(SKIP)) {
    if (root.matches("textarea")) translateAttrs(root);
    return;
  }
  translateAttrs(root);
  const it = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
    acceptNode: (n) => {
      if (n.nodeType !== 1 || !n.matches(SKIP)) return NodeFilter.FILTER_ACCEPT;
      if (n.matches("textarea")) translateAttrs(n);
      return NodeFilter.FILTER_REJECT;
    },
  });
  let n;
  while ((n = it.nextNode())) n.nodeType === 3 ? translateText(n) : translateAttrs(n);
}

let observer = null;
let busy = false;

function observe() {
  observer = new MutationObserver((muts) => {
    if (busy) return;
    busy = true;
    try {
      for (const m of muts) {
        if (m.type === "characterData") translateText(m.target);
        else if (m.type === "attributes") translateAttrs(m.target);
        else m.addedNodes.forEach(walk);
      }
    } finally {
      observer.takeRecords();
      busy = false;
    }
  });
  observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
}

/** Démarre la traduction automatique (à appeler une fois au lancement). */
export function startI18n() {
  lang = currentLang();
  document.documentElement.lang = lang;
  patchDialogs();
  walk(document.body);
  observe();
  settings.onChange((k) => {
    if (k !== "lang" && k !== "*") return;
    const next = currentLang();
    if (next === lang) return;
    lang = next;
    document.documentElement.lang = lang;
    busy = true;
    walk(document.body);
    observer.takeRecords();
    busy = false;
  });
}

// Les petites fenêtres du navigateur (confirm, alert) passent aussi par la traduction.
function patchDialogs() {
  const c = window.confirm.bind(window);
  const a = window.alert.bind(window);
  window.confirm = (msg) => c(t(String(msg)));
  window.alert = (msg) => a(t(String(msg)));
}
