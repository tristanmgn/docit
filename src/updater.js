// Mises à jour : DocIt regarde sur GitHub si une nouvelle version est sortie,
// puis la télécharge et l'installe quand l'utilisateur le décide.
// Les fichiers sont signés : DocIt refuse une mise à jour qui ne vient pas de son auteur.

import { settings } from "./settings.js";
import { isApp, invoke, openUrl } from "./platform.js";
import { esc, modal, toast, progressBox } from "./ui.js";

export const RELEASES_URL = "https://github.com/tristanmgn/docit/releases";

/** Cherche une mise à jour. quiet = pas de message s'il n'y en a pas (vérification au lancement). */
export async function checkForUpdate({ quiet = false } = {}) {
  if (!isApp) {
    if (!quiet) toast("Disponible dans l'application installée.");
    return;
  }
  const sys = await invoke("system_info").catch(() => ({}));
  let update = null;
  try {
    const { check } = await import("@tauri-apps/plugin-updater");
    update = await check();
  } catch (e) {
    if (!quiet) toast("Impossible de vérifier les mises à jour pour le moment. Vérifie ta connexion à Internet.", 6000, "TriangleAlert");
    console.warn("updater", e);
    return;
  }
  if (!update) {
    if (!quiet) toast("DocIt est à jour.", 3500, "Check");
    return;
  }
  if (quiet && settings.get("skippedVersion") === update.version) return;
  offer(update, sys.portable === "true");
}

function offer(update, portable) {
  const notes = update.body && !/^https?:\/\//.test(update.body.trim()) ? `<p class="muted" style="white-space:pre-line;font-size:var(--fs-sm)">${esc(update.body)}</p>` : "";
  modal({
    title: `DocIt ${update.version} est disponible`,
    icon: "Download",
    body: portable
      ? `<p>Une nouvelle version de DocIt est sortie. Tu utilises la version portable : télécharge le nouveau fichier .zip sur la page des versions et remplace l'ancien DocIt.exe. Tes réglages sont gardés.</p>${notes}`
      : `<p>Une nouvelle version de DocIt est sortie. Elle s'installe en une minute environ, puis DocIt redémarre. Tes réglages et tes fichiers sont gardés.</p>${notes}`,
    actions: portable
      ? [
          { label: "Plus tard", onClick: () => settings.set("skippedVersion", update.version) },
          { label: "Ouvrir la page des versions", primary: true, icon: "ExternalLink", onClick: () => openUrl(RELEASES_URL) },
        ]
      : [
          { label: "Plus tard", onClick: () => settings.set("skippedVersion", update.version) },
          { label: "Installer et redémarrer", primary: true, icon: "Download", onClick: () => install(update) },
        ],
  });
}

async function install(update) {
  const p = progressBox();
  const m = modal({ title: `Installation de DocIt ${update.version}`, icon: "Download", body: p.node });
  let total = 0, done = 0;
  try {
    await update.downloadAndInstall((e) => {
      if (e.event === "Started") total = e.data.contentLength || 0;
      else if (e.event === "Progress") { done += e.data.chunkLength; p.set(total ? (done / total) * 100 : null, "Téléchargement"); }
      else if (e.event === "Finished") p.set(100, "Installation");
    });
    const { relaunch } = await import("@tauri-apps/plugin-process");
    await relaunch();
  } catch (e) {
    m.close();
    toast(`La mise à jour a échoué : ${e?.message || e}. Tu peux la télécharger à la main sur la page des versions.`, 10000, "TriangleAlert");
  }
}

/** Au lancement : une vérification discrète, si l'option est activée. */
export function scheduleUpdateCheck() {
  if (!isApp || !settings.get("autoUpdate")) return;
  setTimeout(() => checkForUpdate({ quiet: true }), 8000);
}
