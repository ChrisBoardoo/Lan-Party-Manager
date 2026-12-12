//! What every tracked game's watcher shares — the desktop half of
//! `backend/router_tracking.py`. `wows.rs` is the first user; a Counter-Strike
//! 2 or Rocket League module brings its own way of reading its game and
//! reuses all of this through a [`Tracker`]:
//!
//! - the member's two switches in the shell's settings, one pair for every
//!   tracked game (ui/src/main.js): track my games, and also outside a LAN;
//! - the server gate, `GET /api/tracking/capture-status`: which games the crew
//!   tracks, and whether a LAN this member attends is running (decided
//!   server-side, so the app does no date arithmetic of its own);
//! - the send, `POST /api/tracking/<game>/matches` with the game's own data
//!   untouched (`{"data": …}`): parsing is server-side on purpose, so a format
//!   change is one server redeploy, not a desktop release;
//! - what each answer means, a retry queue, and the notifications.
//!
//! `lol.rs` predates this and keeps its own copy of the same patterns (its
//! server API is `/api/lol`): it isn't moved here because it can't be
//! re-verified without a real League game.
//!
//! Everything kept between turns is bounded: MAX_PENDING sends waiting for a
//! retry, MAX_HANDLED match keys, server replies read up to MAX_REPLY_BYTES.
//! No task or thread is started per match: the game's own watcher sends inline.

use std::collections::VecDeque;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use notify_rust::Notification as OsNotification;
use serde_json::Value;
use tauri::AppHandle;
use tauri_plugin_store::StoreExt;

use crate::{still_current, CONFIG_STORE, USER_AGENT};

/// How often the server is asked again whether capture is on — a LAN starting
/// mid-session is picked up within this — and how soon after a failed ask.
const GATE_RECHECK: Duration = Duration::from_secs(10 * 60);
const GATE_RETRY: Duration = Duration::from_secs(60);
/// Sends waiting for a retry, all games together. More would mean the server
/// has been unreachable for hours: the oldest is dropped first.
const MAX_PENDING: usize = 10;
/// A send that failed on a network or server error (or a 401/429) waits
/// RETRY_FIRST, then twice as long each time up to RETRY_MAX, and is given up
/// after MAX_ATTEMPTS sends — about 2 h 35 min in all. The server takes 30
/// captures an hour per member, so retrying faster would only burn that.
const RETRY_FIRST: Duration = Duration::from_secs(30);
const RETRY_MAX: Duration = Duration::from_secs(10 * 60);
const MAX_ATTEMPTS: u32 = 20;
/// Matches already handled this session, all games together, so each is sent
/// once however long its file stays on disk.
const MAX_HANDLED: usize = 64;
/// The server's answers are a few hundred bytes; nothing past this is read.
const MAX_REPLY_BYTES: usize = 16 * 1024;
/// Game keys kept from a capture-status answer (the server's registry).
const MAX_GATE_GAMES: usize = 32;

/// The shell's settings keys (ui/src/main.js), one pair for all tracked games.
/// Missing = on, like the LoL capture: the crew switched a game on
/// server-side, and the member can untick it.
const SWITCH: &str = "trackGames";
const SWITCH_OUTSIDE_LAN: &str = "trackGamesOutsideLan";

/// A game this app tracks: its key in the server's registry
/// (`backend/tracked_games.py`) and its notification texts.
pub struct TrackedGame {
    pub key: &'static str,
    pub name: &'static str,
    /// Shown when a match is recorded by this member's send (`created: true`).
    pub recorded: &'static str,
    /// Shown once per app session on a 400: no account for this game on the
    /// member's LPM profile.
    pub needs_account: &'static str,
}

fn store_flag(app: &AppHandle, key: &str) -> bool {
    app.store(CONFIG_STORE)
        .ok()
        .and_then(|store| store.get(key))
        .and_then(|v| v.as_bool())
        .unwrap_or(true)
}

// ── The game's data, as read from disk ───────────────────────────────────

/// One JSON object as text, checked to parse. Kept as text rather than a
/// parsed `Value`: it's what goes out (untouched, key order included), and
/// it's smaller to hold in the retry queue.
pub struct JsonText(String);

impl JsonText {
    /// The text and its parsed value, if it's one complete JSON object — a
    /// file the game is still writing doesn't parse, and is read again later.
    pub fn object(text: &str) -> Option<(JsonText, Value)> {
        let text = text.trim();
        let value: Value = serde_json::from_str(text).ok()?;
        value.is_object().then(|| (JsonText(text.to_string()), value))
    }

    fn request_body(&self) -> String {
        format!("{{\"data\":{}}}", self.0)
    }

    #[cfg(test)]
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

// ── Is capture on? (server side) ─────────────────────────────────────────

#[derive(Clone, Debug, Default, PartialEq)]
struct Gate {
    lan_in_progress: bool,
    /// Keys of the games the crew tracks (`games.<key>: true`).
    games_on: Vec<String>,
}

/// `{"lan_in_progress": bool, "games": {"wows": bool, ...}}`.
fn parse_gate(v: &Value) -> Option<Gate> {
    let lan_in_progress = v.get("lan_in_progress")?.as_bool()?;
    let games_on = v
        .get("games")?
        .as_object()?
        .iter()
        .filter(|(_, on)| on.as_bool() == Some(true))
        .map(|(key, _)| key.clone())
        .take(MAX_GATE_GAMES)
        .collect();
    Some(Gate { lan_in_progress, games_on })
}

/// None = couldn't ask (server unreachable or erroring): asked again in
/// GATE_RETRY. A 404 is a server from before game tracking: nothing tracked.
async fn fetch_gate(http: &reqwest::Client, base: &str, token: &str) -> Option<Gate> {
    let resp = http
        .get(format!("{base}/api/tracking/capture-status"))
        .bearer_auth(token)
        .send()
        .await
        .ok()?;
    if resp.status() == reqwest::StatusCode::NOT_FOUND {
        return Some(Gate::default());
    }
    if !resp.status().is_success() {
        return None;
    }
    let body = read_capped(resp, MAX_REPLY_BYTES).await;
    serde_json::from_slice::<Value>(&body).ok().as_ref().and_then(parse_gate)
}

/// Whether to watch `game` right now, with the reason for the `[lpm] <game>:`
/// trace. Outside a LAN only if the member left that box ticked (the server
/// files those matches under no LAN, global stats only).
fn capture_mode(gate: Option<&Gate>, game: &str, outside_lan_allowed: bool) -> (bool, &'static str) {
    match gate {
        None => (false, "paused — server unreachable"),
        Some(g) if !g.games_on.iter().any(|k| k == game) => (false, "off — not tracked by the server"),
        Some(g) if g.lan_in_progress => (true, "on — a LAN is in progress"),
        Some(_) if outside_lan_allowed => (true, "on — outside a LAN"),
        Some(_) => (false, "off — no LAN in progress, and games outside a LAN are unticked"),
    }
}

// ── Sending to LPM ───────────────────────────────────────────────────────

/// What the server's answer to a send means.
#[derive(Debug, PartialEq)]
enum Outcome {
    /// 201, or 200 when another member's app sent it first (`created: false`).
    Recorded { created: bool },
    /// 400: no account for this game on the member's LPM profile.
    NeedsAccount,
    /// 403: the member isn't one of this match's players.
    NotAPlayer,
    /// 404: the game's tracking is off on the server (or unknown to it).
    TrackingOff,
    /// Any other 4xx (422: the server can't read it), with the server's reason.
    Refused(String),
    /// Network error, 401, 408, 429 or 5xx: the same request may pass later.
    Retry(String),
}

fn classify(status: u16, body: &[u8]) -> Outcome {
    match status {
        200..=299 => {
            let created = serde_json::from_slice::<Value>(body)
                .ok()
                .and_then(|v| v.get("created").and_then(Value::as_bool))
                .unwrap_or(status == 201);
            Outcome::Recorded { created }
        }
        400 => Outcome::NeedsAccount,
        403 => Outcome::NotAPlayer,
        404 => Outcome::TrackingOff,
        // 401: a session that just expired; the queue is kept across logins
        // and the retry goes out with the new token.
        401 | 408 | 429 | 500..=599 => Outcome::Retry(format!("HTTP {status}")),
        _ => Outcome::Refused(format!("HTTP {status}: {}", reason(body))),
    }
}

/// FastAPI's `{"detail": ...}`, or the start of whatever came back.
fn reason(body: &[u8]) -> String {
    let detail = serde_json::from_slice::<Value>(body)
        .ok()
        .and_then(|v| v.get("detail").map(|d| d.as_str().map_or_else(|| d.to_string(), str::to_string)));
    let text = detail.unwrap_or_else(|| String::from_utf8_lossy(body).into_owned());
    text.chars().take(300).collect()
}

/// What to do about an answer — kept apart from the side effects so the tests
/// can walk every status through it.
#[derive(Debug, Default, PartialEq)]
struct Reaction {
    notify_recorded: bool,
    notify_needs_account: bool,
    retry: bool,
    recheck_gate: bool,
}

fn react(outcome: &Outcome) -> Reaction {
    match outcome {
        Outcome::Recorded { created } => Reaction { notify_recorded: *created, ..Reaction::default() },
        Outcome::NeedsAccount => Reaction { notify_needs_account: true, ..Reaction::default() },
        Outcome::NotAPlayer | Outcome::Refused(_) => Reaction::default(),
        Outcome::TrackingOff => Reaction { recheck_gate: true, ..Reaction::default() },
        Outcome::Retry(_) => Reaction { retry: true, ..Reaction::default() },
    }
}

/// Waits before the next send of a match that has failed `attempts` times.
fn retry_delay(attempts: u32) -> Duration {
    RETRY_FIRST.saturating_mul(1 << attempts.saturating_sub(1).min(16)).min(RETRY_MAX)
}

/// Reads at most `cap` bytes of a reply: a misbehaving server or proxy can't
/// make the app buffer an unbounded body.
async fn read_capped(mut resp: reqwest::Response, cap: usize) -> Vec<u8> {
    let mut body = Vec::new();
    while let Ok(Some(chunk)) = resp.chunk().await {
        let room = cap - body.len();
        body.extend_from_slice(&chunk[..chunk.len().min(room)]);
        if body.len() >= cap {
            break;
        }
    }
    body
}

async fn post(http: &reqwest::Client, base: &str, token: &str, game: &str, data: &JsonText) -> Outcome {
    let sent = http
        .post(format!("{base}/api/tracking/{game}/matches"))
        .bearer_auth(token)
        .header(reqwest::header::CONTENT_TYPE, "application/json")
        .body(data.request_body())
        .send()
        .await;
    match sent {
        Err(e) => Outcome::Retry(e.to_string()),
        Ok(resp) => {
            let status = resp.status().as_u16();
            let body = read_capped(resp, MAX_REPLY_BYTES).await;
            classify(status, &body)
        }
    }
}

fn notify(app: &AppHandle, body: &str) {
    let app_id = app.config().identifier.clone();
    let mut notification = OsNotification::new();
    notification.summary("LAN Party Manager").body(body).app_id(&app_id);
    if let Err(e) = notification.show() {
        log::warn!("tracking: notification failed: {e}");
    }
}

// ── Kept for the whole process ───────────────────────────────────────────
//
// Not per watcher: a new login or token (every full reload of the embedded
// app) restarts the watchers, and neither a match whose file is still on disk
// nor a pending retry should be sent twice or lost because of it. A retry
// then goes out with the new token — to the server it was captured for, or
// not at all (see `take_due_from`).

/// A first-in-first-out set: at most `cap` keys, the oldest forgotten first.
struct BoundedSet {
    keys: VecDeque<String>,
    cap: usize,
}

impl BoundedSet {
    const fn new(cap: usize) -> Self {
        Self { keys: VecDeque::new(), cap }
    }

    /// False if the key is already there.
    fn insert(&mut self, key: String) -> bool {
        if self.keys.contains(&key) {
            return false;
        }
        if self.keys.len() >= self.cap {
            self.keys.pop_front();
        }
        self.keys.push_back(key);
        true
    }
}

static HANDLED: Mutex<BoundedSet> = Mutex::new(BoundedSet::new(MAX_HANDLED));

struct Pending {
    game: &'static str,
    /// The server the match was captured for.
    base: String,
    key: String,
    data: JsonText,
    /// Sends so far, all failed.
    attempts: u32,
    next_at: Instant,
}

static PENDING: Mutex<VecDeque<Pending>> = Mutex::new(VecDeque::new());

fn queue_retry(p: Pending) {
    let mut pending = PENDING.lock().unwrap();
    if pending.len() >= MAX_PENDING {
        if let Some(dropped) = pending.pop_front() {
            log::warn!("{}: retry queue full, dropping {}", dropped.game, dropped.key);
        }
    }
    pending.push_back(p);
}

/// Takes this game's retries that are due out of the shared queue.
fn take_due(game: &str, base: &str, now: Instant) -> Vec<Pending> {
    take_due_from(&mut PENDING.lock().unwrap(), game, base, now)
}

/// A retry queued for another server (the member switched since) is dropped,
/// whatever its game: sent now, it would hand one crew's match to another.
fn take_due_from(pending: &mut VecDeque<Pending>, game: &str, base: &str, now: Instant) -> Vec<Pending> {
    let mut due = Vec::new();
    let mut i = 0;
    while i < pending.len() {
        if pending[i].base != base {
            if let Some(p) = pending.remove(i) {
                log::warn!("{}: dropping {}, it was waiting for another server", p.game, p.key);
            }
        } else if pending[i].game == game && pending[i].next_at <= now {
            due.extend(pending.remove(i));
        } else {
            i += 1;
        }
    }
    due
}

/// (game, kind) of the notices already shown this session — a handful at
/// most, since both come from the code.
static NOTICES: Mutex<Vec<(&'static str, &'static str)>> = Mutex::new(Vec::new());

// ── The tracker a game's watcher drives ──────────────────────────────────

/// One per watcher loop, for one login: the gate, the switches, the sends.
pub struct Tracker {
    app: AppHandle,
    http: reqwest::Client,
    base: String,
    token: String,
    game: &'static TrackedGame,
    gate: Option<Gate>,
    gate_checked: Option<Instant>,
    last_mode: Option<&'static str>,
}

impl Tracker {
    pub fn new(app: AppHandle, token: String, base_url: &str, game: &'static TrackedGame) -> Option<Self> {
        let http = reqwest::Client::builder()
            .timeout(Duration::from_secs(15))
            .user_agent(USER_AGENT)
            .build()
            .ok()?;
        Some(Self {
            app,
            http,
            base: base_url.trim_end_matches('/').to_string(),
            token,
            game,
            gate: None,
            gate_checked: None,
            last_mode: None,
        })
    }

    /// The member's "Track my games" switch, read every turn.
    pub fn enabled_locally(&mut self) -> bool {
        let on = store_flag(&self.app, SWITCH);
        if !on && self.last_mode.take().is_some() {
            log::info!("{}: tracking turned off in settings", self.game.key);
        }
        on
    }

    /// Whether to watch the game now: the server's gate (asked again when
    /// due) and the member's "also outside a LAN" box, which takes effect
    /// right away. Traces every change of answer.
    pub async fn active(&mut self) -> bool {
        let due = match self.gate_checked {
            None => true,
            Some(at) => at.elapsed() >= if self.gate.is_some() { GATE_RECHECK } else { GATE_RETRY },
        };
        if due {
            self.gate = fetch_gate(&self.http, &self.base, &self.token).await;
            self.gate_checked = Some(Instant::now());
        }
        let outside_lan = store_flag(&self.app, SWITCH_OUTSIDE_LAN);
        let (on, why) = capture_mode(self.gate.as_ref(), self.game.key, outside_lan);
        if self.last_mode != Some(why) {
            log::info!("{}: capture {why}", self.game.key);
            self.last_mode = Some(why);
        }
        on
    }

    /// Sends a match once per session: `key` is the game module's own name
    /// for it (a match already handled is skipped without a request).
    pub async fn submit(&mut self, key: &str, data: JsonText) {
        let key = format!("{}:{key}", self.game.key);
        if !HANDLED.lock().unwrap().insert(key.clone()) {
            log::info!("{}: {key} already handled this session", self.game.key);
            return;
        }
        log::info!("{}: sending {key}", self.game.key);
        let outcome = post(&self.http, &self.base, &self.token, self.game.key, &data).await;
        let sent = Pending {
            game: self.game.key,
            base: self.base.clone(),
            key,
            data,
            attempts: 1,
            next_at: Instant::now(),
        };
        self.settle(sent, outcome);
    }

    /// Retries first on every turn, whether or not capture is on right now:
    /// a match from a LAN that has just ended still goes out (the server
    /// files it under the LAN of whoever sent it first).
    pub async fn send_retries(&mut self) {
        for p in take_due(self.game.key, &self.base, Instant::now()) {
            let outcome = post(&self.http, &self.base, &self.token, p.game, &p.data).await;
            self.settle(p, outcome);
        }
    }

    /// A notice shown once per app session (per game and kind).
    pub fn notify_once(&self, kind: &'static str, body: &str) {
        {
            let mut shown = NOTICES.lock().unwrap();
            if shown.contains(&(self.game.key, kind)) {
                return;
            }
            shown.push((self.game.key, kind));
        }
        notify(&self.app, body);
    }

    fn settle(&mut self, mut p: Pending, outcome: Outcome) {
        let game = self.game.key;
        match &outcome {
            Outcome::Recorded { created: true } => log::info!("{game}: {} recorded (send {})", p.key, p.attempts),
            Outcome::Recorded { created: false } => log::info!("{game}: {} already recorded by another member", p.key),
            Outcome::NeedsAccount => {
                log::warn!("{game}: refused — no {} account on this member's LPM profile", self.game.name)
            }
            Outcome::NotAPlayer => log::warn!("{game}: refused — this member isn't one of the players"),
            Outcome::TrackingOff => log::warn!("{game}: refused — tracking is off on the server, asking again"),
            Outcome::Refused(why) => log::warn!("{game}: refused ({why})"),
            Outcome::Retry(why) => log::warn!("{game}: send {} failed ({why})", p.attempts),
        }
        let reaction = react(&outcome);
        if reaction.notify_recorded {
            notify(&self.app, self.game.recorded);
        }
        if reaction.notify_needs_account {
            self.notify_once("needs-account", self.game.needs_account);
        }
        if reaction.recheck_gate {
            self.gate_checked = None;
        }
        if reaction.retry {
            if p.attempts >= MAX_ATTEMPTS {
                log::warn!("{game}: giving up on {}", p.key);
            } else {
                p.next_at = Instant::now() + retry_delay(p.attempts);
                p.attempts += 1;
                queue_retry(p);
            }
        }
    }
}

/// Sleeps in 1 s steps so a logout/token change stops the loop promptly.
/// False once this loop's generation is stale.
pub async fn nap(total: Duration, generation: &Mutex<u64>, my_generation: u64) -> bool {
    let step = Duration::from_secs(1);
    let mut elapsed = Duration::ZERO;
    while elapsed < total {
        if !still_current(generation, my_generation) {
            return false;
        }
        tokio::time::sleep(step).await;
        elapsed += step;
    }
    still_current(generation, my_generation)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn reads_the_capture_status() {
        let gate = parse_gate(&json!({ "lan_in_progress": true, "games": { "wows": true, "cs2": false } })).unwrap();
        assert!(gate.lan_in_progress);
        assert_eq!(gate.games_on, vec!["wows".to_string()]);
        assert_eq!(parse_gate(&json!({ "games": {} })), None);
        assert_eq!(parse_gate(&json!({ "lan_in_progress": false })), None);
        assert_eq!(parse_gate(&json!({ "lan_in_progress": "yes", "games": {} })), None);
    }

    #[test]
    fn capture_follows_the_game_flag_the_lan_and_the_outside_lan_box() {
        let gate = |wows, lan| Gate {
            lan_in_progress: lan,
            games_on: if wows { vec!["wows".into()] } else { vec!["cs2".into()] },
        };
        // During a LAN: always, whatever the "outside a LAN" box says.
        assert!(capture_mode(Some(&gate(true, true)), "wows", false).0);
        assert!(capture_mode(Some(&gate(true, true)), "wows", true).0);
        // Outside a LAN: only if the member left that box ticked.
        assert!(capture_mode(Some(&gate(true, false)), "wows", true).0);
        assert!(!capture_mode(Some(&gate(true, false)), "wows", false).0);
        // The game off on the server (another one on), or no answer: never.
        assert!(!capture_mode(Some(&gate(false, true)), "wows", true).0);
        assert!(!capture_mode(Some(&Gate::default()), "wows", true).0);
        assert!(!capture_mode(None, "wows", true).0);
    }

    #[test]
    fn every_answer_has_its_outcome() {
        assert_eq!(classify(201, br#"{"match_id":1,"created":true}"#), Outcome::Recorded { created: true });
        assert_eq!(classify(200, br#"{"match_id":1,"created":false}"#), Outcome::Recorded { created: false });
        // No body to read: the status says it.
        assert_eq!(classify(201, b""), Outcome::Recorded { created: true });
        assert_eq!(classify(200, b""), Outcome::Recorded { created: false });
        assert_eq!(classify(400, br#"{"detail":"Add your World of Warships account first"}"#), Outcome::NeedsAccount);
        assert_eq!(classify(403, b""), Outcome::NotAPlayer);
        assert_eq!(classify(404, b""), Outcome::TrackingOff);
        assert_eq!(
            classify(422, br#"{"detail":"This doesn't look like a match of this game"}"#),
            Outcome::Refused("HTTP 422: This doesn't look like a match of this game".into())
        );
        assert!(matches!(classify(413, b"too big"), Outcome::Refused(r) if r == "HTTP 413: too big"));
        for status in [401, 408, 429, 500, 502, 503] {
            assert!(matches!(classify(status, b""), Outcome::Retry(_)), "{status}");
        }
    }

    #[test]
    fn every_outcome_has_its_reaction() {
        let none = Reaction::default();
        assert_eq!(react(&Outcome::Recorded { created: true }), Reaction { notify_recorded: true, ..Reaction::default() });
        assert_eq!(react(&Outcome::Recorded { created: false }), none);
        assert_eq!(react(&Outcome::NeedsAccount), Reaction { notify_needs_account: true, ..Reaction::default() });
        assert_eq!(react(&Outcome::NotAPlayer), none);
        assert_eq!(react(&Outcome::TrackingOff), Reaction { recheck_gate: true, ..Reaction::default() });
        assert_eq!(react(&Outcome::Refused("x".into())), none);
        assert_eq!(react(&Outcome::Retry("x".into())), Reaction { retry: true, ..Reaction::default() });
    }

    #[test]
    fn a_long_reason_is_cut() {
        let body = format!(r#"{{"detail":"{}"}}"#, "x".repeat(1000));
        assert_eq!(reason(body.as_bytes()).len(), 300);
        assert_eq!(reason(br#"{"detail":[{"msg":"bad"}]}"#), r#"[{"msg":"bad"}]"#);
    }

    #[test]
    fn retries_back_off_up_to_a_ceiling() {
        assert_eq!(retry_delay(1), Duration::from_secs(30));
        assert_eq!(retry_delay(2), Duration::from_secs(60));
        assert_eq!(retry_delay(5), Duration::from_secs(480));
        assert_eq!(retry_delay(6), RETRY_MAX);
        assert_eq!(retry_delay(u32::MAX), RETRY_MAX);
        let total: Duration = (1..MAX_ATTEMPTS).map(retry_delay).sum();
        assert!(total > Duration::from_secs(2 * 3600) && total < Duration::from_secs(3 * 3600), "{total:?}");
    }

    #[test]
    fn the_handled_set_stays_bounded() {
        let mut set = BoundedSet::new(3);
        assert!(set.insert("a".into()));
        assert!(!set.insert("a".into()));
        for k in ["b", "c", "d"] {
            assert!(set.insert(k.into()));
        }
        assert_eq!(set.keys.len(), 3);
        // The oldest went first, so it counts as new again.
        assert!(set.insert("a".into()));
        assert!(!set.insert("d".into()));
    }

    #[test]
    fn the_retry_queue_stays_bounded_and_hands_out_only_due_entries() {
        let data = || JsonText::object("{}").unwrap().0;
        let now = Instant::now();
        let later = now + Duration::from_secs(60);
        let base = "https://lan.example";
        for i in 0..MAX_PENDING + 3 {
            let next_at = if i % 2 == 0 { now } else { later };
            queue_retry(Pending {
                game: "test-queue",
                base: base.into(),
                key: format!("k{i}"),
                data: data(),
                attempts: 1,
                next_at,
            });
        }
        assert!(PENDING.lock().unwrap().len() <= MAX_PENDING);
        // Another game's entries and later ones stay put.
        assert!(take_due("other-game", base, now).is_empty());
        let due = take_due("test-queue", base, now);
        assert!(!due.is_empty() && due.iter().all(|p| p.next_at <= now));
        assert!(take_due("test-queue", base, now).is_empty());
        assert!(!take_due("test-queue", base, later).is_empty());
    }

    #[test]
    fn a_retry_queued_for_another_server_is_dropped_not_sent() {
        let now = Instant::now();
        let later = now + Duration::from_secs(60);
        let entry = |game, base: &str, key: &str, next_at| Pending {
            game,
            base: base.into(),
            key: key.into(),
            data: JsonText::object("{}").unwrap().0,
            attempts: 1,
            next_at,
        };
        // Its own queue: the shared one belongs to the test above.
        let mut queue = VecDeque::from([
            entry("wows", "https://old.example", "old-due", now),
            entry("wows", "https://new.example", "new-due", now),
            entry("cs2", "https://old.example", "old-other-game", later),
            entry("wows", "https://new.example", "new-later", later),
        ]);
        let due = take_due_from(&mut queue, "wows", "https://new.example", now);
        // Only this server's due match goes out…
        assert_eq!(due.iter().map(|p| p.key.as_str()).collect::<Vec<_>>(), ["new-due"]);
        // …and the old server's are gone, due or not, this game's or not.
        assert_eq!(queue.iter().map(|p| p.key.as_str()).collect::<Vec<_>>(), ["new-later"]);
    }

    #[test]
    fn only_a_complete_json_object_is_sent() {
        let (text, value) = JsonText::object("  {\"a\": 1}\r\n").unwrap();
        assert_eq!(value["a"], 1);
        assert_eq!(text.request_body(), r#"{"data":{"a": 1}}"#);
        assert!(JsonText::object("{\"a\": 1, \"vehicles\": [").is_none()); // half written
        assert!(JsonText::object("[1, 2]").is_none());
        assert!(JsonText::object("").is_none());
    }
}
