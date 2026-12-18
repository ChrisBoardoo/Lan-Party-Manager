//! Counter-Strike 2 match capture via Valve Game State Integration (GSI) —
//! the desktop half of `backend/tracked_cs2.py`, through `tracking.rs`.
//!
//! When capture is on, LPM writes an idempotent `gamestate_integration_lpm.cfg`
//! into CS2's `game/csgo/cfg/` folder (if Steam AppID 730 is installed) and
//! listens on `127.0.0.1:41573` for Valve's local HTTP POST heartbeats. Only
//! `map.phase == "gameover"` payloads are forwarded untouched to
//! `POST /api/tracking/cs2/matches`; the server validates and parses them.
//!
//! Zero memory reading, zero DLL injection: strictly Valve's documented GSI
//! HTTP mechanism, bound strictly to loopback (`127.0.0.1`), and closed as soon
//! as tracking is off or the session ends.

use std::collections::hash_map::DefaultHasher;
use std::collections::HashMap;
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde_json::Value;
use tauri::AppHandle;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

use crate::gametime::{steam_libraries, vdf_pairs};
use crate::still_current;
use crate::tracking::{nap, JsonText, TrackedGame, Tracker};

pub static GAME: TrackedGame = TrackedGame {
    key: "cs2",
    name: "Counter-Strike 2",
    recorded: "Match Counter-Strike 2 enregistré dans le Suivi jeux",
    needs_account: "Match Counter-Strike 2 non enregistré : lie ton compte Steam sur ton profil LPM (Profil › Comptes de jeu).",
};

const GSI_ADDR: &str = "127.0.0.1:41573";
const GSI_CFG_NAME: &str = "gamestate_integration_lpm.cfg";
const CS2_APPID: &str = "730";
const IDLE_POLL: Duration = Duration::from_secs(15);
const GATE_TICK: Duration = Duration::from_secs(15);
const READ_TIMEOUT: Duration = Duration::from_secs(2);
const MAX_GSI_BYTES: usize = 256 * 1024;

const GSI_CONFIG: &str = r#""LAN Party Manager CS2 GSI"
{
    "uri"                   "http://127.0.0.1:41573/"
    "timeout"               "5.0"
    "buffer"                "0.1"
    "throttle"              "0.5"
    "heartbeat"             "30.0"
    "data"
    {
        "provider"                  "1"
        "map"                       "1"
        "player_id"                 "1"
        "player_match_stats"        "1"
        "allplayers_id"             "1"
        "allplayers_match_stats"    "1"
    }
}
"#;

const HTTP_OK: &[u8] = b"HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok";

// ── CS2 Steam cfg auto-setup ─────────────────────────────────────────────

fn find_cs2_cfg_in_libraries(libraries: &[PathBuf]) -> Option<PathBuf> {
    for library in libraries {
        let apps = library.join("steamapps");
        let manifest = apps.join(format!("appmanifest_{CS2_APPID}.acf"));
        let Ok(text) = std::fs::read_to_string(&manifest) else {
            continue;
        };
        let pairs: HashMap<String, String> = vdf_pairs(&text).into_iter().rev().collect();
        let Some(installdir) = pairs.get("installdir").filter(|d| !d.is_empty()) else {
            continue;
        };
        let cfg_dir = apps.join("common").join(installdir).join("game").join("csgo").join("cfg");
        if cfg_dir.is_dir() {
            return Some(cfg_dir);
        }
    }
    None
}

fn ensure_gsi_config_in(cfg_dir: &Path) -> std::io::Result<bool> {
    let target = cfg_dir.join(GSI_CFG_NAME);
    if let Ok(existing) = std::fs::read_to_string(&target) {
        if existing == GSI_CONFIG {
            return Ok(false);
        }
    }
    std::fs::write(&target, GSI_CONFIG)?;
    Ok(true)
}

fn ensure_gsi_config() {
    let libraries = steam_libraries();
    let Some(cfg_dir) = find_cs2_cfg_in_libraries(&libraries) else {
        return;
    };
    match ensure_gsi_config_in(&cfg_dir) {
        Ok(true) => log::info!("cs2: installed {GSI_CFG_NAME} in {}", cfg_dir.display()),
        Ok(false) => log::debug!("cs2: {GSI_CFG_NAME} already up to date in {}", cfg_dir.display()),
        Err(e) => log::warn!("cs2: failed to write {GSI_CFG_NAME} in {}: {e}", cfg_dir.display()),
    }
}

// ── HTTP + GSI parsing ───────────────────────────────────────────────────

/// Extracts the body bytes of a minimal HTTP/1.x POST request, returning None
/// for non-POST requests or malformed headers.
fn extract_http_body(raw: &[u8]) -> Option<&[u8]> {
    let sep = raw.windows(4).position(|w| w == b"\r\n\r\n")?;
    let head = std::str::from_utf8(&raw[..sep]).ok()?;
    let mut lines = head.lines();
    let request_line = lines.next()?;
    if !request_line.starts_with("POST ") {
        return None;
    }
    let content_length = lines
        .find_map(|line| {
            let (k, v) = line.split_once(':')?;
            k.eq_ignore_ascii_case("content-length").then(|| v.trim().parse::<usize>().ok())?
        });
    let body = &raw[sep + 4..];
    match content_length {
        Some(len) if body.len() >= len => Some(&body[..len]),
        Some(_) => None,
        None => Some(body),
    }
}

async fn read_http_request(stream: &mut TcpStream) -> Option<Vec<u8>> {
    let mut buf = Vec::with_capacity(4096);
    let mut chunk = [0u8; 4096];
    let mut header_end: Option<usize> = None;
    let mut expected_total: Option<usize> = None;

    let read_fut = async {
        while buf.len() < MAX_GSI_BYTES {
            let n = stream.read(&mut chunk).await.ok()?;
            if n == 0 {
                break;
            }
            let room = MAX_GSI_BYTES - buf.len();
            buf.extend_from_slice(&chunk[..n.min(room)]);

            if header_end.is_none() {
                if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                    header_end = Some(pos + 4);
                    if let Ok(head) = std::str::from_utf8(&buf[..pos]) {
                        for line in head.lines().skip(1) {
                            if let Some((k, v)) = line.split_once(':') {
                                if k.eq_ignore_ascii_case("content-length") {
                                    if let Ok(len) = v.trim().parse::<usize>() {
                                        if pos + 4 + len > MAX_GSI_BYTES {
                                            return None;
                                        }
                                        expected_total = Some(pos + 4 + len);
                                    }
                                }
                            }
                        }
                    }
                }
            }
            if let Some(total) = expected_total {
                if buf.len() >= total {
                    break;
                }
            }
        }
        Some(())
    };

    tokio::time::timeout(READ_TIMEOUT, read_fut).await.ok()??;
    Some(buf)
}

/// Deterministic match key stable across Valve's post-match scoreboard
/// heartbeats (which bump `provider.timestamp` every few seconds while the
/// scoreboard stays unchanged).
fn match_key(v: &Value) -> String {
    let map = v.get("map");
    let mode = map.and_then(|m| m.get("mode")).and_then(Value::as_str).unwrap_or("");
    let name = map.and_then(|m| m.get("name")).and_then(Value::as_str).unwrap_or("");
    let ct = map.and_then(|m| m.get("team_ct")).and_then(|t| t.get("score")).and_then(Value::as_u64).unwrap_or(0);
    let t = map.and_then(|m| m.get("team_t")).and_then(|t| t.get("score")).and_then(Value::as_u64).unwrap_or(0);
    let round = map.and_then(|m| m.get("round")).and_then(Value::as_u64).unwrap_or(0);

    let mut hasher = DefaultHasher::new();
    if let Some(all) = v.get("allplayers").and_then(Value::as_object) {
        let mut keys: Vec<&String> = all.keys().collect();
        keys.sort();
        for sid in keys {
            sid.hash(&mut hasher);
            if let Some(ms) = all.get(sid).and_then(|p| p.get("match_stats")) {
                ms.get("kills").and_then(Value::as_i64).unwrap_or(0).hash(&mut hasher);
                ms.get("deaths").and_then(Value::as_i64).unwrap_or(0).hash(&mut hasher);
                ms.get("score").and_then(Value::as_i64).unwrap_or(0).hash(&mut hasher);
            }
        }
    } else if let Some(p) = v.get("player") {
        p.get("steamid").and_then(Value::as_str).unwrap_or("").hash(&mut hasher);
        if let Some(ms) = p.get("match_stats") {
            ms.get("kills").and_then(Value::as_i64).unwrap_or(0).hash(&mut hasher);
            ms.get("deaths").and_then(Value::as_i64).unwrap_or(0).hash(&mut hasher);
            ms.get("score").and_then(Value::as_i64).unwrap_or(0).hash(&mut hasher);
        }
    }

    format!("{mode}:{name}:{ct}-{t}:r{round}:{:016x}", hasher.finish())
}

fn parse_gameover(body: &[u8]) -> Option<(String, JsonText)> {
    let text = std::str::from_utf8(body).ok()?;
    let (json_text, value) = JsonText::object(text)?;
    if let Some(appid) = value.get("provider").and_then(|p| p.get("appid")).and_then(Value::as_u64) {
        if appid != 730 {
            return None;
        }
    }
    let phase = value.get("map")?.get("phase")?.as_str()?;
    if phase != "gameover" {
        return None;
    }
    Some((match_key(&value), json_text))
}

// ── The watcher loop ─────────────────────────────────────────────────────

/// Spawned next to `wows::watch`, `lol::watch` and `gametime::watch` under the
/// same generation, so logout / token change stops the listener cleanly.
pub async fn watch(
    app: AppHandle,
    token: String,
    base_url: String,
    my_generation: u64,
    generation: Arc<Mutex<u64>>,
) {
    let Some(mut tracker) = Tracker::new(app, token, &base_url, &GAME) else {
        return;
    };

    let mut cfg_checked = false;

    loop {
        if !still_current(&generation, my_generation) {
            return;
        }

        if !tracker.enabled_locally() {
            cfg_checked = false;
            if !nap(IDLE_POLL, &generation, my_generation).await {
                return;
            }
            continue;
        }

        tracker.send_retries().await;

        if !tracker.active().await {
            cfg_checked = false;
            if !nap(IDLE_POLL, &generation, my_generation).await {
                return;
            }
            continue;
        }

        if !cfg_checked {
            ensure_gsi_config();
            cfg_checked = true;
        }

        let listener = match TcpListener::bind(GSI_ADDR).await {
            Ok(l) => {
                log::info!("cs2: GSI listener ready on http://{GSI_ADDR}/");
                l
            }
            Err(e) => {
                log::warn!("cs2: could not bind {GSI_ADDR}: {e}");
                if !nap(IDLE_POLL, &generation, my_generation).await {
                    return;
                }
                continue;
            }
        };

        let mut last_gate = Instant::now();
        loop {
            if !still_current(&generation, my_generation) {
                return;
            }
            if last_gate.elapsed() >= GATE_TICK {
                last_gate = Instant::now();
                tracker.send_retries().await;
                if !tracker.enabled_locally() || !tracker.active().await {
                    log::info!("cs2: capture paused — closing GSI listener");
                    break;
                }
            }

            tokio::select! {
                _ = tokio::time::sleep(Duration::from_secs(1)) => {}
                accepted = listener.accept() => {
                    if let Ok((mut stream, _peer)) = accepted {
                        let raw = read_http_request(&mut stream).await;
                        let _ = stream.write_all(HTTP_OK).await;
                        let _ = stream.shutdown().await;
                        if let Some(bytes) = raw {
                            if let Some(body) = extract_http_body(&bytes) {
                                if let Some((key, json_text)) = parse_gameover(body) {
                                    tracker.submit(&key, json_text).await;
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE_GAMEOVER: &str = r#"{
        "provider": {"name": "Counter-Strike 2", "appid": 730, "steamid": "76561198000000101", "timestamp": 1765536000},
        "map": {"mode": "competitive", "name": "de_mirage", "phase": "gameover", "round": 22, "team_ct": {"score": 13}, "team_t": {"score": 9}},
        "player": {"steamid": "76561198000000101", "name": "Bob", "team": "CT", "match_stats": {"kills": 20, "deaths": 11, "assists": 4, "mvps": 3, "score": 50}}
    }"#;

    #[test]
    fn extract_http_body_parses_valid_post_and_rejects_get() {
        let req = format!(
            "POST / HTTP/1.1\r\nHost: 127.0.0.1:41573\r\nContent-Length: {}\r\n\r\n{}",
            SAMPLE_GAMEOVER.len(),
            SAMPLE_GAMEOVER
        );
        let body = extract_http_body(req.as_bytes()).expect("body");
        assert_eq!(body, SAMPLE_GAMEOVER.as_bytes());

        let get_req = b"GET / HTTP/1.1\r\nHost: 127.0.0.1:41573\r\n\r\n";
        assert!(extract_http_body(get_req).is_none());
    }

    #[test]
    fn parse_gameover_accepts_finished_and_ignores_live() {
        let (k1, jt) = parse_gameover(SAMPLE_GAMEOVER.as_bytes()).expect("gameover parsed");
        assert!(k1.starts_with("competitive:de_mirage:13-9:r22:"));
        assert!(jt.as_str().contains("\"de_mirage\""));

        // Heartbeat 10 seconds later on the same end-of-match scoreboard yields the same key
        let heartbeat = SAMPLE_GAMEOVER.replace("1765536000", "1765536010");
        let (k2, _) = parse_gameover(heartbeat.as_bytes()).expect("heartbeat parsed");
        assert_eq!(k1, k2);

        // Live match is ignored
        let live = SAMPLE_GAMEOVER.replace("\"gameover\"", "\"live\"");
        assert!(parse_gameover(live.as_bytes()).is_none());

        // Non-CS2 appid is ignored
        let dota = SAMPLE_GAMEOVER.replace("730", "570");
        assert!(parse_gameover(dota.as_bytes()).is_none());
    }

    #[test]
    fn ensure_gsi_config_writes_once_and_is_idempotent() {
        let tmp = std::env::temp_dir().join(format!("lpm_cs2_test_{}", std::process::id()));
        let cfg = tmp.join("steamapps").join("common").join("Counter-Strike Global Offensive").join("game").join("csgo").join("cfg");
        std::fs::create_dir_all(&cfg).unwrap();
        std::fs::write(
            tmp.join("steamapps").join("appmanifest_730.acf"),
            "\"AppState\"\n{\n\t\"appid\"\t\t\"730\"\n\t\"installdir\"\t\t\"Counter-Strike Global Offensive\"\n}\n",
        )
        .unwrap();

        let found = find_cs2_cfg_in_libraries(std::slice::from_ref(&tmp)).expect("cs2 cfg dir found");
        assert_eq!(found, cfg);
        assert!(ensure_gsi_config_in(&found).unwrap());
        assert!(!ensure_gsi_config_in(&found).unwrap());
        let written = std::fs::read_to_string(found.join(GSI_CFG_NAME)).unwrap();
        assert!(written.contains("127.0.0.1:41573"));

        let _ = std::fs::remove_dir_all(&tmp);
    }
}
