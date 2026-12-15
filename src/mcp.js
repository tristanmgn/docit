// Partie invisible de DocIt quand une IA externe l'utilise (serveur MCP, voir src-tauri/src/mcp.rs).
// Reçoit les demandes de l'IA, lance les outils et renvoie les fichiers créés.

import { invoke, listen } from "./platform.js";
import { settings } from "./settings.js";
import { AI_ACTIONS, callAction } from "./agentTools.js";

/** Au-delà, on répond « toujours en cours » : certaines IA abandonnent une demande trop longue. */
const WAIT_MS = 45000;
const jobs = new Map();
let jobN = 0;

const DISABLED = "Les outils de DocIt pour les IA sont désactivés. Ouvre DocIt > Paramètres > Connecter DocIt à une IA pour les activer.";

const STATUS = {
  name: "docit_job_status",
  description: "Résultat d'un traitement DocIt encore en cours (quand docit_run_tool a répondu « running » avec un job_id). Attend jusqu'à 45 secondes.",
  schema: { type: "object", properties: { job_id: { type: "string" } }, required: ["job_id"] },
};

const TITLES = { docit_list_tools: "Lister les outils DocIt", docit_tool_info: "Détail d'un outil DocIt", docit_run_tool: "Lancer un outil DocIt", docit_job_status: "Suivre un traitement DocIt" };

function toolsList() {
  if (!settings.get("mcpEnabled")) return [];
  return [...AI_ACTIONS, STATUS].map((a) => ({
    name: a.name,
    title: TITLES[a.name],
    description: a.description,
    inputSchema: a.schema,
    annotations: { readOnlyHint: a.name !== "docit_run_tool", destructiveHint: false, idempotentHint: a.name !== "docit_run_tool", openWorldHint: false },
  }));
}

const text = (v, isError = false) => ({ content: [{ type: "text", text: typeof v === "string" ? v : JSON.stringify(v, null, 2) }], isError });

async function setJobs() {
  const running = [...jobs.values()].filter((j) => !j.done).length;
  await invoke("mcp_jobs", { count: running }).catch(() => {});
}

/** Attend la fin d'un traitement, au plus WAIT_MS. */
async function waitJob(id, job) {
  const timeout = new Promise((r) => setTimeout(r, WAIT_MS, "timeout"));
  const r = await Promise.race([job.promise.then(() => "done", () => "done"), timeout]);
  if (r === "timeout") return text({ status: "running", job_id: id, progress: Math.round(job.progress), message: "Le traitement continue. Appelle docit_job_status avec ce job_id pour avoir le résultat." });
  jobs.delete(id);
  setJobs();
  return job.error ? text(job.error, true) : text({ status: "done", ...job.result });
}

async function callTool(params) {
  if (!settings.get("mcpEnabled")) return text(DISABLED, true);
  const { name, arguments: args = {} } = params || {};
  const token = params?._meta?.progressToken;
  if (name === "docit_job_status") {
    const job = jobs.get(String(args.job_id || ""));
    if (!job) return text("Traitement inconnu (déjà terminé et renvoyé, ou DocIt a été fermé).", true);
    return waitJob(String(args.job_id), job);
  }
  if (name !== "docit_run_tool") {
    try { return text(await callAction(name, args)); } catch (e) { return text(String(e?.message || e), true); }
  }
  const id = `job${++jobN}-${Date.now().toString(36)}`;
  const job = { done: false, progress: 0 };
  let last = 0;
  job.promise = callAction(name, args, (p, msg) => {
    job.progress = p ?? job.progress;
    if (token != null && Date.now() - last > 1000) {
      last = Date.now();
      invoke("mcp_notify", { message: { jsonrpc: "2.0", method: "notifications/progress", params: { progressToken: token, progress: Math.round(job.progress), total: 100, message: msg || undefined } } }).catch(() => {});
    }
  }).then((r) => { job.result = r; }, (e) => { job.error = String(e?.message || e); }).finally(() => { job.done = true; setJobs(); });
  jobs.set(id, job);
  setJobs();
  return waitJob(id, job);
}

async function handle(msg) {
  try {
    let result;
    if (msg.method === "tools/list") result = { tools: toolsList() };
    else if (msg.method === "tools/call") result = await callTool(msg.params);
    else throw new Error(`Méthode inconnue : ${msg.method}`);
    await invoke("mcp_respond", { id: msg.id, result, error: null });
  } catch (e) {
    await invoke("mcp_respond", { id: msg.id, result: null, error: String(e?.message || e) });
  }
}

await listen("mcp-request", (msg) => { handle(msg); });
await invoke("mcp_ready");
