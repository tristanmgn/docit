// Paramètres de l'application, enregistrés sur l'ordinateur (localStorage).

const DEFAULTS = {
  theme: "bleu-clair",     // bleu-clair | sombre | systeme | menthe | lavande | contraste
  textSize: 100,           // en %
  layout: "cards",         // cards | list (affichage des outils)
  animations: "fond",     // fond (« À fond ! ») | discretes | desactivees
  outputDir: "",           // vide = Téléchargements/DocIt
  askEachTime: false,      // demander le dossier à chaque enregistrement
  saveDirs: {},            // dossiers par type ("image") ou par format (".png")
  toolPrefs: {},           // réglages retenus par outil (« Se souvenir de mon choix »)
  notify: false,           // notification Windows à la fin d'une longue tâche
  holidays: true,          // thèmes de fêtes
  retroUnlocked: false,    // thème rétro débloqué (code secret)
  shortcuts: {},           // raccourcis clavier personnalisés : { action: "Ctrl+Shift+M" }
  firstRunDone: false,     // fenêtre de bienvenue déjà montrée
  openAfter: false,        // ouvrir le dossier après chaque traitement
  startPage: "accueil",    // accueil | derniere
  showComingSoon: true,    // afficher les outils "bientôt"
  hiddenTools: [],
  sound: false,            // petit son quand une tâche se termine
  tips: true,              // astuce du jour sur l'accueil
  secColors: true,         // couleur de la rubrique sur ses pages
  secTint: false,          // teinter tout le thème avec la couleur de la rubrique
  fileColors: true,        // icônes de fichiers colorées selon le type
  mica: false,             // effet Mica de Windows 11 (fond translucide)
  autoTheme: false,        // thème clair le jour, sombre le soir         // outils masqués par l'utilisateur (toujours trouvables par la recherche)
  favorites: [],
  recents: [],
  homeOrder: ["recents", "favorites"], // ordre des rubriques de l'accueil
  lastRoute: "#/",
  lang: "",                // vide = langue de Windows (fr, en, es)
  aiProviders: [],         // IA ajoutées par l'utilisateur (sans les clés, rangées dans Windows)
  aiDefault: "",
  aiSwitch: "ask",         // ask | never : que faire quand une IA n'a plus de crédit
  autoUpdate: true,        // rechercher une nouvelle version au démarrage
  skippedVersion: "",      // version refusée avec « Plus tard » (pas reproposée au démarrage)
  localAiNoticeSeen: false, // avertissement sur les IA locales déjà lu
  aiPower: "eco",          // IA intégrées : économe (un tiers des cœurs, priorité basse), normale, maximale
  mcpEnabled: false,       // les IA externes (Claude, ChatGPT…) peuvent utiliser les outils de DocIt
  workflows: [],           // enchaînements d'outils
  watches: [],             // dossiers surveillés
};

const KEY = "docit.settings";
let data = { ...DEFAULTS, ...sane(safeParse(localStorage.getItem(KEY))) };
// Ancien réglage oui/non des animations.
if (data.animations === true) data.animations = "fond";
if (data.animations === false) data.animations = "desactivees";
const listeners = new Set();

function safeParse(s) {
  try { const v = JSON.parse(s); return v && typeof v === "object" && !Array.isArray(v) ? v : {}; } catch { return {}; }
}

/** Écarte les réglages abîmés (fichier importé modifié à la main, ancienne version) : DocIt reprend alors la valeur par défaut au lieu de planter. */
function sane(saved) {
  const out = {};
  for (const [k, v] of Object.entries(saved)) {
    const d = DEFAULTS[k];
    if (k === "animations" && typeof v === "boolean") out[k] = v; // ancien format, converti juste après
    else if (d === undefined) out[k] = v; // réglage sans valeur par défaut : gardé tel quel
    else if (v === null) continue;
    else if (Array.isArray(d) ? Array.isArray(v) : typeof v === typeof d && !Array.isArray(v)) out[k] = v;
  }
  if (typeof out.textSize === "number" && !(out.textSize >= 50 && out.textSize <= 300)) delete out.textSize;
  return out;
}

export const settings = {
  defaults: DEFAULTS,
  get: (k) => data[k],
  set(k, v) {
    data[k] = v;
    localStorage.setItem(KEY, JSON.stringify(data));
    listeners.forEach((fn) => fn(k, v));
  },
  reset() {
    const keep = { saveDirs: data.saveDirs, retroUnlocked: data.retroUnlocked, workflows: data.workflows, watches: data.watches, lang: data.lang, favorites: data.favorites, recents: data.recents, aiProviders: data.aiProviders, aiDefault: data.aiDefault, cloudAccounts: data.cloudAccounts, cloudIds: data.cloudIds, cloudFolders: data.cloudFolders };
    data = { ...DEFAULTS, ...keep };
    localStorage.setItem(KEY, JSON.stringify(data));
    listeners.forEach((fn) => fn("*"));
  },
  onChange: (fn) => listeners.add(fn),
  offChange: (fn) => listeners.delete(fn),
};

export const THEMES = [
  { id: "bleu-clair", name: "Bleu clair", colors: ["#F6F8FA", "#2E86DE"] },
  { id: "sombre", name: "Sombre", colors: ["#0B111B", "#5AA7EF"] },
  { id: "systeme", name: "Comme Windows", colors: ["#F4F6F9", "#0B111B"] },
  { id: "menthe", name: "Menthe", colors: ["#F5FAF8", "#1F9D6B"] },
  { id: "lavande", name: "Lavande", colors: ["#F8F7FC", "#6D5AE6"] },
  { id: "contraste", name: "Contraste élevé", colors: ["#FFFFFF", "#0047AB"] },
  { id: "retro", name: "Rétro", colors: ["#050a05", "#39FF6A"], secret: true, dark: true },
];
/** Thèmes visibles (le thème rétro n'apparaît qu'une fois débloqué). */
export const visibleThemes = () => THEMES.filter((t) => !t.secret || data.retroUnlocked);

export function applySettings() {
  const root = document.documentElement;
  let theme = data.theme;
  if (theme === "systeme") {
    theme = matchMedia("(prefers-color-scheme: dark)").matches ? "sombre" : "bleu-clair";
  }
  if (theme === "retro" && !data.retroUnlocked) theme = "bleu-clair";
  // Thème selon l'heure : sombre de 20 h à 7 h, sinon le thème clair choisi.
  if (data.autoTheme && theme !== "contraste" && theme !== "retro") {
    const h = new Date().getHours();
    const night = h >= 20 || h < 7;
    theme = night ? "sombre" : theme === "sombre" ? "bleu-clair" : theme;
  }
  root.dataset.theme = theme;
  root.style.setProperty("--ts", data.textSize / 100);
  root.dataset.layout = data.layout;
  root.dataset.animations = data.animations === "desactivees" ? "off" : "on";
  root.dataset.anim = data.animations;
  root.dataset.fileColors = data.fileColors ? "on" : "off";
  root.dataset.mica = data.mica ? "on" : "off";
}

matchMedia("(prefers-color-scheme: dark)").addEventListener("change", applySettings);

// Le thème selon l'heure se met à jour tout seul.
setInterval(() => { if (data.autoTheme) applySettings(); }, 5 * 60 * 1000);
