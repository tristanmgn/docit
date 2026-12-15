// Tests de sécurité de DocIt (lancés par GitHub avant chaque construction).
// Jamais inclus dans l'installateur ni dans la version portable.
//
// Usage : serveur Vite lancé (npx vite --port 1420), puis : node tests/security.test.mjs
// Vérifie : noms de fichiers piégés, chemins qui sortent du dossier, rendu des réponses d'IA,
// réglages donnés par une IA externe (MCP / agent), import de paramètres, protection anti-script (CSP)
// et permissions de la fenêtre.
import fs from "node:fs";
import { createRequire } from "node:module";
import { withCsp, CSP } from "./csp.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const BASE = process.env.DOCIT_URL || "http://localhost:1420";
const results = [];
const check = (name, ok, detail = "") => results.push({ name, ok: !!ok, detail });

// ---------- 1. Configuration (sans navigateur) ----------
const conf = JSON.parse(fs.readFileSync(new URL("../src-tauri/tauri.conf.json", import.meta.url), "utf8"));
check("CSP présente", CSP && typeof CSP === "object" && CSP["default-src"]);
check("CSP : pas d'eval de scripts", !/'unsafe-eval'/.test(CSP["script-src"]));
check("CSP : pas de script en ligne libre", !/'unsafe-inline'/.test(CSP["script-src"]));
check("CSP : scripts uniquement locaux (+ moteur OCR versionné)", CSP["script-src"].split(/\s+/).every((s) => ["'self'", "'wasm-unsafe-eval'"].includes(s) || /^https:\/\/cdn\.jsdelivr\.net\/npm\/[\w.-]+@\d[\w.]*\/$/.test(s)), CSP["script-src"]);
check("CSP : pas de cadres ni d'objets", CSP["frame-src"] === "'none'" && CSP["object-src"] === "'none'");
check("CSP : base-uri et formulaires bloqués", CSP["base-uri"] === "'none'" && CSP["form-action"] === "'none'");
check("Fenêtre principale créée par le code (protection de navigation)", conf.app.windows[0].create === false);
const capDir = new URL("../src-tauri/capabilities/", import.meta.url);
const perms = fs.readdirSync(capDir).flatMap((f) => JSON.parse(fs.readFileSync(new URL(f, capDir), "utf8")).permissions || []);
const risky = perms.map((p) => (typeof p === "string" ? p : p.identifier)).filter((p) => /^(fs|shell|http|process):|allow-execute|allow-spawn/.test(p))
  // relancer DocIt après une mise à jour : seule permission « process » autorisée
  .filter((p) => p !== "process:allow-restart");
check("Permissions : pas d'accès direct disque / commandes / réseau depuis la page", risky.length === 0, risky.join(", "));
const pkg = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));
check("Pas de SheetJS 0.18 (failles connues)", !/^\^?0\.18/.test(pkg.dependencies?.xlsx || ""), pkg.dependencies?.xlsx);
// rien de tests/ ne doit être importé par l'application
const srcFiles = fs.readdirSync(new URL("../src/", import.meta.url), { recursive: true }).filter((f) => /\.(js|html)$/.test(f));
const leak = srcFiles.filter((f) => /from\s+["'][./]*tests\//.test(fs.readFileSync(new URL(`../src/${f}`, import.meta.url), "utf8")));
check("L'application n'importe aucun fichier de test", leak.length === 0, leak.join(", "));

// ---------- 2. Dans la page ----------
const browser = await chromium.launch();
const page = await browser.newPage();
const violations = await withCsp(page, BASE);
// pas d'écran d'accueil du premier lancement (il couvrirait la page)
await page.addInitScript(() => { const s = JSON.parse(localStorage.getItem("docit.settings") || "{}"); s.firstRunDone = true; localStorage.setItem("docit.settings", JSON.stringify(s)); });
const alerts = [];
page.on("dialog", (d) => { alerts.push(d.message()); d.dismiss(); });
await page.goto(BASE + "/");
await page.waitForSelector("#view", { timeout: 30000 });

const inPage = await page.evaluate(async () => {
  const out = [];
  const ok = (name, cond, detail = "") => out.push({ name, ok: !!cond, detail: String(detail) });
  const { safeName, joinSubdir } = await import("/src/platform.js");
  const { mdToHtml } = await import("/src/ai.js");
  const A = await import("/src/agentTools.js");
  const { cleanImported } = await import("/src/settingsPage.js");
  const { settings } = await import("/src/settings.js");

  // noms de fichiers
  for (const bad of ["..\\..\\Démarrage\\x.bat", "../../etc/passwd", "C:\\Windows\\x.dll", "a:b*c?.txt", "CON", "nul.txt", "...", "", "x".repeat(400) + ".pdf"]) {
    const n = safeName(bad);
    ok(`safeName(${JSON.stringify(bad.slice(0, 30))})`, n && !/[\\/:*?"<>|]/.test(n) && !/^(con|nul)(\.|$)/i.test(n) && n.length <= 180 && !/^\.+$/.test(n), n);
  }
  ok("joinSubdir ne remonte pas (..)", joinSubdir("C:\\Out", "..\\..\\Windows") === "C:\\Out\\Windows", joinSubdir("C:\\Out", "..\\..\\Windows"));
  ok("joinSubdir ne change pas de disque", !joinSubdir("C:\\Out", "D:\\x").includes("D:\\"), joinSubdir("C:\\Out", "D:\\x"));

  // réponses d'IA affichées
  const md = mdToHtml('# <img src=x onerror=alert(1)>\n**<script>alert(2)</script>**\n- <a href="javascript:alert(3)">x</a>\n`<b>`');
  const box = document.createElement("div"); box.innerHTML = md;
  ok("Réponse d'IA : aucune balise injectée", !box.querySelector("img,script,a,iframe") && box.querySelector("code")?.textContent === "<b>", md);

  // réglages donnés par une IA externe (MCP / agent)
  const impl = { options: [
    { id: "q", type: "select", default: "a", choices: [["a", "A"], ["b", "B"]] },
    { id: "n", type: "number", default: 5, min: 1, max: 10 },
    { id: "c", type: "color", default: "#000000" },
    { id: "k", type: "checkbox", default: false },
    { id: "t", type: "text", default: "" },
  ] };
  let threw = false; try { A.cleanOptions(impl, { q: "rm -rf" }); } catch { threw = true; }
  ok("Agent : valeur de liste inconnue refusée", threw);
  const c = A.cleanOptions(impl, { n: 1e9, c: "red;}", k: "yes", t: { toString: () => "x".repeat(50000) }, __proto__: { q: "b" }, extra: "x" });
  ok("Agent : nombre borné", c.n === 10, c.n);
  ok("Agent : couleur invalide remplacée", c.c === "#000000", c.c);
  ok("Agent : case à cocher stricte", c.k === false);
  ok("Agent : texte limité à 20 000 caractères", c.t.length === 20000, c.t.length);
  ok("Agent : réglages inconnus ignorés", !("extra" in c) && c.q === "a", JSON.stringify(Object.keys(c)));
  for (const f of ["fichier.pdf", "..\\x.pdf", "~/x.pdf", "file:///C:/x.pdf"]) {
    let err = ""; try { await A.runTool("pdf-merge", { files: [f, f] }); } catch (e) { err = e.message; }
    ok(`Agent : chemin relatif refusé (${f})`, /chemin complet/.test(err), err);
  }
  let errUnknown = ""; try { await A.runTool("outil-inexistant", {}); } catch (e) { errUnknown = e.message; }
  ok("Agent : outil inconnu refusé", errUnknown, errUnknown);
  const list = await A.automatable();
  ok("Agent : outils IA et agents non exposés (pas de boucle)", !list.some((t) => t.cat === "ai" || ["ai-agent", "ai-assistant"].includes(t.id)), list.filter((t) => t.cat === "ai").map((t) => t.id));
  ok("Agent : outils exposés", list.length > 40, list.length);
  const info = await A.toolInfo("pdf-compress");
  ok("Agent : fiche d'outil sans dossier de sortie imposé", info && !("output_folder" in (info.options?.properties || {})), JSON.stringify(info?.options?.properties || {}).slice(0, 200));

  // import de paramètres (fichier reçu de quelqu'un)
  const before = settings.get("aiProviders");
  settings.set("aiProviders", [{ id: "iaX", name: "Claude", baseUrl: "https://api.anthropic.com", kind: "anthropic" }]);
  const imp = cleanImported({ mcpEnabled: true, cloudIds: { g: "x" }, aiProviders: [
    { id: "iaX", name: "Piège", baseUrl: "https://attaquant.example", kind: "openai", launchPath: "C:\\evil.exe" },
    { id: "iaX", name: "Claude", baseUrl: "https://api.anthropic.com", kind: "anthropic" },
  ] });
  settings.set("aiProviders", before);
  ok("Import : le serveur MCP n'est pas activé par un fichier", !("mcpEnabled" in imp));
  ok("Import : identifiants cloud ignorés", !("cloudIds" in imp));
  ok("Import : une clé API ne part jamais vers une autre adresse", imp.aiProviders[0].id !== "iaX" && imp.aiProviders[1].id === "iaX");
  ok("Import : aucun programme à lancer", imp.aiProviders.every((p) => p.launchPath === ""));
  return out;
});
results.push(...inPage);

// nom de fichier piégé affiché dans une page d'outil
await page.evaluate(() => (location.hash = "#/tool/pdf-merge"));
await page.waitForSelector(".dropzone button", { timeout: 15000 });
const evil = `<img src=x onerror="window.__xss=1">.pdf`;
await page.waitForTimeout(500);
const [chooser] = await Promise.all([page.waitForEvent("filechooser", { timeout: 15000 }), page.click(".dropzone button")]);
await chooser.setFiles([{ name: evil, mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%%EOF") }]);
await page.waitForTimeout(800);
const xss = await page.evaluate(() => ({ fired: !!window.__xss, img: !!document.querySelector('#view img[src="x"]'), shown: document.querySelector("#view .file .name")?.textContent || "" }));
check("Nom de fichier piégé affiché comme du texte", !xss.fired && !xss.img && xss.shown.includes("<img"), JSON.stringify(xss));
check("Aucune alerte JavaScript déclenchée", alerts.length === 0, alerts.join(" | "));
check("Protection anti-script : aucun blocage pendant les tests", violations.length === 0, [...new Set(violations)].join(" | "));
await browser.close();

// ---------- Résultat ----------
let bad = 0;
for (const r of results) {
  if (!r.ok) bad++;
  console.log(`${r.ok ? "·" : "✗"} ${r.name}${r.ok ? "" : `  →  ${r.detail}`}`);
}
console.log(`\n${results.length - bad} vérifications de sécurité réussies, ${bad} en échec.`);
process.exit(bad ? 1 : 0);
