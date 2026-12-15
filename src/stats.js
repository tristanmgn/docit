// Petites statistiques : fichiers traités, place gagnée, outils les plus utilisés (gardées sur ce PC).
const KEY = "docit.stats";
const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || null; } catch { return null; } };
let data = read() || { since: Date.now(), runs: 0, files: 0, saved: 0, tools: {} };
const size = (f) => f?.size ?? f?.bytes?.length ?? f?.bytes?.byteLength ?? 0;

export function recordRun(tool, inputs = [], outputs = []) {
  data.runs++;
  data.files += Math.max(inputs.length, outputs.length ? 1 : 0);
  if (tool) data.tools[tool] = (data.tools[tool] || 0) + 1;
  // La place gagnée ne compte que si le résultat est plus léger que l'original (compression, nettoyage).
  const inSize = inputs.reduce((a, f) => a + size(f), 0), outSize = outputs.reduce((a, f) => a + size(f), 0);
  if (inSize && outSize && outSize < inSize && inputs.length === outputs.length) data.saved += inSize - outSize;
  localStorage.setItem(KEY, JSON.stringify(data));
}
export const stats = () => data;
export function resetStats() { data = { since: Date.now(), runs: 0, files: 0, saved: 0, tools: {} }; localStorage.setItem(KEY, JSON.stringify(data)); }
