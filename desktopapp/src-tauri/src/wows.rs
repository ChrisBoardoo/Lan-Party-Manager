//! World of Warships battle capture (level 1) — the desktop half of the
//! `wows` entry in `backend/tracked_games.py`, through `tracking.rs`.
//!
//! The game has no local API. While a battle loads, the client writes
//! `<root>\replays\tempArenaInfo.json` (about 2 KB: map, mode, date, and who
//! sails which ship on which side) and deletes it when the battle ends. This
//! sends that file once per battle, untouched, to
//! `POST /api/tracking/wows/matches`; the server parses it. The file only
//! exists if replays are on (the default): a player who switched them off in
//! `engine_config.xml` is told once per session how to switch them back on.
//!
//! Towards the game this is read-only: the game is found from its process's
//! name and executable path (like gametime.rs), and only two files are read,
//! that JSON and engine_config.xml. No memory reading, no injection, nothing
//! written or changed in the game's folder. The processes are looked at only
//! while capture is on, and at most once a minute (gametime.rs's pace); the
//! battle file is looked for only while the game runs.

use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime};

use serde_json::Value;
use sysinfo::{ProcessRefreshKind, System, UpdateKind};
use tauri::AppHandle;

use crate::still_current;
use crate::tracking::{nap, JsonText, TrackedGame, Tracker};

pub static GAME: TrackedGame = TrackedGame {
    key: "wows",
    name: "World of Warships",
    recorded: "Bataille World of Warships enregistrée dans le Suivi jeux",
    needs_account: "Bataille World of Warships non enregistrée : ajoute ton pseudo en jeu sur ton profil LPM (Profil › Comptes de jeu).",
};

const REPLAYS_OFF: &str = "Les replays de World of Warships sont désactivés : LPM ne voit pas tes batailles. \
Jeu fermé, dans le fichier engine_config.xml du jeu (bin › version › res), passe isEnabled à true dans la section replays.";

/// How often the battle file is looked for while the game runs.
const BATTLE_POLL: Duration = Duration::from_secs(5);
/// How often to re-read the settings and the gate otherwise.
const IDLE_POLL: Duration = Duration::from_secs(15);
/// The process list is read at most this often — gametime.rs's own pace —
/// both to find the game and to notice it closed.
const PROCESS_SCAN: Duration = Duration::from_secs(60);
/// tempArenaInfo.json is about 2 KB; a file past this isn't what we think.
const MAX_ARENA_BYTES: u64 = 256 * 1024;
const MAX_CONFIG_BYTES: u64 = 1024 * 1024;
/// A battle file older than this was left by a crash, not written by a
/// battle loading now (a battle lasts 20 minutes at most).
const STALE_AFTER: Duration = Duration::from_secs(60 * 60);
/// A file that still doesn't parse after this many looks at the same size and
/// date isn't being written any more: it's left alone.
const GIVE_UP_AFTER: u32 = 12;
/// The client: `<root>\bin\<build>\bin64\WorldOfWarships64.exe`, the older
/// 32-bit build, and the root's own `WorldOfWarships.exe`.
const PROCESS_NAMES: &[&str] = &["worldofwarships64.exe", "worldofwarships.exe", "worldofwarships32.exe"];
/// Folders walked up from the executable's: bin64, the build, bin, the root.
const ROOT_SEARCH_DEPTH: usize = 4;

// ── Finding the game ─────────────────────────────────────────────────────

#[derive(Clone, Debug, PartialEq)]
struct Install {
    root: PathBuf,
    /// The running client's executable (None for LPM_WOWS_DIR).
    exe: Option<PathBuf>,
}

enum Found {
    Nothing,
    Game(Install),
    /// The client runs, but no game root above its executable.
    NoRoot(PathBuf),
}

fn is_game_process(name: &str) -> bool {
    PROCESS_NAMES.contains(&name.to_lowercase().as_str())
}

/// The root holds `replays\` (created on the first battle), or `bin\` and
/// `game_info.xml` before that.
fn is_root(dir: &Path) -> bool {
    dir.join("replays").is_dir() || (dir.join("bin").is_dir() && dir.join("game_info.xml").is_file())
}

fn root_from_exe(exe: &Path, is_root: impl Fn(&Path) -> bool) -> Option<PathBuf> {
    exe.ancestors()
        .skip(1)
        .take(ROOT_SEARCH_DEPTH)
        .find(|dir| is_root(dir))
        .map(Path::to_path_buf)
}

/// One read of the process list, dropped right after: an idle app holds
/// neither the table nor a handle on the game.
fn find_running_game() -> Found {
    let mut system = System::new();
    system.refresh_processes_specifics(ProcessRefreshKind::new().with_exe(UpdateKind::OnlyIfNotSet));
    let mut found = Found::Nothing;
    for process in system.processes().values() {
        if !is_game_process(process.name()) {
            continue;
        }
        let Some(exe) = process.exe() else {
            continue;
        };
        match root_from_exe(exe, is_root) {
            Some(root) => return Found::Game(Install { root, exe: Some(exe.to_path_buf()) }),
            None => found = Found::NoRoot(exe.to_path_buf()),
        }
    }
    found
}

/// Development only: `LPM_WOWS_DIR=<a game root>` stands for a running game,
/// so a fake folder can be tested without the game. Not compiled in a release.
#[cfg(debug_assertions)]
fn dev_root() -> Option<PathBuf> {
    std::env::var_os("LPM_WOWS_DIR").filter(|v| !v.is_empty()).map(PathBuf::from)
}

#[cfg(not(debug_assertions))]
fn dev_root() -> Option<PathBuf> {
    None
}

fn locate() -> Found {
    match dev_root() {
        Some(root) => Found::Game(Install { root, exe: None }),
        None => find_running_game(),
    }
}

// ── Replays on or off ────────────────────────────────────────────────────

/// The engine_config.xml of the build the client was started from
/// (`<root>\bin\<build>\bin64\…`), or of the newest build.
fn engine_config(root: &Path, exe: Option<&Path>) -> Option<PathBuf> {
    let bin = root.join("bin");
    let config = |build: &Path| build.join("res").join("engine_config.xml");
    exe.and_then(|exe| exe.ancestors().find(|dir| dir.parent() == Some(bin.as_path())))
        .map(config)
        .filter(|path| path.is_file())
        .or_else(|| {
            std::fs::read_dir(&bin)
                .ok()?
                .flatten()
                .filter_map(|entry| {
                    let build: u64 = entry.file_name().to_str()?.parse().ok()?;
                    Some((build, config(&entry.path())))
                })
                .filter(|(_, path)| path.is_file())
                .max_by_key(|(build, _)| *build)
                .map(|(_, path)| path)
        })
}

/// `<isEnabled>false</isEnabled>` inside `<replays>` (Wargaming's support
/// article 15038). Anything else, including no such block, is the default: on.
fn replays_off_in(xml: &str) -> bool {
    let xml = xml.to_ascii_lowercase();
    let Some(start) = xml.find("<replays>") else {
        return false;
    };
    let block = &xml[start..];
    let block = block.find("</replays>").map_or(block, |end| &block[..end]);
    block.match_indices("<isenabled>").any(|(i, tag)| {
        let rest = &block[i + tag.len()..];
        rest.split("</isenabled>").next().is_some_and(|value| value.trim() == "false")
    })
}

/// (replays off?, the file read), or None when there's no config to read.
fn replays_setting(install: &Install) -> Option<(bool, PathBuf)> {
    let path = engine_config(&install.root, install.exe.as_deref())?;
    let bytes = read_capped(&path, MAX_CONFIG_BYTES)?;
    Some((replays_off_in(&String::from_utf8_lossy(&bytes)), path))
}

// ── The battle file ──────────────────────────────────────────────────────

/// At most `cap` bytes; None if the file is bigger or can't be read. Opened
/// with Rust's default sharing (read, write and delete), so the client can
/// still delete it while it's read.
fn read_capped(path: &Path, cap: u64) -> Option<Vec<u8>> {
    let file = std::fs::File::open(path).ok()?;
    let mut bytes = Vec::new();
    file.take(cap + 1).read_to_end(&mut bytes).ok()?;
    (bytes.len() as u64 <= cap).then_some(bytes)
}

/// The battle's local name, to send it once: when it started, who this
/// player is, and where. A file without any of those (a format change) is
/// named by its whole content instead.
fn battle_key(info: &Value, text: &str) -> String {
    let field = |name: &str| match info.get(name) {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Null) | None => String::new(),
        Some(other) => other.to_string(),
    };
    let parts = [field("dateTime"), field("playerName"), field("mapId")];
    if parts.iter().all(String::is_empty) {
        let mut hasher = DefaultHasher::new();
        text.hash(&mut hasher);
        return format!("file-{:016x}", hasher.finish());
    }
    parts.join("|")
}

/// The battle in a tempArenaInfo.json, if it's complete: a file still being
/// written doesn't parse yet. Only "one JSON object" is required — the
/// fields are the server's business, so a renamed one doesn't need a new app.
fn parse_arena(bytes: &[u8]) -> Option<(String, JsonText)> {
    let text = std::str::from_utf8(bytes).ok()?;
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let (data, info) = JsonText::object(text)?;
    Some((battle_key(&info, text), data))
}

#[derive(Clone, Copy, Debug, PartialEq)]
struct Stamp {
    len: u64,
    modified: Option<SystemTime>,
}

/// What was last seen of the battle file, so an unchanged file is neither
/// read nor parsed again every 5 s for the 20 minutes a battle lasts.
#[derive(Default)]
struct ArenaWatch {
    /// The file as it was when it was last handled (sent, or set aside).
    done: Option<Stamp>,
    /// The file as it was when it last failed to parse, and how many times.
    failing: Option<(Stamp, u32)>,
}

impl ArenaWatch {
    /// A battle to send, the first time a complete file is seen.
    fn check(&mut self, path: &Path, now: SystemTime) -> Option<(String, JsonText)> {
        let meta = match std::fs::metadata(path) {
            Ok(meta) if meta.is_file() => meta,
            _ => {
                // No battle loading: forget the last one's file.
                self.done = None;
                self.failing = None;
                return None;
            }
        };
        let stamp = Stamp { len: meta.len(), modified: meta.modified().ok() };
        if self.done == Some(stamp) {
            return None;
        }
        if stamp.len > MAX_ARENA_BYTES {
            log::info!("wows: {} is {} bytes, more than a battle file: left alone", path.display(), stamp.len);
            self.done = Some(stamp);
            return None;
        }
        let age = stamp.modified.and_then(|at| now.duration_since(at).ok());
        if age.is_some_and(|age| age > STALE_AFTER) {
            log::info!("wows: {} is a leftover from an earlier session: left alone", path.display());
            self.done = Some(stamp);
            return None;
        }
        match read_capped(path, MAX_ARENA_BYTES).and_then(|bytes| parse_arena(&bytes)) {
            Some(battle) => {
                self.done = Some(stamp);
                self.failing = None;
                Some(battle)
            }
            None => {
                let tries = match self.failing {
                    Some((seen, tries)) if seen == stamp => tries + 1,
                    _ => 1,
                };
                if tries >= GIVE_UP_AFTER {
                    log::info!("wows: {} doesn't read as a battle: left alone", path.display());
                    self.done = Some(stamp);
                    self.failing = None;
                } else {
                    self.failing = Some((stamp, tries));
                }
                None
            }
        }
    }
}

// ── The loop ─────────────────────────────────────────────────────────────

fn on_game_found(tracker: &Tracker, install: &Install) {
    log::info!("wows: game running, folder {}", install.root.display());
    match replays_setting(install) {
        Some((true, path)) => {
            log::info!("wows: replays are OFF in {} — no battle file will appear", path.display());
            tracker.notify_once("replays-off", REPLAYS_OFF);
        }
        Some((false, path)) => log::info!("wows: replays on ({})", path.display()),
        None => log::info!("wows: no engine_config.xml found — replays assumed on (the default)"),
    }
}

/// Spawned next to `lol::watch` and `gametime::watch` for the same login,
/// under the same generation — so it stops on logout or token change like them.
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
    #[cfg(debug_assertions)]
    if let Some(dir) = dev_root() {
        log::info!("wows: LPM_WOWS_DIR={} stands for a running game (debug build)", dir.display());
    }

    let mut install: Option<Install> = None;
    let mut last_scan: Option<Instant> = None;
    let mut unrecognised: Option<PathBuf> = None;
    let mut arena = ArenaWatch::default();

    loop {
        if !still_current(&generation, my_generation) {
            return;
        }

        if !tracker.enabled_locally() {
            install = None;
            last_scan = None;
            arena = ArenaWatch::default();
            if !nap(IDLE_POLL, &generation, my_generation).await {
                return;
            }
            continue;
        }

        tracker.send_retries().await;

        if !tracker.active().await {
            // The game off on the server, or no LAN and the member keeps home
            // games to themselves: leave the game alone.
            install = None;
            last_scan = None;
            arena = ArenaWatch::default();
            if !nap(IDLE_POLL, &generation, my_generation).await {
                return;
            }
            continue;
        }

        if last_scan.is_none_or(|at| at.elapsed() >= PROCESS_SCAN) {
            last_scan = Some(Instant::now());
            match locate() {
                Found::Game(found) => {
                    if install.as_ref() != Some(&found) {
                        on_game_found(&tracker, &found);
                    }
                    install = Some(found);
                    unrecognised = None;
                }
                Found::NoRoot(exe) => {
                    if unrecognised.as_ref() != Some(&exe) {
                        log::info!("wows: {} runs, but no game folder (replays\\, or bin\\ and game_info.xml) above it",
                            exe.display()
                        );
                        unrecognised = Some(exe);
                    }
                    install = None;
                }
                Found::Nothing => {
                    if install.take().is_some() {
                        log::info!("wows: game closed");
                    }
                    unrecognised = None;
                }
            }
        }

        if let Some(game) = &install {
            let file = game.root.join("replays").join("tempArenaInfo.json");
            if let Some((key, data)) = arena.check(&file, SystemTime::now()) {
                log::info!("wows: battle loading ({key})");
                tracker.submit(&key, data).await;
            }
        }

        let wait = if install.is_some() { BATTLE_POLL } else { IDLE_POLL };
        if !nap(wait, &generation, my_generation).await {
            return;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU32, Ordering};

    /// A fresh folder under the system temp dir, removed when dropped.
    struct TempDir(PathBuf);

    impl TempDir {
        fn new(name: &str) -> Self {
            static COUNTER: AtomicU32 = AtomicU32::new(0);
            let n = COUNTER.fetch_add(1, Ordering::Relaxed);
            let dir = std::env::temp_dir().join(format!("lpm-wows-test-{}-{n}-{name}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    const ARENA: &str = r#"{"clientVersionFromExe": "15,10,0,0", "dateTime": "11.11.2026 10:48:39",
        "mapId": 17, "mapName": "spaces/17_NA_fault_line", "matchGroup": "pvp", "playerName": "Synthetic_Captain",
        "vehicles": [{"shipId": 4181669680, "relation": 0, "id": 101, "name": "Synthetic_Captain"},
                     {"shipId": 3762206416, "relation": 2, "id": 202, "name": "Invented_Rival"}]}"#;

    #[test]
    fn the_root_is_found_up_to_four_folders_above_the_client() {
        let root = Path::new(r"D:\Games\World_of_Warships_EU");
        let is_root = |dir: &Path| dir == root;
        let client = Path::new(r"D:\Games\World_of_Warships_EU\bin\9531281\bin64\WorldOfWarships64.exe");
        assert_eq!(root_from_exe(client, is_root), Some(root.to_path_buf()));
        // The launcher-level executable sits in the root itself.
        let top = Path::new(r"D:\Games\World_of_Warships_EU\WorldOfWarships.exe");
        assert_eq!(root_from_exe(top, is_root), Some(root.to_path_buf()));
        // Five folders down: too deep, not this game's layout.
        let deep = Path::new(r"D:\Games\World_of_Warships_EU\bin\9531281\bin64\x\WorldOfWarships64.exe");
        assert_eq!(root_from_exe(deep, is_root), None);
    }

    #[test]
    fn a_root_has_replays_or_bin_and_game_info() {
        let tmp = TempDir::new("root");
        let exe_dir = tmp.0.join("bin").join("9531281").join("bin64");
        std::fs::create_dir_all(&exe_dir).unwrap();
        let exe = exe_dir.join("WorldOfWarships64.exe");
        // bin\ alone isn't enough (it could be any program's).
        assert_eq!(root_from_exe(&exe, is_root), None);
        std::fs::write(tmp.0.join("game_info.xml"), "<protocol/>").unwrap();
        assert_eq!(root_from_exe(&exe, is_root), Some(tmp.0.clone()));
        std::fs::remove_file(tmp.0.join("game_info.xml")).unwrap();
        std::fs::create_dir(tmp.0.join("replays")).unwrap();
        assert_eq!(root_from_exe(&exe, is_root), Some(tmp.0.clone()));
    }

    #[test]
    fn the_client_is_recognised_by_name_only() {
        assert!(is_game_process("WorldOfWarships64.exe"));
        assert!(is_game_process("worldofwarships.EXE"));
        assert!(is_game_process("WorldOfWarships32.exe"));
        assert!(!is_game_process("WorldOfTanks.exe"));
        assert!(!is_game_process("wgc.exe"));
    }

    #[test]
    fn replays_off_is_read_from_engine_config() {
        let off = "<engine_config.xml>\n  <replays>\n    <isEnabled> false </isEnabled>\n    <versioned>true</versioned>\n  </replays>\n</engine_config.xml>";
        assert!(replays_off_in(off));
        assert!(replays_off_in(&off.replace("false", "FALSE")));
        assert!(!replays_off_in(&off.replace("false", "true")));
        // No replays block: the default, on.
        assert!(!replays_off_in("<engine_config.xml><sound><isEnabled>false</isEnabled></sound></engine_config.xml>"));
        // Another section's switch doesn't count.
        let other = "<root><replays><isEnabled>true</isEnabled></replays><voice><isEnabled>false</isEnabled></voice></root>";
        assert!(!replays_off_in(other));
        assert!(!replays_off_in(""));
    }

    #[test]
    fn engine_config_is_the_running_builds_or_the_newest() {
        let tmp = TempDir::new("config");
        for build in ["9400000", "9531281", "res_packages_not_a_build"] {
            let res = tmp.0.join("bin").join(build).join("res");
            std::fs::create_dir_all(&res).unwrap();
            std::fs::write(res.join("engine_config.xml"), build).unwrap();
        }
        let newest = tmp.0.join("bin").join("9531281").join("res").join("engine_config.xml");
        assert_eq!(engine_config(&tmp.0, None), Some(newest));
        let exe = tmp.0.join("bin").join("9400000").join("bin64").join("WorldOfWarships64.exe");
        let running = tmp.0.join("bin").join("9400000").join("res").join("engine_config.xml");
        assert_eq!(engine_config(&tmp.0, Some(&exe)), Some(running));
        assert_eq!(engine_config(&tmp.0.join("nothing-here"), None), None);
    }

    #[test]
    fn a_battle_is_named_by_date_player_and_map() {
        let (key, data) = parse_arena(ARENA.as_bytes()).unwrap();
        assert_eq!(key, "11.11.2026 10:48:39|Synthetic_Captain|17");
        // Sent as read (trimmed), not re-serialised.
        assert!(data.as_str().starts_with(r#"{"clientVersionFromExe": "15,10,0,0""#));
        // A byte-order mark doesn't change anything.
        let with_bom = format!("\u{feff}{ARENA}");
        assert_eq!(parse_arena(with_bom.as_bytes()).unwrap().0, key);
        // Half written: not yet.
        assert!(parse_arena(&ARENA.as_bytes()[..ARENA.len() / 2]).is_none());
        assert!(parse_arena(b"").is_none());
        assert!(parse_arena(&[0xff, 0xfe, b'{', b'}']).is_none());
    }

    #[test]
    fn a_file_without_the_usual_fields_is_named_by_its_content() {
        let a = parse_arena(br#"{"renamedField": 1}"#).unwrap().0;
        let b = parse_arena(br#"{"renamedField": 2}"#).unwrap().0;
        assert!(a.starts_with("file-"));
        assert_ne!(a, b);
        assert_eq!(a, parse_arena(br#"{"renamedField": 1}"#).unwrap().0);
    }

    #[test]
    fn the_battle_file_is_handed_over_once_complete_and_once_only() {
        let tmp = TempDir::new("arena");
        let file = tmp.0.join("tempArenaInfo.json");
        let mut watch = ArenaWatch::default();
        let now = SystemTime::now();

        assert!(watch.check(&file, now).is_none()); // no battle

        std::fs::write(&file, &ARENA[..100]).unwrap(); // the client is writing it
        assert!(watch.check(&file, now).is_none());

        std::fs::write(&file, ARENA).unwrap();
        let (key, _) = watch.check(&file, now).expect("a complete file is a battle");
        assert_eq!(key, "11.11.2026 10:48:39|Synthetic_Captain|17");
        assert!(watch.check(&file, now).is_none()); // unchanged: not read again

        std::fs::remove_file(&file).unwrap(); // battle over
        assert!(watch.check(&file, now).is_none());
        std::fs::write(&file, ARENA.replace("10:48:39", "11:12:05")).unwrap(); // the next one
        assert_eq!(watch.check(&file, now).unwrap().0, "11.11.2026 11:12:05|Synthetic_Captain|17");
    }

    #[test]
    fn a_file_that_never_completes_is_given_up() {
        let tmp = TempDir::new("broken");
        let file = tmp.0.join("tempArenaInfo.json");
        std::fs::write(&file, "{ not json").unwrap();
        let mut watch = ArenaWatch::default();
        let now = SystemTime::now();
        for _ in 0..GIVE_UP_AFTER {
            assert!(watch.check(&file, now).is_none());
        }
        assert!(watch.done.is_some() && watch.failing.is_none());
    }

    #[test]
    fn oversized_and_leftover_files_are_left_alone() {
        let tmp = TempDir::new("odd");
        let file = tmp.0.join("tempArenaInfo.json");
        let big = format!("{{\"pad\": \"{}\"}}", "x".repeat(MAX_ARENA_BYTES as usize));
        std::fs::write(&file, big).unwrap();
        assert!(ArenaWatch::default().check(&file, SystemTime::now()).is_none());

        std::fs::write(&file, ARENA).unwrap();
        let hours_later = SystemTime::now() + STALE_AFTER + Duration::from_secs(60);
        assert!(ArenaWatch::default().check(&file, hours_later).is_none());
        assert!(ArenaWatch::default().check(&file, SystemTime::now()).is_some());
    }
}
