// Fenêtre de bienvenue (premier lancement) : dossier d'enregistrement et IA intégrées.

import { settings } from "./settings.js";
import { isApp, outputDir, pickFolder, joinPath } from "./platform.js";
import { el, esc, modal, toast } from "./ui.js";
import { icon } from "./icons.js";
import { LANGUAGES, currentLang } from "./i18n/index.js";
import { goToAccounts } from "./cloud.js";
import { PACKS, installPack, packStatus, refreshPacks, pendingPacks } from "./packs.js";

export async function maybeWelcome() {
  if (settings.get("firstRunDone")) return;
  await refreshPacks();
  const fromSetup = new Set(await pendingPacks()); // déjà choisies dans l'installateur
  const chosen = new Set();
  let dir = settings.get("outputDir") || (isApp ? await outputDir() : "Téléchargements");
  const body = el(`<div class="welcome">
    <div class="lang-row">${icon("Languages", 16)}<select class="lang no-i18n">${LANGUAGES.map(([v, n]) => `<option value="${v}">${n}</option>`).join("")}</select></div>
    <p>Quelques questions pour bien démarrer. Tu pourras tout changer plus tard dans les paramètres.</p>
    <h3>${icon("FolderOpen", 16)}Où enregistrer tes fichiers ?</h3>
    <div class="dir-row"><code class="path"></code><button class="btn ghost small change">Changer</button></div>
    <label class="field check" style="margin:10px 0 0"><input type="checkbox" class="bytype"/><span>Ranger par type : un sous-dossier pour les PDF, les images, les vidéos, l'audio et les documents (modifiable ensuite, format par format, dans Paramètres > Fichiers)</span></label>
    <label class="field check" style="margin:6px 0 0"><input type="checkbox" class="ask"/><span>Demander le dossier à chaque fois (l'explorateur s'ouvre à chaque enregistrement)</span></label>
    <h3>${icon("Sparkles", 16)}Installer des IA intégrées ?</h3>
    <p class="muted" style="font-size:var(--fs-xs);margin:-4px 0 8px">Facultatif. Elles fonctionnent sur ton PC sans compte. Tu peux aussi brancher ta propre IA (Ollama, Claude, ChatGPT) dans Paramètres > IA.</p>
    <div class="packs"></div>
    <h3>${icon("Cloud", 16)}Connecter tes comptes ?</h3>
    <p class="muted" style="font-size:var(--fs-xs);margin:-4px 0 8px">Facultatif. Google Drive, OneDrive, Dropbox, iCloud pour choisir tes fichiers dedans et y envoyer tes résultats.</p>
    <button class="btn ghost small accounts">${icon("Plug", 14)}Connecter mes comptes</button></div>`);
  const langSel = body.querySelector(".lang");
  langSel.value = currentLang();
  langSel.onchange = () => settings.set("lang", langSel.value);
  const path = body.querySelector(".path");
  const showDir = () => (path.textContent = dir);
  showDir();
  body.querySelector(".change").onclick = async () => { const d = await pickFolder({ defaultPath: dir }); if (d) { dir = d; showDir(); } };
  if (!isApp) body.querySelector(".change").disabled = true;
  const ask = body.querySelector(".ask");
  ask.checked = !!settings.get("askEachTime");
  for (const pk of PACKS) {
    const installed = packStatus()[pk.id];
    const pending = !installed && fromSetup.has(pk.id);
    const row = el(`<label class="pack ${installed || pending ? "done" : ""}"><input type="checkbox" ${installed || pending ? "checked disabled" : ""}/>
      <div class="tile-ic">${icon(pk.icon, 18)}</div>
      <div><b>${esc(pk.name)}</b> <span class="muted">${installed ? "déjà installée" : pending ? "choisie à l'installation, elle s'installe en ce moment" : esc(pk.size)}</span><p>${esc(pk.desc)}</p></div></label>`);
    row.querySelector("input").onchange = (e) => (e.target.checked ? chosen.add(pk.id) : chosen.delete(pk.id));
    if (!isApp) row.querySelector("input").disabled = true;
    body.querySelector(".packs").append(row);
  }
  const finish = () => {
    if (isApp && dir !== settings.get("outputDir") && dir) settings.set("outputDir", dir);
    settings.set("askEachTime", ask.checked);
    if (isApp && body.querySelector(".bytype").checked) {
      const sub = { pdf: "PDF", image: "Images", video: "Vidéos", audio: "Audio", office: "Documents" };
      const per = { ...(settings.get("saveDirs") || {}) };
      for (const [k, n] of Object.entries(sub)) per[k] = joinPath(dir, n);
      settings.set("saveDirs", per);
    }
    settings.set("firstRunDone", true);
    if (chosen.size) installInBackground([...chosen]);
  };
  body.querySelector(".accounts").onclick = () => { finish(); w.close(); goToAccounts(); };
  const w = modal({
    title: "Bienvenue dans DocIt",
    icon: "Sparkles",
    wide: true,
    body,
    onClose: () => settings.set("firstRunDone", true),
    actions: [{ label: "C'est parti", primary: true, onClick: finish }],
  });
}

/** Installe les IA choisies en arrière-plan, avec une petite carte de progression. */
async function installInBackground(ids) {
  const card = el(`<div class="bg-task"><div class="t">${icon("Download", 16)}<b>Installation des IA</b></div><div class="progress"><div></div></div><div class="m muted"></div></div>`);
  document.body.append(card);
  const bar = card.querySelector(".progress > div");
  const msg = card.querySelector(".m");
  const failed = [];
  for (const [i, id] of ids.entries()) {
    const pk = PACKS.find((p) => p.id === id);
    try {
      await installPack(id, (pct, m) => {
        msg.textContent = `${pk.name} (${i + 1}/${ids.length}) : ${m}`;
        bar.style.width = `${pct != null ? pct : 0}%`;
      });
    } catch (e) { failed.push(`${pk.name} : ${e}`); }
  }
  card.remove();
  if (failed.length) toast(`Installation incomplète. Réessaie dans Paramètres > IA.\n${failed.join("\n")}`, 10000, "TriangleAlert");
  else toast("Les IA intégrées sont prêtes.", 5000, "Check");
}
