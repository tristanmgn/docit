//! Outils externes : ffmpeg (audio/vidéo) et qpdf.
//! Ils sont téléchargés automatiquement au premier usage dans le dossier de l'application.

use futures_util::StreamExt;
use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, State};
use tokio::io::{AsyncBufReadExt, AsyncRead, BufReader};
use tokio::process::Command;
use tokio::sync::oneshot;

#[cfg(windows)]
const EXE: &str = ".exe";
#[cfg(not(windows))]
const EXE: &str = "";

const FFMPEG_URL_WIN: &str =
    "https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip";

/// Tâches en cours (pour pouvoir les annuler).
#[derive(Default)]
pub struct Jobs(Mutex<HashMap<String, oneshot::Sender<()>>>);

#[derive(Serialize, Clone)]
struct Progress {
    id: String,
    percent: Option<f64>,
    message: String,
}

pub(crate) fn bin_dir(app: &AppHandle) -> PathBuf {
    crate::extra::data_root(app).join("bin")
}

/// Chemin de l'outil : celui de DocIt s'il existe, sinon celui installé sur le PC.
fn tool(app: &AppHandle, name: &str) -> Option<PathBuf> {
    let local = bin_dir(app).join(format!("{name}{EXE}"));
    if local.exists() {
        return Some(local);
    }
    let nested = bin_dir(app).join(name).join(format!("{name}{EXE}"));
    if nested.exists() {
        return Some(nested);
    }
    let path_var = std::env::var_os("PATH")?;
    std::env::split_paths(&path_var)
        .map(|d| d.join(format!("{name}{EXE}")))
        .find(|p| p.exists())
}

/// Met un texte entre apostrophes pour PowerShell. PowerShell considère aussi les apostrophes
/// typographiques (’ ‘ ‚ ‛) comme des apostrophes : on les double toutes, sinon un fichier
/// nommé « l’été.pdf » casse la commande (ou pourrait y glisser du code).
pub(crate) fn ps_quote(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    out.push('\'');
    for c in s.chars() {
        if matches!(c, '\'' | '\u{2018}' | '\u{2019}' | '\u{201A}' | '\u{201B}') { out.push(c); }
        out.push(c);
    }
    out.push('\'');
    out
}

pub(crate) fn command(program: &Path) -> Command {
    let mut cmd = Command::new(program);
    cmd.stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .env("PYTHONIOENCODING", "utf-8")
        .kill_on_drop(true);
    #[cfg(windows)]
    {
        // N'affiche pas de fenêtre noire de console.
        cmd.creation_flags(0x0800_0000);
    }
    cmd
}

#[derive(Serialize)]
pub struct ToolsStatus {
    ffmpeg: bool,
    qpdf: bool,
}

#[tauri::command]
pub fn tools_status(app: AppHandle) -> ToolsStatus {
    ToolsStatus {
        ffmpeg: tool(&app, "ffmpeg").is_some() && tool(&app, "ffprobe").is_some(),
        qpdf: tool(&app, "qpdf").is_some(),
    }
}

/// Télécharge dans un fichier ".part", puis le renomme seulement s'il est complet :
/// une coupure de connexion ne laisse jamais un outil abîmé.
pub(crate) async fn download(app: &AppHandle, url: &str, dest: &Path, label: &str) -> Result<(), String> {
    let part = PathBuf::from(format!("{}.part", dest.display()));
    let _ = tokio::fs::remove_file(&part).await;
    let res = download_to(app, url, &part, label).await;
    if res.is_ok() {
        tokio::fs::rename(&part, dest)
            .await
            .map_err(|e| e.to_string())?;
    } else {
        let _ = tokio::fs::remove_file(&part).await;
    }
    res
}

async fn download_to(app: &AppHandle, url: &str, dest: &Path, label: &str) -> Result<(), String> {
    match download_direct(app, url, dest, label).await {
        Ok(()) => Ok(()),
        Err(first) => {
            // Plan B sous Windows : PowerShell (utilise les réglages réseau de Windows).
            if cfg!(windows) {
                emit_msg(app, &format!("Nouvel essai de téléchargement de {label}"));
                let q = ps_quote;
                let script = format!(
                    "$ProgressPreference='SilentlyContinue';[Net.ServicePointManager]::SecurityProtocol='Tls12,Tls13';Invoke-WebRequest -UseBasicParsing -Uri {} -OutFile {}",
                    q(url),
                    q(&dest.to_string_lossy())
                );
                let out = command(Path::new("powershell.exe"))
                    .args([
                        "-NoProfile",
                        "-ExecutionPolicy",
                        "Bypass",
                        "-Command",
                        &script,
                    ])
                    .output()
                    .await
                    .map_err(|e| e.to_string())?;
                if out.status.success() && dest.exists() {
                    return Ok(());
                }
                return Err(format!(
                    "{first}\n\nPlan B : {}",
                    String::from_utf8_lossy(&out.stderr).trim()
                ));
            }
            Err(first)
        }
    }
}

fn error_chain(e: &dyn std::error::Error) -> String {
    let mut msg = e.to_string();
    let mut src = e.source();
    while let Some(s) = src {
        msg.push_str(&format!(" ({s})"));
        src = s.source();
    }
    msg
}

async fn download_direct(
    app: &AppHandle,
    url: &str,
    dest: &Path,
    label: &str,
) -> Result<(), String> {
    let client = reqwest::Client::builder()
        .user_agent("DocIt")
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client
        .get(url)
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|e| format!("Téléchargement de {label} impossible : {}", error_chain(&e)))?;
    let total = resp.content_length();
    let mut done: u64 = 0;
    let mut file = tokio::fs::File::create(dest)
        .await
        .map_err(|e| e.to_string())?;
    let mut stream = resp.bytes_stream();
    let mut last = -1i64;
    while let Some(chunk) = stream.next().await {
        let chunk = chunk
            .map_err(|e| format!("Téléchargement de {label} interrompu : {}", error_chain(&e)))?;
        tokio::io::AsyncWriteExt::write_all(&mut file, &chunk)
            .await
            .map_err(|e| e.to_string())?;
        done += chunk.len() as u64;
        let pct = total.map(|t| done as f64 * 100.0 / t as f64);
        let step = pct.map(|p| p as i64).unwrap_or((done / 1_000_000) as i64);
        if step != last {
            last = step;
            let _ = app.emit(
                "tools-progress",
                Progress {
                    id: "install".into(),
                    percent: pct,
                    message: format!("Téléchargement de {label} : {} Mo", done / 1_000_000),
                },
            );
        }
    }
    tokio::io::AsyncWriteExt::flush(&mut file)
        .await
        .map_err(|e| e.to_string())?;
    if let Some(t) = total {
        if done < t {
            return Err(format!(
                "Téléchargement de {label} incomplet ({} Mo sur {} Mo) : vérifie ta connexion.",
                done / 1_000_000,
                t / 1_000_000
            ));
        }
    }
    Ok(())
}

/// Vérifie qu'un outil démarre vraiment (un fichier abîmé échoue tout de suite).
async fn tool_works(path: &Path, arg: &str) -> bool {
    let run = command(path)
        .arg(arg)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
    matches!(tokio::time::timeout(std::time::Duration::from_secs(90), run).await, Ok(Ok(s)) if s.success())
}

/// Télécharge les composants demandés : "video" (ffmpeg) et/ou "pdf" (qpdf).
#[tauri::command]
pub async fn install_tools(
    app: AppHandle,
    components: Option<Vec<String>>,
) -> Result<ToolsStatus, String> {
    let comps = components.unwrap_or_else(|| vec!["video".into()]);
    let dir = bin_dir(&app);
    tokio::fs::create_dir_all(&dir)
        .await
        .map_err(|e| e.to_string())?;

    if comps.iter().any(|c| c == "video") {
        // Un outil déjà présent mais abîmé est supprimé puis retéléchargé.
        for (name, arg) in [
            ("ffmpeg", "-version"),
            ("ffprobe", "-version"),
        ] {
            let own = dir.join(format!("{name}{EXE}"));
            if own.exists() {
                emit_msg(&app, &format!("Vérification de {name}"));
                if !tool_works(&own, arg).await {
                    let _ = tokio::fs::remove_file(&own).await;
                }
            }
        }
        if tool(&app, "ffmpeg").is_none() || tool(&app, "ffprobe").is_none() {
            if !cfg!(windows) {
                return Err(
                    "Installe ffmpeg avec le gestionnaire de paquets de ton système.".into(),
                );
            }
            let zip_path = dir.join("ffmpeg.zip");
            download(&app, FFMPEG_URL_WIN, &zip_path, "ffmpeg").await?;
            emit_msg(&app, "Décompression de ffmpeg");
            let (d, z) = (dir.clone(), zip_path.clone());
            tokio::task::spawn_blocking(move || extract_ffmpeg(&z, &d))
                .await
                .map_err(|e| e.to_string())??;
            let _ = tokio::fs::remove_file(&zip_path).await;
            for (name, arg) in [("ffmpeg", "-version"), ("ffprobe", "-version")] {
                let p = dir.join(format!("{name}{EXE}"));
                if !tool_works(&p, arg).await {
                    let _ = tokio::fs::remove_file(&p).await;
                    return Err(format!("{name} a été téléchargé mais ne démarre pas (fichier abîmé ou bloqué par l'antivirus). Réessaie."));
                }
            }
        }
    }

    if comps.iter().any(|c| c == "pdf") && tool(&app, "qpdf").is_none() {
        if !cfg!(windows) {
            return Err("Installe qpdf avec le gestionnaire de paquets de ton système.".into());
        }
        emit_msg(&app, "Recherche de la dernière version de qpdf");
        let url = latest_asset("qpdf/qpdf", "msvc64.zip").await?;
        let zip_path = dir.join("qpdf.zip");
        download(&app, &url, &zip_path, "qpdf").await?;
        emit_msg(&app, "Décompression de qpdf");
        let (d, z) = (dir.join("qpdf"), zip_path.clone());
        tokio::task::spawn_blocking(move || extract_bin_folder(&z, &d))
            .await
            .map_err(|e| e.to_string())??;
        let _ = tokio::fs::remove_file(&zip_path).await;
    }

    Ok(tools_status(app))
}

/// Supprime puis réinstalle des composants (utile si un outil est abîmé).
#[tauri::command]
pub async fn reinstall_tools(
    app: AppHandle,
    components: Vec<String>,
) -> Result<ToolsStatus, String> {
    let dir = bin_dir(&app);
    for c in &components {
        match c.as_str() {
            "video" => {
                for n in ["ffmpeg", "ffprobe"] {
                    let _ = tokio::fs::remove_file(dir.join(format!("{n}{EXE}"))).await;
                }
            }
            "pdf" => {
                let _ = tokio::fs::remove_dir_all(dir.join("qpdf")).await;
            }
            _ => {}
        }
    }
    install_tools(app, Some(components)).await
}

pub(crate) fn emit_msg(app: &AppHandle, msg: &str) {
    let _ = app.emit(
        "tools-progress",
        Progress {
            id: "install".into(),
            percent: None,
            message: msg.into(),
        },
    );
}

/// Trouve l'adresse d'un fichier dans la dernière version publiée d'un projet GitHub.
pub(crate) async fn latest_asset(repo: &str, suffix: &str) -> Result<String, String> {
    find_asset(repo, &[suffix]).await
}

/// Cherche, dans les dernières versions publiées d'un projet GitHub, le premier fichier
/// dont le nom contient tous les morceaux demandés (le dernier doit terminer le nom).
/// Certaines versions récentes n'ont pas les fichiers Windows : on regarde donc plusieurs versions.
pub(crate) async fn find_asset(repo: &str, parts: &[&str]) -> Result<String, String> {
    let client = reqwest::Client::builder()
        .user_agent("DocIt")
        .timeout(std::time::Duration::from_secs(30))
        .build()
        .map_err(|e| e.to_string())?;
    let matches = |n: &str| {
        let n = n.to_lowercase();
        parts.iter().enumerate().all(|(i, p)| {
            let p = p.to_lowercase();
            if i + 1 == parts.len() { n.ends_with(&p) } else { n.contains(&p) }
        })
    };
    let pick = |rel: &serde_json::Value| -> Option<String> {
        rel["assets"].as_array()?.iter()
            .find(|x| x["name"].as_str().is_some_and(|n| matches(n)))
            .and_then(|x| x["browser_download_url"].as_str().map(String::from))
    };
    let mut api_msg = String::new();
    // 1. la dernière version
    if let Ok(r) = client.get(format!("https://api.github.com/repos/{repo}/releases/latest")).send().await {
        if let Ok(json) = r.json::<serde_json::Value>().await {
            if let Some(u) = pick(&json) { return Ok(u); }
            if let Some(m) = json["message"].as_str() { api_msg = m.to_string(); }
        }
    }
    // 2. les 100 dernières versions
    let r = client
        .get(format!("https://api.github.com/repos/{repo}/releases?per_page=100"))
        .send()
        .await
        .map_err(|e| format!("Impossible de joindre GitHub pour {repo} : {e}"))?;
    let json: serde_json::Value = r.json().await.map_err(|e| e.to_string())?;
    if let Some(list) = json.as_array() {
        for rel in list {
            if rel["draft"].as_bool() == Some(true) { continue; }
            if let Some(u) = pick(rel) { return Ok(u); }
        }
    } else if let Some(m) = json["message"].as_str() {
        api_msg = m.to_string();
    }
    if api_msg.to_lowercase().contains("rate limit") {
        return Err("GitHub limite le nombre de téléchargements par heure. Réessaie dans une heure.".into());
    }
    Err(format!(
        "Fichier introuvable pour {repo}{}. Réessaie plus tard, ou signale le problème depuis Paramètres.",
        if api_msg.is_empty() { String::new() } else { format!(" ({api_msg})") }
    ))
}

/// Extrait tout le contenu du dossier "bin/" d'une archive.
fn extract_bin_folder(zip_path: &Path, dest: &Path) -> Result<(), String> {
    std::fs::create_dir_all(dest).map_err(|e| e.to_string())?;
    let file = std::fs::File::open(zip_path).map_err(|e| e.to_string())?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| e.to_string())?;
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(|e| e.to_string())?;
        let name = entry.name().map_err(|e| e.to_string())?.replace('\\', "/");
        if let Some(pos) = name.find("/bin/") {
            let rel = &name[pos + 5..];
            if rel.is_empty() || rel.contains('/') || entry.is_dir() {
                continue;
            }
            let mut out = std::fs::File::create(dest.join(rel)).map_err(|e| e.to_string())?;
            std::io::copy(&mut entry, &mut out).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

fn extract_ffmpeg(zip_path: &Path, dir: &Path) -> Result<(), String> {
    let file = std::fs::File::open(zip_path).map_err(|e| e.to_string())?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| e.to_string())?;
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(|e| e.to_string())?;
        let name = entry.name().map_err(|e| e.to_string())?.replace('\\', "/");
        for wanted in ["bin/ffmpeg.exe", "bin/ffprobe.exe"] {
            if name.ends_with(wanted) {
                let out_name = wanted.trim_start_matches("bin/");
                let mut out =
                    std::fs::File::create(dir.join(out_name)).map_err(|e| e.to_string())?;
                std::io::copy(&mut entry, &mut out).map_err(|e| e.to_string())?;
            }
        }
    }
    Ok(())
}

/// Lit les lignes d'un flux et appelle `f` pour chacune.
async fn lines<R: AsyncRead + Unpin>(r: R, mut f: impl FnMut(String)) {
    let mut reader = BufReader::new(r);
    let mut buf = Vec::new();
    loop {
        buf.clear();
        match reader.read_until(b'\n', &mut buf).await {
            Ok(0) | Err(_) => break,
            Ok(_) => {
                for part in String::from_utf8_lossy(&buf).split('\r') {
                    let t = part.trim();
                    if !t.is_empty() {
                        f(t.to_string());
                    }
                }
            }
        }
    }
}

/// Lance un programme, envoie la progression à l'interface, et renvoie les lignes "résultat".
pub(crate) async fn run_job(
    app: AppHandle,
    jobs: &Jobs,
    id: String,
    mut cmd: Command,
    parse: impl Fn(&str) -> (Option<f64>, Option<String>) + Send + Sync + 'static,
) -> Result<Vec<String>, String> {
    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Lancement impossible : {e}"))?;
    let stdout = child.stdout.take().unwrap();
    let stderr = child.stderr.take().unwrap();
    let (tx, rx) = oneshot::channel();
    jobs.0.lock().unwrap().insert(id.clone(), tx);

    let parse = std::sync::Arc::new(parse);
    let parse_err = parse.clone();
    let app2 = app.clone();
    let id2 = id.clone();
    let app3 = app.clone();
    let id3 = id.clone();
    let out_task = tokio::spawn(async move {
        let mut results = Vec::new();
        lines(stdout, |line| {
            let (pct, result) = parse(&line);
            if let Some(r) = result {
                results.push(r);
            } else {
                let _ = app2.emit(
                    "job-progress",
                    Progress {
                        id: id2.clone(),
                        percent: pct,
                        message: line,
                    },
                );
            }
        })
        .await;
        results
    });
    let err_task = tokio::spawn(async move {
        let mut last = Vec::<String>::new();
        lines(stderr, |line| {
            // Certains programmes affichent leur progression sur la sortie d'erreur.
            if let (Some(p), None) = parse_err(&line) {
                let _ = app3.emit("job-progress", Progress { id: id3.clone(), percent: Some(p), message: String::new() });
                return;
            }
            last.push(line);
            if last.len() > 8 {
                last.remove(0);
            }
        })
        .await;
        last
    });

    let status = tokio::select! {
        s = child.wait() => s.map_err(|e| e.to_string())?,
        _ = rx => {
            let _ = child.kill().await;
            jobs.0.lock().unwrap().remove(&id);
            return Err("Annulé".into());
        }
    };
    jobs.0.lock().unwrap().remove(&id);
    let results = out_task.await.unwrap_or_default();
    let errors = err_task.await.unwrap_or_default();
    if status.success() {
        Ok(results)
    } else {
        let useful: Vec<_> = errors
            .iter()
            .filter(|l| l.contains("ERROR") || l.contains("Error") || l.contains("error"))
            .cloned()
            .collect();
        let msg = if useful.is_empty() {
            errors.join("\n")
        } else {
            useful.join("\n")
        };
        Err(if msg.is_empty() {
            "Le traitement a échoué.".into()
        } else {
            msg
        })
    }
}

#[tauri::command]
pub fn cancel_job(jobs: State<'_, Jobs>, id: String) {
    if let Some(tx) = jobs.0.lock().unwrap().remove(&id) {
        let _ = tx.send(());
    }
}

/// Durée d'un fichier audio/vidéo en secondes.
#[tauri::command]
pub async fn media_duration(app: AppHandle, path: String) -> Result<f64, String> {
    let exe = tool(&app, "ffprobe").ok_or("ffprobe n'est pas installé")?;
    let out = command(&exe)
        .args([
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "default=nw=1:nk=1",
        ])
        .arg(&path)
        .output()
        .await
        .map_err(|e| e.to_string())?;
    String::from_utf8_lossy(&out.stdout)
        .trim()
        .parse()
        .map_err(|_| "Durée inconnue".into())
}

/// Images par seconde, largeur, hauteur et durée de la première piste vidéo.
pub(crate) async fn probe(app: &AppHandle, path: &str) -> Result<serde_json::Value, String> {
    let exe = tool(app, "ffprobe").ok_or("ffprobe n'est pas installé")?;
    let out = command(&exe)
        .args(["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height,avg_frame_rate,r_frame_rate,nb_frames:format=duration", "-of", "json"])
        .arg(path)
        .output()
        .await
        .map_err(|e| e.to_string())?;
    let v: serde_json::Value = serde_json::from_slice(&out.stdout).map_err(|_| "Fichier vidéo illisible".to_string())?;
    let st = &v["streams"][0];
    let rate = |s: &str| -> Option<f64> {
        let (a, b) = s.split_once('/')?;
        let (a, b) = (a.parse::<f64>().ok()?, b.parse::<f64>().ok()?);
        (b > 0.0 && a > 0.0).then(|| a / b)
    };
    let fps = st["avg_frame_rate"].as_str().and_then(rate).or_else(|| st["r_frame_rate"].as_str().and_then(rate));
    Ok(serde_json::json!({
        "width": st["width"], "height": st["height"], "fps": fps,
        "duration": v["format"]["duration"].as_str().and_then(|d| d.parse::<f64>().ok()),
    }))
}

/// Lance ffmpeg avec les arguments donnés par l'interface (conversion, compression, découpe).
#[tauri::command]
pub async fn run_ffmpeg(
    app: AppHandle,
    jobs: State<'_, Jobs>,
    id: String,
    args: Vec<String>,
    duration: Option<f64>,
) -> Result<Vec<String>, String> {
    let exe = tool(&app, "ffmpeg").ok_or("ffmpeg n'est pas installé")?;
    let mut cmd = command(&exe);
    cmd.args(["-hide_banner", "-y", "-nostats", "-progress", "pipe:1"]);
    cmd.args(&args);
    run_job(app, &jobs, id, cmd, move |line| {
        if let Some(v) = line
            .strip_prefix("out_time_us=")
            .or_else(|| line.strip_prefix("out_time_ms="))
        {
            if let (Ok(us), Some(d)) = (v.parse::<f64>(), duration) {
                if d > 0.0 {
                    return (Some((us / 1_000_000.0 / d * 100.0).min(100.0)), None);
                }
            }
        }
        (None, None)
    })
    .await
}

// =====================================================================
// Autres programmes (qpdf, LibreOffice, Edge, PowerShell)
// =====================================================================

/// Cherche un programme connu sur l'ordinateur.
fn find_known(app: &AppHandle, name: &str) -> Option<PathBuf> {
    match name {
        "qpdf" | "ffmpeg" | "ffprobe" => tool(app, name),
        "powershell" => Some(PathBuf::from(if cfg!(windows) {
            "powershell.exe"
        } else {
            "pwsh"
        })),
        "soffice" => {
            let mut c: Vec<PathBuf> = Vec::new();
            for var in ["ProgramFiles", "ProgramFiles(x86)", "ProgramW6432"] {
                if let Some(base) = std::env::var_os(var) {
                    c.push(
                        PathBuf::from(base)
                            .join("LibreOffice")
                            .join("program")
                            .join("soffice.exe"),
                    );
                }
            }
            c.push(PathBuf::from("/usr/bin/soffice"));
            c.push(PathBuf::from(
                "/Applications/LibreOffice.app/Contents/MacOS/soffice",
            ));
            c.into_iter().find(|p| p.exists())
        }
        "msedge" => {
            let mut c: Vec<PathBuf> = Vec::new();
            for var in ["ProgramFiles(x86)", "ProgramFiles"] {
                if let Some(base) = std::env::var_os(var) {
                    c.push(
                        PathBuf::from(base)
                            .join("Microsoft")
                            .join("Edge")
                            .join("Application")
                            .join("msedge.exe"),
                    );
                }
            }
            c.push(PathBuf::from("/usr/bin/google-chrome"));
            c.push(PathBuf::from("/usr/bin/chromium"));
            c.into_iter().find(|p| p.exists())
        }
        "winfr" => {
            let mut c: Vec<PathBuf> = Vec::new();
            if let Some(w) = std::env::var_os("SystemRoot") {
                c.push(PathBuf::from(w).join("System32").join("winfr.exe"));
            }
            if let Some(l) = std::env::var_os("LOCALAPPDATA") {
                c.push(
                    PathBuf::from(l)
                        .join("Microsoft")
                        .join("WindowsApps")
                        .join("winfr.exe"),
                );
            }
            c.into_iter().find(|p| p.exists())
        }
        _ => None,
    }
}

#[tauri::command]
pub fn find_program(app: AppHandle, name: String) -> Option<String> {
    find_known(&app, &name).map(|p| p.to_string_lossy().into_owned())
}

#[derive(Serialize)]
pub struct ProgramOutput {
    code: i32,
    stdout: String,
    stderr: String,
}

/// Lance un programme connu et attend la fin.
#[tauri::command]
pub async fn run_program(
    app: AppHandle,
    name: String,
    args: Vec<String>,
) -> Result<ProgramOutput, String> {
    let exe = find_known(&app, &name).ok_or_else(|| format!("{name} n'est pas installé"))?;
    let out = command(&exe)
        .args(&args)
        .output()
        .await
        .map_err(|e| format!("Lancement de {name} impossible : {e}"))?;
    Ok(ProgramOutput {
        code: out.status.code().unwrap_or(-1),
        stdout: String::from_utf8_lossy(&out.stdout).into_owned(),
        stderr: String::from_utf8_lossy(&out.stderr).into_owned(),
    })
}

/// Lecteurs disponibles (C:\, D:\).
#[tauri::command]
pub fn list_drives() -> Vec<String> {
    if cfg!(windows) {
        ('A'..='Z')
            .map(|c| format!("{c}:\\"))
            .filter(|d| Path::new(d).exists())
            .collect()
    } else {
        vec!["/".into()]
    }
}

/// Renomme des fichiers (liste de paires [ancien, nouveau]).
#[tauri::command]
pub fn rename_files(pairs: Vec<(String, String)>) -> Result<usize, String> {
    // Vérifie d'abord qu'aucun nouveau nom n'existe déjà.
    for (from, to) in &pairs {
        if from != to && Path::new(to).exists() {
            return Err(format!("Le fichier « {to} » existe déjà."));
        }
    }
    let mut n = 0;
    for (from, to) in &pairs {
        if from != to {
            std::fs::rename(from, to).map_err(|e| format!("« {from} » : {e}"))?;
            n += 1;
        }
    }
    Ok(n)
}

/// Dossier temporaire de DocIt.
#[tauri::command]
pub fn temp_dir() -> String {
    let d = std::env::temp_dir().join("DocIt");
    let _ = std::fs::create_dir_all(&d);
    d.to_string_lossy().into_owned()
}

/// Supprime un fichier temporaire.
#[tauri::command]
pub fn remove_file(path: String) -> Result<(), String> {
    std::fs::remove_file(path).map_err(|e| e.to_string())
}
