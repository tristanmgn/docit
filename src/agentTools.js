// Outils de DocIt utilisables par une IA : par une IA externe (serveur MCP) ou par un agent
// dans DocIt. L'IA ne voit que trois actions : lister les outils, lire le détail d'un outil,
// lancer un outil sur des fichiers. Les fichiers d'origine ne sont jamais modifiés : chaque
// résultat est un nouveau fichier.

import { TOOLS, toolById, catById, CATEGORIES } from "./registry.js";
import { IMPLS, loadTools, saveAll } from "./toolpage.js";
import { settings } from "./settings.js";
import { isApp, invoke, extOf, baseName, outputDir, setDestOverride } from "./platform.js";

/** Outils jamais proposés à une IA. */
const EXCLUDED = new Set([
  "pdf-compare",     // résultat affiché à l'écran, pas de fichier
  "ai-assistant",    // outils IA : l'IA qui appelle s'en charge elle-même
  "ai-agent",
]);

/** Outils qu'une IA peut lancer : ceux qui marchent sans écran à remplir. */
export async function automatable() {
  await loadTools();
  // la rubrique IA (résumer, traduire…) demande une IA : l'IA qui appelle s'en charge elle-même
  return TOOLS.filter((t) => t.ready && t.cat !== "ai" && !EXCLUDED.has(t.id) && IMPLS[t.id]?.run);
}

const TEXT_EXTS = new Set(["txt", "md", "csv", "json", "srt", "vtt", "xml", "yaml", "yml", "toml", "html", "htm", "css", "js", "b64"]);

/** Description d'une option, pour l'IA (schéma JSON). */
function optionSchema(o) {
  const d = { description: o.label };
  switch (o.type) {
    case "select":
      d.type = "string";
      d.enum = o.choices.map((c) => String(c[0]));
      d.description += ` (${o.choices.map(([v, l]) => `${v} = ${l}`).join(" ; ")})`;
      break;
    case "number":
    case "range":
      d.type = "number";
      if (o.min != null) d.minimum = o.min;
      if (o.max != null) d.maximum = o.max;
      break;
    case "checkbox":
      d.type = "boolean";
      break;
    case "file":
      d.type = "string";
      d.description += " (chemin absolu d'un fichier)";
      break;
    case "color":
      d.type = "string";
      d.description += " (couleur au format #RRGGBB)";
      break;
    default:
      d.type = "string";
  }
  if (o.default !== undefined && o.default !== "") d.default = o.default;
  return d;
}

/** Liste courte des outils (pour choisir). */
export async function listTools(category) {
  const list = await automatable();
  return list
    .filter((t) => !category || t.cat === category)
    .map((t) => ({ id: t.id, category: catById(t.cat)?.name || t.cat, name: t.name, description: t.desc, accepts: (IMPLS[t.id].accept || []).join(" ") || "aucun fichier" }));
}

export const CATEGORY_IDS = CATEGORIES.map((c) => c.id);

/** Détail d'un outil : fichiers acceptés et réglages possibles. */
export async function toolInfo(id) {
  const list = await automatable();
  const t = list.find((x) => x.id === id);
  if (!t) throw new Error(`Outil inconnu : ${id}. Utilise la liste des outils pour trouver le bon identifiant.`);
  const impl = IMPLS[id];
  const options = {};
  for (const o of impl.options || []) options[o.id] = optionSchema(o);
  return {
    id, name: t.name, description: t.desc, hint: impl.hint || undefined,
    files: impl.noFiles ? "aucun fichier" : `${impl.multiple ? "un ou plusieurs fichiers" : "un fichier (plusieurs fichiers = traités un par un)"} : ${(impl.accept || []).join(" ") || "tous les formats"}`,
    options: { type: "object", properties: options },
  };
}

/** Transforme les réglages donnés par l'IA en réglages valides (types vérifiés, valeurs connues). */
export function cleanOptions(impl, given = {}) {
  const opts = {};
  for (const o of impl.options || []) {
    let v = given && Object.prototype.hasOwnProperty.call(given, o.id) ? given[o.id] : o.default;
    switch (o.type) {
      case "select":
        if (!o.choices.some((c) => String(c[0]) === String(v))) {
          if (given && o.id in given) throw new Error(`Réglage « ${o.id} » : valeur « ${v} » inconnue. Valeurs possibles : ${o.choices.map((c) => c[0]).join(", ")}.`);
          v = o.default;
        }
        v = o.choices.find((c) => String(c[0]) === String(v))?.[0] ?? v;
        break;
      case "number":
      case "range": {
        let n = Number(v);
        if (!Number.isFinite(n)) n = Number(o.default) || 0;
        if (o.min != null) n = Math.max(o.min, n);
        if (o.max != null) n = Math.min(o.max, n);
        v = n;
        break;
      }
      case "checkbox":
        v = v === true || v === "true" || v === 1;
        break;
      case "color":
        v = /^#[0-9a-f]{6}$/i.test(String(v)) ? String(v) : o.default;
        break;
      default:
        v = v == null ? "" : String(v).slice(0, 20000);
    }
    opts[o.id] = v;
  }
  return opts;
}

const isAbs = (p) => typeof p === "string" && (/^[a-zA-Z]:[\\/]/.test(p) || p.startsWith("\\\\") || p.startsWith("/"));

/** Vérifie les fichiers donnés par l'IA : chemins complets, fichiers existants, bon format. */
async function checkFiles(impl, files) {
  if (!Array.isArray(files)) files = files ? [files] : [];
  if (files.length > 500) throw new Error("Trop de fichiers d'un coup (500 au maximum).");
  const items = [];
  for (const p of files) {
    if (!isAbs(p)) throw new Error(`« ${p} » : donne le chemin complet du fichier (par exemple C:\\Users\\...\\fichier.pdf).`);
    if (isApp && !(await invoke("path_exists", { path: p }))) throw new Error(`Fichier introuvable : ${p}`);
    if (impl.accept?.length && !impl.accept.includes(`.${extOf(p)}`)) throw new Error(`« ${baseName(p)} » : format non accepté par cet outil (${impl.accept.join(" ")}).`);
    items.push({ name: baseName(p), path: p });
  }
  const min = impl.noFiles ? 0 : impl.minFiles ?? 1;
  if (items.length < min) throw new Error(min > 1 ? `Cet outil demande au moins ${min} fichiers.` : "Donne au moins un fichier.");
  return items;
}

let chain = Promise.resolve();

/**
 * Lance un outil. Renvoie la liste des fichiers créés (et le texte des petits fichiers texte).
 * Les lancements passent l'un après l'autre (le dossier d'enregistrement est commun).
 */
export function runTool(id, { files = [], options = {}, outputFolder = "" } = {}, onProgress = () => {}) {
  const job = chain.then(() => runNow(id, files, options, outputFolder, onProgress));
  chain = job.catch(() => {});
  return job;
}

async function runNow(id, files, options, outputFolder, onProgress) {
  const list = await automatable();
  if (!list.some((t) => t.id === id)) throw new Error(`Outil inconnu : ${id}. Utilise la liste des outils pour trouver le bon identifiant.`);
  const impl = IMPLS[id];
  if (impl.requires?.length && isApp) {
    const st = await invoke("tools_status").catch(() => ({}));
    const packs = await invoke("ai_packs_status").catch(() => ({}));
    const ok = { video: st.ffmpeg, pdf: st.qpdf, "ai-image": packs.image, "ai-subtitles": packs.subtitles };
    const missing = impl.requires.filter((r) => !ok[r]);
    if (missing.length) throw new Error("Un composant de DocIt manque pour cet outil. Ouvre DocIt, puis cet outil, pour l'installer en un clic.");
  }
  if ((impl.ffmpeg || toolById(id)?.ffmpeg) && isApp) {
    const st = await invoke("tools_status").catch(() => ({}));
    if (!st.ffmpeg) throw new Error("Les outils vidéo de DocIt ne sont pas installés. Ouvre DocIt, puis cet outil, pour les installer en un clic.");
  }
  const items = await checkFiles(impl, files);
  const opts = cleanOptions(impl, options);
  // Réglage de type « fichier » (par exemple une musique) : chemin complet obligatoire.
  for (const o of impl.options || []) {
    if (o.type === "file" && opts[o.id]) {
      if (!isAbs(opts[o.id]) || (isApp && !(await invoke("path_exists", { path: opts[o.id] })))) throw new Error(`Réglage « ${o.id} » : fichier introuvable.`);
    }
  }
  let dir = outputFolder ? String(outputFolder) : "";
  if (dir && !isAbs(dir)) throw new Error("output_folder : donne le chemin complet du dossier.");
  // jamais de fenêtre « Où enregistrer ? » quand c'est une IA qui demande
  if (!dir && settings.get("askEachTime")) dir = await outputDir();
  if (dir && isApp) await invoke("ensure_dir", { path: dir });
  setDestOverride(dir || null);
  try {
    const batch = !impl.multiple && !impl.noFiles;
    const groups = batch ? items.map((f) => [f]) : [items];
    const outputs = [];
    const texts = [];
    for (const [i, g] of groups.entries()) {
      const res = await impl.run({
        files: g, opts: { ...opts },
        progress: (p, m) => onProgress(((i + (p ?? 0) / 100) / groups.length) * 100, m || ""),
        setJob: () => {},
      });
      if (typeof res === "string") { texts.push({ text: res.slice(0, 20000) }); continue; }
      outputs.push(...(Array.isArray(res) ? res : res ? [res] : []).filter((o) => o && (o.bytes || o.path)));
    }
    const saved = await saveAll(outputs);
    const result = [];
    for (const s of saved) {
      const r = { name: s.name, path: s.path };
      const size = s.bytes?.length ?? s.bytes?.byteLength;
      if (size != null) r.size = size;
      if (s.bytes && TEXT_EXTS.has(extOf(s.name)) && size < 60000) r.text = new TextDecoder().decode(s.bytes).slice(0, 20000);
      result.push(r);
    }
    return [...result, ...texts];
  } finally {
    setDestOverride(null);
  }
}

/** Les trois actions vues par l'IA (format commun : nom, description, schéma des paramètres). */
export const AI_ACTIONS = [
  {
    name: "docit_list_tools",
    description: "Liste les outils de fichiers de DocIt (PDF, images, vidéo, audio, conversions, réparation…) avec leur identifiant et les formats acceptés.",
    schema: { type: "object", properties: { category: { type: "string", enum: CATEGORY_IDS, description: "Facultatif : seulement une rubrique." } } },
  },
  {
    name: "docit_tool_info",
    description: "Détail d'un outil DocIt : fichiers acceptés et tous ses réglages possibles. À appeler avant de lancer un outil avec des réglages.",
    schema: { type: "object", properties: { tool: { type: "string", description: "Identifiant de l'outil (ex. pdf-merge)." } }, required: ["tool"] },
  },
  {
    name: "docit_run_tool",
    description: "Lance un outil DocIt sur des fichiers de l'ordinateur. Les fichiers d'origine ne sont jamais modifiés : renvoie les chemins des nouveaux fichiers créés (et le texte des petits fichiers texte). Les résultats peuvent servir d'entrée à un autre outil.",
    schema: {
      type: "object",
      properties: {
        tool: { type: "string", description: "Identifiant de l'outil (ex. pdf-compress)." },
        files: { type: "array", items: { type: "string" }, description: "Chemins complets des fichiers à traiter." },
        options: { type: "object", description: "Réglages de l'outil (voir docit_tool_info). Les réglages absents gardent leur valeur par défaut." },
        output_folder: { type: "string", description: "Facultatif : dossier où enregistrer les résultats (chemin complet)." },
      },
      required: ["tool"],
    },
  },
];

/** Exécute une action demandée par l'IA. */
export async function callAction(name, args = {}, onProgress) {
  args = args && typeof args === "object" ? args : {};
  if (name === "docit_list_tools") return listTools(args.category);
  if (name === "docit_tool_info") return toolInfo(String(args.tool || ""));
  if (name === "docit_run_tool") return { created: await runTool(String(args.tool || ""), { files: args.files || [], options: args.options || {}, outputFolder: args.output_folder || "" }, onProgress) };
  throw new Error(`Action inconnue : ${name}`);
}
