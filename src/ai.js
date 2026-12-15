// IA : les IA de l'utilisateur (locales ou en ligne), le choix de l'IA et la bascule
// vers une autre IA quand les crédits sont épuisés.

import { settings } from "./settings.js";
import { isApp, invoke, listen, openUrl } from "./platform.js";
import { el, esc, modal, toast } from "./ui.js";
import { icon } from "./icons.js";
import { packStatus, BUILTIN_PROVIDER } from "./packs.js";
import { localAiNotice } from "./aiNotice.js";

/** Services proposés quand on ajoute une IA. */
export const PRESETS = [
  { type: "ollama", name: "Ollama", group: "local", kind: "openai", baseUrl: "http://localhost:11434/v1", key: false, maxChars: 12000,
    launch: { exe: ["%LOCALAPPDATA%\\Programs\\Ollama\\ollama.exe"], args: ["serve"], hidden: true }, 
    help: "Installe Ollama (ollama.com), puis télécharge un modèle, par exemple « ollama pull qwen2.5 ». Ollama doit être lancé.", link: "https://ollama.com/download" },
  { type: "noma", name: "NOMA AI", soon: true, group: "local", kind: "openai", baseUrl: "http://127.0.0.1:8787/v1", key: true, maxChars: 12000, model: "noma",
    launch: { exe: ["%LOCALAPPDATA%\\Programs\\NOMA\\NOMA.exe"], args: [], hidden: false }, 
    help: "Dans NOMA, ouvre Réglages → API locale, active l'écoute (port 8787 par défaut) et copie la clé. DocIt peut ouvrir NOMA tout seul quand il en a besoin. Le modèle « noma » choisit tout seul le niveau de réflexion.", link: "https://github.com/Alper-YLMZ/NOMA/releases" },
  { type: "lmstudio", name: "LM Studio", group: "local", kind: "openai", baseUrl: "http://localhost:1234/v1", key: false, maxChars: 12000,
    launch: { exe: ["%USERPROFILE%\\.lmstudio\\bin\\lms.exe", "%USERPROFILE%\\.cache\\lm-studio\\bin\\lms.exe"], args: ["server", "start"], hidden: true }, 
    help: "Dans LM Studio, charge un modèle puis active le serveur local (onglet Developer).", link: "https://lmstudio.ai" },
  { type: "gpt4all", name: "GPT4All (Nomic)", group: "local", kind: "openai", baseUrl: "http://localhost:4891/v1", key: false, maxChars: 8000,
    launch: { exe: ["%USERPROFILE%\\gpt4all\\bin\\chat.exe", "%LOCALAPPDATA%\\Programs\\gpt4all\\bin\\chat.exe"], args: [], hidden: false }, 
    help: "Dans GPT4All, active « Enable Local API Server » dans les paramètres.", link: "https://www.nomic.ai/gpt4all" },
  { type: "jan", name: "Jan", group: "local", kind: "openai", baseUrl: "http://localhost:1337/v1", key: false, maxChars: 12000,
    launch: { exe: ["%LOCALAPPDATA%\\Programs\\jan\\Jan.exe", "%LOCALAPPDATA%\\Programs\\Jan\\Jan.exe"], args: [], hidden: false }, 
    help: "Dans Jan, démarre le serveur local (Settings > Local API Server).", link: "https://jan.ai" },
  { type: "anthropic", name: "Claude (Anthropic)", group: "online", kind: "anthropic", baseUrl: "https://api.anthropic.com", key: true, maxChars: 400000, model: "claude-opus-5-5",
    help: "Crée une clé API sur la console Anthropic (rubrique API Keys). L'usage est payant au nombre de mots traités.", link: "https://console.anthropic.com/settings/keys" },
  { type: "openai", name: "ChatGPT (OpenAI)", group: "online", kind: "openai", baseUrl: "https://api.openai.com/v1", key: true, maxChars: 200000,
    help: "Crée une clé API sur la plateforme OpenAI. L'usage est payant, séparément de l'abonnement ChatGPT.", link: "https://platform.openai.com/api-keys" },
  { type: "mistral", name: "Mistral (Le Chat)", group: "online", kind: "openai", baseUrl: "https://api.mistral.ai/v1", key: true, maxChars: 100000,
    help: "Crée une clé API sur la console Mistral (offre gratuite « Experiment » disponible).", link: "https://console.mistral.ai/api-keys" },
  { type: "gemini", name: "Gemini (Google)", group: "online", kind: "openai", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", key: true, maxChars: 400000,
    help: "Crée une clé API gratuite dans Google AI Studio.", link: "https://aistudio.google.com/apikey" },
  { type: "openrouter", name: "OpenRouter", group: "online", kind: "openai", baseUrl: "https://openrouter.ai/api/v1", key: true, maxChars: 100000,
    help: "Une seule clé pour des centaines de modèles, dont certains gratuits.", link: "https://openrouter.ai/keys" },
  { type: "custom", name: "Autre (compatible OpenAI)", group: "local", kind: "openai", baseUrl: "http://localhost:8080/v1", key: "optional", maxChars: 12000,
    help: "Pour tout autre logiciel ou service qui propose une adresse compatible OpenAI : indique son adresse, et une clé si besoin." },
];

export const presetOf = (p) => PRESETS.find((x) => x.type === p?.type) || PRESETS.at(-1);

/** Les IA de l'utilisateur, plus l'IA de texte intégrée si elle est installée. */
export const providers = () => [...(settings.get("aiProviders") || []), ...(packStatus().text ? [BUILTIN_PROVIDER] : [])];
export const saveProviders = (list) => settings.set("aiProviders", list.filter((p) => !p.builtin));
export const providerById = (id) => providers().find((p) => p.id === id);
export function defaultProvider() {
  const list = providers();
  return list.find((p) => p.id === settings.get("aiDefault")) || list[0] || null;
}
export const isLocal = (p) => p?.builtin || /localhost|127\.0\.0\.1/.test(p?.baseUrl || "");
/** Quantité de texte qu'on peut envoyer d'un coup à cette IA. */
export const maxChars = (p) => p?.maxChars || presetOf(p).maxChars || 12000;

const toRust = (p) => ({ id: p.id, kind: p.kind, baseUrl: p.baseUrl, model: p.model || "" });

export function parseAiError(e) {
  try {
    const o = JSON.parse(String(e));
    if (o && o.kind) return o;
  } catch {}
  return { kind: "other", message: String(e?.message || e) };
}

export async function testProvider(p) {
  if (p.builtin) await invoke("builtin_llm_start").catch((e) => { throw JSON.stringify({ kind: "network", message: String(e) }); });
  return withAutoStart(p, () => invoke("ai_models", { provider: toRust(p) }));
}

// ---------------------------------------------------------------------
// Lancement automatique des IA locales (Ollama, LM Studio, NOMA…) : elles démarrent cachées
// pour une tâche et DocIt les arrête peu après (sauf si l'utilisateur les avait ouvertes lui-même).
// ---------------------------------------------------------------------

/** Trouve le programme à lancer pour cette IA (choisi par l'utilisateur, ou à l'endroit habituel). */
export async function localProgram(p) {
  if (!isApp || p.builtin || !isLocal(p)) return null;
  if (p.launchPath) return p.launchPath;
  const exe = presetOf(p).launch?.exe;
  return exe ? invoke("ai_local_find", { candidates: exe }).catch(() => null) : null;
}

const starting = new Map(); // id de l'IA → démarrage en cours
/** Démarre l'IA locale si elle est fermée, puis attend qu'elle réponde (jusqu'à 90 s). */
async function startLocal(p) {
  if (p.autoStart === false) return false;
  const exe = await localProgram(p);
  if (!exe) return false;
  if (!starting.has(p.id)) {
    const pr = presetOf(p);
    const launch = p.launchPath ? { args: pr.launch?.args || [], hidden: pr.launch?.hidden ?? false } : pr.launch || { args: [], hidden: false };
    starting.set(p.id, (async () => {
      toast(`Démarrage de ${p.name} en arrière-plan`, 4000, "Cpu");
      // lancé caché, puis arrêté par DocIt peu après la fin de la tâche
      await invoke("ai_local_launch", { id: p.id, exe, args: launch.args, hidden: launch.hidden });
      for (let i = 0; i < 45; i++) {
        await new Promise((r) => setTimeout(r, 2000));
        try { await invoke("ai_models", { provider: toRust(p) }); return true; } catch (e) {
          if (parseAiError(e).kind !== "network") return true; // elle répond (même avec une erreur)
        }
      }
      return false;
    })().finally(() => setTimeout(() => starting.delete(p.id), 1000)));
  }
  return starting.get(p.id);
}

/** Lance une action ; si l'IA locale ne répond pas, la démarre puis réessaie une fois. */
async function withAutoStart(p, fn) {
  try { return await fn(); } catch (e) {
    if (parseAiError(e).kind !== "network" || !(await startLocal(p).catch(() => false))) throw e;
    return fn();
  }
}

let jobN = 0;
/** Envoie une demande à une IA, avec le texte qui s'affiche au fur et à mesure. */
export async function chat(p, { system, messages, onDelta, maxTokens, signal }) {
  if (!isApp) throw new Error(JSON.stringify({ kind: "other", message: "Les outils IA fonctionnent uniquement dans l'application DocIt installée." }));
  if (isLocal(p) && !(await localAiNotice())) throw new Error(JSON.stringify({ kind: "cancelled", message: "Annulé." }));
  const id = `ai${++jobN}-${Date.now()}`;
  let got = false;
  const un = await listen("ai-stream", (e) => { if (e.id === id) { got = true; onDelta?.(e.delta); } });
  const abort = () => invoke("ai_cancel", { id });
  signal?.addEventListener("abort", abort);
  try {
    const run = () => invoke("ai_chat", { id, provider: toRust(p), system: system || null, messages, maxTokens: maxTokens || null });
    try { return await run(); } catch (e) {
      // l'IA locale est fermée (rien n'a été reçu) : on la démarre puis on réessaie
      if (got || signal?.aborted || parseAiError(e).kind !== "network" || !(await startLocal(p).catch(() => false))) throw e;
      return run();
    }
  } finally {
    un();
    signal?.removeEventListener("abort", abort);
  }
}

const SWITCHABLE = ["quota", "rate", "overloaded", "network"];
const REASON = {
  quota: "n'a plus de crédit (tokens épuisés)",
  rate: "refuse les demandes pour le moment (trop de demandes)",
  overloaded: "est surchargée ou en panne",
  network: "ne répond pas",
};

/**
 * Lance une tâche IA. Si l'IA n'a plus de crédit (ou ne répond plus), propose à
 * l'utilisateur de continuer avec une autre de ses IA. La tâche reçoit l'IA à utiliser.
 */
export async function withFallback(provider, task, onSwitch) {
  let current = provider;
  const tried = new Set();
  for (;;) {
    try {
      return await task(current);
    } catch (e) {
      const err = parseAiError(e);
      tried.add(current.id);
      const others = providers().filter((p) => !tried.has(p.id));
      if (!SWITCHABLE.includes(err.kind) || !others.length || settings.get("aiSwitch") === "never") throw new Error(err.message);
      const next = await askSwitch(current, others, err);
      if (!next) throw new Error(err.message);
      current = next;
      onSwitch?.(current);
    }
  }
}

function askSwitch(current, others, err) {
  return new Promise((resolve) => {
    const body = el(`<div>
      <p>${esc(current.name)} ${esc(REASON[err.kind] || "a rencontré un problème")}.</p>
      <p class="muted" style="font-size:var(--fs-xs);margin-top:6px">${esc(err.message)}</p>
      <label class="field" style="margin-top:14px"><span>Continuer avec</span>
        <select>${others.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}${p.model ? ` · ${esc(p.model)}` : ""}</option>`).join("")}</select></label>
    </div>`);
    modal({
      title: "Passer à une autre IA ?",
      icon: "ArrowLeftRight",
      body,
      actions: [
        { label: "Arrêter", onClick: () => resolve(null) },
        { label: "Continuer avec cette IA", primary: true, onClick: () => resolve(providerById(body.querySelector("select").value)) },
      ],
      onClose: () => resolve(null),
    });
  });
}

/** Menu « IA utilisée » affiché dans chaque outil IA. */
export function providerPicker(onChange) {
  const list = providers();
  const def = defaultProvider();
  const node = el(`<label class="field ai-picker"><span>${icon("Sparkles", 14)}IA utilisée</span>
    <select>${list.map((p) => `<option value="${esc(p.id)}" ${p.id === def?.id ? "selected" : ""}>${esc(p.name)}${p.model ? ` · ${esc(p.model)}` : ""}${isLocal(p) ? " (sur ton PC)" : " (en ligne)"}</option>`).join("")}</select></label>`);
  const sel = node.querySelector("select");
  sel.onchange = () => onChange?.(providerById(sel.value));
  return { node, get: () => providerById(sel.value), set: (p) => { sel.value = p.id; } };
}

/** Écran affiché quand aucune IA n'est encore configurée. */
export function noProviderPanel() {
  const n = el(`<div class="panel" style="text-align:center;padding:40px 24px">
    <div style="width:52px;height:52px;border-radius:14px;margin:0 auto 14px;display:grid;place-items:center;background:var(--primary-soft);color:var(--primary)">${icon("Sparkles", 24)}</div>
    <h2 style="font-size:var(--fs-lg)">Choisis une IA</h2>
    <p class="muted" style="max-width:500px;margin:8px auto 20px">Pour utiliser cet outil, ajoute l'IA de ton choix dans les paramètres : une IA sur ton PC (Ollama, LM Studio) ou en ligne avec ta propre clé (Claude, ChatGPT, Mistral, Gemini).</p>
    <button class="btn primary">${icon("Settings", 16)}Ouvrir les paramètres IA</button></div>`);
  n.querySelector("button").onclick = () => { location.hash = "#/settings"; setTimeout(() => document.getElementById("settings-ai")?.scrollIntoView({ behavior: "smooth" }), 150); };
  return n;
}

/** Petit rendu Markdown (titres, gras, listes) pour afficher les réponses. */
export function mdToHtml(md) {
  const lines = esc(md).split("\n");
  let html = "";
  let list = null;
  const inline = (s) => s.replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<i>$2</i>").replace(/`([^`]+)`/g, "<code>$1</code>");
  const close = () => { if (list) { html += `</${list}>`; list = null; } };
  for (const raw of lines) {
    const l = raw.trimEnd();
    let m;
    if ((m = l.match(/^(#{1,4})\s+(.*)/))) { close(); html += `<h${Math.min(4, m[1].length + 1)}>${inline(m[2])}</h${Math.min(4, m[1].length + 1)}>`; }
    else if ((m = l.match(/^\s*[-*•]\s+(.*)/))) { if (list !== "ul") { close(); html += "<ul>"; list = "ul"; } html += `<li>${inline(m[1])}</li>`; }
    else if ((m = l.match(/^\s*\d+[.)]\s+(.*)/))) { if (list !== "ol") { close(); html += "<ol>"; list = "ol"; } html += `<li>${inline(m[1])}</li>`; }
    else if (!l.trim()) { close(); }
    else { close(); html += `<p>${inline(l)}</p>`; }
  }
  close();
  return html;
}

export { openUrl };
