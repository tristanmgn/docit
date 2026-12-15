// Comptes connectés (Google Drive, OneDrive, Dropbox, Box) : connexion OAuth dans le navigateur,
// jetons rangés dans le gestionnaire d'identification de Windows, et appels aux services.

use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::time::{Duration, Instant};
use tauri::AppHandle;
use tauri_plugin_opener::OpenerExt;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::sync::Mutex;

/// Port fixe de retour après la connexion (à déclarer chez chaque service : http://localhost:39400/callback).
pub const REDIRECT_PORT: u16 = 39400;
const KEYRING_SERVICE: &str = "DocIt";

/// Identifiants des applications DocIt chez chaque service, ajoutés au moment de la construction
/// (secrets GitHub) ; sinon l'utilisateur peut les saisir dans les paramètres.
#[tauri::command]
pub fn cloud_builtin_ids() -> HashMap<&'static str, &'static str> {
    let mut m = HashMap::new();
    let pairs = [
        ("google", option_env!("DOCIT_GOOGLE_CLIENT_ID")),
        ("google_secret", option_env!("DOCIT_GOOGLE_CLIENT_SECRET")),
        ("microsoft", option_env!("DOCIT_MICROSOFT_CLIENT_ID")),
        ("dropbox", option_env!("DOCIT_DROPBOX_CLIENT_ID")),
        ("box", option_env!("DOCIT_BOX_CLIENT_ID")),
        ("box_secret", option_env!("DOCIT_BOX_CLIENT_SECRET")),
        ("notion", option_env!("DOCIT_NOTION_CLIENT_ID")),
        ("notion_secret", option_env!("DOCIT_NOTION_CLIENT_SECRET")),
        ("slack", option_env!("DOCIT_SLACK_CLIENT_ID")),
        ("slack_secret", option_env!("DOCIT_SLACK_CLIENT_SECRET")),
    ];
    for (k, v) in pairs { if let Some(v) = v { if !v.is_empty() { m.insert(k, v); } } }
    m
}

#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct OAuthCfg {
    id: String,              // id du compte (ex. « google »)
    auth_url: String,
    token_url: String,
    client_id: String,
    client_secret: Option<String>,
    scopes: String,
    #[serde(default)]
    extra: HashMap<String, String>, // paramètres en plus pour la page de connexion
    #[serde(default)]
    basic_auth: bool,        // jeton demandé avec l'identifiant dans l'en-tête (Notion)
    #[serde(default)]
    json_body: bool,         // jeton demandé en JSON (Notion)
}

#[derive(Default)]
pub struct Cloud(Mutex<HashMap<String, (String, Instant)>>); // id → (jeton d'accès, expiration)

fn rand_str(n: usize) -> String {
    let mut b = vec![0u8; n];
    getrandom::getrandom(&mut b).expect("random");
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(b)
}

fn entry(id: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEYRING_SERVICE, &format!("cloud-{id}")).map_err(|e| e.to_string())
}

fn http() -> reqwest::Client {
    reqwest::Client::builder().user_agent("DocIt").timeout(Duration::from_secs(300)).build().unwrap_or_default()
}

/// Attend le retour du navigateur sur http://localhost:39400/callback (IPv4 ou IPv6) et renvoie les paramètres.
async fn wait_callback(listener: tokio::net::TcpListener, listener6: Option<tokio::net::TcpListener>, state: &str) -> Result<HashMap<String, String>, String> {
    let deadline = Instant::now() + Duration::from_secs(300);
    loop {
        let left = deadline.saturating_duration_since(Instant::now());
        if left.is_zero() { return Err("Connexion annulée : le temps est écoulé.".into()); }
        let accept = async {
            match &listener6 {
                Some(l6) => tokio::select! { a = listener.accept() => a, b = l6.accept() => b },
                None => listener.accept().await,
            }
        };
        let (mut sock, _) = tokio::time::timeout(left, accept).await
            .map_err(|_| "Connexion annulée : le temps est écoulé.".to_string())?
            .map_err(|e| e.to_string())?;
        let mut buf = vec![0u8; 16384];
        let n = sock.read(&mut buf).await.unwrap_or(0);
        let req = String::from_utf8_lossy(&buf[..n]).to_string();
        let target = req.split_whitespace().nth(1).unwrap_or("").to_string();
        if !target.starts_with("/callback") {
            let _ = sock.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").await;
            continue;
        }
        let query = target.split_once('?').map(|x| x.1).unwrap_or("");
        let params: HashMap<String, String> = url_decode_pairs(query);
        let ok = params.get("state").map(|s| s == state).unwrap_or(false) && params.contains_key("code");
        let page = if ok {
            "<h2>C'est connecté.</h2><p>Tu peux fermer cette page et revenir dans DocIt.</p>"
        } else {
            "<h2>La connexion n'a pas abouti.</h2><p>Reviens dans DocIt et réessaie.</p>"
        };
        let html = format!("<!doctype html><meta charset=utf-8><title>DocIt</title><body style=\"font-family:system-ui,sans-serif;text-align:center;padding:60px;color:#1b1f24\">{page}</body>");
        let _ = sock.write_all(format!("HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{html}", html.len()).as_bytes()).await;
        let _ = sock.flush().await;
        if params.get("state").map(|s| s == state).unwrap_or(false) {
            if let Some(err) = params.get("error") {
                return Err(if err == "access_denied" { "Connexion refusée.".into() } else { format!("Le service a refusé la connexion : {err}") });
            }
            if ok { return Ok(params); }
        }
    }
}

fn url_decode_pairs(q: &str) -> HashMap<String, String> {
    q.split('&').filter_map(|kv| {
        let (k, v) = kv.split_once('=')?;
        Some((pct_decode(k), pct_decode(v)))
    }).collect()
}

fn pct_decode(s: &str) -> String {
    let b = s.replace('+', " ").into_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Ok(v) = u8::from_str_radix(&String::from_utf8_lossy(&b[i + 1..i + 3]), 16) { out.push(v); i += 3; continue; }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn pct_encode(s: &str) -> String {
    s.bytes().map(|c| match c {
        b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (c as char).to_string(),
        _ => format!("%{c:02X}"),
    }).collect()
}

/// Ouvre la page de connexion du service dans le navigateur, attend l'accord, puis garde le jeton.
#[tauri::command]
pub async fn cloud_connect(app: AppHandle, state: tauri::State<'_, Cloud>, cfg: OAuthCfg) -> Result<Value, String> {
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", REDIRECT_PORT)).await
        .map_err(|_| "Une autre connexion est déjà en cours. Termine-la ou attends quelques minutes.".to_string())?;
    // « localhost » peut aussi désigner l'adresse IPv6 sur Windows : on écoute les deux.
    let listener6 = tokio::net::TcpListener::bind(("::1", REDIRECT_PORT)).await.ok();
    let redirect = format!("http://localhost:{REDIRECT_PORT}/callback");
    let verifier = rand_str(48);
    let challenge = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    let st = rand_str(18);
    let mut params: Vec<(String, String)> = vec![
        ("client_id".into(), cfg.client_id.clone()),
        ("redirect_uri".into(), redirect.clone()),
        ("response_type".into(), "code".into()),
        ("state".into(), st.clone()),
        ("code_challenge".into(), challenge),
        ("code_challenge_method".into(), "S256".into()),
    ];
    if !cfg.scopes.is_empty() { params.push(("scope".into(), cfg.scopes.clone())); }
    for (k, v) in &cfg.extra { params.push((k.clone(), v.clone())); }
    let url = format!("{}{}{}", cfg.auth_url, if cfg.auth_url.contains('?') { "&" } else { "?" },
        params.iter().map(|(k, v)| format!("{}={}", pct_encode(k), pct_encode(v))).collect::<Vec<_>>().join("&"));
    app.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())?;
    let got = wait_callback(listener, listener6, &st).await?;
    let code = got.get("code").cloned().unwrap_or_default();
    let mut form = vec![
        ("grant_type", "authorization_code".to_string()),
        ("code", code),
        ("redirect_uri", redirect),
        ("code_verifier", verifier),
    ];
    let tok = token_request(&cfg, &mut form).await?;
    save_tokens(&state, &cfg.id, &tok).await?;
    Ok(tok)
}

async fn token_request(cfg: &OAuthCfg, form: &mut Vec<(&str, String)>) -> Result<Value, String> {
    let mut req = http().post(&cfg.token_url).header("Accept", "application/json");
    if cfg.basic_auth {
        req = req.basic_auth(&cfg.client_id, cfg.client_secret.as_deref());
    } else {
        form.push(("client_id", cfg.client_id.clone()));
        if let Some(s) = &cfg.client_secret { if !s.is_empty() { form.push(("client_secret", s.clone())); } }
    }
    req = if cfg.json_body {
        req.json(&form.iter().map(|(k, v)| (k.to_string(), Value::String(v.clone()))).collect::<serde_json::Map<_, _>>())
    } else {
        req.form(form)
    };
    let res = req.send().await.map_err(|e| format!("Connexion impossible au service : {e}"))?;
    let status = res.status();
    let body: Value = res.json().await.unwrap_or(Value::Null);
    if !status.is_success() || body.get("access_token").is_none() {
        let msg = body.get("error_description").or(body.get("error")).map(|v| v.to_string()).unwrap_or_else(|| status.to_string());
        return Err(format!("Le service a refusé la connexion : {}", msg.trim_matches('"')));
    }
    Ok(body)
}

async fn save_tokens(state: &tauri::State<'_, Cloud>, id: &str, tok: &Value) -> Result<(), String> {
    let access = tok["access_token"].as_str().unwrap_or_default().to_string();
    let secs = tok["expires_in"].as_u64().unwrap_or(3600 * 24 * 365);
    state.0.lock().await.insert(id.to_string(), (access.clone(), Instant::now() + Duration::from_secs(secs.saturating_sub(60))));
    // on garde le jeton de renouvellement (ou, sans lui, le jeton d'accès s'il ne périme pas)
    let keep = tok["refresh_token"].as_str().map(|r| format!("r:{r}")).unwrap_or_else(|| format!("a:{access}"));
    entry(id)?.set_password(&keep).map_err(|e| format!("Impossible d'enregistrer la connexion dans Windows : {e}"))
}

/// Jeton d'accès valable (renouvelé si besoin).
pub async fn access_token(state: &tauri::State<'_, Cloud>, cfg: &OAuthCfg) -> Result<String, String> {
    if let Some((t, exp)) = state.0.lock().await.get(&cfg.id) {
        if Instant::now() < *exp { return Ok(t.clone()); }
    }
    let stored = entry(&cfg.id)?.get_password().map_err(|_| "Ce compte n'est plus connecté. Reconnecte-le dans Paramètres > Comptes.".to_string())?;
    if let Some(a) = stored.strip_prefix("a:") { return Ok(a.to_string()); }
    let refresh = stored.trim_start_matches("r:").to_string();
    let mut form = vec![("grant_type", "refresh_token".to_string()), ("refresh_token", refresh.clone())];
    if !cfg.scopes.is_empty() && cfg.id == "microsoft" { form.push(("scope", cfg.scopes.clone())); }
    let mut tok = token_request(cfg, &mut form).await.map_err(|e| format!("{e}. Reconnecte le compte dans Paramètres > Comptes."))?;
    if tok.get("refresh_token").is_none() { tok["refresh_token"] = Value::String(refresh); }
    save_tokens(state, &cfg.id, &tok).await?;
    Ok(tok["access_token"].as_str().unwrap_or_default().to_string())
}

#[tauri::command]
pub async fn cloud_connected(id: String) -> bool {
    entry(&id).and_then(|e| e.get_password().map_err(|e| e.to_string())).is_ok()
}

#[tauri::command]
pub async fn cloud_disconnect(state: tauri::State<'_, Cloud>, id: String) -> Result<(), String> {
    state.0.lock().await.remove(&id);
    match entry(&id)?.delete_credential() { Ok(_) | Err(keyring::Error::NoEntry) => Ok(()), Err(e) => Err(e.to_string()) }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Req {
    method: String,
    url: String,
    #[serde(default)]
    headers: HashMap<String, String>,
    /// corps texte (JSON) ; pour envoyer un fichier, utiliser `upload_path`
    body: Option<String>,
    upload_path: Option<String>,
    /// enregistre la réponse dans ce fichier au lieu de la renvoyer
    save_to: Option<String>,
}

#[derive(Serialize)]
pub struct Res { status: u16, body: String, headers: HashMap<String, String> }

/// Appel à l'API d'un service avec le jeton du compte.
#[tauri::command]
pub async fn cloud_fetch(state: tauri::State<'_, Cloud>, cfg: OAuthCfg, req: Req) -> Result<Res, String> {
    let token = access_token(&state, &cfg).await?;
    let method = reqwest::Method::from_bytes(req.method.as_bytes()).map_err(|e| e.to_string())?;
    let mut r = http().request(method, &req.url).bearer_auth(&token);
    for (k, v) in &req.headers { r = r.header(k, v); }
    if let Some(p) = &req.upload_path {
        let data = tokio::fs::read(p).await.map_err(|e| format!("Impossible de lire « {p} » : {e}"))?;
        r = r.body(data);
    } else if let Some(b) = req.body { r = r.body(b); }
    let res = r.send().await.map_err(|e| format!("Le service ne répond pas : {e}"))?;
    let status = res.status().as_u16();
    let headers = res.headers().iter().map(|(k, v)| (k.to_string(), v.to_str().unwrap_or_default().to_string())).collect();
    if let (Some(path), true) = (&req.save_to, res.status().is_success()) {
        if let Some(parent) = std::path::Path::new(path).parent() { let _ = tokio::fs::create_dir_all(parent).await; }
        let mut f = tokio::fs::File::create(path).await.map_err(|e| e.to_string())?;
        let mut stream = res.bytes_stream();
        use futures_util::StreamExt;
        while let Some(chunk) = stream.next().await {
            f.write_all(&chunk.map_err(|e| e.to_string())?).await.map_err(|e| e.to_string())?;
        }
        f.flush().await.map_err(|e| e.to_string())?;
        return Ok(Res { status, body: String::new(), headers });
    }
    let body = res.text().await.unwrap_or_default();
    Ok(Res { status, body, headers })
}

/// Liste les coffres Obsidian connus de ce PC.
#[tauri::command]
pub fn obsidian_vaults() -> Vec<String> {
    let Some(dir) = dirs::config_dir() else { return vec![] };
    let Ok(txt) = std::fs::read_to_string(dir.join("obsidian").join("obsidian.json")) else { return vec![] };
    let Ok(v) = serde_json::from_str::<Value>(&txt) else { return vec![] };
    v["vaults"].as_object().map(|m| m.values().filter_map(|x| x["path"].as_str().map(String::from)).collect()).unwrap_or_default()
}

/// Dossiers synchronisés connus (iCloud Drive, Proton Drive, kDrive, pCloud, MEGA) présents sur ce PC.
#[tauri::command]
pub fn synced_folders() -> HashMap<String, String> {
    let mut out = HashMap::new();
    let home = dirs::home_dir().unwrap_or_default();
    let try_paths: Vec<(&str, Vec<std::path::PathBuf>)> = vec![
        ("icloud", vec![home.join("iCloudDrive"), home.join("iCloud Drive")]),
        ("kdrive", vec![home.join("kDrive")]),
        ("pcloud", vec![std::path::PathBuf::from("P:\\"), home.join("pCloud Drive")]),
        ("mega", vec![home.join("MEGA"), home.join("Documents").join("MEGA"), home.join("MEGAsync")]),
        ("onedrive_local", vec![std::env::var("OneDrive").map(std::path::PathBuf::from).unwrap_or_default()]),
        ("gdrive_local", ('D'..='Z').flat_map(|l| [format!("{l}:\\My Drive"), format!("{l}:\\Mon Drive")]).map(std::path::PathBuf::from).collect()),
        ("dropbox_local", vec![home.join("Dropbox")]),
    ];
    for (id, paths) in try_paths {
        if let Some(p) = paths.into_iter().find(|p| !p.as_os_str().is_empty() && p.is_dir()) {
            out.insert(id.to_string(), p.to_string_lossy().into_owned());
        }
    }
    // Proton Drive crée « Proton Drive - adresse » ou « Proton Drive » dans le dossier personnel
    if let Ok(rd) = std::fs::read_dir(&home) {
        for e in rd.flatten() {
            let n = e.file_name().to_string_lossy().to_string();
            if n.starts_with("Proton Drive") && e.path().is_dir() { out.insert("proton".into(), e.path().to_string_lossy().into_owned()); break; }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn decode() {
        let m = url_decode_pairs("code=4%2F0Ab_x&state=abc&scope=a+b");
        assert_eq!(m["code"], "4/0Ab_x");
        assert_eq!(m["scope"], "a b");
        assert_eq!(pct_encode("a b/é"), "a%20b%2F%C3%A9");
        assert_eq!(pct_decode("%"), "%");
    }
}
