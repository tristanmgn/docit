//! Copie, recherche de doublons et de gros fichiers,
//! suppression sécurisée, informations pour « Signaler un problème », mode portable.

use serde::Serialize;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

/// Copie un fichier sans écraser : ajoute (2), (3) si le nom existe déjà. Renvoie le chemin final.
#[tauri::command]
pub async fn copy_file(from: String, to: String) -> Result<String, String> {
    let dest = free_path(Path::new(&to));
    if let Some(d) = dest.parent() { tokio::fs::create_dir_all(d).await.map_err(|e| e.to_string())?; }
    tokio::fs::copy(&from, &dest).await.map_err(|e| format!("Copie impossible : {e}"))?;
    Ok(dest.to_string_lossy().into_owned())
}

pub fn free_path(p: &Path) -> PathBuf {
    if !p.exists() { return p.to_path_buf(); }
    let stem = p.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    let ext = p.extension().map(|s| format!(".{}", s.to_string_lossy())).unwrap_or_default();
    let dir = p.parent().map(Path::to_path_buf).unwrap_or_default();
    for i in 2.. {
        let c = dir.join(format!("{stem} ({i}){ext}"));
        if !c.exists() { return c; }
    }
    unreachable!()
}

#[derive(Serialize, Clone)]
pub struct FoundFile {
    path: String,
    name: String,
    size: u64,
    modified: u64,
}

fn walk(dir: &Path, out: &mut Vec<FoundFile>, max: usize) {
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    for e in rd.flatten() {
        if out.len() >= max { return; }
        let p = e.path();
        let Ok(ft) = e.file_type() else { continue };
        if ft.is_symlink() { continue; }
        let name = e.file_name().to_string_lossy().into_owned();
        if ft.is_dir() {
            if name.starts_with('.') || name == "node_modules" || name == "$RECYCLE.BIN" || name == "AppData" { continue; }
            walk(&p, out, max);
        } else if let Ok(m) = e.metadata() {
            let modified = m.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs()).unwrap_or(0);
            out.push(FoundFile { path: p.to_string_lossy().into_owned(), name, size: m.len(), modified });
        }
    }
}

/// Liste tous les fichiers d'un dossier (sous-dossiers compris), au plus 200 000.
#[tauri::command]
pub async fn scan_files(path: String) -> Result<Vec<FoundFile>, String> {
    tokio::task::spawn_blocking(move || {
        let mut out = Vec::new();
        walk(Path::new(&path), &mut out, 200_000);
        out
    })
    .await
    .map_err(|e| e.to_string())
}

/// Empreinte rapide puis complète des fichiers de même taille, pour trouver les doublons.
#[tauri::command]
pub async fn find_duplicates(paths: Vec<String>) -> Result<Vec<Vec<String>>, String> {
    use sha2::{Digest, Sha256};
    tokio::task::spawn_blocking(move || {
        let hash = |p: &str, limit: Option<usize>| -> Option<String> {
            let mut f = std::fs::File::open(p).ok()?;
            let mut h = Sha256::new();
            let mut buf = vec![0u8; 1 << 16];
            let mut total = 0usize;
            loop {
                let n = f.read(&mut buf).ok()?;
                if n == 0 { break; }
                h.update(&buf[..n]);
                total += n;
                if limit.is_some_and(|l| total >= l) { break; }
            }
            Some(format!("{:x}", h.finalize()))
        };
        let mut quick: HashMap<String, Vec<String>> = HashMap::new();
        for p in &paths {
            if let Some(k) = hash(p, Some(1 << 16)) { quick.entry(k).or_default().push(p.clone()); }
        }
        let mut groups = Vec::new();
        for (_, list) in quick.into_iter().filter(|(_, l)| l.len() > 1) {
            let mut full: HashMap<String, Vec<String>> = HashMap::new();
            for p in list {
                if let Some(k) = hash(&p, None) { full.entry(k).or_default().push(p); }
            }
            groups.extend(full.into_values().filter(|l| l.len() > 1));
        }
        groups
    })
    .await
    .map_err(|e| e.to_string())
}

/// Envoie des fichiers à la corbeille de Windows (récupérables).
#[tauri::command]
pub async fn trash_files(paths: Vec<String>) -> Result<(), String> {
    #[cfg(windows)]
    {
        let list = paths.iter().map(|p| crate::tools::ps_quote(p)).collect::<Vec<_>>().join(",");
        let script = format!(
            "Add-Type -AssemblyName Microsoft.VisualBasic; foreach($p in @({list})) {{ [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($p,'OnlyErrorDialogs','SendToRecycleBin') }}"
        );
        let out = crate::tools::command(Path::new("powershell"))
            .args(["-NoProfile", "-NonInteractive", "-InputFormat", "None", "-Command", script.as_str()])
            .output()
            .await
            .map_err(|e| e.to_string())?;
        if !out.status.success() { return Err(String::from_utf8_lossy(&out.stderr).into_owned()); }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        for p in paths { let _ = tokio::fs::remove_file(p).await; }
        Ok(())
    }
}

/// Suppression sécurisée : réécrit le contenu avec des données aléatoires (plusieurs passes),
/// renomme puis supprime. Sur un SSD, Windows peut garder des copies : on le dit à l'utilisateur.
#[tauri::command]
pub async fn secure_delete(paths: Vec<String>, passes: u32) -> Result<u32, String> {
    tokio::task::spawn_blocking(move || {
        let mut done = 0;
        for p in paths {
            let path = Path::new(&p);
            if path.is_dir() { continue; }
            let len = std::fs::metadata(path).map(|m| m.len()).unwrap_or(0);
            if let Ok(mut f) = std::fs::OpenOptions::new().write(true).open(path) {
                let mut buf = vec![0u8; 1 << 20];
                for pass in 0..passes.max(1) {
                    use std::io::Seek;
                    let _ = f.seek(std::io::SeekFrom::Start(0));
                    let mut left = len;
                    while left > 0 {
                        if pass + 1 == passes.max(1) { buf.iter_mut().for_each(|b| *b = 0); } else { let _ = getrandom::getrandom(&mut buf); }
                        let n = left.min(buf.len() as u64) as usize;
                        if f.write_all(&buf[..n]).is_err() { break; }
                        left -= n as u64;
                    }
                    let _ = f.sync_all();
                }
            }
            let tmp = path.with_file_name(format!("{:016x}.tmp", rand_u64()));
            let target = if std::fs::rename(path, &tmp).is_ok() { tmp } else { path.to_path_buf() };
            if std::fs::remove_file(&target).is_ok() { done += 1; }
        }
        Ok(done)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn rand_u64() -> u64 {
    let mut b = [0u8; 8];
    let _ = getrandom::getrandom(&mut b);
    u64::from_le_bytes(b)
}

/// Informations techniques pour « Signaler un problème » (aucun fichier personnel).
#[tauri::command]
pub fn system_info(app: tauri::AppHandle) -> HashMap<String, String> {
    let mut m = HashMap::new();
    m.insert("version".into(), app.package_info().version.to_string());
    m.insert("os".into(), std::env::consts::OS.into());
    m.insert("arch".into(), std::env::consts::ARCH.into());
    m.insert("portable".into(), is_portable().to_string());
    #[cfg(windows)]
    {
        if let Ok(o) = std::process::Command::new("cmd").args(["/C", "ver"]).output() {
            m.insert("windows".into(), String::from_utf8_lossy(&o.stdout).trim().to_string());
        }
    }
    m
}

/// Version portable : un fichier « portable.txt » à côté de DocIt.exe.
/// Les réglages et les outils sont alors rangés dans un dossier « DocIt-donnees » à côté.
pub fn is_portable() -> bool {
    portable_dir().is_some()
}

/// Dossier des données de DocIt (outils, IA) : à côté de l'exe en version portable.
pub fn data_root(app: &tauri::AppHandle) -> PathBuf {
    use tauri::Manager;
    portable_dir().unwrap_or_else(|| app.path().app_local_data_dir().unwrap_or_else(|_| PathBuf::from(".")))
}

pub fn portable_dir() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let dir = exe.parent()?;
    if dir.join("portable.txt").exists() { Some(dir.join("DocIt-donnees")) } else { None }
}

/// Copie des fichiers dans le presse-papiers de Windows : on peut ensuite les coller
/// sur le bureau, dans un dossier ou dans un e-mail (Ctrl+V).
#[tauri::command]
pub async fn copy_files_clipboard(paths: Vec<String>) -> Result<(), String> {
    #[cfg(windows)]
    {
        let list = paths.iter().map(|p| crate::tools::ps_quote(p)).collect::<Vec<_>>().join(",");
        let script = format!("Set-Clipboard -LiteralPath @({list})");
        let out = crate::tools::command(Path::new("powershell"))
            .args(["-NoProfile", "-NonInteractive", "-InputFormat", "None", "-STA", "-Command", script.as_str()])
            .output()
            .await
            .map_err(|e| e.to_string())?;
        if !out.status.success() { return Err(String::from_utf8_lossy(&out.stderr).into_owned()); }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = paths;
        Err("Disponible sous Windows uniquement.".into())
    }
}

/// Crée un dossier (et ses parents) s'il n'existe pas.
#[tauri::command]
pub async fn ensure_dir(path: String) -> Result<(), String> {
    tokio::fs::create_dir_all(&path).await.map_err(|e| format!("Impossible de créer le dossier {path} : {e}"))
}

/// Effet Mica de Windows 11 : le fond de la fenêtre laisse deviner le fond d'écran.
#[tauri::command]
pub fn set_mica(window: tauri::WebviewWindow, on: bool) -> Result<(), String> {
    #[cfg(windows)]
    {
        use tauri::window::{Effect, EffectsBuilder};
        let res = if on { window.set_effects(EffectsBuilder::new().effect(Effect::Mica).build()) } else { window.set_effects(None) };
        res.map_err(|e| e.to_string())
    }
    #[cfg(not(windows))]
    {
        let _ = (window, on);
        Ok(())
    }
}

// ----- Charge du PC : pour prévenir quand l'ordinateur ralentit -----
static SYS: std::sync::Mutex<Option<sysinfo::System>> = std::sync::Mutex::new(None);

#[derive(serde::Serialize)]
pub struct SystemLoad { cpu: f32, mem: f32 }

/// Utilisation du processeur et de la mémoire, en %.
#[tauri::command]
pub fn system_load() -> SystemLoad {
    let mut guard = SYS.lock().unwrap();
    let sys = guard.get_or_insert_with(|| {
        let mut s = sysinfo::System::new();
        s.refresh_cpu_usage();
        s
    });
    sys.refresh_cpu_usage();
    sys.refresh_memory();
    let total = sys.total_memory().max(1) as f32;
    SystemLoad { cpu: sys.global_cpu_usage(), mem: sys.used_memory() as f32 / total * 100.0 }
}

/// Packs cochés dans l'installateur : DocIt les installe au premier lancement, puis efface la liste.
#[tauri::command]
pub fn take_pending_packs(app: tauri::AppHandle) -> Vec<String> {
    let f = data_root(&app).join("pending-packs.txt");
    let list = std::fs::read_to_string(&f).unwrap_or_default();
    let _ = std::fs::remove_file(&f);
    list.lines().map(|l| l.trim().to_string()).filter(|l| !l.is_empty()).collect()
}
