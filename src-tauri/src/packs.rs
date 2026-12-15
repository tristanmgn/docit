//! IA intégrées à DocIt : des modèles téléchargés une seule fois, qui fonctionnent
//! sur le PC sans compte ni connexion.
//! - "image" : détourage (ISNet), gomme magique (LaMa), agrandissement (Real-ESRGAN)
//! - "subtitles" : transcription et sous-titres (whisper.cpp)
//! - "text" : petite IA de texte (llama.cpp + Qwen3 4B), utilisée comme les autres IA

use crate::tools::{bin_dir, command, download, emit_msg, find_asset, run_job, Jobs};
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tauri::{AppHandle, Manager, State};
use tokio::process::Child;
use tokio::sync::Mutex as AsyncMutex;

#[cfg(windows)]
const EXE: &str = ".exe";
#[cfg(not(windows))]
const EXE: &str = "";

pub const LLM_PORT: u16 = 39281;
/// Version de llama.cpp vérifiée (contient llama-server.exe), utilisée si la recherche échoue.
const LLAMA_PINNED: &str = "https://github.com/ggml-org/llama.cpp/releases/download/b13171/llama-b13171-bin-win-cpu-x64.zip";
const ISNET_URL: &str = "https://github.com/danielgatis/rembg/releases/download/v0.0.0/isnet-general-use.onnx";
const LAMA_URLS: &[&str] = &[
    "https://huggingface.co/Carve/LaMa-ONNX/resolve/main/lama_fp32.onnx",
    "https://huggingface.co/Carve/LaMa-ONNX/resolve/main/lama.onnx",
];
const ESRGAN_URL: &str =
    "https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.5.0/realesrgan-ncnn-vulkan-20220424-windows.zip";
const WHISPER_MODEL_URL: &str = "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin";
const QWEN_URLS: &[&str] = &[
    "https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF/resolve/main/Qwen3-4B-Instruct-2507-Q4_K_M.gguf",
    "https://huggingface.co/lmstudio-community/Qwen3-4B-Instruct-2507-GGUF/resolve/main/Qwen3-4B-Instruct-2507-Q4_K_M.gguf",
    "https://huggingface.co/bartowski/Qwen_Qwen3-4B-Instruct-2507-GGUF/resolve/main/Qwen_Qwen3-4B-Instruct-2507-Q4_K_M.gguf",
];

fn models_dir(app: &AppHandle) -> PathBuf {
    crate::extra::data_root(app).join("models")
}

/// Cherche un fichier dans un dossier et ses sous-dossiers.
pub(crate) fn find_file(dir: &Path, name: &str) -> Option<PathBuf> {
    let rd = std::fs::read_dir(dir).ok()?;
    let mut subdirs = Vec::new();
    for e in rd.flatten() {
        let p = e.path();
        if p.is_dir() {
            subdirs.push(p);
        } else if p.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.eq_ignore_ascii_case(name)) {
            return Some(p);
        }
    }
    subdirs.into_iter().find_map(|d| find_file(&d, name))
}

fn ok_file(p: &Path, min: u64) -> bool {
    std::fs::metadata(p).map(|m| m.len() >= min).unwrap_or(false)
}

pub fn file_path(app: &AppHandle, what: &str) -> Option<PathBuf> {
    let m = models_dir(app);
    let b = bin_dir(app);
    let p = match what {
        "isnet" => m.join("isnet-general-use.onnx"),
        "lama" => m.join("lama.onnx"),
        "whisper-model" => m.join("ggml-small.bin"),
        "llm-model" => m.join("qwen3-4b-instruct.gguf"),
        "realesrgan" => return find_file(&b.join("realesrgan"), &format!("realesrgan-ncnn-vulkan{EXE}")),
        "whisper" => return find_file(&b.join("whisper"), &format!("whisper-cli{EXE}")),
        "llama-server" => return find_file(&b.join("llama"), &format!("llama-server{EXE}")),
        _ => return None,
    };
    ok_file(&p, 1_000_000).then_some(p)
}

#[derive(Serialize)]
pub struct PacksStatus {
    image: bool,
    subtitles: bool,
    text: bool,
}

#[tauri::command]
pub fn ai_packs_status(app: AppHandle) -> PacksStatus {
    let has = |w: &str| file_path(&app, w).is_some();
    PacksStatus {
        image: has("isnet") && has("lama") && has("realesrgan"),
        subtitles: has("whisper") && has("whisper-model"),
        text: has("llama-server") && has("llm-model"),
    }
}

/// Chemin d'un modèle ou d'un programme d'IA intégrée (pour l'interface).
#[tauri::command]
pub fn ai_pack_file(app: AppHandle, what: String) -> Result<String, String> {
    file_path(&app, &what)
        .map(|p| p.to_string_lossy().into_owned())
        .ok_or_else(|| "Cette IA intégrée n'est pas installée (Paramètres > IA).".into())
}

async fn download_any(app: &AppHandle, urls: &[&str], dest: &Path, label: &str) -> Result<(), String> {
    let mut last = String::new();
    for url in urls {
        match download(app, url, dest, label).await {
            Ok(()) => return Ok(()),
            Err(e) => last = e,
        }
    }
    Err(format!("Téléchargement de {label} impossible : {last}"))
}

/// Extrait une archive en gardant les sous-dossiers (sans le dossier racine s'il est unique).
fn extract_all(zip_path: &Path, dest: &Path) -> Result<(), String> {
    let file = std::fs::File::open(zip_path).map_err(|e| e.to_string())?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| e.to_string())?;
    let names: Vec<String> = (0..archive.len())
        .filter_map(|i| archive.by_index(i).ok().and_then(|e| e.name().ok().map(|n| n.replace('\\', "/"))))
        .collect();
    let first = names.first().and_then(|n| n.split('/').next()).unwrap_or("").to_string();
    let strip = !first.is_empty() && names.iter().all(|n| n.starts_with(&format!("{first}/")));
    std::fs::create_dir_all(dest).map_err(|e| e.to_string())?;
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(|e| e.to_string())?;
        let mut rel = entry.name().map_err(|e| e.to_string())?.replace('\\', "/");
        if strip {
            rel = rel[first.len() + 1..].to_string();
        }
        // jamais en dehors du dossier prévu (« .. », chemin absolu ou autre disque)
        if rel.is_empty() || rel.contains("..") || rel.starts_with('/') || rel.contains(':') {
            continue;
        }
        let out = dest.join(&rel);
        if entry.is_dir() {
            std::fs::create_dir_all(&out).map_err(|e| e.to_string())?;
            continue;
        }
        if let Some(parent) = out.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let mut f = std::fs::File::create(&out).map_err(|e| e.to_string())?;
        std::io::copy(&mut entry, &mut f).map_err(|e| e.to_string())?;
    }
    Ok(())
}

pub(crate) async fn install_zip(app: &AppHandle, url: &str, dest: &Path, label: &str) -> Result<(), String> {
    let zip = bin_dir(app).join(format!("{label}.zip").replace(' ', "-"));
    download(app, url, &zip, label).await?;
    emit_msg(app, &format!("Décompression de {label}"));
    let _ = tokio::fs::remove_dir_all(dest).await;
    let (z, d) = (zip.clone(), dest.to_path_buf());
    let res = tokio::task::spawn_blocking(move || extract_all(&z, &d)).await.map_err(|e| e.to_string())?;
    let _ = tokio::fs::remove_file(&zip).await;
    res
}

/// Installe une IA intégrée.
#[tauri::command]
pub async fn install_ai_pack(app: AppHandle, pack: String) -> Result<PacksStatus, String> {
    if !cfg!(windows) {
        return Err("Les IA intégrées sont disponibles sous Windows.".into());
    }
    let m = models_dir(&app);
    tokio::fs::create_dir_all(&m).await.map_err(|e| e.to_string())?;
    let b = bin_dir(&app);
    match pack.as_str() {
        "image" => {
            if file_path(&app, "isnet").is_none() {
                download_any(&app, &[ISNET_URL], &m.join("isnet-general-use.onnx"), "l'IA de détourage").await?;
            }
            if file_path(&app, "lama").is_none() {
                download_any(&app, LAMA_URLS, &m.join("lama.onnx"), "l'IA gomme magique").await?;
            }
            if file_path(&app, "realesrgan").is_none() {
                install_zip(&app, ESRGAN_URL, &b.join("realesrgan"), "l'IA d'agrandissement").await?;
            }
        }
        "subtitles" => {
            if file_path(&app, "whisper").is_none() {
                emit_msg(&app, "Recherche de la dernière version de Whisper");
                let url = find_asset("ggml-org/whisper.cpp", &["whisper-bin-x64", ".zip"]).await?;
                install_zip(&app, &url, &b.join("whisper"), "Whisper").await?;
            }
            if file_path(&app, "whisper-model").is_none() {
                download_any(&app, &[WHISPER_MODEL_URL], &m.join("ggml-small.bin"), "le modèle de transcription").await?;
            }
        }
        "text" => {
            if file_path(&app, "llama-server").is_none() {
                emit_msg(&app, "Recherche de la dernière version de llama.cpp");
                // Les dernières versions de llama.cpp n'ont pas toujours les fichiers Windows :
                // on cherche dans les versions récentes, sinon on prend une version vérifiée.
                let url = match find_asset("ggml-org/llama.cpp", &["bin-win", "cpu", "x64", ".zip"]).await {
                    Ok(u) => u,
                    Err(_) => LLAMA_PINNED.to_string(),
                };
                install_zip(&app, &url, &b.join("llama"), "le moteur de texte").await?;
            }
            if file_path(&app, "llm-model").is_none() {
                download_any(&app, QWEN_URLS, &m.join("qwen3-4b-instruct.gguf"), "l'IA de texte (2,5 Go)").await?;
            }
        }
        _ => return Err("IA inconnue".into()),
    }
    let st = ai_packs_status(app.clone());
    let ok = match pack.as_str() {
        "image" => st.image,
        "subtitles" => st.subtitles,
        _ => st.text,
    };
    if !ok {
        return Err("Installation incomplète : un fichier manque. Réessaie.".into());
    }
    Ok(st)
}

/// Supprime une IA intégrée (libère de la place).
#[tauri::command]
pub async fn remove_ai_pack(app: AppHandle, llm: State<'_, Llm>, pack: String) -> Result<PacksStatus, String> {
    let m = models_dir(&app);
    let b = bin_dir(&app);
    match pack.as_str() {
        "image" => {
            let _ = tokio::fs::remove_file(m.join("isnet-general-use.onnx")).await;
            let _ = tokio::fs::remove_file(m.join("lama.onnx")).await;
            let _ = tokio::fs::remove_dir_all(b.join("realesrgan")).await;
        }
        "subtitles" => {
            let _ = tokio::fs::remove_file(m.join("ggml-small.bin")).await;
            let _ = tokio::fs::remove_dir_all(b.join("whisper")).await;
        }
        "text" => {
            stop_llm(&llm).await;
            let _ = tokio::fs::remove_file(m.join("qwen3-4b-instruct.gguf")).await;
            let _ = tokio::fs::remove_dir_all(b.join("llama")).await;
        }
        _ => {}
    }
    Ok(ai_packs_status(app))
}

// ----- IA de texte intégrée : serveur llama.cpp lancé à la demande -----

#[derive(Default)]
pub struct Llm(AsyncMutex<Option<Child>>);

pub async fn stop_llm(llm: &Llm) {
    if let Some(mut c) = llm.0.lock().await.take() {
        let _ = c.kill().await;
    }
}

async fn healthy() -> bool {
    let Ok(c) = reqwest::Client::builder().timeout(Duration::from_secs(2)).build() else { return false };
    matches!(c.get(format!("http://127.0.0.1:{LLM_PORT}/health")).send().await, Ok(r) if r.status().is_success())
}

// ----- Mode économe : l'IA laisse de la place au reste du PC -----
use std::sync::atomic::{AtomicU8, Ordering};
/// 0 = économe (par défaut, un tiers des cœurs), 1 = normal, 2 = maximal
static AI_POWER: AtomicU8 = AtomicU8::new(0);

/// Nombre de cœurs donnés à l'IA selon le mode choisi.
pub fn ai_threads() -> usize {
    let n = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4);
    match AI_POWER.load(Ordering::Relaxed) {
        0 => (n / 3).max(2),
        1 => n.saturating_sub(1).max(2),
        _ => n.max(2),
    }
}

/// En mode économe, les programmes d'IA passent après les autres logiciels (priorité basse).
pub fn lower_priority(cmd: &mut tokio::process::Command) {
    #[cfg(windows)]
    {
        if AI_POWER.load(Ordering::Relaxed) == 0 {
            // CREATE_NO_WINDOW | BELOW_NORMAL_PRIORITY_CLASS
            cmd.creation_flags(0x0800_0000 | 0x0000_4000);
        }
    }
    #[cfg(not(windows))]
    let _ = cmd;
}

#[tauri::command]
pub async fn set_ai_power(app: AppHandle, mode: String) -> Result<(), String> {
    let v = match mode.as_str() { "normal" => 1, "max" => 2, _ => 0 };
    let old = AI_POWER.swap(v, Ordering::Relaxed);
    if old != v {
        // l'IA de texte redémarrera avec les nouveaux réglages à la prochaine demande
        stop_llm(&app.state::<Llm>()).await;
    }
    Ok(())
}

/// Démarre l'IA de texte intégrée si besoin et attend qu'elle soit prête.
/// Elle est arrêtée peu après la fin de la tâche (voir ai::BusyGuard).
pub async fn ensure_llm(app: &AppHandle) -> Result<(), String> {
    let llm = app.state::<Llm>();
    let mut guard = llm.0.lock().await;
    if let Some(c) = guard.as_mut() {
        if c.try_wait().ok().flatten().is_none() && healthy().await {
            return Ok(());
        }
        let _ = c.kill().await;
        *guard = None;
    }
    let exe = file_path(app, "llama-server").ok_or("L'IA de texte intégrée n'est pas installée (Paramètres > IA).")?;
    let model = file_path(app, "llm-model").ok_or("Le modèle de l'IA de texte est manquant (Paramètres > IA).")?;
    // Réglages récents d'abord (une seule conversation à la fois, sans réflexion, réutilisation
    // du début de la demande précédente). Une ancienne version du moteur ne les connaît pas :
    // elle s'arrête tout de suite, et on la relance avec les réglages de base.
    let mut last = String::new();
    for args in [llm_args(true), llm_args(false)] {
        let mut cmd = command(&exe);
        lower_priority(&mut cmd);
        cmd.arg("-m")
            .arg(&model)
            .args(&args)
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null());
        let mut child = cmd.spawn().map_err(|e| format!("Impossible de démarrer l'IA de texte : {e}"))?;
        let mut exited = false;
        for _ in 0..240 {
            if healthy().await {
                *guard = Some(child);
                return Ok(());
            }
            if let Ok(Some(status)) = child.try_wait() {
                last = format!("L'IA de texte s'est arrêtée au démarrage (code {:?}). Le PC manque peut-être de mémoire.", status.code());
                exited = true;
                break;
            }
            tokio::time::sleep(Duration::from_millis(500)).await;
        }
        if !exited {
            let _ = child.kill().await;
            return Err("L'IA de texte met trop de temps à démarrer.".into());
        }
    }
    Err(last)
}

/// Arguments du moteur llama.cpp.
pub(crate) fn llm_args(recent: bool) -> Vec<String> {
    let ctx = if AI_POWER.load(Ordering::Relaxed) == 0 { "8192" } else { "16384" };
    let mut a: Vec<String> = ["--host", "127.0.0.1", "--port", &LLM_PORT.to_string(), "-c", ctx, "-t", &ai_threads().to_string(), "--no-webui"]
        .iter()
        .map(|s| s.to_string())
        .collect();
    if recent {
        a.extend(["-np", "1", "--cache-reuse", "256", "--jinja", "--reasoning", "off"].map(String::from));
    }
    a
}

#[tauri::command]
pub async fn builtin_llm_start(app: AppHandle) -> Result<String, String> {
    let p = crate::ai::Provider { id: "docit-local".into(), kind: "openai".into(), base_url: format!("http://127.0.0.1:{LLM_PORT}/v1"), model: String::new() };
    let _busy = crate::ai::BusyGuard::new(&app, &p);
    ensure_llm(&app).await?;
    Ok(format!("http://127.0.0.1:{LLM_PORT}/v1"))
}

// ----- Programmes d'IA (agrandissement, transcription) -----

/// Lance Real-ESRGAN ou Whisper, avec la progression.
#[tauri::command]
pub async fn run_ai_program(
    app: AppHandle,
    jobs: State<'_, Jobs>,
    id: String,
    program: String,
    args: Vec<String>,
) -> Result<Vec<String>, String> {
    let (exe, extra): (PathBuf, Vec<String>) = match program.as_str() {
        "realesrgan" => {
            let exe = file_path(&app, "realesrgan").ok_or("L'IA d'agrandissement n'est pas installée (Paramètres > IA).")?;
            let models = exe.parent().map(|p| p.join("models")).unwrap_or_default();
            (exe, vec!["-m".into(), models.to_string_lossy().into_owned()])
        }
        "whisper" => {
            let exe = file_path(&app, "whisper").ok_or("L'IA de sous-titres n'est pas installée (Paramètres > IA).")?;
            let model = file_path(&app, "whisper-model").ok_or("Le modèle de transcription est manquant.")?;
            let threads = ai_threads();
            (exe, vec!["-m".into(), model.to_string_lossy().into_owned(), "-t".into(), threads.to_string(), "-pp".into()])
        }
        _ => return Err("Programme inconnu".into()),
    };
    let mut cmd = command(&exe);
    if let Some(dir) = exe.parent() {
        cmd.current_dir(dir);
    }
    lower_priority(&mut cmd);
    cmd.args(&extra).args(&args);
    run_job(app, &jobs, id, cmd, |line| {
        // "12.34%" (Real-ESRGAN) ou "progress = 42%" (Whisper)
        let t = line.trim();
        if let Some(pos) = t.find('%') {
            let num: String = t[..pos]
                .chars()
                .rev()
                .take_while(|c| c.is_ascii_digit() || *c == '.' || *c == ',')
                .collect::<Vec<_>>()
                .into_iter()
                .rev()
                .collect();
            if let Ok(v) = num.replace(',', ".").parse::<f64>() {
                return (Some(v.min(100.0)), None);
            }
        }
        (None, None)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::extract_all;
    use std::io::Write;

    /// Une archive piégée (« ../ », chemin absolu) ne doit rien écrire hors du dossier prévu.
    #[test]
    fn extract_stays_inside() {
        let tmp = std::env::temp_dir().join(format!("docit-zip-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&tmp);
        std::fs::create_dir_all(&tmp).unwrap();
        let zpath = tmp.join("a.zip");
        {
            let mut w = zip::ZipWriter::new(std::fs::File::create(&zpath).unwrap());
            let o = zip::write::SimpleFileOptions::default();
            for (name, data) in [("root/ok.txt", "ok"), ("root/sub/b.txt", "b"), ("root/../evil.txt", "x"), ("root/C:/evil2.txt", "x")] {
                w.start_file(name, o).unwrap();
                w.write_all(data.as_bytes()).unwrap();
            }
            w.finish().unwrap();
        }
        let dest = tmp.join("out");
        extract_all(&zpath, &dest).unwrap();
        assert_eq!(std::fs::read_to_string(dest.join("ok.txt")).unwrap(), "ok");
        assert!(dest.join("sub/b.txt").exists());
        assert!(!tmp.join("evil.txt").exists() && !dest.join("evil.txt").exists());
        let _ = std::fs::remove_dir_all(&tmp);
    }
}
