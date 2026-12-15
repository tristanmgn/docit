//! Serveur MCP de DocIt : permet à une IA externe (Claude Desktop, LM Studio, Cursor, VS Code…)
//! d'utiliser les outils de DocIt.
//!
//! Fonctionnement : l'IA lance « DocIt.exe --mcp » et lui parle par l'entrée et la sortie
//! standard (protocole JSON-RPC, une demande par ligne). Aucun port réseau n'est ouvert :
//! seul le programme qui a lancé DocIt peut lui parler.
//!
//! La partie lourde (la fenêtre web invisible qui fait le travail) n'est créée que pour une
//! tâche, puis fermée une minute après la dernière demande. DocIt quitte quand l'IA le ferme.

use serde_json::{json, Value};
use std::collections::VecDeque;
use std::io::{BufRead, Write};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

/// Délai avant de fermer la partie invisible après la dernière demande.
const IDLE_CLOSE_SECS: u64 = 60;
const LABEL: &str = "main";
/// Versions du protocole MCP comprises par DocIt (la plus récente en premier).
const VERSIONS: &[&str] = &["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

pub fn is_mcp_mode() -> bool {
    std::env::args().skip(1).any(|a| a == "--mcp")
}

#[derive(Default)]
pub struct McpState {
    inner: Mutex<Inner>,
    gen: AtomicU64,
}

#[derive(Default)]
struct Inner {
    /// La fenêtre invisible a fini de charger et écoute les demandes.
    ready: bool,
    /// Fenêtre en cours de création.
    creating: bool,
    /// Demandes en attente que la fenêtre soit prête.
    queue: VecDeque<Value>,
    /// Demandes envoyées à la fenêtre, sans réponse pour l'instant.
    inflight: usize,
    /// Traitements encore en cours dans la fenêtre (réponse « toujours en cours » déjà envoyée).
    jobs: usize,
}

/// Canal MCP d'origine (entrée et sortie standard reçues de l'application d'IA).
static CHANNEL_OUT: std::sync::OnceLock<Mutex<std::fs::File>> = std::sync::OnceLock::new();
static CHANNEL_IN: Mutex<Option<std::fs::File>> = Mutex::new(None);

/// À appeler tout au début en mode MCP : garde l'entrée et la sortie standard pour le protocole,
/// puis les remplace pour le reste du programme (sortie → erreurs, entrée → vide).
/// Ainsi, ni une bibliothèque qui écrit des messages (moteur web, pilotes graphiques)
/// ni un programme lancé (ffmpeg, IA locale) ne peut mélanger du texte au protocole ou lire ses demandes.
pub fn take_stdio() {
    if let Some((i, o)) = sys_take_stdio() {
        let _ = CHANNEL_OUT.set(Mutex::new(o));
        *CHANNEL_IN.lock().unwrap() = Some(i);
    }
}

#[cfg(unix)]
fn sys_take_stdio() -> Option<(std::fs::File, std::fs::File)> {
    use std::os::fd::FromRawFd;
    // SAFETY: simples copies de descripteurs ; les copies sont confiées à File, qui les fermera.
    unsafe {
        let out = libc::dup(1);
        let inp = libc::dup(0);
        if out < 0 || inp < 0 {
            return None;
        }
        libc::dup2(2, 1);
        let null = libc::open(c"/dev/null".as_ptr(), libc::O_RDONLY);
        if null >= 0 {
            libc::dup2(null, 0);
            libc::close(null);
        }
        Some((std::fs::File::from_raw_fd(inp), std::fs::File::from_raw_fd(out)))
    }
}

#[cfg(windows)]
fn sys_take_stdio() -> Option<(std::fs::File, std::fs::File)> {
    use std::os::windows::io::FromRawHandle;
    use windows_sys::Win32::Foundation::INVALID_HANDLE_VALUE;
    use windows_sys::Win32::System::Console::{
        GetStdHandle, SetStdHandle, STD_ERROR_HANDLE, STD_INPUT_HANDLE, STD_OUTPUT_HANDLE,
    };
    // SAFETY: on reprend les poignées d'origine (désormais retirées des poignées standard).
    unsafe {
        let out = GetStdHandle(STD_OUTPUT_HANDLE);
        let inp = GetStdHandle(STD_INPUT_HANDLE);
        if out.is_null() || out == INVALID_HANDLE_VALUE || inp.is_null() || inp == INVALID_HANDLE_VALUE {
            return None;
        }
        SetStdHandle(STD_OUTPUT_HANDLE, GetStdHandle(STD_ERROR_HANDLE));
        SetStdHandle(STD_INPUT_HANDLE, std::ptr::null_mut());
        Some((std::fs::File::from_raw_handle(inp as _), std::fs::File::from_raw_handle(out as _)))
    }
}

static OUT: Mutex<()> = Mutex::new(());

/// Écrit un message JSON-RPC sur le canal MCP (une ligne).
fn send(v: &Value) {
    let _lock = OUT.lock().unwrap();
    if let Some(ch) = CHANNEL_OUT.get() {
        let mut f = ch.lock().unwrap();
        let _ = writeln!(f, "{v}");
        let _ = f.flush();
    } else {
        let mut out = std::io::stdout().lock();
        let _ = writeln!(out, "{v}");
        let _ = out.flush();
    }
}

fn reply(id: &Value, result: Value) {
    send(&json!({ "jsonrpc": "2.0", "id": id, "result": result }));
}

fn reply_err(id: &Value, code: i64, message: &str) {
    send(&json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } }));
}

/// Réponse immédiate aux demandes simples (sans la fenêtre). Renvoie true si c'est réglé.
pub(crate) fn handle_simple(msg: &Value, version: &str) -> Option<Value> {
    let method = msg["method"].as_str().unwrap_or("");
    match method {
        "initialize" => {
            let asked = msg["params"]["protocolVersion"].as_str().unwrap_or("");
            let v = if VERSIONS.contains(&asked) { asked } else { VERSIONS[0] };
            Some(json!({
                "protocolVersion": v,
                "capabilities": { "tools": { "listChanged": false } },
                "serverInfo": { "name": "docit", "title": "DocIt", "version": version },
                "instructions": "DocIt is a desktop toolbox for files (PDF, images, video, audio, conversions). \
Each tool takes absolute paths of files on this computer and writes its results as new files \
(original files are never modified). Results go to the folder chosen in DocIt settings unless \
`output_folder` is given. Answer the user in their language."
            }))
        }
        "ping" => Some(json!({})),
        _ => None,
    }
}

/// Démarre la lecture des demandes (à appeler une fois, au lancement en mode MCP).
pub fn start(app: AppHandle) {
    let version = app.package_info().version.to_string();
    std::thread::spawn(move || {
        let reader: Box<dyn BufRead> = match CHANNEL_IN.lock().unwrap().take() {
            Some(f) => Box::new(std::io::BufReader::new(f)),
            None => Box::new(std::io::stdin().lock()),
        };
        for line in reader.lines() {
            let Ok(line) = line else { break };
            let line = line.trim();
            if line.is_empty() {
                continue;
            }
            let msg: Value = match serde_json::from_str(line) {
                Ok(v) => v,
                Err(_) => {
                    reply_err(&Value::Null, -32700, "Parse error");
                    continue;
                }
            };
            // Lots de messages (anciennes versions du protocole)
            let list = match msg {
                Value::Array(a) => a,
                other => vec![other],
            };
            for m in list {
                dispatch(&app, m, &version);
            }
        }
        // L'IA a fermé DocIt : on quitte.
        app.exit(0);
    });
}

fn dispatch(app: &AppHandle, msg: Value, version: &str) {
    let id = msg.get("id").cloned();
    let method = msg["method"].as_str().unwrap_or("").to_string();
    let Some(id) = id else {
        // notification (initialized, cancelled…) : rien à répondre
        return;
    };
    if method.is_empty() {
        return; // réponse du client à une demande : DocIt n'en envoie pas
    }
    if let Some(res) = handle_simple(&msg, version) {
        reply(&id, res);
        return;
    }
    if method != "tools/list" && method != "tools/call" {
        reply_err(&id, -32601, &format!("Method not found: {method}"));
        return;
    }
    let state = app.state::<McpState>();
    state.gen.fetch_add(1, Ordering::SeqCst);
    let mut inner = state.inner.lock().unwrap();
    if inner.ready {
        inner.inflight += 1;
        drop(inner);
        let _ = app.emit_to(LABEL, "mcp-request", &msg);
        return;
    }
    inner.queue.push_back(msg);
    if !inner.creating {
        inner.creating = true;
        drop(inner);
        let app2 = app.clone();
        let _ = app.run_on_main_thread(move || {
            if app2.get_webview_window(LABEL).is_none() {
                let built = tauri::WebviewWindowBuilder::new(&app2, LABEL, tauri::WebviewUrl::App("mcp.html".into()))
                    .title("DocIt")
                    .visible(false)
                    .skip_taskbar(true)
                    .focused(false)
                    .on_navigation(|url| crate::is_app_url(url))
                    .build();
                if let Err(e) = built {
                    fail_queue(&app2, &format!("DocIt n'a pas pu démarrer : {e}"));
                }
            }
        });
    }
}

fn fail_queue(app: &AppHandle, message: &str) {
    let state = app.state::<McpState>();
    let mut inner = state.inner.lock().unwrap();
    inner.creating = false;
    for m in inner.queue.drain(..) {
        reply_err(&m["id"], -32603, message);
    }
}

/// La fenêtre invisible est prête : on lui envoie les demandes en attente.
#[tauri::command]
pub fn mcp_ready(app: AppHandle, state: tauri::State<'_, McpState>) {
    let pending: Vec<Value> = {
        let mut inner = state.inner.lock().unwrap();
        inner.ready = true;
        inner.creating = false;
        inner.inflight += inner.queue.len();
        inner.queue.drain(..).collect()
    };
    for m in pending {
        let _ = app.emit_to(LABEL, "mcp-request", &m);
    }
    schedule_close(&app);
}

/// Réponse de la fenêtre à une demande.
#[tauri::command]
pub fn mcp_respond(app: AppHandle, state: tauri::State<'_, McpState>, id: Value, result: Option<Value>, error: Option<String>) {
    match error {
        Some(e) => reply_err(&id, -32603, &e),
        None => reply(&id, result.unwrap_or(Value::Null)),
    }
    {
        let mut inner = state.inner.lock().unwrap();
        inner.inflight = inner.inflight.saturating_sub(1);
    }
    schedule_close(&app);
}

/// Nombre de traitements en cours dans la fenêtre invisible (elle reste ouverte tant qu'il y en a).
#[tauri::command]
pub fn mcp_jobs(app: AppHandle, state: tauri::State<'_, McpState>, count: usize) {
    state.inner.lock().unwrap().jobs = count;
    if count == 0 {
        schedule_close(&app);
    }
}

/// Avancement d'un traitement, envoyé à l'IA (seules les notifications de progression passent).
#[tauri::command]
pub fn mcp_notify(message: Value) {
    if message["method"] == "notifications/progress" && message.get("id").is_none() {
        send(&message);
    }
}

/// Indique à l'interface si DocIt tourne pour une IA externe.
#[tauri::command]
pub fn mcp_mode() -> bool {
    is_mcp_mode()
}

/// Ferme la partie invisible une minute après la dernière demande (libère la mémoire).
fn schedule_close(app: &AppHandle) {
    let state = app.state::<McpState>();
    let gen = state.gen.fetch_add(1, Ordering::SeqCst) + 1;
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(IDLE_CLOSE_SECS));
        let state = app.state::<McpState>();
        let mut inner = state.inner.lock().unwrap();
        if state.gen.load(Ordering::SeqCst) != gen || inner.inflight > 0 || inner.jobs > 0 || !inner.queue.is_empty() || !inner.ready {
            return;
        }
        inner.ready = false;
        drop(inner);
        let app2 = app.clone();
        let _ = app.run_on_main_thread(move || {
            if let Some(w) = app2.get_webview_window(LABEL) {
                let _ = w.destroy();
            }
        });
        let ai = app.clone();
        tauri::async_runtime::spawn(async move { crate::ai::ai_local_stop_idle(ai).await });
    });
}

// ---------------------------------------------------------------------
// Ajouter DocIt aux IA installées sur le PC
// ---------------------------------------------------------------------

/// Fichiers de réglages des applications d'IA qui savent utiliser un serveur MCP local.
fn client_configs(client: &str) -> Vec<std::path::PathBuf> {
    let mut v = Vec::new();
    match client {
        "claude" => {
            if let Some(d) = dirs::config_dir() {
                v.push(d.join("Claude").join("claude_desktop_config.json"));
            }
            // version du Microsoft Store
            if let Some(local) = dirs::data_local_dir() {
                if let Ok(rd) = std::fs::read_dir(local.join("Packages")) {
                    for e in rd.flatten() {
                        let name = e.file_name().to_string_lossy().to_string();
                        if name.starts_with("Claude_") {
                            v.push(e.path().join("LocalCache").join("Roaming").join("Claude").join("claude_desktop_config.json"));
                        }
                    }
                }
            }
        }
        "chatgpt" => {
            // application ChatGPT (et Codex) : réglages communs dans ~/.codex/config.toml
            if let Some(h) = dirs::home_dir() {
                v.push(h.join(".codex").join("config.toml"));
            }
        }
        "lmstudio" => {
            if let Some(h) = dirs::home_dir() {
                v.push(h.join(".lmstudio").join("mcp.json"));
            }
        }
        _ => {}
    }
    v
}

fn exe_path() -> String {
    std::env::current_exe().map(|p| p.to_string_lossy().into_owned()).unwrap_or_else(|_| "DocIt.exe".into())
}

/// Ajoute (ou retire) DocIt dans le fichier de réglages d'une application d'IA.
/// Une copie de sauvegarde du fichier est gardée à côté (.avant-docit).
pub(crate) fn edit_config(path: &std::path::Path, exe: &str, add: bool) -> Result<(), String> {
    if path.extension().is_some_and(|e| e == "toml") {
        return edit_toml(path, exe, add);
    }
    let mut cfg: Value = match std::fs::read_to_string(path) {
        Ok(t) if !t.trim().is_empty() => {
            let v: Value = serde_json::from_str(&t).map_err(|_| format!("Le fichier « {} » n'est pas lisible : DocIt ne le modifie pas.", path.display()))?;
            let _ = std::fs::write(path.with_extension("json.avant-docit"), &t);
            v
        }
        _ => json!({}),
    };
    if !cfg.is_object() {
        return Err(format!("Le fichier « {} » a un format inattendu.", path.display()));
    }
    if !cfg["mcpServers"].is_object() {
        cfg["mcpServers"] = json!({});
    }
    let servers = cfg["mcpServers"].as_object_mut().unwrap();
    if add {
        servers.insert("docit".into(), json!({ "command": exe, "args": ["--mcp"] }));
    } else {
        servers.remove("docit");
    }
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let text = serde_json::to_string_pretty(&cfg).map_err(|e| e.to_string())?;
    std::fs::write(path, text).map_err(|e| format!("Impossible d'écrire « {} » : {e}", path.display()))
}

/// Enlève la partie [mcp_servers.docit] (et ses sous-parties) d'un fichier TOML.
fn strip_toml_docit(text: &str) -> String {
    let mut out = Vec::new();
    let mut skip = false;
    for line in text.lines() {
        let t = line.trim();
        if t.starts_with('[') {
            let name = t.trim_start_matches('[').trim_end_matches(']').trim();
            skip = name == "mcp_servers.docit" || name.starts_with("mcp_servers.docit.");
        }
        if !skip {
            out.push(line);
        }
    }
    let mut s = out.join("\n");
    while s.ends_with("\n\n") {
        s.pop();
    }
    s
}

/// Chaîne TOML : littérale ('...') quand c'est possible, pour garder les \ des chemins Windows.
fn toml_str(s: &str) -> String {
    if !s.contains('\'') && !s.contains('\n') {
        format!("'{s}'")
    } else {
        format!("\"{}\"", s.replace('\\', "\\\\").replace('"', "\\\"").replace('\n', "\\n"))
    }
}

fn edit_toml(path: &std::path::Path, exe: &str, add: bool) -> Result<(), String> {
    let old = std::fs::read_to_string(path).unwrap_or_default();
    if !old.is_empty() {
        let _ = std::fs::write(path.with_extension("toml.avant-docit"), &old);
    }
    let mut text = strip_toml_docit(&old);
    if add {
        if !text.is_empty() && !text.ends_with('\n') {
            text.push('\n');
        }
        if !text.is_empty() {
            text.push('\n');
        }
        text.push_str(&format!("[mcp_servers.docit]\ncommand = {}\nargs = [\"--mcp\"]\n", toml_str(exe)));
    } else if !text.is_empty() {
        text.push('\n');
    }
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    std::fs::write(path, text).map_err(|e| format!("Impossible d'écrire « {} » : {e}", path.display()))
}

fn has_docit(path: &std::path::Path) -> bool {
    let Ok(t) = std::fs::read_to_string(path) else { return false };
    if path.extension().is_some_and(|e| e == "toml") {
        return t.lines().any(|l| l.trim() == "[mcp_servers.docit]");
    }
    serde_json::from_str::<Value>(&t).ok().is_some_and(|v| v["mcpServers"]["docit"].is_object())
}

#[derive(serde::Serialize)]
pub struct ClientStatus {
    /// L'application semble installée (son dossier de réglages existe).
    installed: bool,
    /// DocIt est déjà ajouté.
    added: bool,
}

#[tauri::command]
pub fn mcp_client_status(client: String) -> ClientStatus {
    let paths = client_configs(&client);
    let installed = paths.iter().any(|p| p.parent().is_some_and(|d| d.exists()));
    let added = paths.iter().any(|p| has_docit(p));
    ClientStatus { installed, added }
}

/// Fichiers à modifier : ceux dont le dossier existe, et toujours le premier
/// (l'application le crée parfois seulement au premier réglage changé).
fn config_targets(client: &str) -> Vec<std::path::PathBuf> {
    let paths = client_configs(client);
    let mut out: Vec<_> = paths.iter().skip(1).filter(|p| p.parent().is_some_and(|d| d.exists())).cloned().collect();
    if let Some(first) = paths.first() {
        out.insert(0, first.clone());
    }
    out
}

#[tauri::command]
pub fn mcp_client_set(client: String, add: bool) -> Result<(), String> {
    let exe = exe_path();
    let targets = config_targets(&client);
    if targets.is_empty() {
        return Err("Application introuvable sur ce PC.".into());
    }
    for p in &targets {
        edit_config(p, &exe, add)?;
    }
    Ok(())
}

/// Nom du programme de chaque application (pour savoir si elle est ouverte, la fermer et la rouvrir).
fn client_process(client: &str) -> Option<(&'static str, &'static str)> {
    match client {
        "claude" => Some(("claude.exe", "Claude")),
        "chatgpt" => Some(("ChatGPT.exe", "ChatGPT")),
        "lmstudio" => Some(("LM Studio.exe", "LM Studio")),
        _ => None,
    }
}

#[cfg(windows)]
fn hidden(cmd: &mut std::process::Command) -> &mut std::process::Command {
    use std::os::windows::process::CommandExt;
    cmd.creation_flags(0x0800_0000)
}

#[cfg(windows)]
fn is_running(image: &str) -> bool {
    let out = hidden(std::process::Command::new("tasklist").args(["/FI", &format!("IMAGENAME eq {image}"), "/NH", "/FO", "CSV"])).output();
    out.is_ok_and(|o| String::from_utf8_lossy(&o.stdout).to_lowercase().contains(&image.to_lowercase()))
}
#[cfg(not(windows))]
fn is_running(_image: &str) -> bool {
    false
}

/// L'application est-elle ouverte en ce moment ?
#[tauri::command]
pub fn mcp_client_running(client: String) -> bool {
    client_process(&client).is_some_and(|(image, _)| is_running(image))
}

/// Ajoute DocIt en un clic : ferme l'application (sinon elle réécrit son fichier de réglages
/// en quittant et efface DocIt), écrit tous ses fichiers de réglages, la rouvre, puis vérifie
/// que DocIt y est toujours. Renvoie true si l'application a pu être rouverte.
#[tauri::command]
pub async fn mcp_client_connect(client: String) -> Result<bool, String> {
    let Some((image, start_name)) = client_process(&client) else {
        return Err("Application inconnue.".into());
    };
    let was_running = is_running(image);
    #[cfg(windows)]
    if was_running {
        let _ = hidden(std::process::Command::new("taskkill").args(["/IM", image, "/T"])).output();
        for i in 0..40 {
            tokio::time::sleep(Duration::from_millis(250)).await;
            if !is_running(image) {
                break;
            }
            if i == 24 {
                let _ = hidden(std::process::Command::new("taskkill").args(["/IM", image, "/T", "/F"])).output();
            }
        }
        // laisse l'application finir d'écrire ses fichiers
        tokio::time::sleep(Duration::from_millis(800)).await;
    }
    mcp_client_set(client.clone(), true)?;
    if !was_running {
        return Ok(false);
    }
    let reopened = reopen(start_name);
    if reopened {
        tokio::time::sleep(Duration::from_secs(6)).await;
        if !config_targets(&client).iter().any(|p| has_docit(p)) {
            return Err("L'application a effacé DocIt de ses réglages en redémarrant. Utilise « Copier la configuration » et colle-la dans ses réglages MCP.".into());
        }
    }
    Ok(reopened)
}

/// Rouvre une application par son nom dans le menu Démarrer (marche aussi pour les versions du Microsoft Store).
#[cfg(windows)]
fn reopen(start_name: &str) -> bool {
    let script = format!(
        "$a = Get-StartApps | Where-Object {{ $_.Name -eq '{start_name}' }} | Select-Object -First 1; if ($a) {{ Start-Process ('shell:AppsFolder\\' + $a.AppID); 'ok' }}"
    );
    let out = hidden(std::process::Command::new("powershell.exe").args(["-NoProfile", "-NonInteractive", "-Command", &script])).output();
    out.is_ok_and(|o| String::from_utf8_lossy(&o.stdout).contains("ok"))
}
#[cfg(not(windows))]
fn reopen(_start_name: &str) -> bool {
    false
}

/// Texte à coller dans une autre application d'IA.
#[tauri::command]
pub fn mcp_snippet() -> String {
    serde_json::to_string_pretty(&json!({ "mcpServers": { "docit": { "command": exe_path(), "args": ["--mcp"] } } })).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn initialize_and_ping() {
        let r = handle_simple(&json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}), "1.0.0").unwrap();
        assert_eq!(r["protocolVersion"], "2025-06-18");
        assert_eq!(r["serverInfo"]["name"], "docit");
        assert!(r["capabilities"]["tools"].is_object());
        let r = handle_simple(&json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"1999-01-01"}}), "1.0.0").unwrap();
        assert_eq!(r["protocolVersion"], VERSIONS[0]);
        assert_eq!(handle_simple(&json!({"id":2,"method":"ping"}), "x").unwrap(), json!({}));
        assert!(handle_simple(&json!({"id":3,"method":"tools/list"}), "x").is_none());
    }

    #[test]
    fn config_edit_keeps_other_servers() {
        let dir = std::env::temp_dir().join(format!("docit-mcp-test-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let p = dir.join("claude_desktop_config.json");
        std::fs::write(&p, r#"{"mcpServers":{"other":{"command":"x"}},"theme":"dark"}"#).unwrap();
        edit_config(&p, "C:\\DocIt\\DocIt.exe", true).unwrap();
        let v: Value = serde_json::from_str(&std::fs::read_to_string(&p).unwrap()).unwrap();
        assert_eq!(v["mcpServers"]["docit"]["args"][0], "--mcp");
        assert_eq!(v["mcpServers"]["other"]["command"], "x");
        assert_eq!(v["theme"], "dark");
        edit_config(&p, "C:\\DocIt\\DocIt.exe", false).unwrap();
        let v: Value = serde_json::from_str(&std::fs::read_to_string(&p).unwrap()).unwrap();
        assert!(v["mcpServers"]["docit"].is_null());
        // un fichier abîmé n'est jamais écrasé
        std::fs::write(&p, "{ pas du json").unwrap();
        assert!(edit_config(&p, "x", true).is_err());
        assert_eq!(std::fs::read_to_string(&p).unwrap(), "{ pas du json");
        // ChatGPT / Codex : fichier TOML, les autres réglages sont gardés
        let t = dir.join("config.toml");
        std::fs::write(&t, "model = \"x\"\n\n[mcp_servers.other]\ncommand = \"y\"\n").unwrap();
        edit_config(&t, "C:\\Program Files\\DocIt\\DocIt.exe", true).unwrap();
        let txt = std::fs::read_to_string(&t).unwrap();
        assert!(txt.contains("[mcp_servers.docit]\ncommand = 'C:\\Program Files\\DocIt\\DocIt.exe'\nargs = [\"--mcp\"]"));
        assert!(txt.contains("[mcp_servers.other]") && txt.starts_with("model = \"x\""));
        assert!(has_docit(&t));
        edit_config(&t, "x", true).unwrap();
        assert_eq!(std::fs::read_to_string(&t).unwrap().matches("[mcp_servers.docit]").count(), 1);
        edit_config(&t, "x", false).unwrap();
        assert!(!has_docit(&t));
        assert!(std::fs::read_to_string(&t).unwrap().contains("[mcp_servers.other]"));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
