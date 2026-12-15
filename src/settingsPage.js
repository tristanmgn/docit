// Page Paramètres.

import { switchTheme } from "./anim/micro.js";
import { renderCloudSettings } from "./cloud.js";
import { settings, visibleThemes } from "./settings.js";
import { isApp, invoke, listen, pickFolder, openFolder, outputDir, FILE_TYPES, pickFiles, readBytes, saveDialog, writeFileAt, revealFile } from "./platform.js";
import { el, esc, toast, undoToast, modal } from "./ui.js";
import { ACTIONS, keyFor, comboOf, prettyKey } from "./shortcuts.js";
import { reportProblem } from "./report.js";
import pkg from "../package.json";
// Numéro affiché à l'écran (peut différer du numéro technique à 3 chiffres demandé par Windows).
const version = pkg.displayVersion || pkg.version;

/** Date de sortie de la version (date de construction de l'application). */
const releaseDate = () => new Date(__BUILD_DATE__).toLocaleDateString({ en: "en-GB", es: "es-ES" }[currentLang()] || "fr-FR", { day: "numeric", month: "long", year: "numeric" });
import { icon } from "./icons.js";
import { installComponents } from "./toolpage.js";
import { renderAiSettings } from "./aiSettings.js";
import { renderMcpSettings } from "./mcpSettings.js";
import { LANGUAGES, currentLang } from "./i18n/index.js";
import { checkForUpdate } from "./updater.js";

/**
 * Réglages venus d'un fichier (peut-être reçu de quelqu'un d'autre) : on ne garde rien qui
 * pourrait lancer un programme, envoyer une clé d'IA ailleurs ou ouvrir DocIt aux IA externes.
 */
export function cleanImported(s) {
  const out = { ...(s && typeof s === "object" ? s : {}) };
  delete out.mcpEnabled;
  delete out.cloudIds;
  const mine = settings.get("aiProviders") || [];
  if (Array.isArray(out.aiProviders)) {
    out.aiProviders = out.aiProviders.filter((p) => p && typeof p === "object").map((p) => {
      const same = mine.find((m) => m.id === p.id);
      const q = { ...p, launchPath: "" };
      // une clé enregistrée sur ce PC n'est jamais envoyée à une autre adresse que la sienne
      if (!same || same.baseUrl !== p.baseUrl) q.id = `ia${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
      return q;
    });
  }
  return out;
}

export function renderSettings(view, onNavChange) {
  const page = el(`<div class="page" style="max-width:52rem">
    <div class="tool-head"><div class="tile">${icon("Settings", 24)}</div>
      <div><h1>Paramètres</h1><p>Personnalise DocIt comme tu veux.</p></div></div></div>`);
  view.append(page);

  const section = (title, ic) => {
    const s = el(`<div class="panel settings-section"><h2>${icon(ic, 18)}${esc(title)}</h2></div>`);
    page.append(s);
    return s;
  };
  const row = (sec, label, sub, control) => {
    const r = el(`<div class="setting"><div class="lbl"><b>${esc(label)}</b>${sub ? `<span>${esc(sub)}</span>` : ""}</div></div>`);
    r.append(control);
    sec.append(r);
    return r;
  };
  const select = (key, choices, after) => {
    const s = el(`<select>${choices.map(([v, l]) => `<option value="${v}" ${settings.get(key) == v ? "selected" : ""}>${esc(l)}</option>`).join("")}</select>`);
    s.onchange = () => { settings.set(key, isNaN(+s.value) ? s.value : +s.value); after?.(); };
    return s;
  };
  const toggle = (key, after) => {
    const t = el(`<label class="switch"><input type="checkbox" ${settings.get(key) ? "checked" : ""}/><span></span></label>`);
    t.querySelector("input").onchange = (e) => { settings.set(key, e.target.checked); after?.(); };
    return t;
  };

  // ----- Apparence -----
  const look = section("Apparence", "Sun");
  const themes = el(`<div class="themes"></div>`);
  const drawThemes = () => {
    themes.innerHTML = "";
    for (const t of visibleThemes()) {
      const dark = t.id === "sombre" || t.dark;
      const o = el(`<div class="theme-opt ${settings.get("theme") === t.id ? "on" : ""}">
        <div class="mini" style="background:${t.id === "retro" ? "#0a120a" : dark ? "#0F1723" : "#fff"}"><div class="s" style="background:${t.colors[0]}"></div>
        <div class="m"><i style="background:${t.colors[1]};width:60%"></i><i style="background:${dark ? "#213046" : "#e4e8ec"}"></i><i style="background:${dark ? "#213046" : "#e4e8ec"};width:80%"></i></div></div>${esc(t.name)}</div>`);
      o.onclick = () => switchTheme(() => { settings.set("theme", t.id); drawThemes(); });
      themes.append(o);
    }
  };
  drawThemes();
  // le thème peut aussi changer depuis le clic droit ou le petit bouton à côté de Paramètres
  const onTheme = (k) => {
    if (!themes.isConnected) return settings.offChange(onTheme);
    if (k === "theme" || k === "*") drawThemes();
  };
  settings.onChange(onTheme);
  const themeRow = el(`<div class="setting col"><div class="lbl"><b>Thème</b><span>Couleurs de l'application</span></div></div>`);
  themeRow.append(themes);
  look.append(themeRow);

  const sizeRow = el(`<div class="setting col"><div class="row"><div class="lbl"><b>Taille du texte</b><span>Change uniquement la taille des lettres, pas la mise en page</span></div></div>
    <div class="text-preview"><p class="t1">Aperçu du texte</p><p class="t2">Fusionner, diviser et compresser tes PDF.</p><p class="t3">Les petits textes d'aide ressembleront à ceci.</p></div></div>`);
  const sizeCtl = el(`<div class="size-ctl"><span class="a1">A</span><input type="range" min="85" max="140" step="5" value="${settings.get("textSize")}"/><span class="a2">A</span><span class="v">${settings.get("textSize")} %</span></div>`);
  sizeCtl.querySelector("input").oninput = (e) => { settings.set("textSize", +e.target.value); sizeCtl.querySelector(".v").textContent = `${e.target.value} %`; };
  sizeRow.querySelector(".row").append(sizeCtl);
  look.append(sizeRow);

  const layouts = el(`<div class="layouts"></div>`);
  const drawLayouts = () => {
    layouts.innerHTML = "";
    for (const [id, name, cols] of [["cards", "Cartes", "1fr 1fr 1fr"], ["list", "Liste compacte", "1fr"]]) {
      const o = el(`<div class="layout-opt ${settings.get("layout") === id ? "on" : ""}"><div class="pv" style="grid-template-columns:${cols}">${"<i></i>".repeat(id === "cards" ? 6 : 3)}</div>${name}</div>`);
      o.onclick = () => { settings.set("layout", id); drawLayouts(); };
      layouts.append(o);
    }
  };
  drawLayouts();
  row(look, "Affichage des outils", "Grandes cartes avec description, ou liste serrée pour tout voir d'un coup", layouts);
  // Animations : 3 niveaux (À fond ! / Discrètes / Désactivées).
  const MODES = [
    ["fond", "À fond !", "Tout bouge : les bonhommes pendant les tâches, sur les écrans vides et dans les petits moments."],
    ["discretes", "Discrètes", "Les animations normales de l'interface restent. Les bonhommes ne bougent plus mais restent affichés, immobiles."],
    ["desactivees", "Désactivées", "Rien ne bouge. Il reste la barre de progression et les images fixes des écrans vides et des erreurs."],
  ];
  const animOpts = el(`<div class="anim-modes" role="radiogroup"></div>`);
  const drawAnim = () => {
    animOpts.innerHTML = "";
    for (const [v, t, d] of MODES) {
      const b = el(`<button class="anim-mode ${settings.get("animations") === v ? "on" : ""}" role="radio" aria-checked="${settings.get("animations") === v}"><span class="t"><span class="r"></span>${esc(t)}</span><span class="d">${esc(d)}</span></button>`);
      b.onclick = () => { settings.set("animations", v); drawAnim(); };
      animOpts.append(b);
    }
  };
  drawAnim();
  const animRow = el(`<div class="setting col"><div class="lbl"><b>Animations</b><span>Choisis combien DocIt bouge</span></div></div>`);
  animRow.append(animOpts);
  look.append(animRow);
  const secRow = row(look, "Couleur de chaque rubrique", "Les pages PDF en rouge, Images en vert, etc. : boutons, zone de dépôt et barre de progression prennent la couleur de la rubrique", toggle("secColors", () => { tintRow.style.display = settings.get("secColors") ? "" : "none"; window.dispatchEvent(new Event("docit-reapply")); }));
  const tintRow = row(look, "Teinter tout le thème", "Le fond prend aussi une légère teinte de la rubrique (par exemple bleu nuit qui tire vers le vert sur Images)", toggle("secTint", () => window.dispatchEvent(new Event("docit-reapply"))));
  tintRow.classList.add("sub-setting");
  if (!settings.get("secColors")) tintRow.style.display = "none";
  void secRow;
  row(look, "Icônes de fichiers colorées", "Une couleur par type de fichier : PDF en rouge, images en vert, vidéos en violet", toggle("fileColors"));
  row(look, "Thème selon l'heure", "Clair dans la journée, sombre le soir (de 20 h à 7 h)", toggle("autoTheme"));
  row(look, "Effet Mica (Windows 11)", "La barre latérale laisse deviner très légèrement le fond d'écran", toggle("mica", () => invoke("set_mica", { on: settings.get("mica") }).catch(() => {})));
  row(look, "Thèmes des fêtes", "Noël, Halloween, nouvel an et autres jours spéciaux changent un peu l'apparence de DocIt", toggle("holidays", () => window.dispatchEvent(new Event("docit-holidays"))));

  // ----- Général -----
  const gen = section("Général", "House");
  row(gen, "Page au démarrage", "", select("startPage", [["accueil", "Accueil"], ["derniere", "Dernière page ouverte"]]));
  row(gen, "Afficher les outils à venir", "Montre les outils pas encore disponibles avec le badge « Bientôt »", toggle("showComingSoon", onNavChange));
  // Outils affichés : tout est coché par défaut, l'utilisateur décoche ce qu'il n'utilise pas.
  const shownBox = el(`<div class="types-box shown-tools"></div>`);
  const drawShown = async () => {
    const { CATEGORIES, TOOLS } = await import("./registry.js");
    const hid = settings.get("hiddenTools") || [];
    shownBox.innerHTML = "";
    for (const c of CATEGORIES) {
      const tools = TOOLS.filter((t) => t.cat === c.id && t.ready);
      if (!tools.length) continue;
      const det = el(`<details class="shown-cat"><summary>${icon(c.icon, 15)}<b>${esc(c.name)}</b><span class="muted">${tools.filter((t) => !hid.includes(t.id)).length} / ${tools.length}</span></summary><div class="shown-list"></div></details>`);
      for (const t of tools) {
        const lab = el(`<label class="field check"><input type="checkbox" ${hid.includes(t.id) ? "" : "checked"}/><span>${esc(t.name)}</span></label>`);
        lab.querySelector("input").onchange = (e) => {
          const cur = settings.get("hiddenTools") || [];
          settings.set("hiddenTools", e.target.checked ? cur.filter((x) => x !== t.id) : [...cur, t.id]);
          const n = tools.filter((x) => !(settings.get("hiddenTools") || []).includes(x.id)).length;
          det.querySelector("summary .muted").textContent = `${n} / ${tools.length}`;
        };
        det.querySelector(".shown-list").append(lab);
      }
      shownBox.append(det);
    }
  };
  drawShown();
  const showAll = el(`<button class="btn ghost small">Tout réafficher</button>`);
  showAll.onclick = () => {
    const before = settings.get("hiddenTools") || [];
    settings.set("hiddenTools", []);
    drawShown();
    undoToast("Tous les outils sont réaffichés", () => { settings.set("hiddenTools", before); drawShown(); });
  };
  const shownRow = row(gen, "Outils affichés", "Décoche les outils que tu n'utilises pas : ils disparaissent des rubriques mais restent trouvables avec la recherche. Clic droit sur un outil pour le masquer directement.", showAll);
  shownRow.classList.add("col");
  shownRow.append(shownBox);
  const langSel = el(`<select class="no-i18n">${LANGUAGES.map(([v, n]) => `<option value="${v}">${n}</option>`).join("")}</select>`);
  langSel.value = currentLang();
  langSel.onchange = () => settings.set("lang", langSel.value);
  row(gen, "Langue", "Langue de l'application", langSel);
  const clearFav = el(`<button class="btn ghost small">Vider</button>`);
  clearFav.onclick = () => {
    const f = settings.get("favorites"), r = settings.get("recents");
    settings.set("favorites", []); settings.set("recents", []);
    undoToast("Favoris et récents effacés", () => { settings.set("favorites", f); settings.set("recents", r); });
  };
  row(gen, "Favoris et outils récents", "", clearFav);
  row(gen, "Astuce du jour", "Une petite astuce discrète sur l'accueil", toggle("tips"));
  row(gen, "Son à la fin d'une tâche", "Un petit son quand un traitement est terminé", toggle("sound", () => { if (settings.get("sound")) import("./tasks.js").then((m) => m.chime()); }));
  row(gen, "Notification à la fin d'une longue tâche", "Une notification Windows quand un traitement de plus de 15 secondes se termine et que DocIt n'est pas au premier plan", toggle("notify"));

  // ----- Raccourcis -----
  const keys = section("Raccourcis clavier", "Keyboard");
  keys.append(el(`<p class="muted" style="margin:4px 0 0;font-size:var(--fs-xs)">Clique sur un raccourci puis appuie sur les touches de ton choix. Ctrl+Entrée lance toujours l'outil ouvert.</p>`));
  for (const a of ACTIONS) {
    const b = el(`<button class="btn ghost small key-btn"><kbd>${esc(prettyKey(keyFor(a.id)))}</kbd></button>`);
    const reset = el(`<button class="btn ghost small icon-only" title="Raccourci par défaut">${icon("RotateCcw", 14)}</button>`);
    const ctl = el(`<div class="row"></div>`);
    ctl.append(b, reset);
    const set = (k) => {
      const all = { ...(settings.get("shortcuts") || {}) };
      if (k) all[a.id] = k; else delete all[a.id];
      settings.set("shortcuts", all);
      b.innerHTML = `<kbd>${esc(prettyKey(keyFor(a.id)))}</kbd>`;
      onNavChange();
    };
    b.onclick = () => {
      b.innerHTML = "Appuie sur les touches";
      window.__capturingKey = true;
      const onKey = (e) => {
        e.preventDefault(); e.stopPropagation();
        if (e.key === "Escape") return done(null, true);
        const c = comboOf(e);
        if (c) done(c);
      };
      const done = (c, cancel) => {
        document.removeEventListener("keydown", onKey, true);
        window.__capturingKey = false;
        if (cancel) { b.innerHTML = `<kbd>${esc(prettyKey(keyFor(a.id)))}</kbd>`; return; }
        const other = ACTIONS.find((x) => x.id !== a.id && keyFor(x.id).toUpperCase() === c.toUpperCase());
        if (other) toast(`${c} sert déjà à « ${other.name} ». Choisis une autre combinaison.`, 4500, "TriangleAlert");
        else set(c);
        if (other) b.innerHTML = `<kbd>${esc(prettyKey(keyFor(a.id)))}</kbd>`;
      };
      document.addEventListener("keydown", onKey, true);
    };
    reset.onclick = () => set(null);
    row(keys, a.name, "", ctl);
  }

  // ----- Fichiers -----
  const files = section("Fichiers", "FolderOpen");
  const dirCtl = el(`<div style="display:flex;gap:0.5rem;align-items:center;flex-wrap:wrap;justify-content:flex-end">
    <code class="path" style="font-size:0.8rem;max-width:18rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"></code>
    <button class="btn ghost small change">Changer</button><button class="btn ghost small open">Ouvrir</button><button class="btn ghost small reset">Par défaut</button></div>`);
  const showDir = async () => (dirCtl.querySelector(".path").textContent = isApp ? await outputDir() : "Téléchargements du navigateur");
  dirCtl.querySelector(".change").onclick = async () => { const d = await pickFolder(); if (d) { settings.set("outputDir", d); showDir(); } };
  dirCtl.querySelector(".open").onclick = () => openFolder().catch((e) => toast(String(e)));
  dirCtl.querySelector(".reset").onclick = () => { settings.set("outputDir", ""); showDir(); };
  showDir();
  row(files, "Dossier d'enregistrement", "Là où DocIt range les fichiers créés", dirCtl);
  // Dossiers par type de fichier, et par format à l'intérieur d'un type
  const typesBox = el(`<div class="types-box"></div>`);
  const drawTypes = () => {
    typesBox.innerHTML = "";
    const per = settings.get("saveDirs") || {};
    const setDir = (k, v) => { const n = { ...(settings.get("saveDirs") || {}) }; if (v) n[k] = v; else delete n[k]; settings.set("saveDirs", n); drawTypes(); };
    const line = (k, label, ic, sub = false) => {
      const cur = per[k];
      const r = el(`<div class="type-row ${sub ? "sub" : ""}">${icon(ic, 15)}<b>${esc(label)}</b>
        <code class="no-i18n" title="${esc(cur || "")}">${esc(cur || (sub ? "Comme le type" : "Dossier général"))}</code>
        <button class="btn ghost small pick">Choisir</button>${cur ? `<button class="btn ghost small icon-only reset" title="Ne plus utiliser ce dossier">${icon("X", 13)}</button>` : ""}</div>`);
      r.querySelector(".pick").onclick = async () => { const d = await pickFolder({ title: `Dossier pour : ${label}` }); if (d) setDir(k, d); };
      r.querySelector(".reset")?.addEventListener("click", () => setDir(k, null));
      return r;
    };
    for (const t of FILE_TYPES) {
      const wrap = el(`<div class="type-group"></div>`);
      const head = line(t.id, t.name, t.icon);
      const hasFmt = t.exts.some((x) => per[`.${x}`]);
      const more = el(`<button class="btn ghost small icon-only more" title="Un dossier par format">${icon(hasFmt ? "ChevronUp" : "ChevronDown", 14)}</button>`);
      head.append(more);
      wrap.append(head);
      const fmts = el(`<div class="type-formats" ${hasFmt ? "" : "hidden"}></div>`);
      for (const x of t.exts) fmts.append(line(`.${x}`, x.toUpperCase(), "FileText", true));
      more.onclick = () => { fmts.hidden = !fmts.hidden; more.innerHTML = icon(fmts.hidden ? "ChevronDown" : "ChevronUp", 14); };
      wrap.append(fmts);
      typesBox.append(wrap);
    }
  };
  if (isApp) drawTypes();
  const typesRow = el(`<div class="setting col"><div class="lbl"><b>Un dossier par type de fichier</b><span>Facultatif. Par exemple les images dans « Images » et les PDF dans « Documents ». Ouvre un type pour choisir un dossier par format (PNG, JPEG). Sinon, le dossier général est utilisé.</span></div></div>`);
  typesRow.append(isApp ? typesBox : el(`<span class="muted">Application uniquement</span>`));
  files.append(typesRow);
  row(files, "Demander le dossier à chaque fois", "L'explorateur s'ouvre pour choisir où enregistrer chaque résultat", toggle("askEachTime"));
  row(files, "Ouvrir le dossier après chaque traitement", "", toggle("openAfter"));
  row(files, "Fichiers existants", "DocIt n'écrase jamais un fichier : il ajoute (2), (3), etc.", el(`<span style="color:var(--success);font-weight:600;display:flex;gap:6px;align-items:center;font-size:var(--fs-sm)">${icon("Check", 16)}Protégé</span>`));

  // ----- Composants -----
  const comp = section("Composants supplémentaires", "HardDrive");
  comp.append(el(`<p class="muted" style="font-size:var(--fs-xs);margin:4px 0 0">Choisis-les aussi pendant l'installation. Ils sont gratuits et se téléchargent une seule fois.</p>`));
  const COMPONENTS = [
    ["video", "Outils vidéo et audio", "ffmpeg, environ 190 Mo : conversion, compression, découpe et réparation de vidéos", (s) => s.ffmpeg],
    ["pdf", "Outils PDF avancés", "qpdf, environ 10 Mo : mot de passe, réparation de PDF", (s) => s.qpdf],
  ];
  for (const [id, name, desc, ok] of COMPONENTS) {
    const ctl = el(`<div class="row"><span class="st muted" style="font-size:var(--fs-xs)"></span></div>`);
    const btn = el(`<button class="btn ghost small">Installer</button>`);
    const re = el(`<button class="btn ghost small" title="Supprime puis retélécharge, si un outil est abîmé">Réinstaller</button>`);
    ctl.append(btn, re);
    const refresh = async () => {
      if (!isApp) { ctl.querySelector(".st").textContent = "Application uniquement"; btn.remove(); return; }
      const st = await invoke("tools_status");
      const installed = ok(st);
      ctl.querySelector(".st").innerHTML = installed ? `<span style="color:var(--success);display:flex;gap:5px;align-items:center">${icon("Check", 14)}Installé</span>` : "Non installé";
      btn.style.display = installed ? "none" : "";
      re.style.display = installed ? "" : "none";
    };
    re.onclick = async () => {
      re.disabled = true;
      re.textContent = "Réinstallation en cours";
      const un = await listen("tools-progress", (e) => (ctl.querySelector(".st").textContent = e.message));
      try { await invoke("reinstall_tools", { components: [id] }); toast(`${name} réinstallés.`, 3500, "Check"); }
      catch (e) { toast(String(e), 8000); }
      finally { un(); }
      re.disabled = false; re.textContent = "Réinstaller";
      refresh();
    };
    btn.onclick = async () => {
      btn.disabled = true;
      btn.textContent = "Installation en cours";
      try { await installComponents([id], (p, m) => (ctl.querySelector(".st").textContent = m)); toast(`${name} installés.`, 3500, "Check"); }
      catch (e) { toast(String(e)); }
      btn.disabled = false; btn.textContent = "Installer";
      refresh();
    };
    refresh();
    row(comp, name, desc, ctl);
  }

  // ----- Comptes connectés -----
  renderCloudSettings(section("Comptes connectés", "Cloud"), row);

  // ----- IA -----
  const aiSec = section("Intelligence artificielle", "Sparkles");
  aiSec.append(el(`<p class="muted" style="font-size:var(--fs-xs);margin:4px 0 0">Les IA intégrées et les IA locales (Ollama, LM Studio) calculent sur ton PC : rien ne part sur Internet, mais le processeur travaille fort et le PC peut chauffer. DocIt les arrête dès que tu annules, et peu après la fin de chaque tâche.</p>`));
  row(aiSec, "Puissance des IA intégrées", "Économe utilise un tiers du processeur en priorité basse : le PC reste utilisable et chauffe moins, mais l'IA va moins vite", select("aiPower", [["eco", "Économe (conseillé)"], ["normal", "Normale"], ["max", "Maximale"]], () => invoke("set_ai_power", { mode: settings.get("aiPower") }).catch(() => {})));
  renderAiSettings(aiSec, row);

  // ----- IA externes (MCP) -----
  renderMcpSettings(section("Connecter DocIt à une IA", "Plug"), row, toggle);

  // ----- À propos -----
  const about = section("À propos", "Info");
  row(about, "Rechercher les mises à jour au démarrage", "DocIt te prévient quand une nouvelle version sort. Rien ne s'installe sans ton accord", toggle("autoUpdate"));
  const upd = el(`<button class="btn ghost small">${icon("RefreshCw", 14)}Rechercher</button>`);
  upd.onclick = async () => { upd.disabled = true; await checkForUpdate(); upd.disabled = false; };
  row(about, "Mises à jour", `Version installée : ${version}`, upd);
  const reset = el(`<button class="btn danger small">Réinitialiser</button>`);
  const redraw = () => { view.innerHTML = ""; renderSettings(view, onNavChange); onNavChange(); };
  reset.onclick = () => {
    const backup = localStorage.getItem("docit.settings");
    settings.reset(); redraw();
    undoToast("Paramètres remis par défaut", () => { localStorage.setItem("docit.settings", backup); location.reload(); });
  };
  row(about, "Réinitialiser les paramètres", "Remet DocIt comme au premier lancement", reset);

  const exp = el(`<button class="btn ghost small">${icon("Export", 14)}Exporter</button>`);
  exp.onclick = async () => {
    const data = { app: "DocIt", version, exported: new Date().toISOString(), settings: JSON.parse(localStorage.getItem("docit.settings") || "{}") };
    const text = JSON.stringify(data, null, 2);
    if (!isApp) { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text])); a.download = "DocIt-reglages.json"; a.click(); return; }
    const path = await saveDialog({ title: "Exporter les réglages", defaultPath: "DocIt-reglages.json", filters: [{ name: "Réglages DocIt", extensions: ["json"] }] });
    if (!path) return;
    await writeFileAt(path, new TextEncoder().encode(text));
    toast("Réglages exportés.", 3500, "Check");
  };
  const imp = el(`<button class="btn ghost small">${icon("ImportIcon", 14)}Importer</button>`);
  imp.onclick = async () => {
    const [f] = await pickFiles({ accept: [".json"], multiple: false });
    if (!f) return;
    try {
      const data = JSON.parse(new TextDecoder().decode(await readBytes(f)));
      if (data.app !== "DocIt" || typeof data.settings !== "object") throw new Error("Ce fichier ne contient pas de réglages DocIt.");
      const backup = localStorage.getItem("docit.settings");
      localStorage.setItem("docit.settings", JSON.stringify({ ...cleanImported(data.settings), firstRunDone: true }));
      sessionStorage.setItem("docit.importUndo", backup || "{}");
      location.reload();
    } catch (e) { toast(String(e.message || e), 6000, "TriangleAlert"); }
  };
  const ie = el(`<div class="row"></div>`);
  ie.append(exp, imp);
  row(about, "Sauvegarder mes réglages", "Exporte tes réglages, favoris et enchaînements dans un fichier, pour les retrouver sur un autre PC ou après une réinstallation. Les clés d'IA ne sont jamais exportées.", ie);

  const rep = el(`<button class="btn ghost small">${icon("Bug", 14)}Signaler un problème</button>`);
  rep.onclick = () => reportProblem();
  row(about, "Un souci ?", "Prépare un petit rapport (version, Windows, dernières erreurs), sans aucun de tes fichiers", rep);
  // Bas de page : seulement le logo, le nom, la version et sa date.
  page.append(el(`<div class="settings-foot"><img src="/logo.svg" alt=""/><div><b>DocIt</b><span>Version ${esc(version)} · ${esc(releaseDate())}</span></div></div>`));
}
