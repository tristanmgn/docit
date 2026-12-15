// Journal des erreurs récentes (gardé sur l'ordinateur), utilisé par « Signaler un problème ».
const KEY = "docit.errors";
const MAX = 60;

function push(kind, msg) {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) || "[]");
    // on retire le dossier personnel des chemins pour ne rien envoyer de privé
    const clean = String(msg).replace(/[A-Z]:\\Users\\[^\\]+/gi, "%USERPROFILE%").replace(/\/home\/[^/]+/g, "~").slice(0, 600);
    list.push({ t: new Date().toISOString(), kind, msg: clean, route: location.hash });
    localStorage.setItem(KEY, JSON.stringify(list.slice(-MAX)));
  } catch {}
}

export function startErrorLog() {
  window.addEventListener("error", (e) => push("error", `${e.message} (${(e.filename || "").split("/").pop()}:${e.lineno})`));
  window.addEventListener("unhandledrejection", (e) => push("promise", e.reason?.message || e.reason));
  const orig = console.error.bind(console);
  console.error = (...a) => { push("console", a.map((x) => (x?.message ? x.message : typeof x === "string" ? x : JSON.stringify(x))).join(" ")); orig(...a); };
}

export const errorLog = () => { try { return JSON.parse(localStorage.getItem(KEY) || "[]"); } catch { return []; } };
export const clearErrorLog = () => localStorage.removeItem(KEY);
