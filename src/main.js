import "./style.css";
import { favPop, helloChar, followTyping, startIdle, switchTheme } from "./anim/micro.js";
import { emptyState } from "./anim/index.js";
import { CATEGORIES, TOOLS, toolById, catById, CONVERSIONS } from "./registry.js";
import { settings, applySettings } from "./settings.js";
import { cloudPickButton } from "./cloud.js";
import { isApp, onFileDrop, extOf, pickFiles, invoke, listen, itemFromPath } from "./platform.js";
import { el, esc, dropzone, undoToast, toast } from "./ui.js";
import { icon } from "./icons.js";
import { renderToolPage, loadTools, fileIcon } from "./toolpage.js";
import { startTitlebar } from "./titlebar.js";
import { startShortcuts, keyFor, prettyKey } from "./shortcuts.js";
import { mountTasks } from "./tasks.js";
import { startErrorLog } from "./errlog.js";
import { startHolidays, trySecret } from "./holidays.js";
import { renderSettings } from "./settingsPage.js";
import "./clipboard.js";
import { setMenu } from "./contextmenu.js";
import { maybeWelcome } from "./welcome.js";
import { refreshPacks } from "./packs.js";
import { startI18n } from "./i18n/index.js";
import { renderHistory } from "./historyPage.js";
import { renderAutomations, setAutomationDrop, startWatching } from "./workflows.js";
import { scheduleUpdateCheck } from "./updater.js";

startErrorLog();
applySettings();
startI18n();
startTitlebar();
settings.onChange(applySettings);
window.addEventListener("docit-reapply", applySettings);

const view = document.getElementById("view");
const nav = document.getElementById("nav");

/** Fonction appelée quand on dépose des fichiers sur la page actuelle. */
let dropHandler = null;
const setDropHandler = (fn) => (dropHandler = fn);
let pendingFiles = null; // fichiers déposés sur l'accueil, transmis à l'outil choisi
const takePendingFiles = () => { const f = pendingFiles; pendingFiles = null; return f; };
let pendingRun = null; // enchaînement à relancer depuis l'historique
let pendingOpts = null; // options reprises de l'historique (« Refaire »)
const takePendingOpts = () => { const o = pendingOpts; pendingOpts = null; return o; };

const overlay = document.getElementById("drop-overlay");
overlay.firstElementChild.innerHTML = `${icon("Upload", 36)}<span>Dépose tes fichiers ici</span>`;
onFileDrop(
  (items) => {
    if (dropHandler) dropHandler(items);
    else { pendingFiles = items; location.hash = "#/"; route(); }
  },
  (hover) => { overlay.classList.toggle("show", hover); document.body.classList.toggle("dragging", hover); },
);

// ---------- Menu de gauche ----------
function renderNav() {
  nav.innerHTML = "";
  nav.append(el(`<a class="nav-item" href="#/" data-route="home">${icon("House")}<span>Accueil</span><kbd>${prettyKey(keyFor("search"))}</kbd></a>`));
  nav.append(el(`<a class="nav-item" href="#/history" data-route="history">${icon("Clock")}<span>Historique</span><kbd>${prettyKey(keyFor("history"))}</kbd></a>`));
  nav.append(el(`<a class="nav-item" href="#/auto" data-route="auto">${icon("Workflow")}<span>Automatisations</span></a>`));
  nav.append(el(`<div class="nav-label">Outils</div>`));
  for (const c of CATEGORIES) {
    const a = el(`<a class="nav-item" href="#/cat/${c.id}" data-route="cat-${c.id}">${icon(c.icon)}<span>${esc(c.name)}</span></a>`);
    setMenu(a, () => [
      { title: c.name },
      { label: "Ouvrir la rubrique", icon: "ExternalLink", action: () => (location.hash = `#/cat/${c.id}`) },
      ...TOOLS.filter((t) => t.cat === c.id && t.ready).slice(0, 6).map((t) => ({ label: t.name, icon: t.icon, action: () => (location.hash = `#/tool/${t.id}`) })),
    ]);
    nav.append(a);
  }
  document.getElementById("nav-foot").innerHTML =
    `<a class="nav-item" href="#/settings" data-route="settings">${icon("Settings")}<span>Paramètres</span><kbd>${prettyKey(keyFor("settings"))}</kbd></a>`;
  // Bouton de thème tout petit et gris, à droite de « Paramètres » : le nouveau thème
  // s'étend en cercle à partir du bouton.
  const tb = el(`<button class="theme-mini" title="Changer de thème (clair ou sombre)">${icon("CircleHalf", 13)}</button>`);
  tb.onclick = () => {
    const dark = document.documentElement.dataset.theme === "sombre";
    const r = tb.getBoundingClientRect();
    switchTheme(() => settings.set("theme", dark ? "bleu-clair" : "sombre"), { x: r.left + r.width / 2, y: r.top + r.height / 2 });
  };
  document.getElementById("nav-foot").querySelector(".nav-item").append(tb);
  tb.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); });
  mountTasks(document.getElementById("nav-foot"));
}

function setActive(route) {
  document.querySelectorAll(".nav-item").forEach((a) => a.classList.toggle("active", a.dataset.route === route));
}

// ---------- Cartes d'outils ----------
function toolCard(tool, i = 0) {
  const cat = catById(tool.cat);
  const fav = settings.get("favorites").includes(tool.id);
  const card = el(`
    <a class="card ${tool.ready ? "" : "soon"}" data-tool="${tool.id}" ${tool.ready ? `href="#/tool/${tool.id}"` : ""} style="--c:${cat.color}">
      <div class="tile">${icon(tool.icon, 18)}</div>
      <div class="txt"><h3>${esc(tool.name)}</h3><p>${esc(tool.desc)}</p></div>
      ${tool.ready ? `<button class="star ${fav ? "on" : ""}" title="${fav ? "Retirer des favoris" : "Ajouter aux favoris"}"><span class="so">${icon("Star", 15)}</span><span class="sf">${icon("StarFill", 15)}</span></button>`
        : `<span class="badge">${tool.ai ? "IA · Bientôt" : "Bientôt"}</span>`}
    </a>`);
  const toggleFav = () => {
    const favs = settings.get("favorites");
    const adding = !favs.includes(tool.id);
    settings.set("favorites", adding ? [...favs, tool.id] : favs.filter((x) => x !== tool.id));
    // On met à jour seulement les étoiles de cet outil (et la liste des favoris de l'accueil), sans recharger la page.
    document.querySelectorAll(`.card[data-tool="${tool.id}"] .star`).forEach((st) => {
      st.classList.toggle("on", adding);
      st.title = adding ? "Retirer des favoris" : "Ajouter aux favoris";
    });
    const star = card.querySelector(".star");
    if (adding && star) favPop(star, true);
    setTimeout(() => homeFavs?.(), adding && settings.get("animations") !== "desactivees" ? 650 : 0);
  };
  card.querySelector(".star")?.addEventListener("click", (e) => { e.preventDefault(); toggleFav(); });
  setMenu(card, () => [
    { title: tool.name },
    ...(tool.ready
      ? [
          { label: "Ouvrir", icon: "ExternalLink", action: () => (location.hash = `#/tool/${tool.id}`) },
          { label: settings.get("favorites").includes(tool.id) ? "Retirer des favoris" : "Ajouter aux favoris", icon: "Star", action: toggleFav },
          { label: "Masquer cet outil", icon: "EyeOff", action: () => {
            const before = settings.get("hiddenTools") || [];
            settings.set("hiddenTools", [...before, tool.id]);
            route();
            undoToast(`« ${tool.name} » est masqué. Il reste trouvable avec la recherche.`, () => { settings.set("hiddenTools", before); route(); });
          } },
        ]
      : [{ label: tool.ai ? "Arrive avec la version IA" : "Bientôt disponible", icon: "Clock", disabled: true }]),
    { label: `Voir la rubrique ${cat.name}`, icon: cat.icon, action: () => (location.hash = `#/cat/${cat.id}`) },
  ]);
  return card;
}

const shownTools = (list) => (settings.get("showComingSoon") ? list : list.filter((t) => t.ready));
/** Outils affichés dans les rubriques et l'accueil : sans ceux que l'utilisateur a masqués. */
const visibleTools = (list) => { const hid = settings.get("hiddenTools") || []; return shownTools(list).filter((t) => !hid.includes(t.id)); };

// Accueil : redessine seulement la rubrique Favoris (null quand l'accueil n'est pas affiché).
let homeFavs = null;

function grid(tools) {
  const g = el(`<div class="grid"></div>`);
  tools.forEach((t, i) => g.append(toolCard(t, i)));
  return g;
}

function sectionHead(title, ic, link) {
  return el(`<div class="section-head">${icon(ic, 18)}<h2>${esc(title)}</h2>
    ${link ? `<a href="${link}">Tout voir ${icon("ChevronRight", 14)}</a>` : ""}</div>`);
}

// ---------- Astuce du jour ----------
const TIPS = [
  "Ctrl+K ouvre la recherche depuis n'importe quelle page.",
  "Glisse plusieurs fichiers dans un outil : DocIt les traite un par un.",
  "Coche « Se souvenir de mon choix » pour retrouver tes réglages la prochaine fois.",
  "Clic droit sur un outil pour l'ajouter aux favoris ou le masquer.",
  "Ctrl+Entrée lance l'outil ouvert.",
  "Après un traitement, « Copier » puis Ctrl+V colle le fichier sur le bureau ou dans un e-mail.",
  "Les boutons latéraux de ta souris permettent de revenir en arrière.",
  "Dans Automatisations, enchaîne plusieurs outils d'un coup.",
  "Clic droit sur un fichier dans l'Explorateur : « Ouvrir avec DocIt ».",
  "Ctrl+J affiche les tâches en cours.",
  "Paramètres > Fichiers : un dossier d'enregistrement par type de fichier.",
  "L'historique (Ctrl+H) permet de refaire la même chose en un clic.",
  "« Voir un aperçu » montre le résultat avant d'enregistrer, par exemple pour la compression.",
];
function tipOfDay() {
  if (!settings.get("tips") || localStorage.getItem("docit.tipHidden") === new Date().toDateString()) return null;
  const day = Math.floor(Date.now() / 86400000);
  return TIPS[day % TIPS.length];
}

// ---------- Pages ----------
function renderHome() {
  setActive("home");
  const hour = new Date().getHours();
  const hello = hour < 5 || hour >= 18 ? "Bonsoir" : "Bonjour";
  view.append(el(`<div class="home-pattern" aria-hidden="true"><i class="p1"></i><i class="p2"></i><i class="p3"></i><i class="p4"></i></div>`));
  const page = el(`<div class="page home-page">
    <div class="hero">
      <h1 class="hello-row"><span>${hello}, que veux-tu faire ?</span></h1>
      <p class="sub">Cherche un outil ou dépose un document. Tout se passe sur ton ordinateur.</p>
      <label class="composer">${icon("Search", 18)}<input placeholder="Rechercher un outil : fusionner, mp3, compresser" /><kbd>${prettyKey(keyFor("search"))}</kbd></label>
      <div class="home-drop"></div>
      <div class="home-cats">${CATEGORIES.map((c) => `<a href="#/cat/${c.id}" style="--c:${c.color}">${icon(c.icon, 16)}${esc(c.name)}</a>`).join("")}</div>
    </div>
    <div class="home-body results"></div>
  </div>`);
  const tip = tipOfDay();
  if (tip) {
    const t = el(`<p class="tip">${icon("Lightbulb", 14)}<span>${esc(tip)}</span><button title="Masquer jusqu'à demain">${icon("X", 12)}</button></p>`);
    t.querySelector("button").onclick = () => { localStorage.setItem("docit.tipHidden", new Date().toDateString()); t.remove(); };
    page.querySelector(".sub").after(t);
  }
  const results = page.querySelector(".results");
  const search = page.querySelector("input");
  // Petit bonhomme d'accueil : une forme différente à chaque ouverture, bonnet de nuit le soir.
  const chr = helloChar(hello === "Bonsoir");
  page.querySelector(".hello-row").append(chr);
  followTyping(chr, search);
  const dz = dropzone("Dépose un document", "ou clique pour le choisir. DocIt te montre ce que tu peux en faire.", "Choisir un fichier", "Upload");
  dz.classList.add("compact");
  page.querySelector(".home-drop").append(dz);
  let dropped = null;

  const norm = (s) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const draw = () => {
    results.innerHTML = "";
    const q = search.value.trim();
    if (q) {
      const found = shownTools(TOOLS).filter((t) => norm(`${t.name} ${t.desc} ${catById(t.cat).name} ${t.keywords || ""}`).includes(norm(q)));
      results.append(found.length ? grid(found) : emptyState("search", { text: `Aucun outil ne correspond à « ${q.length > 40 ? q.slice(0, 40) + "…" : q} ». Essaie un autre mot.` }));
      return;
    }
    if (dropped?.length) {
      const ext = extOf(dropped[0].name);
      const ids = (CONVERSIONS[ext] || []).map(toolById).filter((t) => t?.ready);
      const s = el(`<div class="section"></div>`);
      const head = sectionHead(dropped.length > 1 ? `${dropped.length} fichiers .${ext}` : dropped[0].name, fileIcon(dropped[0].name));
      const clear = el(`<a href="#/">Effacer ${icon("X", 14)}</a>`);
      clear.onclick = (e) => { e.preventDefault(); dropped = null; draw(); };
      head.append(clear);
      s.append(head);
      if (!ids.length) s.append(el(`<div class="empty">DocIt ne sait pas encore quoi faire avec les fichiers .${esc(ext)}.</div>`));
      else {
        const g = grid(ids);
        g.querySelectorAll("a.card[href]").forEach((a) => a.addEventListener("click", () => { pendingFiles = dropped.filter((i) => extOf(i.name) === ext); }));
        s.append(g);
      }
      results.append(s);
    }
    const favs = settings.get("favorites").map(toolById).filter(Boolean);
    const recents = settings.get("recents").map(toolById).filter((t) => t && !favs.includes(t)).slice(0, 4);
    const parts = {
      favorites: favSection(favs, recents.length && !dropped),
      recents: recents.length ? recSection(recents) : null,
    };
    for (const k of homeOrder()) if (parts[k]) results.append(parts[k]);
    updateMoves();
    if (!favs.length && !recents.length && !dropped) {
      const quick = ["pdf-merge", "video-convert", "pdf-compress", "img-convert", "pdf-to-word", "img-bg-remove", "viewer", "qr-make"].map(toolById).filter(Boolean);
      const s = el(`<div class="section"></div>`);
      s.append(sectionHead("Pour commencer", "Lightning"), grid(quick));
      results.append(s);
    }
  };
  // Ordre des rubriques Récents / Favoris : changeable avec la petite flèche à droite du titre (mémorisé).
  const homeOrder = () => { const o = settings.get("homeOrder"); return Array.isArray(o) && o.length === 2 ? o : ["recents", "favorites"]; };
  const moveBtn = (s, key) => {
    const b = el(`<button class="btn ghost small icon-only sec-move"></button>`);
    b.onclick = () => {
      const o = homeOrder();
      const i = o.indexOf(key), j = i === 0 ? 1 : 0;
      const n = [...o]; [n[i], n[j]] = [n[j], n[i]];
      settings.set("homeOrder", n);
      const other = results.querySelector(key === "favorites" ? ".rec-sec" : ".fav-sec");
      if (other) { if (n[0] === key) other.before(s); else other.after(s); }
      updateMoves();
    };
    s.querySelector(".section-head").append(b);
  };
  const updateMoves = () => {
    const secs = [...results.querySelectorAll(".fav-sec, .rec-sec")];
    secs.forEach((s, i) => {
      const b = s.querySelector(".sec-move");
      if (!b) return;
      b.hidden = secs.length < 2;
      const up = i > 0;
      b.title = up ? "Monter cette rubrique" : "Descendre cette rubrique";
      b.innerHTML = icon(up ? "ArrowUp" : "ArrowDown", 14);
    });
  };
  const recSection = (recents) => {
    const s = el(`<div class="section rec-sec"></div>`);
    s.append(sectionHead("Récents", "Clock"), grid(recents));
    moveBtn(s, "recents");
    return s;
  };
  // Favoris : section seule, remplacée sur place quand on ajoute ou retire une étoile.
  const favSection = (favs, showEmpty) => {
    if (!favs.length && !showEmpty) return null;
    const s = el(`<div class="section fav-sec"></div>`);
    s.append(sectionHead("Favoris", "Star"), favs.length ? grid(favs) : emptyState("favorites", { small: true }));
    moveBtn(s, "favorites");
    return s;
  };
  homeFavs = () => {
    if (!document.body.contains(page)) { homeFavs = null; return; }
    if (search.value.trim()) return;
    const favs = settings.get("favorites").map(toolById).filter(Boolean);
    const old = results.querySelector(".fav-sec");
    const hasOther = results.querySelector(".section:not(.fav-sec)");
    const next = favSection(favs, !!hasOther && !dropped);
    // seules les nouvelles cartes apparaissent en douceur, les autres ne bougent pas
    if (next) next.querySelectorAll(".card").forEach((c) => { if (!old || old.querySelector(`.card[data-tool="${c.dataset.tool}"]`)) c.style.animation = "none"; });
    if (old && next) old.replaceWith(next);
    else if (old) old.remove();
    else if (next) {
      const rec = results.querySelector(".rec-sec");
      if (rec) { if (homeOrder()[0] === "favorites") rec.before(next); else rec.after(next); }
      else { const after = dropped ? results.firstElementChild : null; after ? after.after(next) : results.prepend(next); }
    }
    updateMoves();
  };
  const show = (items) => { if (!items?.length) return; dropped = items; search.value = ""; draw(); };
  dz.onclick = async () => show(await pickFiles({ multiple: true }));
  setDropHandler(show);
  search.oninput = () => {
    // « boom » dans la recherche : le démineur.
    if (search.value.trim().toLowerCase() === "boom") { search.value = ""; import("./games/index.js").then((g) => g.playMines()); }
    draw();
  };
  search.addEventListener("keydown", async (e) => {
    if (e.key !== "Enter") return;
    if (await trySecret(search.value)) { search.value = ""; draw(); }
  });
  draw();
  view.append(page);
  show(takePendingFiles());
  setTimeout(() => search.focus(), 50);
}

function renderCategory(id) {
  const c = catById(id);
  if (!c) return renderHome();
  setActive(`cat-${id}`);
  if (id === "convert") return renderConverter(c);
  const page = el(`<div class="page"><div class="tool-head" style="--c:${c.color}">
    <div class="tile">${icon(c.icon, 24)}</div>
    <div><h1>${esc(c.name)}</h1><p>${esc(c.desc)}</p></div></div></div>`);
  const tools = visibleTools(TOOLS.filter((t) => t.cat === id));
  page.append(tools.length ? grid(tools) : emptyState("search", { title: "Rien à afficher", text: "Tous les outils de cette rubrique sont masqués. Tu peux les réafficher dans les Paramètres." }));
  view.append(page);
}

function renderConverter(c) {
  const page = el(`<div class="page">
    <div class="tool-head" style="--c:${c.color}"><div class="tile">${icon(c.icon, 24)}</div>
      <div><h1>Convertisseur universel</h1><p>${esc(c.desc)}</p></div></div>
    <div class="results" style="margin-top:24px"></div></div>`);
  const dz = dropzone("Dépose un fichier ici", "ou clique pour le choisir : DocIt te montre tout ce que tu peux en faire.", "Choisir un fichier", "ArrowLeftRight");
  page.querySelector(".tool-head").after(dz, cloudPickButton({ multiple: true }, (items) => show(items)));
  const results = page.querySelector(".results");
  const show = (items) => {
    if (!items?.length) return;
    const ext = extOf(items[0].name);
    const ids = CONVERSIONS[ext] || [];
    results.innerHTML = "";
    results.append(el(`<div class="section-head">${icon("FileText", 18)}<h2>Pour « ${esc(items[0].name)} »</h2></div>`));
    if (!ids.length) {
      results.append(el(`<div class="empty">DocIt ne sait pas encore convertir les fichiers .${esc(ext)}.</div>`));
      return;
    }
    const g = grid(visibleTools(ids.map(toolById)));
    g.querySelectorAll("a.card[href]").forEach((a) =>
      a.addEventListener("click", () => { pendingFiles = items.filter((i) => extOf(i.name) === ext); }),
    );
    results.append(g);
  };
  dz.onclick = async () => show(await pickFiles({ multiple: true }));
  setDropHandler(show);
  view.append(page);
  show(takePendingFiles());
}

function renderSoon(tool) {
  const c = catById(tool.cat);
  const extra = tool.ai
    ? "Cet outil utilise l'intelligence artificielle : il arrivera dans la prochaine version de DocIt."
    : "Cet outil est prévu dans une prochaine version de DocIt.";
  view.append(el(`<div class="page">
    <a class="back" href="#/cat/${c.id}">${icon("ChevronLeft", 16)}${esc(c.name)}</a>
    <div class="soon-page" style="--c:${c.color}"><div class="tile">${icon(tool.icon, 28)}</div><h1>${esc(tool.name)}</h1>
      <p>${esc(tool.desc)} ${esc(extra)}</p>
      <a class="btn ghost" href="#/cat/${c.id}">Voir les autres outils</a></div></div>`));
}

function rememberRecent(id) {
  settings.set("recents", [id, ...settings.get("recents").filter((x) => x !== id)].slice(0, 8));
}

// ---------- Couleur de la rubrique ----------
let currentSec = null;
function setSection(cat) {
  currentSec = cat || null;
  const root = document.documentElement;
  const on = !!cat && settings.get("secColors");
  if (on) { root.style.setProperty("--sec", cat.color); root.dataset.sec = "on"; } else { root.style.removeProperty("--sec"); delete root.dataset.sec; }
  if (on && settings.get("secTint")) root.dataset.secTint = "on"; else delete root.dataset.secTint;
  document.querySelectorAll("#nav .nav-item").forEach((a) => a.style.removeProperty("--navc"));
  if (cat) document.querySelector(`#nav [data-route="cat-${cat.id}"]`)?.style.setProperty("--navc", cat.color);
}
window.addEventListener("docit-reapply", () => setSection(currentSec));

// ---------- Navigation ----------
let cleanup = null;
let prevTool = null;
function route() {
  const hash = location.hash || "#/";
  // On quitte un outil qui utilise une IA sur le PC : elle est arrêtée tout de suite si elle ne travaille plus.
  if (prevTool?.ai && isApp) invoke("ai_local_stop_idle").catch(() => {});
  prevTool = null;
  cleanup?.();
  cleanup = null;
  dropHandler = null;
  view.innerHTML = "";
  view.scrollTop = 0;
  settings.set("lastRoute", hash);
  const [, kind, id] = hash.split("/");
  setSection(kind === "cat" ? catById(id) : kind === "tool" ? catById(toolById(id)?.cat) : null);
  if (kind === "cat") renderCategory(id);
  else if (kind === "tool") {
    const tool = toolById(id);
    if (!tool) return renderNotFound();
    setActive(`cat-${tool.cat}`);
    if (!tool.ready) return renderSoon(tool);
    rememberRecent(tool.id);
    prevTool = tool;
    cleanup = renderToolPage(view, tool, { setDropHandler, initialFiles: takePendingFiles(), initialOpts: takePendingOpts(),
      openTool: (id, items, opts) => { pendingFiles = items; pendingOpts = opts || null; location.hash = `#/tool/${id}`; } });
  } else if (kind === "history") {
    setActive("history");
    renderHistory(view, (h, items) => {
      if (h.workflow) { pendingRun = { wf: h.workflow, files: items }; location.hash = "#/auto"; return; }
      pendingFiles = items;
      pendingOpts = h.opts;
      location.hash = `#/tool/${h.tool}`;
    });
  } else if (kind === "auto") {
    setActive("auto");
    setAutomationDrop(setDropHandler);
    loadTools().then(() => { if (location.hash.startsWith("#/auto")) { renderAutomations(view, pendingRun); pendingRun = null; } });
  } else if (kind === "settings") {
    setActive("settings");
    renderSettings(view, renderNav);
  } else if (!kind || kind === "home") renderHome();
  else renderNotFound();
}

/** Page introuvable (lien cassé, outil retiré…). */
function renderNotFound() {
  setActive("");
  const page = el(`<div class="page"></div>`);
  page.append(emptyState("404", { actions: [{ label: "Retour à l'accueil", icon: "House", onClick: () => (location.hash = "#/") }] }));
  view.append(page);
}

renderNav();
window.addEventListener("hashchange", route);
if (settings.get("startPage") === "derniere" && !location.hash) location.hash = settings.get("lastRoute");
route();
refreshPacks();
setTimeout(maybeWelcome, 400);
scheduleUpdateCheck();
setTimeout(() => import("./packs.js").then((m) => m.installPendingPacks()), 2500);
startWatching();

// ---------- Clic droit « Ouvrir avec DocIt » dans l'explorateur Windows ----------
// Plusieurs fichiers sélectionnés arrivent un par un : on les regroupe pendant un court instant.
let opened = [];
let openTimer = null;
function openFromExplorer(paths) {
  if (!paths?.length) return;
  opened.push(...paths);
  clearTimeout(openTimer);
  openTimer = setTimeout(() => {
    const items = [...new Set(opened)].map(itemFromPath);
    opened = [];
    if (!items.length) return;
    pendingFiles = items;
    if (location.hash === "#/" || !location.hash) route(); else location.hash = "#/";
  }, 500);
}
if (isApp) {
  const takeLaunch = () => invoke("take_launch_files").then(openFromExplorer).catch(() => {});
  takeLaunch();
  // L'événement vide aussi la réserve côté Rust, pour ne pas ouvrir deux fois le même fichier.
  listen("open-files", () => takeLaunch()).catch(() => {});
  window.addEventListener("focus", takeLaunch);
}

// Clic sur le logo : un quart de tour des 4 formes à chaque clic (comme l'attente compacte).
{
  const brand = document.querySelector(".brand");
  const box = el(`<span class="brand-shapes" aria-hidden="true"><i class="s1"></i><i class="s2"></i><i class="s4"></i><i class="s3"></i></span>`);
  brand?.querySelector("img")?.after(box);
  const CELLS = [["6.25%", "6.25%"], ["53.1%", "6.25%"], ["53.1%", "53.1%"], ["6.25%", "53.1%"]]; // haut-gauche, haut-droite, bas-droite, bas-gauche
  let rot = 0;
  const place = () => [...box.children].forEach((s, i) => { const [x, y] = CELLS[(i + rot) % 4]; s.style.left = x; s.style.top = y; });
  place();
  let clicks = [];
  brand?.addEventListener("click", () => {
    // 10 clics rapides sur le logo : Snake (chaque clic fait quand même tourner les formes).
    const now = Date.now();
    clicks = [...clicks.filter((t) => now - t < 5000), now];
    if (clicks.length >= 10) { clicks = []; import("./games/index.js").then((g) => g.playSnake()); }
    brand.classList.add("spun");
    requestAnimationFrame(() => { rot++; place(); });
    // après un tour complet, on remet le vrai logo (il peut changer pendant les fêtes)
    clearTimeout(box.t);
    box.t = setTimeout(() => { if (rot % 4 === 0) { brand.classList.remove("spun"); rot = 0; } }, 500);
  });
}
startShortcuts();
startIdle();
if (isApp) {
  invoke("set_ai_power", { mode: settings.get("aiPower") }).catch(() => {});
  // Prévient, une fois de temps en temps, quand le PC est très chargé pendant un traitement.
  let busy = 0, warnedAt = 0;
  setInterval(async () => {
    const working = document.querySelector(".pbox, .tasks-n .dl");
    if (!working || document.hidden) { busy = 0; return; }
    const l = await invoke("system_load").catch(() => null);
    if (!l) return;
    busy = l.cpu > 90 || l.mem > 92 ? busy + 1 : 0;
    if (busy >= 3 && Date.now() - warnedAt > 15 * 60e3) {
      warnedAt = Date.now();
      const eco = settings.get("aiPower") === "eco";
      toast(eco ? "Ton PC est très sollicité, il peut ralentir un peu le temps du traitement." : "Ton PC est très sollicité. Pour l'IA, le mode Économe (Paramètres, IA) le soulage.", 7000, "Gauge");
    }
  }, 4000);
}
if (isApp && settings.get("mica")) invoke("set_mica", { on: true }).catch(() => {});
startHolidays();

// Après « Importer mes réglages » : possibilité de revenir en arrière.
const importUndo = sessionStorage.getItem("docit.importUndo");
if (importUndo) {
  sessionStorage.removeItem("docit.importUndo");
  setTimeout(() => undoToast("Réglages importés", () => { localStorage.setItem("docit.settings", importUndo); location.reload(); }, 9000), 600);
}
