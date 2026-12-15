// Paramètres > Connecter DocIt à une IA (serveur MCP) : une IA installée sur le PC
// (Claude, ChatGPT, LM Studio…) peut utiliser les outils de DocIt sur les fichiers.

import { settings } from "./settings.js";
import { isApp, invoke } from "./platform.js";
import { el, esc, toast, modal, loaderHtml } from "./ui.js";
import { icon } from "./icons.js";
import { copyText } from "./clipboard.js";
import { copyPulse } from "./anim/micro.js";

const CLIENTS = [
  { id: "claude", name: "Claude (application de bureau)", restart: "Quitte complètement Claude (icône près de l'horloge > Quitter) puis rouvre-le." },
  { id: "chatgpt", name: "ChatGPT (application de bureau)", restart: "Redémarre l'application ChatGPT (Paramètres > Serveurs MCP > Redémarrer)." },
  { id: "lmstudio", name: "LM Studio", restart: "Redémarre LM Studio." },
];

export function renderMcpSettings(sec, row, toggle) {
  sec.id = "settings-mcp";
  sec.append(el(`<p class="muted" style="font-size:var(--fs-xs);margin:4px 0 8px">Une IA installée sur ton PC peut utiliser les outils de DocIt sur tes fichiers : par exemple « compresse tous les PDF de ce dossier ». DocIt se lance tout seul en arrière-plan pour la tâche, puis se ferme. Sans compte, et rien n'est ouvert sur Internet : seule l'application que tu ajoutes ici peut parler à DocIt. Tes fichiers d'origine ne sont jamais modifiés.</p>`));
  const rows = [];
  const refresh = () => rows.forEach((f) => f());
  row(sec, "Autoriser les IA à utiliser DocIt", "Tu peux couper cet accès à tout moment, même si une application est déjà ajoutée", toggle("mcpEnabled", refresh));

  for (const c of CLIENTS) {
    const ctl = el(`<div class="row" style="gap:8px;align-items:center;justify-content:flex-end;flex-wrap:wrap"><span class="st muted" style="font-size:var(--fs-xs);text-align:right"></span><button class="btn small"></button></div>`);
    const btn = ctl.querySelector("button");
    const st = ctl.querySelector(".st");
    let status = { installed: false, added: false };
    const draw = () => {
      btn.className = `btn small ${status.added ? "ghost" : "primary"}`;
      btn.innerHTML = status.added ? `${icon("X", 14)}Retirer` : `${icon("Plus", 14)}Ajouter`;
      st.innerHTML = status.added ? `<span style="color:var(--success);display:flex;gap:5px;align-items:center">${icon("Check", 14)}Ajouté</span>` : status.installed ? "" : "Pas trouvé sur ce PC";
      btn.disabled = !isApp;
    };
    const load = async () => { if (isApp) status = await invoke("mcp_client_status", { client: c.id }).catch(() => status); draw(); };
    btn.onclick = async () => {
      btn.disabled = true;
      const app = c.name.split(" (")[0];
      try {
        if (status.added) {
          await invoke("mcp_client_set", { client: c.id, add: false });
          toast("DocIt est retiré.", 3500, "Check");
        } else {
          // ajouter une application n'a de sens qu'avec l'accès autorisé
          if (!settings.get("mcpEnabled")) {
            settings.set("mcpEnabled", true);
            const sw = sec.querySelector(".switch input");
            if (sw) sw.checked = true;
          }
          const running = await invoke("mcp_client_running", { client: c.id }).catch(() => false);
          const restart = running ? await askRestart(app) : false;
          if (running && !restart) {
            await invoke("mcp_client_set", { client: c.id, add: true });
            toast(`DocIt est ajouté à ${app}. ${c.restart}`, 9000, "Check");
          } else {
            st.innerHTML = running ? `${loaderHtml(true)}Redémarrage de ${esc(app)}` : "";
            const reopened = await invoke("mcp_client_connect", { client: c.id });
            toast(reopened ? `${app} a redémarré : DocIt est prêt. Ouvre une nouvelle conversation et demande par exemple « compresse ce PDF avec DocIt ».`
              : `DocIt est ajouté à ${app}. Il sera disponible à sa prochaine ouverture.`, 10000, "Check");
          }
        }
      } catch (e) { toast(String(e?.message || e), 10000, "TriangleAlert"); }
      await load();
    };
    rows.push(load);
    load();
    row(sec, c.name, null, ctl);
  }

  const copy = el(`<button class="btn ghost small">${icon("Copy", 14)}Copier la configuration</button>`);
  copy.onclick = async () => {
    if (!isApp) return toast("Disponible dans l'application DocIt installée.");
    await copyText(await invoke("mcp_snippet"));
    copyPulse(copy);
    toast("Configuration copiée.", 3000, "Check");
  };
  row(sec, "Autre application (Cursor, VS Code, Jan…)", "Colle cette configuration dans les réglages MCP de l'application", copy);
  // le bouton général met aussi à jour la ligne des applications
  const sw = sec.querySelector(".switch input");
  if (sw) sw.addEventListener("change", refresh);
}

/** L'application est ouverte : propose de la redémarrer tout de suite (sinon elle ne voit pas DocIt). */
function askRestart(app) {
  return new Promise((resolve) => {
    modal({
      title: `Redémarrer ${app} ?`,
      icon: "RotateCcw",
      body: `<p>${esc(app)} est ouvert. Pour qu'il voie DocIt, il doit redémarrer : DocIt le ferme, l'ajoute, puis le rouvre tout seul.</p><p class="muted" style="margin-top:8px;font-size:var(--fs-xs)">Une réponse en cours dans ${esc(app)} serait interrompue.</p>`,
      actions: [
        { label: "Plus tard", onClick: () => resolve(false) },
        { label: `Redémarrer ${app}`, primary: true, onClick: () => resolve(true) },
      ],
      onClose: () => resolve(false),
    });
  });
}
