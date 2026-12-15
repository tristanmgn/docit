// « Signaler un problème » : prépare un rapport technique, sans aucun fichier personnel,
// et ouvre une demande pré-remplie sur GitHub (ou l'enregistre, pour l'envoyer autrement).

import { isApp, invoke, saveOutput, revealFile, openUrl } from "./platform.js";
import { el, esc, modal, toast } from "./ui.js";
import { errorLog, clearErrorLog } from "./errlog.js";
import { copyText } from "./clipboard.js";
import { settings } from "./settings.js";
import pkg from "../package.json";
// Numéro affiché à l'écran (peut différer du numéro technique à 3 chiffres demandé par Windows).
const version = pkg.displayVersion || pkg.version;

async function buildReport(what) {
  const sys = isApp ? await invoke("system_info").catch(() => ({})) : {};
  const s = settings;
  const lines = [
    "Rapport DocIt",
    `Date : ${new Date().toLocaleString("fr-FR")}`,
    `Version de DocIt : ${version}${sys.portable === "true" ? " (portable)" : ""}`,
    `Système : ${sys.windows || navigator.userAgent} ${sys.arch || ""}`.trim(),
    `Langue : ${s.get("lang") || navigator.language} · Thème : ${s.get("theme")} · Taille du texte : ${s.get("textSize")} %`,
    `Écran : ${screen.width}x${screen.height} · Fenêtre : ${innerWidth}x${innerHeight}`,
    `Page : ${location.hash || "#/"}`,
    "",
    "Ce qui s'est passé :",
    what || "(non précisé)",
    "",
    "Dernières erreurs :",
    ...(errorLog().slice(-25).map((e) => `[${e.t}] ${e.kind} ${e.route || ""} : ${e.msg}`)),
  ];
  if (!errorLog().length) lines.push("(aucune)");
  return anonymize(lines.join("\n"));
}

/** Retire le nom d'utilisateur Windows des chemins (C:\Users\Prénom\… devient C:\Users\…\…). */
function anonymize(text) {
  return text.replace(/([A-Za-z]:[\\/](?:Users|Utilisateurs)[\\/])[^\\/\s"'»]+/gi, "$1…").replace(/(\/home\/)[^/\s"'»]+/g, "$1…");
}

const ISSUES = "https://github.com/tristanmgn/docit/issues/new";
/** Lien vers une demande GitHub déjà remplie (la page s'ouvre : rien n'est envoyé sans que la personne valide). */
function issueUrl(what, report) {
  const make = (r) => `${ISSUES}?${new URLSearchParams({ template: "bug_report.yml", title: (what.split("\n")[0] || "Problème").slice(0, 80), what, version, report: r })}`;
  let r = report, url = make(r);
  // les navigateurs refusent les adresses trop longues : on garde la fin du journal, la plus utile
  while (url.length > 7500 && r.length > 200) { r = r.slice(0, 400) + "\n[…]\n" + r.slice(-(r.length - 400) * 0.7 | 0); url = make(r); }
  return url;
}

export function reportProblem() {
  const body = el(`<div>
    <p style="margin-top:0">Explique en quelques mots ce qui ne marche pas. DocIt ajoute sa version, celle de Windows et les dernières erreurs. Aucun de tes fichiers n'est inclus, et ton nom d'utilisateur est retiré des chemins.</p>
    <label class="field"><span>Ce qui s'est passé</span><textarea class="what" rows="4" placeholder="Par exemple : la conversion PDF en Word s'arrête à 50 %"></textarea></label>
    <details class="preview"><summary class="muted" style="cursor:pointer;font-size:var(--fs-xs)">Voir le contenu du rapport</summary><pre class="report" style="margin-top:8px;font-size:11px"></pre></details>
  </div>`);
  const what = body.querySelector(".what");
  const pre = body.querySelector("pre");
  const refresh = async () => (pre.textContent = await buildReport(what.value));
  body.querySelector("details").addEventListener("toggle", refresh);
  modal({
    title: "Signaler un problème",
    icon: "Bug",
    wide: true,
    body,
    actions: [
      { label: "Copier", icon: "Copy", onClick: async () => { await copyText(await buildReport(what.value)); toast("Rapport copié. Colle-le dans ton message.", 3500, "Check"); return false; } },
      { label: "Enregistrer", icon: "Save", onClick: async () => {
        const text = await buildReport(what.value);
        const name = `Rapport DocIt ${new Date().toISOString().slice(0, 10)}.txt`;
        const path = await saveOutput(name, new TextEncoder().encode(text));
        if (isApp) { toast("Rapport enregistré. Envoie ce fichier à la personne qui t'aide.", 6000, "Check"); revealFile(path); }
        clearErrorLog();
      } },
      { label: "Envoyer sur GitHub", primary: true, icon: "ExternalLink", onClick: async () => {
        if (!what.value.trim()) { toast("Explique d'abord en quelques mots ce qui s'est passé.", 4000, "Info"); what.focus(); return false; }
        await openUrl(issueUrl(what.value.trim(), await buildReport(what.value)));
        toast("La page GitHub s'ouvre : vérifie le texte puis clique sur « Create ». Il faut un compte GitHub gratuit.", 9000, "Check");
        clearErrorLog();
      } },
    ],
  });
}
