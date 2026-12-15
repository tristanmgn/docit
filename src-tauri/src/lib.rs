//! Partie "moteur" de DocIt (en Rust).
//! L'interface (HTML/JS) appelle ces fonctions pour lire/écrire des fichiers
//! et lancer les outils externes (ffmpeg pour l'audio/vidéo, qpdf pour les PDF).

mod ai;
mod cloud;
mod extra;
mod mcp;
mod packs;
mod phone;
mod tools;

use std::path::PathBuf;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{Emitter, Manager};
use tauri_plugin_opener::OpenerExt;

/// Lit un fichier et le renvoie en binaire à l'interface.
#[tauri::command]
async fn read_file(path: String) -> Result<Response, String> {
    let data = tokio::fs::read(&path)
        .await
        .map_err(|e| format!("Impossible de lire « {path} » : {e}"))?;
    Ok(Response::new(data))
}

/// Écrit un fichier. Le contenu arrive en binaire, le chemin dans l'en-tête "x-path".
#[tauri::command]
async fn write_file(request: Request<'_>) -> Result<(), String> {
    let raw = request
        .headers()
        .get("x-path")
        .ok_or("Chemin manquant")?
        .to_str()
        .map_err(|e| e.to_string())?;
    let path = decode_uri(raw);
    let InvokeBody::Raw(data) = request.body() else {
        return Err("Contenu invalide".into());
    };
    if let Some(parent) = PathBuf::from(&path).parent() {
        let _ = tokio::fs::create_dir_all(parent).await;
    }
    tokio::fs::write(&path, data)
        .await
        .map_err(|e| format!("Impossible d'écrire « {path} » : {e}"))
}

/// Décode un chemin encodé avec encodeURIComponent côté interface.
fn decode_uri(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Dossier de sortie par défaut : Téléchargements/DocIt
#[tauri::command]
fn default_output_dir() -> String {
    let base = dirs::download_dir()
        .or_else(dirs::home_dir)
        .unwrap_or_else(|| PathBuf::from("."));
    let dir = base.join("DocIt");
    let _ = std::fs::create_dir_all(&dir);
    dir.to_string_lossy().into_owned()
}

/// Ouvre un dossier dans l'explorateur de fichiers.
#[tauri::command]
fn open_folder(app: tauri::AppHandle, path: String) -> Result<(), String> {
    let _ = std::fs::create_dir_all(&path);
    app.opener()
        .open_path(path, None::<&str>)
        .map_err(|e| e.to_string())
}

/// Montre un fichier dans l'explorateur (sélectionné).
/// Si le fichier n'existe plus, ouvre au moins son dossier.
#[tauri::command]
fn reveal_file(app: tauri::AppHandle, path: String) -> Result<(), String> {
    let p = PathBuf::from(&path);
    if !p.exists() {
        let dir = p
            .parent()
            .filter(|d| d.exists())
            .map(|d| d.to_path_buf())
            .unwrap_or_else(|| PathBuf::from(default_output_dir()));
        return app
            .opener()
            .open_path(dir.to_string_lossy(), None::<&str>)
            .map_err(|e| e.to_string());
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // explorer.exe /select,"chemin" : fiable même avec des caractères spéciaux (#, …, emojis).
        let ok = std::process::Command::new("explorer.exe")
            .raw_arg(format!("/select,\"{}\"", p.display()))
            .spawn()
            .is_ok();
        if ok {
            return Ok(());
        }
    }
    app.opener()
        .reveal_item_in_dir(&p)
        .or_else(|_| {
            let dir = p.parent().unwrap_or(&p).to_string_lossy().into_owned();
            app.opener().open_path(dir, None::<&str>)
        })
        .map_err(|e| e.to_string())
}

/// Ouvre une adresse web dans le navigateur.
#[tauri::command]
fn open_url(app: tauri::AppHandle, url: String) -> Result<(), String> {
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err("Adresse non prise en charge".into());
    }
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|e| e.to_string())
}

/// Indique si un fichier existe déjà (pour éviter d'écraser).
/// Fichiers donnés au lancement (clic droit « Ouvrir avec DocIt »).
struct LaunchFiles(std::sync::Mutex<Vec<String>>);

/// Garde, parmi les arguments du programme, ceux qui sont des fichiers existants.
fn files_from_args(args: &[String]) -> Vec<String> {
    args.iter().skip(1).filter(|a| !a.starts_with('-') && PathBuf::from(a).is_file()).cloned().collect()
}

/// Renvoie (une seule fois) les fichiers donnés au lancement.
#[tauri::command]
fn take_launch_files(state: tauri::State<LaunchFiles>) -> Vec<String> {
    std::mem::take(&mut *state.0.lock().unwrap())
}

#[derive(serde::Serialize)]
struct DirEntry { name: String, path: String, size: u64, modified: u64 }

/// Liste les fichiers d'un dossier (sans les sous-dossiers), pour le dossier surveillé.
#[tauri::command]
fn list_dir(path: String) -> Result<Vec<DirEntry>, String> {
    let rd = std::fs::read_dir(&path).map_err(|e| format!("Impossible de lire le dossier « {path} » : {e}"))?;
    let mut out = Vec::new();
    for e in rd.flatten() {
        let Ok(meta) = e.metadata() else { continue };
        if !meta.is_file() { continue }
        let modified = meta.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64).unwrap_or(0);
        out.push(DirEntry { name: e.file_name().to_string_lossy().into_owned(), path: e.path().to_string_lossy().into_owned(), size: meta.len(), modified });
    }
    Ok(out)
}

#[tauri::command]
fn path_exists(path: String) -> bool {
    PathBuf::from(path).exists()
}

/// Adresse interne de DocIt (son interface). Toute autre adresse est ouverte dans le navigateur,
/// jamais dans la fenêtre de DocIt : une page web n'a ainsi jamais accès aux fonctions de DocIt.
pub(crate) fn is_app_url(url: &tauri::Url) -> bool {
    match url.scheme() {
        "tauri" | "asset" | "about" | "data" | "blob" => true,
        "http" | "https" => {
            let host = url.host_str().unwrap_or("");
            host == "tauri.localhost" || host == "asset.localhost" || (cfg!(debug_assertions) && host == "localhost")
        }
        _ => false,
    }
}

/// Crée la fenêtre principale (cachée jusqu'à ce qu'elle soit à la bonne taille).
fn create_main_window(app: &tauri::App) -> tauri::Result<()> {
    let Some(cfg) = app.config().app.windows.first().cloned() else { return Ok(()) };
    let handle = app.handle().clone();
    tauri::WebviewWindowBuilder::from_config(app.handle(), &cfg)?
        .on_navigation(move |url| {
            if is_app_url(url) {
                return true;
            }
            if matches!(url.scheme(), "http" | "https") {
                let _ = handle.opener().open_url(url.as_str(), None::<&str>);
            }
            false
        })
        .on_new_window(|url, _features| {
            if matches!(url.scheme(), "http" | "https") {
                let _ = tauri_plugin_opener::open_url(url.as_str(), None::<&str>);
            }
            tauri::webview::NewWindowResponse::Deny
        })
        .build()?;
    Ok(())
}

/// Infos d'un fichier audio/vidéo (images par seconde, taille, durée), lues par ffprobe.
#[tauri::command]
async fn media_probe(app: tauri::AppHandle, path: String) -> Result<serde_json::Value, String> {
    tools::probe(&app, &path).await
}

/// Supprime un dossier de travail temporaire de DocIt (jamais en dehors du dossier temporaire de DocIt).
#[tauri::command]
fn remove_temp_dir(path: String) -> Result<(), String> {
    let root = std::env::temp_dir().join("DocIt");
    let p = PathBuf::from(&path);
    let (Ok(root), Ok(p)) = (root.canonicalize(), p.canonicalize()) else { return Ok(()) };
    if p == root || !p.starts_with(&root) {
        return Err("Dossier refusé.".into());
    }
    std::fs::remove_dir_all(&p).map_err(|e| e.to_string())
}

/// Adapte la taille de la fenêtre à l'écran (sans dépasser la barre des tâches), puis l'affiche.
fn fit_window(app: &tauri::App) {
    let Some(win) = app.get_webview_window("main") else { return };
    if let Ok(Some(mon)) = win.current_monitor().or_else(|_| win.primary_monitor()) {
        let scale = mon.scale_factor();
        let area = mon.work_area();
        let (sw, sh) = (area.size.width as f64 / scale, area.size.height as f64 / scale);
        let w = (sw * 0.9).min(1280.0).max(860.0_f64.min(sw));
        let h = (sh * 0.9).min(860.0).max(540.0_f64.min(sh));
        let _ = win.set_size(tauri::LogicalSize::new(w, h));
        let _ = win.center();
    }
    let _ = win.show();
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Version portable : la WebView (réglages, historique) garde aussi ses données à côté de l'exe.
    if let Some(dir) = extra::portable_dir() {
        let _ = std::fs::create_dir_all(&dir);
        std::env::set_var("WEBVIEW2_USER_DATA_FOLDER", dir.join("webview"));
    }
    let mcp_mode = mcp::is_mcp_mode();
    if mcp_mode {
        // avant tout le reste : le canal du protocole ne doit recevoir que nos réponses
        mcp::take_stdio();
    }
    let mut builder = tauri::Builder::default();
    // En mode MCP (lancé par une IA externe), DocIt tourne à part, sans fenêtre visible :
    // il ne doit pas se confondre avec le DocIt ouvert par l'utilisateur.
    if !mcp_mode {
        // une seule fenêtre DocIt : un fichier ouvert par clic droit est envoyé à celle déjà ouverte
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            let files = files_from_args(&args);
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.unminimize();
                let _ = win.show();
                let _ = win.set_focus();
            }
            if !files.is_empty() {
                // gardés aussi de côté : la fenêtre les reprend si l'événement n'est pas reçu
                if let Some(state) = app.try_state::<LaunchFiles>() {
                    state.0.lock().unwrap().extend(files.iter().cloned());
                }
                let _ = app.emit("open-files", files);
            }
        }));
    }
    builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .manage(tools::Jobs::default())
        .manage(ai::AiJobs::default())
        .manage(ai::LocalJobs::default())
        .manage(packs::Llm::default())
        .manage(phone::Phone::default())
        .manage(cloud::Cloud::default())
        .manage(ai::LocalAis::default())
        .manage(ai::Usage::default())
        .manage(mcp::McpState::default())
        .manage(LaunchFiles(std::sync::Mutex::new(files_from_args(&std::env::args().collect::<Vec<_>>()))))
        .setup(move |app| {
            let dir = extra::data_root(app.handle()).join("bin");
            std::fs::create_dir_all(&dir)?;
            if mcp_mode {
                mcp::start(app.handle().clone());
            } else {
                create_main_window(app)?;
                fit_window(app);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            read_file,
            write_file,
            default_output_dir,
            open_folder,
            reveal_file,
            path_exists,
            list_dir,
            take_launch_files,
            phone::phone_start,
            phone::phone_stop,
            phone::phone_hotspot,
            cloud::cloud_builtin_ids,
            cloud::cloud_connect,
            cloud::cloud_connected,
            cloud::cloud_disconnect,
            cloud::cloud_fetch,
            cloud::obsidian_vaults,
            cloud::synced_folders,
            open_url,
            ai::ai_cancel,
            ai::ai_key_set,
            ai::ai_key_delete,
            ai::ai_key_exists,
            ai::ai_models,
            ai::ai_chat,
            ai::ai_local_find,
            ai::ai_local_launch,
            ai::ai_local_stop_idle,
            ai::ai_request,
            mcp::mcp_ready,
            mcp::mcp_respond,
            mcp::mcp_mode,
            mcp::mcp_jobs,
            mcp::mcp_notify,
            mcp::mcp_client_status,
            mcp::mcp_client_set,
            mcp::mcp_client_running,
            mcp::mcp_client_connect,
            mcp::mcp_snippet,
            media_probe,
            remove_temp_dir,
            packs::ai_packs_status,
            packs::ai_pack_file,
            packs::install_ai_pack,
            packs::remove_ai_pack,
            packs::builtin_llm_start,
            packs::set_ai_power,
            extra::take_pending_packs,
            extra::system_load,
            packs::run_ai_program,
            tools::tools_status,
            extra::copy_file,
            extra::set_mica,
            extra::scan_files,
            extra::find_duplicates,
            extra::trash_files,
            extra::secure_delete,
            extra::system_info,
            extra::copy_files_clipboard,
            extra::ensure_dir,
            tools::install_tools,
            tools::reinstall_tools,
            tools::media_duration,
            tools::run_ffmpeg,
            tools::cancel_job,
            tools::find_program,
            tools::run_program,
            tools::list_drives,
            tools::rename_files,
            tools::temp_dir,
            tools::remove_file,
        ])
        .build(tauri::generate_context!())
        .expect("Erreur au lancement de DocIt")
        .run(move |app, event| match event {
            // En mode MCP, la fenêtre invisible se ferme entre deux tâches : DocIt reste prêt
            // tant que l'IA externe ne l'a pas fermé.
            tauri::RunEvent::ExitRequested { api, code: None, .. } if mcp_mode => api.prevent_exit(),
            // À la fermeture : plus aucune IA lancée par DocIt ne reste en mémoire.
            tauri::RunEvent::Exit => {
                let llm = app.state::<packs::Llm>();
                tauri::async_runtime::block_on(packs::stop_llm(&llm));
                ai::stop_all_now(app);
            }
            _ => {}
        });
}
