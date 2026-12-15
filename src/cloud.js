// Comptes connectés : Google Drive, OneDrive, Dropbox, Box, Notion, Gmail, Outlook, Teams…
// et les dossiers synchronisés (iCloud Drive, Proton Drive, kDrive, pCloud, MEGA, Obsidian).
// Permet de choisir des fichiers dans un compte et d'y envoyer les résultats.

import { settings } from "./settings.js";
import { isApp, invoke, joinPath, pickFiles, pickFolder, itemFromPath, writeFileAt } from "./platform.js";
import { el, esc, modal, toast, fmtSize } from "./ui.js";
import { icon } from "./icons.js";

// ---------------------------------------------------------------------
// Les services
// ---------------------------------------------------------------------

const G_AUTH = { authUrl: "https://accounts.google.com/o/oauth2/v2/auth", tokenUrl: "https://oauth2.googleapis.com/token", extra: { access_type: "offline", prompt: "consent" } };
const MS_AUTH = { authUrl: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize", tokenUrl: "https://login.microsoftonline.com/common/oauth2/v2.0/token", extra: { prompt: "select_account" } };

/**
 * kind : "oauth" (connexion en ligne), "folder" (dossier synchronisé sur le PC), "soon" (pas encore possible).
 * app : identifiant de l'application DocIt chez le service (google, microsoft…).
 */
export const SERVICES = [
  { id: "gdrive_local", name: "Google Drive", sub: "Avec l'application Google Drive pour ordinateur", icon: "HardDrive", color: "#1A73E8", kind: "folder", get: "https://www.google.com/drive/download/" },
  { id: "onedrive_local", name: "OneDrive", sub: "Avec l'application OneDrive de Windows", icon: "Cloud", color: "#0F6CBD", kind: "folder", get: "https://www.microsoft.com/microsoft-365/onedrive/download" },
  { id: "dropbox_local", name: "Dropbox", sub: "Avec l'application Dropbox pour ordinateur", icon: "Box", color: "#0061FE", kind: "folder", get: "https://www.dropbox.com/install" },
  { id: "google", name: "Google Drive en ligne", sub: "Drive, Google Docs, Sheets et Slides", icon: "HardDrive", color: "#1A73E8", kind: "oauth", app: "google", secret: true,
    oauth: { ...G_AUTH, scopes: "openid email https://www.googleapis.com/auth/drive" } },
  { id: "gmail", name: "Gmail", sub: "Pièces jointes de tes e-mails", icon: "Mail", color: "#D93025", kind: "oauth", app: "google", secret: true,
    oauth: { ...G_AUTH, scopes: "openid email https://www.googleapis.com/auth/gmail.readonly" } },
  { id: "microsoft", name: "OneDrive en ligne", sub: "OneDrive, Outlook et fichiers partagés (Teams, SharePoint)", icon: "Cloud", color: "#0F6CBD", kind: "oauth", app: "microsoft",
    oauth: { ...MS_AUTH, scopes: "offline_access openid email User.Read Files.ReadWrite.All Mail.Read" } },
  { id: "dropbox", name: "Dropbox en ligne", sub: "Tes fichiers Dropbox", icon: "Box", color: "#0061FE", kind: "oauth", app: "dropbox",
    oauth: { authUrl: "https://www.dropbox.com/oauth2/authorize", tokenUrl: "https://api.dropboxapi.com/oauth2/token", scopes: "", extra: { token_access_type: "offline" } } },
  { id: "box", name: "Box", sub: "Tes fichiers Box", icon: "Package", color: "#0061D5", kind: "oauth", app: "box", secret: true,
    oauth: { authUrl: "https://account.box.com/api/oauth2/authorize", tokenUrl: "https://api.box.com/oauth2/token", scopes: "" } },
  { id: "notion", name: "Notion", sub: "Pages Notion (en texte)", icon: "NotebookText", color: "#191919", kind: "oauth", app: "notion", secret: true,
    oauth: { authUrl: "https://api.notion.com/v1/oauth/authorize", tokenUrl: "https://api.notion.com/v1/oauth/token", scopes: "", extra: { owner: "user" }, basicAuth: true, jsonBody: true } },
  { id: "icloud", name: "iCloud Drive", sub: "Avec l'application iCloud pour Windows", icon: "Cloud", color: "#3693F3", kind: "folder", get: "https://apps.microsoft.com/detail/9pktq5699m62" },
  { id: "proton", name: "Proton Drive", sub: "Avec l'application Proton Drive", icon: "ShieldCheck", color: "#6D4AFF", kind: "folder", get: "https://proton.me/drive/download" },
  { id: "kdrive", name: "kDrive (Infomaniak)", sub: "Avec l'application kDrive", icon: "Cloud", color: "#0098FF", kind: "folder", get: "https://www.infomaniak.com/fr/apps/telecharger-kdrive" },
  { id: "pcloud", name: "pCloud", sub: "Avec l'application pCloud Drive", icon: "Cloud", color: "#17BED0", kind: "folder", get: "https://www.pcloud.com/fr/download-free-online-cloud-file-storage.html" },
  { id: "mega", name: "MEGA", sub: "Avec l'application MEGA", icon: "Cloud", color: "#D90007", kind: "folder", get: "https://mega.io/fr/desktop" },
  { id: "obsidian", name: "Obsidian", sub: "Tes notes (coffres Obsidian)", icon: "Gem", color: "#7C3AED", kind: "folder", get: "https://obsidian.md/download" },
  { id: "photos", name: "Google Photos", sub: "Arrive bientôt (Google demande une validation spéciale)", icon: "Image", color: "#34A853", kind: "soon" },
  { id: "slack", name: "Slack", sub: "Arrive bientôt", icon: "MessageSquare", color: "#4A154B", kind: "soon" },
  { id: "evernote", name: "Evernote", sub: "Evernote ne donne plus d'accès aux nouvelles applications", icon: "NotebookText", color: "#00A82D", kind: "soon" },
  { id: "wetransfer", name: "WeTransfer", sub: "Arrive bientôt", icon: "Send", color: "#409FFF", kind: "soon" },
];
export const serviceById = (id) => SERVICES.find((s) => s.id === id);

// ---------------------------------------------------------------------
// Identifiants des applications et connexion
// ---------------------------------------------------------------------

let builtin = null;
async function ids() {
  if (!builtin) builtin = isApp ? await invoke("cloud_builtin_ids").catch(() => ({})) : {};
  return { ...builtin, ...(settings.get("cloudIds") || {}) };
}
/** Le service est-il utilisable (DocIt a son identifiant chez ce service) ? */
export async function configured(s) {
  if (s.kind !== "oauth") return s.kind === "folder";
  const i = await ids();
  return !!i[s.app] && (!s.secret || !!i[`${s.app}_secret`]);
}
async function cfgOf(s) {
  const i = await ids();
  return { id: s.id, authUrl: s.oauth.authUrl, tokenUrl: s.oauth.tokenUrl, clientId: i[s.app] || "", clientSecret: i[`${s.app}_secret`] || null,
    scopes: s.oauth.scopes, extra: s.oauth.extra || {}, basicAuth: !!s.oauth.basicAuth, jsonBody: !!s.oauth.jsonBody };
}

export async function connect(s) {
  const tok = await invoke("cloud_connect", { cfg: await cfgOf(s) });
  const info = settings.get("cloudAccounts") || {};
  let who = "";
  try { who = await ADAPTERS[s.id]?.whoami?.(s, tok); } catch {}
  settings.set("cloudAccounts", { ...info, [s.id]: { who: who || "", at: Date.now() } });
  return who;
}
export async function disconnect(s) {
  await invoke("cloud_disconnect", { id: s.id });
  const info = { ...(settings.get("cloudAccounts") || {}) };
  delete info[s.id];
  settings.set("cloudAccounts", info);
}
export const isConnected = (s) => !!(settings.get("cloudAccounts") || {})[s.id];
export const connectedServices = () => SERVICES.filter((s) => s.kind === "oauth" && isConnected(s));

/** Appel à l'API d'un service. Renvoie le JSON (ou le texte). */
async function api(s, method, url, { json, body, headers = {}, uploadPath, saveTo } = {}) {
  if (json !== undefined) { body = JSON.stringify(json); headers = { "Content-Type": "application/json", ...headers }; }
  const r = await invoke("cloud_fetch", { cfg: await cfgOf(s), req: { method, url, headers, body: body ?? null, uploadPath: uploadPath || null, saveTo: saveTo || null } });
  if (r.status === 401) throw new Error(`${s.name} : la connexion a expiré. Reconnecte le compte dans Paramètres > Comptes connectés.`);
  if (r.status >= 400) {
    let msg = r.body;
    try { const j = JSON.parse(r.body); msg = j.error?.message || j.error_summary || j.message || j.error_description || (typeof j.error === "string" ? j.error : r.body); } catch {}
    throw new Error(`${s.name} : ${String(msg).slice(0, 300)}`);
  }
  if (saveTo) return saveTo;
  try { return JSON.parse(r.body); } catch { return r.body; }
}

const b64urlToBytes = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const safe = (n) => n.replace(/[\\/:*?"<>|]/g, "-").slice(0, 150);

// ---------------------------------------------------------------------
// Adaptateurs : parcourir, télécharger, envoyer
// item : { id, name, folder, size, modified, mime, ... }
// ---------------------------------------------------------------------

const GOOGLE_EXPORT = {
  "application/vnd.google-apps.document": ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", "docx"],
  "application/vnd.google-apps.spreadsheet": ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "xlsx"],
  "application/vnd.google-apps.presentation": ["application/vnd.openxmlformats-officedocument.presentationml.presentation", "pptx"],
  "application/vnd.google-apps.drawing": ["application/pdf", "pdf"],
};

const ADAPTERS = {
  google: {
    whoami: async (s) => (await api(s, "GET", "https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)")).user?.emailAddress,
    roots: () => [{ id: "root", name: "Mon Drive", folder: true }, { id: "shared", name: "Partagés avec moi", folder: true }],
    async list(s, folder) {
      const q = folder.id === "shared" ? "sharedWithMe and trashed = false" : `'${folder.id}' in parents and trashed = false`;
      const out = [];
      let page = "";
      do {
        const r = await api(s, "GET", `https://www.googleapis.com/drive/v3/files?pageSize=200&orderBy=folder,name&fields=nextPageToken,files(id,name,mimeType,size,modifiedTime)&q=${encodeURIComponent(q)}${page ? `&pageToken=${page}` : ""}`);
        out.push(...r.files.map((f) => ({ id: f.id, name: f.name, folder: f.mimeType === "application/vnd.google-apps.folder", size: +f.size || 0, modified: f.modifiedTime, mime: f.mimeType })));
        page = r.nextPageToken;
      } while (page && out.length < 2000);
      return out;
    },
    async download(s, it, dir) {
      const exp = GOOGLE_EXPORT[it.mime];
      if (exp) return api(s, "GET", `https://www.googleapis.com/drive/v3/files/${it.id}/export?mimeType=${encodeURIComponent(exp[0])}`, { saveTo: joinPath(dir, `${safe(it.name)}.${exp[1]}`) });
      if (it.mime?.startsWith("application/vnd.google-apps")) throw new Error(`« ${it.name} » ne peut pas être téléchargé.`);
      return api(s, "GET", `https://www.googleapis.com/drive/v3/files/${it.id}?alt=media`, { saveTo: joinPath(dir, safe(it.name)) });
    },
    async upload(s, folder, name, path) {
      const f = await api(s, "POST", "https://www.googleapis.com/upload/drive/v3/files?uploadType=media", { uploadPath: path, headers: { "Content-Type": "application/octet-stream" } });
      const move = folder.id === "root" ? "" : `?addParents=${folder.id}&removeParents=root`;
      await api(s, "PATCH", `https://www.googleapis.com/drive/v3/files/${f.id}${move}`, { json: { name } });
    },
    canUpload: (folder) => folder.id !== "shared",
  },

  gmail: {
    whoami: async (s) => (await api(s, "GET", "https://gmail.googleapis.com/gmail/v1/users/me/profile")).emailAddress,
    roots: () => [{ id: "inbox", name: "E-mails avec pièces jointes", folder: true }],
    async list(s, folder) {
      if (folder.id === "inbox") {
        const r = await api(s, "GET", "https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=40&q=has%3Aattachment");
        const msgs = await Promise.all((r.messages || []).map((m) => api(s, "GET", `https://gmail.googleapis.com/gmail/v1/users/me/messages/${m.id}?format=metadata&metadataHeaders=Subject&metadataHeaders=From`)));
        return msgs.map((m) => {
          const h = (n) => m.payload?.headers?.find((x) => x.name === n)?.value || "";
          return { id: m.id, name: h("Subject") || "(sans objet)", sub: h("From"), folder: true, modified: new Date(+m.internalDate).toISOString() };
        });
      }
      const m = await api(s, "GET", `https://gmail.googleapis.com/gmail/v1/users/me/messages/${folder.id}?format=full`);
      const parts = [];
      const walk = (p) => { if (p.filename && p.body?.attachmentId) parts.push(p); (p.parts || []).forEach(walk); };
      walk(m.payload || {});
      return parts.map((p) => ({ id: p.body.attachmentId, msg: folder.id, name: p.filename, size: p.body.size, mime: p.mimeType }));
    },
    async download(s, it, dir) {
      const r = await api(s, "GET", `https://gmail.googleapis.com/gmail/v1/users/me/messages/${it.msg}/attachments/${it.id}`);
      return writeFileAt(joinPath(dir, safe(it.name)), b64urlToBytes(r.data));
    },
  },

  microsoft: {
    whoami: async (s) => { const r = await api(s, "GET", "https://graph.microsoft.com/v1.0/me?$select=mail,userPrincipalName"); return r.mail || r.userPrincipalName; },
    roots: () => [
      { id: "me", name: "Mon OneDrive", folder: true, drive: "/me/drive", item: "root" },
      { id: "shared", name: "Partagés avec moi", folder: true },
      { id: "mail", name: "Outlook : pièces jointes", folder: true },
    ],
    async list(s, folder) {
      const G = "https://graph.microsoft.com/v1.0";
      if (folder.id === "teams") {
        const r = await api(s, "GET", `${G}/me/joinedTeams?$select=id,displayName`);
        return r.value.map((t) => ({ id: `team-${t.id}`, name: t.displayName, folder: true, drive: `/groups/${t.id}/drive`, item: "root" }));
      }
      if (folder.id === "mail") {
        const r = await api(s, "GET", `${G}/me/messages?$top=40&$filter=hasAttachments eq true&$select=id,subject,from,receivedDateTime&$orderby=receivedDateTime desc`);
        return r.value.map((m) => ({ id: `mail-${m.id}`, mailId: m.id, name: m.subject || "(sans objet)", sub: m.from?.emailAddress?.address, folder: true, modified: m.receivedDateTime }));
      }
      if (folder.mailId) {
        const r = await api(s, "GET", `${G}/me/messages/${folder.mailId}/attachments?$select=id,name,size,contentType`);
        return r.value.filter((a) => a["@odata.type"] === "#microsoft.graph.fileAttachment").map((a) => ({ id: a.id, mailId: folder.mailId, attachment: true, name: a.name, size: a.size, mime: a.contentType }));
      }
      const url = folder.id === "shared" ? `${G}/me/drive/sharedWithMe` : `${G}${folder.drive}/items/${folder.item}/children?$top=500&$select=id,name,size,folder,file,lastModifiedDateTime,parentReference,remoteItem`;
      const out = [];
      let next = url;
      while (next && out.length < 2000) {
        const r = await api(s, "GET", next);
        out.push(...r.value.map((f) => {
          const ref = f.remoteItem || f;
          const driveId = ref.parentReference?.driveId;
          return { id: ref.id, name: f.name, folder: !!(ref.folder || f.folder), size: ref.size || 0, modified: f.lastModifiedDateTime,
            drive: driveId ? `/drives/${driveId}` : folder.drive, item: ref.id };
        }));
        next = r["@odata.nextLink"];
      }
      return out.sort((a, b) => (b.folder - a.folder) || a.name.localeCompare(b.name));
    },
    async download(s, it, dir) {
      const G = "https://graph.microsoft.com/v1.0";
      if (it.attachment) return api(s, "GET", `${G}/me/messages/${it.mailId}/attachments/${it.id}/$value`, { saveTo: joinPath(dir, safe(it.name)) });
      return api(s, "GET", `${G}${it.drive}/items/${it.item}/content`, { saveTo: joinPath(dir, safe(it.name)) });
    },
    async upload(s, folder, name, path) {
      await api(s, "PUT", `https://graph.microsoft.com/v1.0${folder.drive}/items/${folder.item}:/${encodeURIComponent(name)}:/content?@microsoft.graph.conflictBehavior=rename`, { uploadPath: path, headers: { "Content-Type": "application/octet-stream" } });
    },
    canUpload: (folder) => !!folder.drive,
  },

  dropbox: {
    whoami: async (s) => (await api(s, "POST", "https://api.dropboxapi.com/2/users/get_current_account")).email,
    roots: () => [{ id: "", name: "Mon Dropbox", folder: true, path: "" }],
    async list(s, folder) {
      let r = await api(s, "POST", "https://api.dropboxapi.com/2/files/list_folder", { json: { path: folder.path || "", limit: 500 } });
      const out = [...r.entries];
      while (r.has_more && out.length < 2000) { r = await api(s, "POST", "https://api.dropboxapi.com/2/files/list_folder/continue", { json: { cursor: r.cursor } }); out.push(...r.entries); }
      return out.map((f) => ({ id: f.id, name: f.name, folder: f[".tag"] === "folder", size: f.size || 0, modified: f.server_modified, path: f.path_lower }))
        .sort((a, b) => (b.folder - a.folder) || a.name.localeCompare(b.name));
    },
    download: (s, it, dir) => api(s, "POST", "https://content.dropboxapi.com/2/files/download", { headers: { "Dropbox-API-Arg": JSON.stringify({ path: it.path }).replace(/[\u007f-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`) }, saveTo: joinPath(dir, safe(it.name)) }),
    async upload(s, folder, name, path) {
      const arg = JSON.stringify({ path: `${folder.path || ""}/${name}`, mode: "add", autorename: true }).replace(/[\u007f-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
      await api(s, "POST", "https://content.dropboxapi.com/2/files/upload", { uploadPath: path, headers: { "Content-Type": "application/octet-stream", "Dropbox-API-Arg": arg } });
    },
    canUpload: () => true,
  },

  box: {
    whoami: async (s) => (await api(s, "GET", "https://api.box.com/2.0/users/me")).login,
    roots: () => [{ id: "0", name: "Mon Box", folder: true }],
    async list(s, folder) {
      const r = await api(s, "GET", `https://api.box.com/2.0/folders/${folder.id}/items?limit=1000&fields=id,name,type,size,modified_at`);
      return r.entries.map((f) => ({ id: f.id, name: f.name, folder: f.type === "folder", size: f.size || 0, modified: f.modified_at }))
        .sort((a, b) => (b.folder - a.folder) || a.name.localeCompare(b.name));
    },
    download: (s, it, dir) => api(s, "GET", `https://api.box.com/2.0/files/${it.id}/content`, { saveTo: joinPath(dir, safe(it.name)) }),
  },

  notion: {
    whoami: async (s, tok) => tok?.workspace_name || "",
    roots: () => [{ id: "search", name: "Mes pages", folder: true }],
    async list(s) {
      const r = await api(s, "POST", "https://api.notion.com/v1/search", { json: { filter: { property: "object", value: "page" }, page_size: 100 }, headers: { "Notion-Version": "2022-06-28" } });
      return r.results.map((p) => {
        const t = Object.values(p.properties || {}).find((x) => x.type === "title")?.title?.map((x) => x.plain_text).join("") || "Sans titre";
        return { id: p.id, name: `${t}.md`, folder: false, modified: p.last_edited_time };
      });
    },
    async download(s, it, dir) {
      const lines = [];
      let cursor = "";
      do {
        const r = await api(s, "GET", `https://api.notion.com/v1/blocks/${it.id}/children?page_size=100${cursor ? `&start_cursor=${cursor}` : ""}`, { headers: { "Notion-Version": "2022-06-28" } });
        for (const b of r.results) {
          const rt = b[b.type]?.rich_text;
          const txt = rt ? rt.map((x) => x.plain_text).join("") : "";
          const pre = { heading_1: "# ", heading_2: "## ", heading_3: "### ", bulleted_list_item: "- ", numbered_list_item: "1. ", to_do: b.to_do?.checked ? "- [x] " : "- [ ] ", quote: "> " }[b.type] || "";
          if (b.type === "divider") lines.push("---");
          else if (b.type === "code") lines.push("```", txt, "```");
          else if (rt) lines.push(pre + txt);
        }
        cursor = r.has_more ? r.next_cursor : "";
      } while (cursor);
      return writeFileAt(joinPath(dir, safe(it.name)), new TextEncoder().encode(`# ${it.name.replace(/\.md$/, "")}\n\n${lines.join("\n\n")}\n`));
    },
  },
};

// ---------------------------------------------------------------------
// Dossiers synchronisés sur le PC
// ---------------------------------------------------------------------

/** Chemin du dossier d'un service « dossier » sur ce PC (ou ""). */
export async function folderOf(s) {
  const custom = (settings.get("cloudFolders") || {})[s.id];
  if (custom) return custom;
  if (!isApp) return "";
  if (s.id === "obsidian") return (await invoke("obsidian_vaults").catch(() => []))[0] || "";
  return (await invoke("synced_folders").catch(() => ({})))[s.id] || "";
}
export async function setFolder(s, path) {
  settings.set("cloudFolders", { ...(settings.get("cloudFolders") || {}), [s.id]: path });
}

// ---------------------------------------------------------------------
// Fenêtre « Choisir dans un compte » / « Envoyer vers un compte »
// ---------------------------------------------------------------------

/**
 * Ouvre l'explorateur des comptes. mode "pick" : renvoie les fichiers choisis (téléchargés).
 * mode "save" : envoie `files` (chemins) dans le dossier choisi.
 */
export function cloudBrowser({ mode = "pick", accept = [], multiple = true, files = [] } = {}) {
  return new Promise(async (done) => {
    let settled = false;
    const resolve = (v) => { if (!settled) { settled = true; done(v); } };
    const online = connectedServices();
    const folders = [];
    for (const s of SERVICES.filter((x) => x.kind === "folder")) { const p = await folderOf(s); if (p) folders.push({ s, p }); }
    if (!online.length && !folders.length) {
      toast("Aucun compte connecté. Connecte-en un dans Paramètres > Comptes connectés.", 5000);
      goToAccounts();
      return resolve(mode === "pick" ? [] : false);
    }
    const body = el(`<div class="cb">
      <div class="cb-side"></div>
      <div class="cb-main"><div class="cb-crumbs"></div><div class="cb-list"><p class="muted">Choisis un compte à gauche.</p></div></div></div>`);
    const side = body.querySelector(".cb-side");
    const list = body.querySelector(".cb-list");
    const crumbs = body.querySelector(".cb-crumbs");
    let svc = null, path = [], chosen = new Map(), loading = 0;

    const accepts = (n) => !accept.length || accept.some((a) => n.toLowerCase().endsWith(a));
    for (const s of online) {
      const b = el(`<button class="cb-acc" style="--c:${s.color}">${icon(s.icon, 16)}<span><b>${esc(s.name)}</b><small class="no-i18n">${esc((settings.get("cloudAccounts") || {})[s.id]?.who || "")}</small></span></button>`);
      b.onclick = () => { side.querySelectorAll(".cb-acc").forEach((x) => x.classList.toggle("on", x === b)); open(s); };
      side.append(b);
    }
    for (const { s, p } of folders) {
      const b = el(`<button class="cb-acc" style="--c:${s.color}">${icon(s.icon, 16)}<span><b>${esc(s.name)}</b><small>Dossier sur ce PC</small></span></button>`);
      b.onclick = async () => {
        close();
        if (mode === "pick") return resolve(await pickFiles({ accept, multiple, defaultPath: p }));
        const dir = await pickFolder({ title: `Envoyer vers ${s.name}`, defaultPath: p });
        if (!dir) return resolve(false);
        try {
          for (const f of files) await invoke("copy_file", { from: f.path, to: joinPath(dir, f.name) });
          toast(`Copié dans ${s.name}. L'application ${s.name} l'envoie en ligne.`, 4500, "Check");
          resolve(true);
        } catch (e) { toast(String(e.message || e), 8000); resolve(false); }
      };
      side.append(b);
    }

    async function open(s) { svc = s; path = []; chosen.clear(); const r = ADAPTERS[s.id].roots(); if (r.length === 1) into(r[0]); else draw(r); }
    async function into(folder) {
      path.push(folder);
      const n = ++loading;
      list.innerHTML = `<p class="muted">Chargement</p>`;
      drawCrumbs();
      try { const items = await ADAPTERS[svc.id].list(svc, folder); if (n === loading) draw(items); }
      catch (e) { if (n === loading) list.innerHTML = `<div class="error">${esc(e.message || e)}</div>`; }
    }
    function drawCrumbs() {
      crumbs.innerHTML = "";
      const home = el(`<button class="link">${esc(svc.name)}</button>`);
      home.onclick = () => open(svc);
      crumbs.append(home);
      path.forEach((f, i) => {
        crumbs.append(el(`<span class="muted">${icon("ChevronRight", 13)}</span>`));
        const b = el(`<button class="link no-i18n">${esc(f.name)}</button>`);
        b.onclick = () => { path = path.slice(0, i); into(f); };
        crumbs.append(b);
      });
    }
    function draw(items) {
      drawCrumbs();
      list.innerHTML = "";
      if (!items.length) list.append(el(`<p class="muted">Ce dossier est vide.</p>`));
      for (const it of items) {
        const ok = it.folder || (mode === "pick" && accepts(it.name));
        const row = el(`<div class="cb-row ${ok ? "" : "off"} ${it.folder ? "dir" : ""}">${it.folder ? icon("FolderOpen", 16) : icon("FileText", 16)}
          <span class="n no-i18n">${esc(it.name)}${it.sub ? `<small>${esc(it.sub)}</small>` : ""}</span>
          <span class="muted s">${it.folder ? "" : fmtSize(it.size || 0)}</span></div>`);
        if (it.folder) row.onclick = () => into(it);
        else if (ok && mode === "pick") {
          row.onclick = () => {
            if (!multiple) { chosen.clear(); list.querySelectorAll(".cb-row.on").forEach((x) => x.classList.remove("on")); }
            if (chosen.has(it.id)) chosen.delete(it.id); else chosen.set(it.id, it);
            row.classList.toggle("on", chosen.has(it.id));
            btnOk.textContent = chosen.size ? `Choisir (${chosen.size})` : "Choisir";
          };
        }
        list.append(row);
      }
    }

    let btnOk;
    const { close, node } = modal({
      title: mode === "pick" ? "Choisir dans un compte" : "Envoyer vers un compte",
      icon: "Cloud",
      wide: true,
      body,
      onClose: () => resolve(mode === "pick" ? [] : false),
      actions: [
        { label: "Annuler", onClick: () => resolve(mode === "pick" ? [] : false) },
        { label: mode === "pick" ? "Choisir" : "Envoyer ici", primary: true, onClick: async () => {
          if (!svc) { toast("Choisis d'abord un compte."); return false; }
          const folder = path.at(-1) || ADAPTERS[svc.id].roots()[0];
          if (mode === "save") {
            const ad = ADAPTERS[svc.id];
            if (!ad.upload || !ad.canUpload?.(folder)) { toast("Impossible d'envoyer des fichiers à cet endroit. Ouvre un dossier."); return false; }
            btnOk.disabled = true;
            try {
              for (const [i, f] of files.entries()) { btnOk.textContent = `Envoi ${i + 1}/${files.length}`; await ad.upload(svc, folder, f.name, f.path); }
              toast(`Envoyé vers ${svc.name}.`, 3500, "Check");
              resolve(true);
              return true;
            } catch (e) { toast(String(e.message || e), 8000); btnOk.disabled = false; btnOk.textContent = "Envoyer ici"; return false; }
          }
          if (!chosen.size) { toast("Choisis au moins un fichier."); return false; }
          btnOk.disabled = true;
          try {
            const dir = joinPath(await invoke("temp_dir"), `cloud-${Date.now()}`);
            const out = [];
            for (const [i, it] of [...chosen.values()].entries()) {
              btnOk.textContent = `Téléchargement ${i + 1}/${chosen.size}`;
              out.push(itemFromPath(await ADAPTERS[svc.id].download(svc, it, dir)));
            }
            resolve(out);
            return true;
          } catch (e) { toast(String(e.message || e), 8000); btnOk.disabled = false; btnOk.textContent = "Choisir"; return false; }
        } },
      ],
    });
    btnOk = node.querySelector(".modal-actions .btn.primary");
    const first = side.querySelector(".cb-acc");
    if (first && online.length) first.click();
  });
}

// ---------------------------------------------------------------------
// Section des paramètres
// ---------------------------------------------------------------------

export function renderCloudSettings(sec, row) {
  sec.id = "sec-cloud";
  sec.append(el(`<p class="muted" style="margin:0 0 12px;font-size:var(--fs-sm)">Choisis tes fichiers dans tes dossiers en ligne et envoies-y tes résultats. DocIt utilise le dossier que l'application du service crée sur ton PC.</p>`));
  const hidden = [];
  for (const s of SERVICES) {
    const ctl = el(`<div class="row" style="gap:8px;align-items:center"><span class="st muted" style="font-size:var(--fs-xs)"></span></div>`);
    const r = row(sec, s.name, s.sub, ctl);
    r?.classList?.add("cloud-row");
    // Les connexions en ligne pas encore prêtes restent cachées.
    if (s.kind === "soon" || s.kind === "oauth") {
      r.hidden = true;
      if (s.kind === "oauth") configured(s).then((ok) => { if (ok) r.hidden = false; else hidden.push(r); });
    }
    const draw = async () => {
      ctl.querySelectorAll("button").forEach((b) => b.remove());
      const st = ctl.querySelector(".st");
      if (!isApp) { st.textContent = "Application uniquement"; return; }
      if (s.kind === "soon") { st.textContent = "Bientôt"; return; }
      if (s.kind === "folder") {
        const p = await folderOf(s);
        st.innerHTML = p ? `<span class="no-i18n" title="${esc(p)}">${esc(p.length > 34 ? "" + p.slice(-34) : p)}</span>` : "Pas trouvé sur ce PC";
        const choose = el(`<button class="btn ghost small">${p ? "Changer" : "Choisir le dossier"}</button>`);
        choose.onclick = async () => { const d = await pickFolder({ title: s.name, defaultPath: p || undefined }); if (d) { await setFolder(s, d); draw(); } };
        ctl.append(choose);
        if (!p && s.get) { const g = el(`<button class="btn ghost small">Installer l'application</button>`); g.onclick = () => import("./platform.js").then((m) => m.openUrl(s.get)); ctl.append(g); }
        return;
      }
      if (!(await configured(s))) {
        st.textContent = "En préparation";
        const c = el(`<button class="btn ghost small" title="Réservé à la configuration de DocIt">Configurer</button>`);
        c.onclick = () => configureApp(s, draw);
        ctl.append(c);
        return;
      }
      if (isConnected(s)) {
        const who = (settings.get("cloudAccounts") || {})[s.id]?.who;
        st.innerHTML = `<span style="color:var(--success);display:inline-flex;gap:5px;align-items:center">${icon("Check", 14)}<span class="no-i18n">${esc(who || "Connecté")}</span></span>`;
        const d = el(`<button class="btn ghost small">Déconnecter</button>`);
        d.onclick = async () => { await disconnect(s).catch((e) => toast(String(e))); draw(); };
        ctl.append(d);
      } else {
        st.textContent = "";
        const c = el(`<button class="btn primary small">${icon("Plug", 14)}Connecter</button>`);
        c.onclick = async () => {
          c.disabled = true; c.textContent = "Connexion dans le navigateur";
          try { const who = await connect(s); toast(`${s.name} connecté${who ? ` (${who})` : ""}.`, 4000, "Check"); }
          catch (e) { toast(String(e.message || e), 8000); }
          draw();
        };
        ctl.append(c);
      }
    };
    draw();
  }
  // Les connexions en ligne pas finies restent masquées (elles apparaîtront quand DocIt aura ses accès).
  void hidden;
}

/** Saisie des identifiants d'application (une seule fois, par le créateur de DocIt). */
function configureApp(s, done) {
  const cur = settings.get("cloudIds") || {};
  const body = el(`<div>
    <p class="muted" style="font-size:var(--fs-sm);margin-top:0">Colle ici l'identifiant de l'application DocIt créée chez ${esc(s.name)} (voir le guide). Adresse de retour à déclarer : <code class="no-i18n">http://localhost:39400/callback</code></p>
    <label class="field"><span>Identifiant client (Client ID)</span><input type="text" class="cid" spellcheck="false"/></label>
    ${s.secret ? `<label class="field"><span>Secret client (Client secret)</span><input type="password" class="sec" spellcheck="false"/></label>` : ""}</div>`);
  body.querySelector(".cid").value = cur[s.app] || "";
  if (s.secret) body.querySelector(".sec").value = cur[`${s.app}_secret`] || "";
  modal({
    title: `Configurer ${s.name}`, icon: "KeyRound", body,
    actions: [{ label: "Annuler" }, { label: "Enregistrer", primary: true, onClick: () => {
      const next = { ...cur, [s.app]: body.querySelector(".cid").value.trim() };
      if (s.secret) next[`${s.app}_secret`] = body.querySelector(".sec").value.trim();
      settings.set("cloudIds", next);
      done();
      // les autres services qui utilisent la même application (ex. Google Drive + Gmail)
      setTimeout(() => location.hash === "#/settings" && window.dispatchEvent(new HashChangeEvent("hashchange")), 50);
    } }],
  });
}

// ---------------------------------------------------------------------
// Petits boutons réutilisés partout
// ---------------------------------------------------------------------

/** Bouton « Depuis un compte » à placer sous une zone de dépôt. */
export function cloudPickButton({ accept = [], multiple = true } = {}, onItems) {
  const b = el(`<button class="btn ghost small cloud-pick">${icon("Cloud", 14)}Depuis un compte (Drive, OneDrive, Dropbox)</button>`);
  if (!isApp) b.hidden = true;
  b.onclick = async (e) => { e.stopPropagation(); const items = await cloudBrowser({ mode: "pick", accept, multiple }); if (items?.length) onItems(items); };
  return b;
}

/** Bouton « Envoyer vers un compte » pour l'écran des résultats. */
export function cloudSendButton(saved) {
  if (!isApp) return null;
  const files = saved.filter((s) => s.path).map((s) => ({ name: s.name || s.path.split(/[\\/]/).pop(), path: s.path }));
  if (!files.length) return null;
  const b = el(`<button class="btn ghost">${icon("Cloud", 16)}Envoyer vers un compte</button>`);
  b.onclick = () => cloudBrowser({ mode: "save", files });
  return b;
}

/** Ouvre les paramètres sur la section des comptes. */
export function goToAccounts() {
  location.hash = "#/settings";
  setTimeout(() => document.querySelector("#sec-cloud")?.scrollIntoView({ block: "start", behavior: "smooth" }), 300);
}
