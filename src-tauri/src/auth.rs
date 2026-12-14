//! "Sign in with Arcnode" for a desktop app: OAuth 2.0 authorization code flow
//! with PKCE (S256) through the system browser (RFC 8252). ArcJournal is a
//! public client, so it has no secret; the browser redirects back to a one-off
//! listener on 127.0.0.1. The refresh token goes to the OS credential store and
//! never reaches the web view; the web view only ever gets short-lived access
//! tokens. Adapted from the Arcnode Games launcher.
use crate::secrets;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use rand::RngCore;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::time::{Duration, Instant};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

/// Backboard, the Arcnode account service. Same values as `arcnode` in package.json.
pub const ISSUER: &str = "https://backboard.arcnode.dev";
pub const CLIENT_ID: &str = "arc_f430bb7fde7e3da2926904efe1b0fbda";
/// Backboard matches redirect URIs exactly; the second port is the fallback.
pub const PORTS: [u16; 2] = [47825, 47826];
const SCOPE: &str = "openid profile email";
const SESSION: &str = "arcnode-session";
const SIGN_IN_TIMEOUT: Duration = Duration::from_secs(5 * 60);

struct Access {
    token: String,
    expires_at: Instant,
}

#[derive(Default)]
pub struct Auth {
    // A tokio mutex: refresh tokens rotate, so concurrent requests share one refresh.
    access: tokio::sync::Mutex<Option<Access>>,
    cancel: std::sync::Mutex<Option<tokio::sync::oneshot::Sender<()>>>,
}

enum TokenError {
    /// Backboard answered and said no: the session is over.
    Refused(String),
    /// No answer (offline): keep the session.
    Network(String),
}

#[derive(Deserialize)]
struct TokenResponse {
    access_token: String,
    refresh_token: Option<String>,
    expires_in: Option<u64>,
}

fn random_token(bytes: usize) -> String {
    let mut buf = vec![0u8; bytes];
    rand::thread_rng().fill_bytes(&mut buf);
    URL_SAFE_NO_PAD.encode(buf)
}

pub fn challenge_for(verifier: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()))
}

pub fn redirect_uri(port: u16) -> String {
    format!("http://127.0.0.1:{port}/callback")
}

pub fn authorize_url(redirect: &str, state: &str, challenge: &str) -> String {
    let mut u = url::Url::parse(&format!("{ISSUER}/oauth/authorize")).expect("issuer is a URL");
    u.query_pairs_mut()
        .append_pair("response_type", "code")
        .append_pair("client_id", CLIENT_ID)
        .append_pair("redirect_uri", redirect)
        .append_pair("scope", SCOPE)
        .append_pair("state", state)
        .append_pair("code_challenge", challenge)
        .append_pair("code_challenge_method", "S256");
    u.into()
}

#[derive(Debug, PartialEq)]
pub enum Callback {
    Code(String),
    /// The sign-in ended without a code; the message is shown in the app.
    Failed(&'static str),
    /// A callback for another sign-in (wrong state): say so, keep waiting.
    WrongState,
    /// Not the callback at all (a favicon request): keep waiting.
    NotFound,
}

/// Reads the request line of a loopback request and decides what it means.
pub fn parse_callback(request_line: &str, expected_state: &str) -> Callback {
    let mut parts = request_line.split_whitespace();
    if parts.next() != Some("GET") {
        return Callback::NotFound;
    }
    let Some(target) = parts.next() else {
        return Callback::NotFound;
    };
    let Ok(u) = url::Url::parse(&format!("http://127.0.0.1{target}")) else {
        return Callback::NotFound;
    };
    if u.path() != "/callback" {
        return Callback::NotFound;
    }
    let get = |k: &str| {
        u.query_pairs()
            .find(|(n, _)| n == k)
            .map(|(_, v)| v.into_owned())
    };
    if get("state").as_deref() != Some(expected_state) {
        return Callback::WrongState;
    }
    // RFC 9207: when the server names itself, it must be Backboard.
    if get("iss").is_some_and(|iss| iss != ISSUER) {
        return Callback::Failed("Sign-in failed.");
    }
    match get("code") {
        Some(code) if !code.is_empty() => Callback::Code(code),
        _ if get("error").as_deref() == Some("access_denied") => {
            Callback::Failed("Sign-in cancelled.")
        }
        _ => Callback::Failed("Sign-in failed."),
    }
}

fn page(title: &str, text: &str) -> String {
    format!(
        "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><title>{title}</title>\
<style>body{{margin:0;height:100vh;display:grid;place-items:center;background:#0B1020;color:#E8ECF5;font:16px system-ui,sans-serif}}\
main{{text-align:center;max-width:420px;padding:24px}}h1{{font-size:22px;margin:0 0 8px}}p{{color:#9AA6C2;margin:0}}</style></head>\
<body><main><h1>{title}</h1><p>{text}</p></main></body></html>"
    )
}

async fn reply(sock: &mut TcpStream, status: &str, title: &str, text: &str) {
    let body = page(title, text);
    let resp = format!(
        "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let _ = sock.write_all(resp.as_bytes()).await;
    let _ = sock.shutdown().await;
}

async fn bind() -> Result<(TcpListener, u16), String> {
    for port in PORTS {
        if let Ok(l) = TcpListener::bind(("127.0.0.1", port)).await {
            return Ok((l, port));
        }
    }
    Err("Close other apps signing in to Arcnode and try again.".into())
}

/// Waits for the browser to come back. The socket is kept open so the page can
/// say whether the sign-in really worked once the code is exchanged.
async fn wait_for_code(listener: &TcpListener, state: &str) -> Result<(String, TcpStream), String> {
    loop {
        let (mut sock, _) = listener.accept().await.map_err(|e| e.to_string())?;
        let mut buf = vec![0u8; 8192];
        let n = tokio::time::timeout(Duration::from_secs(10), sock.read(&mut buf))
            .await
            .ok()
            .and_then(|r| r.ok())
            .unwrap_or(0);
        let text = String::from_utf8_lossy(&buf[..n]);
        match parse_callback(text.lines().next().unwrap_or(""), state) {
            Callback::Code(code) => return Ok((code, sock)),
            Callback::Failed(why) => {
                let title = if why == "Sign-in cancelled." {
                    "Sign-in cancelled"
                } else {
                    "Something went wrong"
                };
                reply(
                    &mut sock,
                    "400 Bad Request",
                    title,
                    "You can close this tab and return to ArcJournal.",
                )
                .await;
                return Err(why.into());
            }
            Callback::WrongState => {
                reply(
                    &mut sock,
                    "400 Bad Request",
                    "Something went wrong",
                    "This sign-in link is not the one ArcJournal opened. Start again from the app.",
                )
                .await
            }
            Callback::NotFound => reply(&mut sock, "404 Not Found", "Not found", "").await,
        }
    }
}

fn http() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent(concat!("ArcJournal/", env!("CARGO_PKG_VERSION")))
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|e| e.to_string())
}

async fn token_request(params: &[(&str, &str)]) -> Result<TokenResponse, TokenError> {
    let mut form = vec![("client_id", CLIENT_ID)];
    form.extend_from_slice(params);
    let res = http()
        .map_err(TokenError::Network)?
        .post(format!("{ISSUER}/oauth/token"))
        .form(&form)
        .send()
        .await
        .map_err(|e| TokenError::Network(format!("Could not reach Arcnode: {e}")))?;
    if res.status().is_success() {
        return res
            .json()
            .await
            .map_err(|e| TokenError::Network(format!("Unexpected answer from Arcnode: {e}")));
    }
    #[derive(Deserialize)]
    struct Problem {
        error_description: Option<String>,
    }
    let why = res
        .json::<Problem>()
        .await
        .ok()
        .and_then(|p| p.error_description);
    Err(TokenError::Refused(
        why.unwrap_or_else(|| "Sign-in failed".into()),
    ))
}

impl Auth {
    fn store(&self, slot: &mut Option<Access>, tokens: TokenResponse) {
        let ttl = tokens.expires_in.unwrap_or(3600);
        *slot = Some(Access {
            token: tokens.access_token,
            expires_at: Instant::now() + Duration::from_secs(ttl),
        });
        if let Some(refresh) = tokens.refresh_token {
            secrets::write(SESSION, &refresh);
        }
    }

    /// Stops waiting for the browser.
    pub fn cancel(&self) {
        if let Some(tx) = self.cancel.lock().unwrap_or_else(|e| e.into_inner()).take() {
            let _ = tx.send(());
        }
    }

    /// Opens the browser and returns once the user approved ArcJournal.
    pub async fn sign_in(
        &self,
        open: impl FnOnce(&str) -> Result<(), String>,
    ) -> Result<(), String> {
        self.cancel();
        let (listener, port) = bind().await?;
        let verifier = random_token(32);
        let state = random_token(16);
        let redirect = redirect_uri(port);
        let (tx, rx) = tokio::sync::oneshot::channel();
        *self.cancel.lock().unwrap_or_else(|e| e.into_inner()) = Some(tx);
        open(&authorize_url(&redirect, &state, &challenge_for(&verifier)))?;

        let (code, mut sock) = tokio::select! {
            r = tokio::time::timeout(SIGN_IN_TIMEOUT, wait_for_code(&listener, &state)) => {
                r.map_err(|_| "Sign-in timed out. Try again.".to_string())??
            }
            _ = rx => return Err("Sign-in cancelled.".into()),
        };
        drop(listener);
        let params = [
            ("grant_type", "authorization_code"),
            ("code", code.as_str()),
            ("redirect_uri", redirect.as_str()),
            ("code_verifier", verifier.as_str()),
        ];
        match token_request(&params).await {
            Ok(tokens) => {
                self.store(&mut *self.access.lock().await, tokens);
                reply(
                    &mut sock,
                    "200 OK",
                    "You are signed in",
                    "You can close this tab and return to ArcJournal.",
                )
                .await;
                Ok(())
            }
            Err(TokenError::Refused(why) | TokenError::Network(why)) => {
                reply(
                    &mut sock,
                    "500 Internal Server Error",
                    "Sign-in failed",
                    "Return to ArcJournal and try again.",
                )
                .await;
                Err(why)
            }
        }
    }

    /// A valid access token, refreshed when it is about to expire. None when signed out.
    pub async fn access_token(&self) -> Result<Option<String>, String> {
        let mut slot = self.access.lock().await;
        if let Some(a) = slot.as_ref() {
            if a.expires_at.saturating_duration_since(Instant::now()) > Duration::from_secs(60) {
                return Ok(Some(a.token.clone()));
            }
        }
        let Some(refresh) = secrets::read(SESSION) else {
            return Ok(None);
        };
        match token_request(&[
            ("grant_type", "refresh_token"),
            ("refresh_token", refresh.as_str()),
        ])
        .await
        {
            Ok(tokens) => {
                self.store(&mut slot, tokens);
                Ok(slot.as_ref().map(|a| a.token.clone()))
            }
            Err(TokenError::Refused(_)) => {
                *slot = None;
                secrets::remove(SESSION);
                Ok(None)
            }
            Err(TokenError::Network(why)) => Err(why),
        }
    }

    pub fn is_signed_in(&self) -> bool {
        secrets::read(SESSION).is_some()
    }

    pub async fn sign_out(&self) {
        *self.access.lock().await = None;
        secrets::remove(SESSION);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pkce_matches_the_rfc_7636_example() {
        assert_eq!(
            challenge_for("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"),
            "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
        );
        assert_eq!(random_token(32).len(), 43);
    }

    #[test]
    fn client_settings_match_package_json() {
        let pkg: serde_json::Value =
            serde_json::from_str(include_str!("../../package.json")).unwrap();
        assert_eq!(pkg["arcnode"]["issuer"], ISSUER);
        assert_eq!(pkg["arcnode"]["clientId"], CLIENT_ID);
        assert_eq!(pkg["arcnode"]["redirectPorts"], serde_json::json!(PORTS));
    }

    #[test]
    fn the_authorize_url_asks_for_s256_and_has_no_secret() {
        let u = url::Url::parse(&authorize_url(&redirect_uri(47825), "st", "ch")).unwrap();
        assert!(u
            .as_str()
            .starts_with("https://backboard.arcnode.dev/oauth/authorize?"));
        let q: std::collections::HashMap<_, _> = u.query_pairs().into_owned().collect();
        assert_eq!(q["client_id"], CLIENT_ID);
        assert_eq!(q["redirect_uri"], "http://127.0.0.1:47825/callback");
        assert_eq!(q["scope"], "openid profile email");
        assert_eq!(q["code_challenge_method"], "S256");
        assert!(!q.contains_key("client_secret"));
    }

    #[test]
    fn callbacks_are_checked_for_path_state_and_issuer() {
        assert_eq!(
            parse_callback("GET /callback?code=abc&state=s1 HTTP/1.1", "s1"),
            Callback::Code("abc".into())
        );
        let ok_iss = format!(
            "GET /callback?code=abc&state=s1&iss={} HTTP/1.1",
            url::form_urlencoded::byte_serialize(ISSUER.as_bytes()).collect::<String>()
        );
        assert_eq!(parse_callback(&ok_iss, "s1"), Callback::Code("abc".into()));
        assert_eq!(
            parse_callback(
                "GET /callback?code=abc&state=s1&iss=https%3A%2F%2Fevil.example HTTP/1.1",
                "s1"
            ),
            Callback::Failed("Sign-in failed.")
        );
        assert_eq!(
            parse_callback("GET /callback?code=abc&state=other HTTP/1.1", "s1"),
            Callback::WrongState
        );
        assert_eq!(
            parse_callback("GET /favicon.ico HTTP/1.1", "s1"),
            Callback::NotFound
        );
        assert_eq!(
            parse_callback("POST /callback?code=abc&state=s1 HTTP/1.1", "s1"),
            Callback::NotFound
        );
        assert_eq!(
            parse_callback("GET /callback?error=access_denied&state=s1 HTTP/1.1", "s1"),
            Callback::Failed("Sign-in cancelled.")
        );
        assert_eq!(
            parse_callback("GET /callback?error=server_error&state=s1 HTTP/1.1", "s1"),
            Callback::Failed("Sign-in failed.")
        );
    }
}
