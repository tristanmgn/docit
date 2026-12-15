// Scanner avec le téléphone : DocIt ouvre une petite page web sur le réseau Wi-Fi de la maison.
// Le téléphone y accède en scannant un QR code, prend des photos et les envoie à DocIt.
// Un code secret dans l'adresse empêche les autres appareils d'envoyer des fichiers.

use serde::Serialize;
use std::collections::hash_map::RandomState;
use std::hash::{BuildHasher, Hasher};
use std::net::{IpAddr, UdpSocket};
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio::sync::Mutex;

#[derive(Default)]
pub struct Phone(Mutex<Option<tokio::task::JoinHandle<()>>>);

#[derive(Serialize, Clone)]
pub struct PhoneInfo { url: String, ip: String }

#[derive(Serialize, Clone)]
struct Photo { path: String, name: String, size: usize }

const PAGE: &str = include_str!("phone.html");
const MAX: usize = 40 * 1024 * 1024;

/// Code secret de 128 bits tiré au hasard par Windows (impossible à deviner depuis le réseau).
fn token() -> String {
    let mut b = [0u8; 16];
    if getrandom::getrandom(&mut b).is_err() {
        // secours très improbable : hachage avec des clés aléatoires du système
        let mut h = RandomState::new().build_hasher();
        h.write_u128(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_nanos());
        b[..8].copy_from_slice(&h.finish().to_le_bytes());
        let mut h2 = RandomState::new().build_hasher();
        h2.write_u64(u64::from_le_bytes(b[..8].try_into().unwrap()));
        b[8..].copy_from_slice(&h2.finish().to_le_bytes());
    }
    b.iter().map(|x| format!("{x:02x}")).collect()
}

/// Comparaison en temps constant (ne laisse pas deviner le code morceau par morceau).
fn same(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

/// Nombre maximum de photos par session (évite qu'un appareil remplisse le disque).
const MAX_PHOTOS: u32 = 500;

/// Adresse de ce PC sur le réseau local (aucune donnée n'est envoyée sur Internet).
fn local_ip() -> Option<IpAddr> {
    let s = UdpSocket::bind("0.0.0.0:0").ok()?;
    s.connect("8.8.8.8:80").ok()?;
    s.local_addr().ok().map(|a| a.ip())
}

#[tauri::command]
pub async fn phone_start(app: AppHandle, state: tauri::State<'_, Phone>) -> Result<PhoneInfo, String> {
    if let Some(h) = state.0.lock().await.take() { h.abort(); }
    let ip = local_ip().ok_or("Ce PC n'est connecté à aucun réseau. Connecte-le au même Wi-Fi que ton téléphone.")?;
    let mut listener = None;
    for port in 39300..39320 {
        if let Ok(l) = TcpListener::bind(("0.0.0.0", port)).await { listener = Some(l); break; }
    }
    let listener = listener.ok_or("Impossible d'ouvrir la connexion pour le téléphone.")?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let tok = token();
    let dir = std::env::temp_dir().join("DocIt").join(format!("phone-{}", &tok[..8]));
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let t2 = tok.clone();
    let handle = tokio::spawn(async move {
        let mut n = 0u32;
        loop {
            let Ok((mut sock, _)) = listener.accept().await else { continue };
            n += 1;
            let (app, tok, dir) = (app.clone(), t2.clone(), dir.clone());
            let idx = n;
            tokio::spawn(async move { let _ = serve(&mut sock, &app, &tok, &dir, idx).await; });
        }
    });
    *state.0.lock().await = Some(handle);
    Ok(PhoneInfo { url: format!("http://{ip}:{port}/?t={tok}"), ip: ip.to_string() })
}

#[tauri::command]
pub async fn phone_stop(state: tauri::State<'_, Phone>) -> Result<(), String> {
    if let Some(h) = state.0.lock().await.take() { h.abort(); }
    Ok(())
}

async fn serve(sock: &mut tokio::net::TcpStream, app: &AppHandle, tok: &str, dir: &std::path::Path, idx: u32) -> std::io::Result<()> {
    // lecture de l'en-tête
    let mut buf = Vec::with_capacity(8192);
    let mut tmp = [0u8; 8192];
    let head_end = loop {
        let n = tokio::time::timeout(std::time::Duration::from_secs(20), sock.read(&mut tmp)).await.map_err(|_| std::io::ErrorKind::TimedOut)??;
        if n == 0 { return Ok(()) }
        buf.extend_from_slice(&tmp[..n]);
        if let Some(p) = buf.windows(4).position(|w| w == b"\r\n\r\n") { break p + 4 }
        if buf.len() > 64 * 1024 { return Ok(()) }
    };
    let head = String::from_utf8_lossy(&buf[..head_end]).to_string();
    let mut lines = head.lines();
    let first = lines.next().unwrap_or_default().to_string();
    let mut parts = first.split_whitespace();
    let method = parts.next().unwrap_or_default();
    let target = parts.next().unwrap_or_default();
    let header = |name: &str| head.lines().find_map(|l| {
        let (k, v) = l.split_once(':')?;
        (k.trim().eq_ignore_ascii_case(name)).then(|| v.trim().to_string())
    });
    let (path, query) = target.split_once('?').unwrap_or((target, ""));
    let ok_token = query.split('&').any(|kv| kv.strip_prefix("t=").is_some_and(|t| same(t, tok)));
    if !ok_token {
        return reply(sock, "403 Forbidden", "text/plain; charset=utf-8", "Lien expiré : scanne à nouveau le QR code affiché dans DocIt.".as_bytes()).await;
    }
    match (method, path) {
        ("GET", "/") => reply(sock, "200 OK", "text/html; charset=utf-8", PAGE.as_bytes()).await,
        ("POST", "/upload") => {
            if idx > MAX_PHOTOS { return reply(sock, "429 Too Many Requests", "text/plain; charset=utf-8", "Trop de photos pour cette session.".as_bytes()).await }
            let len: usize = header("content-length").and_then(|v| v.parse().ok()).unwrap_or(0);
            if len == 0 || len > MAX { return reply(sock, "413 Payload Too Large", "text/plain", b"Fichier trop gros").await }
            let mut body = buf[head_end..].to_vec();
            while body.len() < len {
                let n = tokio::time::timeout(std::time::Duration::from_secs(60), sock.read(&mut tmp)).await.map_err(|_| std::io::ErrorKind::TimedOut)??;
                if n == 0 { break }
                body.extend_from_slice(&tmp[..n]);
            }
            // Envoi coupé en route (Wi-Fi perdu) : on ne garde pas une photo à moitié reçue.
            if body.len() < len { return reply(sock, "400 Bad Request", "text/plain; charset=utf-8", "Envoi interrompu : réessaie.".as_bytes()).await }
            body.truncate(len);
            let ext = match header("content-type").unwrap_or_default().as_str() {
                "image/png" => "png",
                "image/webp" => "webp",
                "image/heic" | "image/heif" => "heic",
                _ => "jpg",
            };
            let name = format!("Photo {:02}.{ext}", idx);
            let file = dir.join(format!("{}-{}", std::process::id(), name));
            tokio::fs::write(&file, &body).await?;
            let _ = app.emit("phone-photo", Photo { path: file.to_string_lossy().into_owned(), name, size: body.len() });
            if let Some(w) = app.get_webview_window("main") { let _ = w.request_user_attention(Some(tauri::UserAttentionType::Informational)); }
            reply(sock, "200 OK", "application/json", b"{\"ok\":true}").await
        }
        _ => reply(sock, "404 Not Found", "text/plain", b"").await,
    }
}

async fn reply(sock: &mut tokio::net::TcpStream, status: &str, ctype: &str, body: &[u8]) -> std::io::Result<()> {
    let head = format!("HTTP/1.1 {status}\r\nContent-Type: {ctype}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n", body.len());
    sock.write_all(head.as_bytes()).await?;
    sock.write_all(body).await?;
    sock.flush().await
}

#[derive(Serialize, Clone, serde::Deserialize)]
pub struct Hotspot { ssid: String, pass: String }

/// Allume le point d'accès mobile de Windows : le téléphone se connecte directement au PC,
/// sans avoir besoin d'être sur le même Wi-Fi. L'adresse du PC est alors 192.168.137.1.
#[tauri::command]
pub async fn phone_hotspot() -> Result<Hotspot, String> {
    #[cfg(windows)]
    {
        const PS: &str = r#"
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
function Await($op, [Type]$t) { $task = $asTask.MakeGenericMethod($t).Invoke($null, @($op)); $task.Wait(-1) | Out-Null; $task.Result }
$null = [Windows.Networking.Connectivity.NetworkInformation,Windows.Networking.Connectivity,ContentType=WindowsRuntime]
$null = [Windows.Networking.NetworkOperators.NetworkOperatorTetheringManager,Windows.Networking.NetworkOperators,ContentType=WindowsRuntime]
$cp = [Windows.Networking.Connectivity.NetworkInformation]::GetInternetConnectionProfile()
if (-not $cp) { Write-Output 'ERR:NOCONN'; exit }
$tm = [Windows.Networking.NetworkOperators.NetworkOperatorTetheringManager]::CreateFromConnectionProfile($cp)
if ($tm.TetheringOperationalState -ne 'On') {
  $r = Await ($tm.StartTetheringAsync()) ([Windows.Networking.NetworkOperators.NetworkOperatorTetheringOperationResult])
  if ($r.Status -ne 'Success') { Write-Output ('ERR:' + $r.Status + ' ' + $r.AdditionalErrorMessage); exit }
}
$c = $tm.GetCurrentAccessPointConfiguration()
Write-Output ('OK:' + (@{ ssid = $c.Ssid; pass = $c.Passphrase } | ConvertTo-Json -Compress))
"#;
        let out = crate::tools::command(std::path::Path::new("powershell"))
            .args(["-NoProfile", "-NonInteractive", "-InputFormat", "None", "-ExecutionPolicy", "Bypass", "-Command", PS])
            .output()
            .await
            .map_err(|e| e.to_string())?;
        let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if let Some(json) = text.lines().find_map(|l| l.strip_prefix("OK:")) {
            return serde_json::from_str(json).map_err(|e| e.to_string());
        }
        let why = text.lines().find_map(|l| l.strip_prefix("ERR:")).unwrap_or("").to_string();
        if why == "NOCONN" {
            return Err("Le point d'accès de Windows a besoin que ce PC soit connecté à Internet (câble ou Wi-Fi).".into());
        }
        Err(format!("Windows n'a pas pu allumer le point d'accès mobile ({}). Tu peux l'allumer toi-même : Paramètres Windows > Réseau et Internet > Point d'accès sans fil mobile.", if why.is_empty() { String::from_utf8_lossy(&out.stderr).lines().next().unwrap_or("").to_string() } else { why }))
    }
    #[cfg(not(windows))]
    { Err("Disponible sous Windows uniquement.".into()) }
}
