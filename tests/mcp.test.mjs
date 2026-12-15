// Test du serveur MCP de DocIt (lancé par GitHub avant chaque construction, sous Linux).
// Jamais inclus dans l'installateur ni dans la version portable.
//
// Usage : node tests/mcp.test.mjs chemin/vers/docit
// Vérifie : réponse au protocole, sortie propre (rien d'autre que du JSON), outils cachés tant que
// l'utilisateur n'a pas autorisé l'accès dans les Paramètres, et arrêt de DocIt quand l'IA se déconnecte.
import { spawn } from "node:child_process";
import readline from "node:readline";

const exe = process.argv[2];
if (!exe) { console.error("Usage : node tests/mcp.test.mjs chemin/vers/docit"); process.exit(2); }
const child = spawn(exe, ["--mcp"], { stdio: ["pipe", "pipe", "inherit"] });
const lines = readline.createInterface({ input: child.stdout });
const waiting = new Map();
const junk = [];
lines.on("line", (l) => {
  if (!l.trim()) return;
  let m; try { m = JSON.parse(l); } catch { junk.push(l); return; }
  if (m.id != null && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); }
});
const call = (id, method, params) => new Promise((res, rej) => {
  waiting.set(id, res);
  child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  setTimeout(() => rej(new Error(`pas de réponse à ${method}`)), 60000);
});
const results = [];
const check = (name, ok, detail = "") => results.push({ name, ok: !!ok, detail });
try {
  const init = await call(1, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
  check("initialize", init.result?.serverInfo?.name === "docit" && init.result?.protocolVersion === "2025-06-18", JSON.stringify(init).slice(0, 300));
  child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
  const ping = await call(2, "ping", {});
  check("ping", ping.result && !ping.error);
  const list = await call(3, "tools/list", {});
  check("outils cachés tant que l'accès n'est pas autorisé", Array.isArray(list.result?.tools) && list.result.tools.length === 0, JSON.stringify(list).slice(0, 300));
  const run = await call(4, "tools/call", { name: "docit_run_tool", arguments: { tool: "pdf-merge", files: ["/etc/passwd"] } });
  check("lancement refusé tant que l'accès n'est pas autorisé", run.result?.isError === true, JSON.stringify(run).slice(0, 300));
  const bad = await call(5, "methode/inconnue", {});
  check("méthode inconnue refusée", bad.error?.code === -32601, JSON.stringify(bad).slice(0, 200));
} catch (e) {
  check("dialogue MCP", false, e.message);
}
check("sortie propre (uniquement du JSON)", junk.length === 0, junk.slice(0, 3).join(" | "));
child.stdin.end();
const code = await Promise.race([new Promise((r) => child.on("exit", (c) => r(c))), new Promise((r) => setTimeout(() => r("toujours lancé"), 20000))]);
check("DocIt se ferme quand l'IA se déconnecte", code === 0, String(code));
if (code !== 0) child.kill("SIGKILL");
let n = 0;
for (const r of results) { if (!r.ok) n++; console.log(`${r.ok ? "·" : "✗"} ${r.name}${r.ok ? "" : `  →  ${r.detail}`}`); }
console.log(`\n${results.length - n} vérifications MCP réussies, ${n} en échec.`);
process.exit(n ? 1 : 0);
