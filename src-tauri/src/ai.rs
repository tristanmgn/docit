//! IA : connexion aux IA de l'utilisateur (locales comme Ollama ou LM Studio, ou en ligne
//! comme Claude, OpenAI, Mistral). Les clés API sont rangées dans le gestionnaire
//! d'identifiants de Windows, jamais dans les fichiers de DocIt.

use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashSet;
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter};

const KEYRING_SERVICE: &str = "DocIt";
const ANTHROPIC_VERSION: &str = "2026-10-21";

/// Une IA configurée par l'utilisateur.
#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Provider {
    pub id: String,
    /// "openai" (tout service compatible OpenAI : Ollama, LM Studio, Mistral) ou "anthropic".
    pub kind: String,
    pub base_url: String,
    #[serde(default)]
    pub model: String,
}

#[derive(Deserialize, Serialize, Clone, Debug)]
pub struct Msg {
    pub role: String,
    pub content: String,
}

/// Erreur renvoyée à l'interface (en JSON) pour pouvoir proposer de changer d'IA.
#[derive(Serialize)]
struct AiError {
    /// quota | rate | auth | model | network | overloaded | cancelled | other
    kind: String,
    message: String,
    status: u16,
}

fn err(kind: &str, message: impl Into<String>, status: u16) -> String {
    serde_json::to_string(&AiError {
        kind: kind.into(),
        message: message.into(),
        status,
    })
    .unwrap_or_default()
}

#[derive(Default)]
pub struct AiJobs(Mutex<HashSet<String>>);

/// Demandes en cours vers une IA locale : numéro de la demande → IA utilisée.
/// Sert à arrêter l'IA tout de suite quand on annule.
#[derive(Default)]
pub struct LocalJobs(Mutex<std::collections::HashMap<String, String>>);

/// Retire la demande de la liste à la fin, quelle que soit la façon dont elle se termine.
struct LocalJob {
    app: AppHandle,
    id: String,
}

impl LocalJob {
    fn new(app: &AppHandle, id: &str, p: &Provider) -> Option<Self> {
        use tauri::Manager;
        if !is_local(p) {
            return None;
        }
        app.state::<LocalJobs>().0.lock().unwrap().insert(id.to_string(), p.id.clone());
        Some(Self { app: app.clone(), id: id.to_string() })
    }
}

impl Drop for LocalJob {
    fn drop(&mut self) {
        use tauri::Manager;
        self.app.state::<LocalJobs>().0.lock().unwrap().remove(&self.id);
    }
}

fn cancelled(app: &AppHandle, id: &str) -> bool {
    use tauri::Manager;
    app.state::<AiJobs>().0.lock().unwrap().contains(id)
}

/// Annule une demande. Si elle tourne sur une IA locale qui ne sert à rien d'autre,
/// l'IA est arrêtée tout de suite : le processeur est libéré sans attendre la fin de la réponse.
#[tauri::command]
pub fn ai_cancel(app: AppHandle, jobs: tauri::State<'_, AiJobs>, id: String) {
    use tauri::Manager;
    jobs.0.lock().unwrap().insert(id.clone());
    let provider = app.state::<LocalJobs>().0.lock().unwrap().get(&id).cloned();
    let Some(pid) = provider else { return };
    let others = app
        .state::<LocalJobs>()
        .0
        .lock()
        .unwrap()
        .iter()
        .any(|(job, p)| *p == pid && *job != id);
    if !others {
        tauri::async_runtime::spawn(async move { stop_local(&app, &pid).await });
    }
}

// ----- Clés API (gestionnaire d'identifiants Windows) -----

fn entry(id: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEYRING_SERVICE, &format!("ia-{id}")).map_err(|e| e.to_string())
}

fn get_key(id: &str) -> Option<String> {
    entry(id)
        .ok()?
        .get_password()
        .ok()
        .filter(|k| !k.is_empty())
}

#[tauri::command]
pub fn ai_key_set(id: String, key: String) -> Result<(), String> {
    let e = entry(&id)?;
    if key.trim().is_empty() {
        let _ = e.delete_credential();
        return Ok(());
    }
    e.set_password(key.trim())
        .map_err(|e| format!("Impossible d'enregistrer la clé : {e}"))
}

#[tauri::command]
pub fn ai_key_delete(id: String) {
    if let Ok(e) = entry(&id) {
        let _ = e.delete_credential();
    }
}

#[tauri::command]
pub fn ai_key_exists(id: String) -> bool {
    get_key(&id).is_some()
}

// ----- HTTP -----

fn client(timeout: Option<Duration>) -> Result<reqwest::Client, String> {
    let mut b = reqwest::Client::builder()
        .user_agent("DocIt")
        .connect_timeout(Duration::from_secs(15));
    if let Some(t) = timeout {
        b = b.timeout(t);
    }
    b.build().map_err(|e| e.to_string())
}

fn base(p: &Provider) -> String {
    p.base_url.trim().trim_end_matches('/').to_string()
}

fn with_auth(p: &Provider, req: reqwest::RequestBuilder) -> reqwest::RequestBuilder {
    let key = get_key(&p.id);
    if p.kind == "anthropic" {
        let req = req.header("anthropic-version", ANTHROPIC_VERSION);
        match key {
            Some(k) => req.header("x-api-key", k),
            None => req,
        }
    } else {
        match key {
            Some(k) => req.bearer_auth(k),
            None => req,
        }
    }
}

/// Transforme une réponse d'erreur du service en message clair.
fn classify(status: u16, body: &str) -> String {
    let v: Value = serde_json::from_str(body).unwrap_or(Value::Null);
    let detail = v["error"]["message"]
        .as_str()
        .or_else(|| v["error"].as_str())
        .or_else(|| v["message"].as_str())
        .or_else(|| v["detail"].as_str())
        .unwrap_or(body)
        .chars()
        .take(400)
        .collect::<String>();
    let etype = format!(
        "{} {} {}",
        v["error"]["type"].as_str().unwrap_or(""),
        v["error"]["code"].as_str().unwrap_or(""),
        v["error"]["details"]["error_code"].as_str().unwrap_or("")
    );
    let low = format!("{etype} {detail}").to_lowercase();
    let quota_words = [
        "quota",
        "credit",
        "crédit",
        "billing",
        "balance",
        "insufficient",
        "spend_limit",
        "spend limit",
        "payment",
    ];
    let is_quota = quota_words.iter().any(|w| low.contains(w));
    match status {
        402 => err(
            "quota",
            format!("Plus de crédit sur ce compte. ({detail})"),
            status,
        ),
        429 if is_quota => err(
            "quota",
            format!("Les crédits ou le quota de ce compte sont épuisés. ({detail})"),
            status,
        ),
        429 => err(
            "rate",
            format!("Trop de demandes en peu de temps. ({detail})"),
            status,
        ),
        400 | 403 if is_quota => err(
            "quota",
            format!("Les crédits de ce compte sont épuisés. ({detail})"),
            status,
        ),
        401 | 403 => err(
            "auth",
            format!("Clé API refusée : vérifie-la dans Paramètres > IA. ({detail})"),
            status,
        ),
        404 => err(
            "model",
            format!("Modèle ou adresse introuvable. ({detail})"),
            status,
        ),
        500..=599 => err(
            "overloaded",
            format!("Le service est surchargé ou en panne pour le moment. ({detail})"),
            status,
        ),
        _ => err("other", format!("Erreur {status} : {detail}"), status),
    }
}

fn net_error(p: &Provider, e: &reqwest::Error) -> String {
    let local = p.base_url.contains("localhost") || p.base_url.contains("127.0.0.1");
    let msg = if e.is_timeout() {
        "L'IA met trop de temps à répondre.".to_string()
    } else if local {
        format!(
            "Impossible de joindre l'IA locale à l'adresse {} : vérifie qu'elle est bien lancée.",
            p.base_url
        )
    } else {
        format!("Connexion impossible : {e}")
    };
    err("network", msg, 0)
}

/// Liste les modèles disponibles (sert aussi à tester la connexion).
#[tauri::command]
pub async fn ai_models(app: AppHandle, provider: Provider) -> Result<Vec<String>, String> {
    let _busy = BusyGuard::new(&app, &provider);
    let url = if provider.kind == "anthropic" {
        format!("{}/v1/models?limit=100", base(&provider))
    } else {
        format!("{}/models", base(&provider))
    };
    let resp = with_auth(&provider, client(Some(Duration::from_secs(20)))?.get(url))
        .send()
        .await
        .map_err(|e| net_error(&provider, &e))?;
    let status = resp.status().as_u16();
    let body = resp.text().await.unwrap_or_default();
    if status >= 400 {
        return Err(classify(status, &body));
    }
    let v: Value = serde_json::from_str(&body)
        .map_err(|_| err("other", "Réponse inattendue du service.", status))?;
    let list = v["data"]
        .as_array()
        .or_else(|| v["models"].as_array())
        .cloned()
        .unwrap_or_default();
    let mut names: Vec<String> = list
        .iter()
        .filter_map(|m| {
            m["id"]
                .as_str()
                .or_else(|| m["name"].as_str())
                .map(|s| s.trim_start_matches("models/").to_string())
        })
        .collect();
    names.dedup();
    Ok(names)
}

#[derive(Serialize, Clone)]
struct StreamEvent {
    id: String,
    delta: String,
}

/// Envoie une conversation à l'IA et renvoie sa réponse (affichée au fur et à mesure).
#[tauri::command]
pub async fn ai_chat(
    app: AppHandle,
    id: String,
    provider: Provider,
    system: Option<String>,
    messages: Vec<Msg>,
    max_tokens: Option<u32>,
) -> Result<String, String> {
    {
        use tauri::Manager;
        app.state::<AiJobs>().0.lock().unwrap().remove(&id);
    }
    let _busy = BusyGuard::new(&app, &provider);
    let _job = LocalJob::new(&app, &id, &provider);
    if provider.id == "docit-local" {
        crate::packs::ensure_llm(&app).await.map_err(|e| err("network", e, 0))?;
        if cancelled(&app, &id) {
            return Err(err("cancelled", "Annulé.", 0));
        }
    }
    if provider.model.trim().is_empty() {
        return Err(err(
            "model",
            "Aucun modèle choisi pour cette IA (Paramètres > IA).",
            0,
        ));
    }
    let c = client(None)?;
    let req = if provider.kind == "anthropic" {
        let mut body = json!({
            "model": provider.model,
            "max_tokens": max_tokens.unwrap_or(32000),
            "stream": true,
            "messages": messages.iter().filter(|m| m.role != "system").collect::<Vec<_>>(),
        });
        if let Some(s) = system.as_ref().filter(|s| !s.is_empty()) {
            body["system"] = json!(s);
        }
        c.post(format!("{}/v1/messages", base(&provider)))
            .json(&body)
    } else {
        let mut all = Vec::new();
        if let Some(s) = system.as_ref().filter(|s| !s.is_empty()) {
            all.push(json!({"role": "system", "content": s}));
        }
        all.extend(
            messages
                .iter()
                .map(|m| json!({"role": m.role, "content": m.content})),
        );
        let mut body = json!({ "model": provider.model, "stream": true, "messages": all });
        if provider.id == "docit-local" {
            // IA intégrée : pas de « réflexion » avant de répondre (bien plus rapide sur un petit PC)
            body["chat_template_kwargs"] = json!({ "enable_thinking": false });
            if let Some(m) = max_tokens {
                body["max_tokens"] = json!(m);
            }
        } else if let Some(m) = max_tokens.filter(|_| is_local(&provider)) {
            body["max_tokens"] = json!(m);
        }
        c.post(format!("{}/chat/completions", base(&provider)))
            .json(&body)
    };
    let resp = with_auth(&provider, req)
        .send()
        .await
        .map_err(|e| net_error(&provider, &e))?;
    let status = resp.status().as_u16();
    if status >= 400 {
        let body = resp.text().await.unwrap_or_default();
        return Err(classify(status, &body));
    }

    let mut stream = resp.bytes_stream();
    let mut buf = String::new();
    let mut out = String::new();
    loop {
        if cancelled(&app, &id) {
            return Err(err("cancelled", "Annulé.", 0));
        }
        let next = tokio::time::timeout(Duration::from_secs(300), stream.next())
            .await
            .map_err(|_| {
                err(
                    "network",
                    "L'IA ne répond plus (5 minutes sans réponse).",
                    0,
                )
            })?;
        let Some(chunk) = next else { break };
        let chunk = chunk.map_err(|e| net_error(&provider, &e))?;
        buf.push_str(&String::from_utf8_lossy(&chunk));
        while let Some(pos) = buf.find('\n') {
            let line = buf[..pos].trim_end_matches('\r').to_string();
            buf.drain(..=pos);
            let Some(data) = line.strip_prefix("data:") else {
                continue;
            };
            let data = data.trim();
            if data.is_empty() || data == "[DONE]" {
                continue;
            }
            let delta = parse_event(&provider.kind, data)?;
            if !delta.is_empty() {
                out.push_str(&delta);
                let _ = app.emit(
                    "ai-stream",
                    StreamEvent {
                        id: id.clone(),
                        delta,
                    },
                );
            }
        }
    }
    if out.trim().is_empty() {
        return Err(err("other", "L'IA n'a rien répondu.", 200));
    }
    Ok(out)
}

/// Envoie une demande complète (sans affichage au fur et à mesure) et renvoie la réponse brute.
/// Sert aux agents : l'interface prépare la liste des outils DocIt que l'IA peut utiliser.
/// Réservé aux IA en ligne (les agents de DocIt n'utilisent pas les IA locales).
#[tauri::command]
pub async fn ai_request(app: AppHandle, id: String, provider: Provider, body: Value) -> Result<Value, String> {
    {
        use tauri::Manager;
        app.state::<AiJobs>().0.lock().unwrap().remove(&id);
    }
    if is_local(&provider) {
        return Err(err("other", "Les agents fonctionnent avec une IA en ligne (Claude, ChatGPT, Mistral, Gemini).", 0));
    }
    if provider.model.trim().is_empty() {
        return Err(err("model", "Aucun modèle choisi pour cette IA (Paramètres > IA).", 0));
    }
    let Value::Object(mut body) = body else {
        return Err(err("other", "Demande invalide.", 0));
    };
    body.insert("model".into(), json!(provider.model));
    body.insert("stream".into(), json!(false));
    let url = if provider.kind == "anthropic" {
        body.entry("max_tokens").or_insert(json!(8000));
        format!("{}/v1/messages", base(&provider))
    } else {
        format!("{}/chat/completions", base(&provider))
    };
    let req = with_auth(&provider, client(Some(Duration::from_secs(300)))?.post(url).json(&Value::Object(body)));
    let send = req.send();
    tokio::pin!(send);
    let resp = loop {
        tokio::select! {
            r = &mut send => break r.map_err(|e| net_error(&provider, &e))?,
            _ = tokio::time::sleep(Duration::from_millis(300)) => {
                if cancelled(&app, &id) { return Err(err("cancelled", "Annulé.", 0)); }
            }
        }
    };
    let status = resp.status().as_u16();
    let text = resp.text().await.unwrap_or_default();
    if status >= 400 {
        return Err(classify(status, &text));
    }
    serde_json::from_str(&text).map_err(|_| err("other", "Réponse inattendue du service.", status))
}

/// Lit un événement du flux de l'IA : renvoie le morceau de texte, ou une erreur.
fn parse_event(kind: &str, data: &str) -> Result<String, String> {
    let Ok(v) = serde_json::from_str::<Value>(data) else {
        return Ok(String::new());
    };
    if v["type"] == "error" || (v["error"].is_object() && v["choices"].is_null()) {
        return Err(classify(
            if v["error"]["type"] == "overloaded_error" {
                529
            } else {
                500
            },
            data,
        ));
    }
    if kind == "anthropic" {
        if v["type"] == "content_block_delta" && v["delta"]["type"] == "text_delta" {
            return Ok(v["delta"]["text"].as_str().unwrap_or("").to_string());
        }
        if v["type"] == "message_delta" && v["delta"]["stop_reason"] == "refusal" {
            return Err(err("other", "L'IA a refusé de traiter ce contenu.", 200));
        }
        return Ok(String::new());
    }
    Ok(v["choices"][0]["delta"]["content"]
        .as_str()
        .unwrap_or("")
        .to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn anthropic_events() {
        assert_eq!(parse_event("anthropic", r#"{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Bon"}}"#).unwrap(), "Bon");
        assert_eq!(parse_event("anthropic", r#"{"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":""}}"#).unwrap(), "");
        assert_eq!(
            parse_event("anthropic", r#"{"type":"message_stop"}"#).unwrap(),
            ""
        );
        let e = parse_event(
            "anthropic",
            r#"{"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}"#,
        )
        .unwrap_err();
        assert!(e.contains("overloaded"));
    }

    #[test]
    fn openai_events() {
        assert_eq!(
            parse_event(
                "openai",
                r#"{"choices":[{"delta":{"content":"Salut"},"index":0}]}"#
            )
            .unwrap(),
            "Salut"
        );
        assert_eq!(
            parse_event(
                "openai",
                r#"{"choices":[{"delta":{"role":"assistant"},"index":0}]}"#
            )
            .unwrap(),
            ""
        );
        assert!(parse_event("openai", r#"{"error":{"message":"boom"}}"#).is_err());
    }

    #[test]
    fn classify_errors() {
        let k = |st, b: &str| {
            serde_json::from_str::<Value>(&classify(st, b)).unwrap()["kind"]
                .as_str()
                .unwrap()
                .to_string()
        };
        assert_eq!(
            k(
                429,
                r#"{"error":{"message":"You exceeded your current quota","type":"insufficient_quota"}}"#
            ),
            "quota"
        );
        assert_eq!(
            k(
                429,
                r#"{"type":"error","error":{"type":"rate_limit_error","message":"Number of request tokens has exceeded your per-minute rate limit"}}"#
            ),
            "rate"
        );
        assert_eq!(
            k(
                400,
                r#"{"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API."}}"#
            ),
            "quota"
        );
        assert_eq!(
            k(402, r#"{"error":{"message":"Insufficient Balance"}}"#),
            "quota"
        );
        assert_eq!(
            k(
                401,
                r#"{"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}"#
            ),
            "auth"
        );
        assert_eq!(
            k(
                529,
                r#"{"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}"#
            ),
            "overloaded"
        );
        assert_eq!(k(404, r#"{"error":"model 'x' not found"}"#), "model");
    }
}

// ---------------------------------------------------------------------
// Lancement automatique des IA locales (Ollama, LM Studio, NOMA)
// ---------------------------------------------------------------------

/// Remplace %LOCALAPPDATA%, %USERPROFILE%… par leur valeur.
fn expand_env(s: &str) -> String {
    let mut out = String::new();
    let mut rest = s;
    while let Some(a) = rest.find('%') {
        out.push_str(&rest[..a]);
        let after = &rest[a + 1..];
        match after.find('%') {
            Some(b) => {
                let name = &after[..b];
                out.push_str(&std::env::var(name).unwrap_or_else(|_| format!("%{name}%")));
                rest = &after[b + 1..];
            }
            None => { out.push_str(&rest[a..]); rest = ""; }
        }
    }
    out.push_str(rest);
    out
}

/// Renvoie le chemin du programme s'il existe sur ce PC (la première des possibilités).
#[tauri::command]
pub fn ai_local_find(candidates: Vec<String>) -> Option<String> {
    candidates.iter().map(|c| expand_env(c)).find(|p| std::path::Path::new(p).is_file())
}

/// Démarre le logiciel d'IA locale en arrière-plan, sans fenêtre visible. DocIt retient le
/// programme lancé pour l'arrêter dès que la tâche est finie (voir `BusyGuard`).
#[tauri::command]
pub fn ai_local_launch(app: AppHandle, id: String, exe: String, args: Vec<String>, hidden: bool) -> Result<(), String> {
    use tauri::Manager;
    let path = expand_env(&exe);
    let p = std::path::Path::new(&path);
    if !p.is_file() {
        return Err(format!("Programme introuvable : {path}"));
    }
    let dir = p.parent().map(|p| p.to_path_buf());
    let is_lms = p
        .file_name()
        .and_then(|n| n.to_str())
        .is_some_and(|n| n.eq_ignore_ascii_case("lms.exe") || n == "lms");
    let pid: Option<u32>;
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        if hidden {
            // programme sans fenêtre (Ollama, LM Studio) : lancé directement, caché
            let mut c = std::process::Command::new(&path);
            c.args(&args)
                .creation_flags(CREATE_NO_WINDOW)
                .stdin(std::process::Stdio::null())
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null());
            if let Some(d) = &dir {
                c.current_dir(d);
            }
            pid = Some(c.spawn().map_err(|e| e.to_string())?.id());
        } else {
            // logiciel avec une fenêtre : ouvert avec sa fenêtre cachée, on récupère son numéro
            let q = crate::tools::ps_quote;
            let mut cmd = format!("(Start-Process -FilePath {} -WindowStyle Hidden -PassThru", q(path.as_str()));
            if !args.is_empty() {
                cmd.push_str(&format!(
                    " -ArgumentList {}",
                    args.iter().map(|a| q(a.as_str())).collect::<Vec<_>>().join(",")
                ));
            }
            if let Some(d) = &dir {
                cmd.push_str(&format!(" -WorkingDirectory {}", q(&d.to_string_lossy())));
            }
            cmd.push_str(").Id");
            let out = std::process::Command::new("powershell.exe")
                .args(["-NoProfile", "-NonInteractive", "-InputFormat", "None", "-WindowStyle", "Hidden", "-Command", &cmd])
                .creation_flags(CREATE_NO_WINDOW)
                .output()
                .map_err(|e| e.to_string())?;
            pid = String::from_utf8_lossy(&out.stdout).trim().parse().ok();
        }
    }
    #[cfg(not(windows))]
    {
        let _ = hidden;
        let mut c = std::process::Command::new(&path);
        c.args(&args);
        if let Some(d) = &dir {
            c.current_dir(d);
        }
        pid = Some(c.spawn().map_err(|e| e.to_string())?.id());
    }
    app.state::<LocalAis>().0.lock().unwrap().insert(
        id,
        Managed { pid, lms: is_lms.then(|| path.clone()) },
    );
    Ok(())
}

// ---------------------------------------------------------------------
// IA locales lancées pour une tâche, puis arrêtées
// ---------------------------------------------------------------------

/// Après la dernière demande, l'IA locale reste prête ce temps-là (une question qui suit
/// dans une discussion ne la recharge pas), puis elle est arrêtée pour libérer la mémoire.
pub const GRACE_SECS: u64 = 90;

/// Un logiciel d'IA locale démarré par DocIt (DocIt n'arrête jamais une IA que l'utilisateur a ouverte lui-même).
pub struct Managed {
    pid: Option<u32>,
    /// LM Studio : son serveur s'arrête avec « lms server stop ».
    lms: Option<String>,
}

#[derive(Default)]
pub struct LocalAis(Mutex<std::collections::HashMap<String, Managed>>);

/// Demandes en cours par IA, et numéro de la dernière fin (pour savoir si une autre demande a suivi).
#[derive(Default)]
pub struct Usage(Mutex<std::collections::HashMap<String, (u32, u64, Option<Provider>)>>);

/// Tant qu'il existe, l'IA est « occupée ». À sa disparition, l'arrêt est programmé.
pub struct BusyGuard {
    app: AppHandle,
    id: String,
}

impl BusyGuard {
    pub fn new(app: &AppHandle, p: &Provider) -> Option<Self> {
        use tauri::Manager;
        if !is_local(p) {
            return None;
        }
        let u = app.state::<Usage>();
        let mut m = u.0.lock().unwrap();
        let e = m.entry(p.id.clone()).or_insert((0, 0, None));
        e.0 += 1;
        e.2 = Some(p.clone());
        Some(Self { app: app.clone(), id: p.id.clone() })
    }
}

impl Drop for BusyGuard {
    fn drop(&mut self) {
        use tauri::Manager;
        let gen = {
            let u = self.app.state::<Usage>();
            let mut m = u.0.lock().unwrap();
            let Some(e) = m.get_mut(&self.id) else { return };
            e.0 = e.0.saturating_sub(1);
            e.1 += 1;
            if e.0 > 0 {
                return;
            }
            e.1
        };
        let (app, id) = (self.app.clone(), self.id.clone());
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_secs(GRACE_SECS)).await;
            if still_idle(&app, &id, Some(gen)) {
                stop_local(&app, &id).await;
            }
        });
    }
}

fn is_local(p: &Provider) -> bool {
    p.id == "docit-local" || p.base_url.contains("localhost") || p.base_url.contains("127.0.0.1")
}

fn still_idle(app: &AppHandle, id: &str, gen: Option<u64>) -> bool {
    use tauri::Manager;
    let u = app.state::<Usage>();
    let m = u.0.lock().unwrap();
    match m.get(id) {
        Some(e) => e.0 == 0 && gen.is_none_or(|g| e.1 == g),
        None => true,
    }
}

/// Arrête l'IA locale : l'IA intégrée, ou le logiciel lancé par DocIt.
/// Pour Ollama ouvert par l'utilisateur, DocIt lui demande seulement de libérer la mémoire du modèle.
pub async fn stop_local(app: &AppHandle, id: &str) {
    use tauri::Manager;
    if id == "docit-local" {
        crate::packs::stop_llm(&app.state::<crate::packs::Llm>()).await;
        return;
    }
    let managed = app.state::<LocalAis>().0.lock().unwrap().remove(id);
    match managed {
        Some(m) => kill_managed(m),
        None => {
            let p = app.state::<Usage>().0.lock().unwrap().get(id).and_then(|e| e.2.clone());
            if let Some(p) = p.filter(|p| p.base_url.contains(":11434") && !p.model.is_empty()) {
                let root = base(&p).trim_end_matches("/v1").to_string();
                if let Ok(c) = client(Some(Duration::from_secs(10))) {
                    let _ = c
                        .post(format!("{root}/api/generate"))
                        .json(&json!({ "model": p.model, "keep_alive": 0 }))
                        .send()
                        .await;
                }
            }
        }
    }
}

fn kill_managed(m: Managed) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        if let Some(lms) = &m.lms {
            for args in [&["server", "stop"][..], &["unload", "--all"][..]] {
                let _ = std::process::Command::new(lms).args(args).creation_flags(CREATE_NO_WINDOW).output();
            }
            return;
        }
        if let Some(pid) = m.pid {
            // /T : avec les programmes qu'il a lui-même lancés (Ollama démarre un moteur à part)
            let _ = std::process::Command::new("taskkill")
                .args(["/PID", &pid.to_string(), "/T", "/F"])
                .creation_flags(CREATE_NO_WINDOW)
                .output();
        }
    }
    #[cfg(not(windows))]
    {
        if let Some(lms) = &m.lms {
            let _ = std::process::Command::new(lms).args(["server", "stop"]).output();
            return;
        }
        if let Some(pid) = m.pid {
            let _ = std::process::Command::new("kill").arg(pid.to_string()).output();
        }
    }
}

/// Arrête tout de suite les IA locales qui ne travaillent pas (on quitte un outil IA).
#[tauri::command]
pub async fn ai_local_stop_idle(app: AppHandle) {
    use tauri::Manager;
    let ids: Vec<String> = {
        let mut ids: Vec<String> = app.state::<LocalAis>().0.lock().unwrap().keys().cloned().collect();
        ids.push("docit-local".into());
        ids
    };
    for id in ids {
        if still_idle(&app, &id, None) {
            stop_local(&app, &id).await;
        }
    }
}

/// À la fermeture de DocIt : plus aucune IA lancée par DocIt ne reste en mémoire.
pub fn stop_all_now(app: &AppHandle) {
    use tauri::Manager;
    let all: Vec<Managed> = app.state::<LocalAis>().0.lock().unwrap().drain().map(|(_, m)| m).collect();
    for m in all {
        kill_managed(m);
    }
}
