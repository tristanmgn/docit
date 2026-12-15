// Applique, pendant les tests, la même politique de sécurité (CSP) que l'application :
// elle est lue dans src-tauri/tauri.conf.json. Les scripts en ligne de la page reçoivent leur
// empreinte (comme le fait Tauri à la construction). Toute violation est notée.
import fs from "node:fs";
import crypto from "node:crypto";

export const CSP = JSON.parse(fs.readFileSync(new URL("../src-tauri/tauri.conf.json", import.meta.url), "utf8")).app.security.csp;

export function cspHeader(html, origin) {
  const hashes = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)]
    .map((m) => `'sha256-${crypto.createHash("sha256").update(m[1]).digest("base64")}'`);
  const d = { ...CSP };
  d["script-src"] = `${d["script-src"]} ${hashes.join(" ")}`;
  // serveur de test : rechargement à chaud de Vite
  d["connect-src"] = `${d["connect-src"]} ws://${origin.replace(/^https?:\/\//, "")}`;
  return Object.entries(d).map(([k, v]) => `${k} ${v}`).join("; ");
}

/** Sert les pages HTML avec la CSP et renvoie la liste (vivante) des violations. */
export async function withCsp(page, base) {
  const violations = [];
  await page.exposeFunction("__cspViolation", (v) => violations.push(v));
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (e) => {
      window.__cspViolation(`${e.violatedDirective} : ${e.blockedURI || "(en ligne)"} ${e.sourceFile ? `(${e.sourceFile.split("/").pop()}:${e.lineNumber})` : ""}`);
    });
  });
  await page.route((url) => url.pathname === "/" || url.pathname.endsWith(".html"), async (route) => {
    const res = await route.fetch();
    const html = await res.text();
    await route.fulfill({ response: res, body: html, headers: { ...res.headers(), "content-security-policy": cspHeader(html, new URL(base).origin) } });
  });
  return violations;
}
