import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getVersion } from "@tauri-apps/api/app";
import { load } from "@tauri-apps/plugin-store";
import { check } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";

// This shell is the permanent top-level page — it never navigates away.
// Once a server URL is confirmed reachable, the real LPM app loads in an
// <iframe>, not via window.location.href. Why: Tauri's IPC bridge
// (window.__TAURI__ / invoke) is only ever granted to a fixed, build-time
// allowlist of origins ("dangerousRemoteDomainIpcAccess") — it can't
// dynamically trust "whatever server URL the user just typed in," which is
// the whole premise of this app. Keeping the shell as the top-level document
// means *it* always has Tauri access, and the embedded LPM app (any origin,
// unknown at build time) talks to it over `postMessage` instead — see
// frontend/src/lib/desktopBridge.ts for the child side of this bridge.
// See desktopplan_windows.md § "Login flow" / M1 notes for the full writeup.

const STORE_FILE = "config.json";
const STORE_KEY = "serverUrl";

const form = document.getElementById("server-form");
const input = document.getElementById("server-url");
const errorEl = document.getElementById("error");
const submitBtn = document.getElementById("submit-btn");
const loadingEl = document.getElementById("loading");
const shellEl = document.querySelector(".shell");
const frameEl = document.getElementById("app-frame");

const settingsBtn = document.getElementById("settings-btn");
const settingsPanel = document.getElementById("settings-panel");
const settingsCloseBtn = document.getElementById("settings-close");
const settingsServerUrlEl = document.getElementById("settings-server-url");
const settingsSwitchServerBtn = document.getElementById("settings-switch-server");
const settingsLaunchMinimized = document.getElementById("settings-launch-minimized");
const settingsAutostart = document.getElementById("settings-autostart");
const settingsLolCapture = document.getElementById("settings-lol-capture");
const settingsLolOutsideLan = document.getElementById("settings-lol-outside-lan");
const settingsTrackGames = document.getElementById("settings-track-games");
const settingsTrackGamesOutsideLan = document.getElementById("settings-track-games-outside-lan");
const settingsGametime = document.getElementById("settings-gametime");
const settingsGametimeVisible = document.getElementById("settings-gametime-visible");
const settingsGametimeOutsideLan = document.getElementById("settings-gametime-outside-lan");
const settingsVersionEl = document.getElementById("settings-version");
const settingsOpenLogs = document.getElementById("settings-open-logs");
const categoryCheckboxes = Array.from(
  document.querySelectorAll("#settings-panel input[data-category]")
);

let currentServerOrigin = null;
// Tray memory-saver: once the window has been hidden to the system tray and
// Rust has received the session token, park the embedded iframe on
// `about:blank` so Chromium/WebView2 releases its renderer, WebSockets, media
// buffers and GPU surfaces while Rust keeps notifications & game trackers live.
const TRAY_PARK_DELAY_MS = 30_000;
const BOOT_PARK_DELAY_MS = 10_000;
let windowHidden = false;
let hasAuthHandoff = false;
let iframeParked = false;
let parkTimer = null;
let lastAppUrl = null;

function cancelParkTimer() {
  if (parkTimer !== null) {
    clearTimeout(parkTimer);
    parkTimer = null;
  }
}

function parkIframe() {
  parkTimer = null;
  if (!windowHidden || !currentServerOrigin || !hasAuthHandoff || iframeParked) return;
  iframeParked = true;
  frameEl.src = "about:blank";
  console.info("[lpm] window hidden to tray — embedded app parked to free RAM");
}

function schedulePark(delayMs) {
  cancelParkTimer();
  if (!windowHidden || !currentServerOrigin || !hasAuthHandoff || iframeParked) return;
  parkTimer = setTimeout(parkIframe, delayMs);
}

function normalizeUrl(raw) {
  let url = raw.trim();
  if (!url) return null;
  if (!/^https?:\/\//i.test(url)) {
    url = `https://${url}`;
  }
  return url.replace(/\/+$/, "");
}

// Plain http:// is only accepted on the machine itself or the local network
// (K-4 of the 2026-10-20 review): anywhere else the session token would cross
// the internet in clear text. A LAN without a domain or certificate (a box at
// the venue, http://192.168.1.20:3001) keeps working.
function isLocalAddress(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host === "::1") {
    return true;
  }
  const ip = host.split(".").map(Number);
  if (ip.length !== 4 || ip.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b] = ip;
  return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

function insecureRemote(url) {
  const parsed = new URL(url);
  return parsed.protocol === "http:" && !isLocalAddress(parsed.hostname);
}

function showError(message) {
  errorEl.textContent = message;
  errorEl.hidden = false;
}

function clearError() {
  errorEl.hidden = true;
  errorEl.textContent = "";
}

function showForm() {
  loadingEl.hidden = true;
  form.hidden = false;
  settingsBtn.hidden = true;
  closeSettings();
  input.focus();
}

// Cache-bust: the LPM server's nginx doesn't send Cache-Control on
// index.html (only Last-Modified/ETag), which leaves the browser free to
// serve a stale cached copy via heuristic caching without even a
// revalidation round-trip — self-hosters update their instance over time,
// and the desktop app should always load whatever's actually deployed
// rather than whatever happened to be cached from a previous launch.
function loadApp(url) {
  cancelParkTimer();
  iframeParked = false;
  // Never remember a one-time OAuth #token= fragment for tray resume.
  const [base, hash] = url.split("#");
  lastAppUrl = hash && hash.includes("token=") ? currentServerOrigin || base : url;
  const bust = (base.includes("?") ? "&" : "?") + "_t=" + Date.now();
  frameEl.src = base + bust + (hash ? "#" + hash : "");
}

function showApp(url) {
  currentServerOrigin = new URL(url).origin;
  shellEl.hidden = true;
  frameEl.hidden = false;
  settingsBtn.hidden = false;
  loadApp(url);
}

async function getStore() {
  return load(STORE_FILE, { autoSave: false });
}

// An address saved by an older app may be the one the member typed, not the
// one the server answers on (http:// redirected to https://): every message
// from the app was then dropped, silently (K-4). Checked once per launch, in
// the background — the app is already showing. A server that's down leaves
// things as they are.
async function followServerMove(savedUrl) {
  try {
    const serverUrl = await invoke("check_server", { url: savedUrl });
    if (!serverUrl || serverUrl === savedUrl || insecureRemote(serverUrl)) return;
    if (new URL(serverUrl).origin === new URL(savedUrl).origin) return;
    const store = await getStore();
    await store.set(STORE_KEY, serverUrl);
    await store.save();
    console.info(`[lpm] server moved: ${savedUrl} -> ${serverUrl}`);
    showApp(serverUrl);
  } catch (err) {
    console.warn("[lpm] could not re-check the server address:", err);
  }
}

async function init() {
  try {
    const store = await getStore();
    const savedUrl = await store.get(STORE_KEY);
    if (savedUrl) {
      showApp(savedUrl);
      followServerMove(savedUrl);
      return;
    }
  } catch (err) {
    // No store file yet on first-ever launch, or it failed to read — either
    // way, fall through to asking for a server URL.
    console.warn("Could not read saved server URL:", err);
  }
  showForm();
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  clearError();

  const url = normalizeUrl(input.value);
  if (!url) {
    showError("Enter your server URL.");
    return;
  }

  submitBtn.disabled = true;
  submitBtn.textContent = "Checking…";

  try {
    // Reachability check runs on the Rust side (see src-tauri/src/main.rs,
    // `check_server`), not via fetch() here — a plain HTTP client isn't
    // subject to the webview's CORS policy, so this works against a stock
    // LPM server with no CORS_ORIGINS changes needed. See desktopplan_windows.md
    // § "Networking detail: call from Rust, not the webview".
    //
    // It answers the address the server actually answers on, after any
    // redirect (http:// → https://, a new domain): that's the one stored, so
    // the iframe's origin and the one the bridge checks are the same (K-4).
    const serverUrl = await invoke("check_server", { url });
    if (!serverUrl) {
      showError("Can't reach that server. Check the URL and try again.");
      return;
    }
    if (insecureRemote(serverUrl)) {
      showError(
        "This server doesn't use HTTPS, so your session would travel unencrypted over the internet. " +
          "Use its https:// address — plain http:// only works on your local network."
      );
      return;
    }

    const store = await getStore();
    await store.set(STORE_KEY, serverUrl);
    await store.save();

    showApp(serverUrl);
  } catch (err) {
    console.error("[lpm] submit failed:", err);
    const detail = err && err.message ? err.message : String(err);
    showError(`Error: ${detail}`);
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = "Continue";
  }
});

// The embedded LPM app posts requests here — see frontend/src/lib/desktopBridge.ts
// for the sending side (`notifyDesktopLogin`/`notifyDesktopLogout`/
// `requestDiscordAuth`/`requestSteamAuth`).
window.addEventListener("message", (event) => {
  if (!currentServerOrigin || event.origin !== currentServerOrigin) return;
  if (event.source !== frameEl.contentWindow) return;

  const data = event.data;
  if (!data || typeof data !== "object") return;

  if (data.type === "lpm-auth-token" && typeof data.token === "string") {
    invoke("set_auth_token", { token: data.token, baseUrl: currentServerOrigin })
      .then(() => {
        hasAuthHandoff = true;
        if (windowHidden) schedulePark(BOOT_PARK_DELAY_MS);
      })
      .catch((err) => console.error("[lpm] set_auth_token failed:", err));
  } else if (data.type === "lpm-auth-logout") {
    hasAuthHandoff = false;
    cancelParkTimer();
    invoke("clear_auth_token").catch((err) => console.error("[lpm] clear_auth_token failed:", err));
  } else if (data.type === "lpm-start-discord-auth") {
    // Discord SSO: the embedded app can't complete this itself (refused
    // inside an iframe). Rust opens the system browser and waits on a local
    // loopback listener for the result — see src-tauri/src/main.rs's
    // start_oauth_auth doc comment for why (a native popup window was
    // tried first and never reliably rendered). Rust owns the rest of this
    // flow from here — see the "oauth-auth-complete" listener below.
    invoke("start_oauth_auth", {
      baseUrl: currentServerOrigin,
      provider: "discord",
      kind: data.kind,
      inviteCode: data.inviteCode ?? null,
    }).catch((err) => console.error("[lpm] start_oauth_auth (discord) failed:", err));
  } else if (data.type === "lpm-start-steam-auth") {
    // Steam link — same loopback pattern as Discord, link-only (no
    // login/registration via Steam, see md/2.features/Steam_Link.md), so always "link".
    invoke("start_oauth_auth", {
      baseUrl: currentServerOrigin,
      provider: "steam",
      kind: "link",
      inviteCode: null,
    }).catch((err) => console.error("[lpm] start_oauth_auth (steam) failed:", err));
  } else if (data.type === "lpm-open-external" && typeof data.url === "string") {
    // Kiosk/share links: meant for another screen anyway, and `<a
    // target="_blank">` inside the embedded iframe has nothing to open into
    // here — see open_external's doc comment in src-tauri/src/main.rs.
    invoke("open_external", { url: data.url }).catch((err) =>
      console.error("[lpm] open_external failed:", err)
    );
  }
});

// Fired by Rust once the browser's post-sign-in redirect hits the loopback
// listener (Discord or Steam — see start_oauth_auth in src-tauri/src/main.rs).
// `event.payload` is the exact path/fragment/query the backend decided on
// (e.g. `/auth/discord/complete#token=...`, `/profile?discord=linked`, or
// `/profile?steam=linked`) — navigating the main iframe there runs the app's
// own completion page (or just shows the linked-profile page) exactly as it
// would for a normal browser tab.
//
// Resolved as a URL and checked to stay on the server's origin, never pasted
// onto it: `origin + "@evil.example/login"` reads as a URL whose *host* is
// evil.example, which would put a fake LPM login page inside this trusted
// window. Rust already drops callbacks without this attempt's nonce; this is
// the second lock on the same door.
listen("oauth-auth-complete", (event) => {
  if (!currentServerOrigin) return;
  let url;
  try {
    url = new URL(event.payload, currentServerOrigin);
  } catch {
    return;
  }
  if (url.origin !== currentServerOrigin) {
    console.error("[lpm] oauth-auth-complete: refusing a target off the server's origin");
    return;
  }
  loadApp(url.href);
});

// Deep-linking (M2): `/api/activity` rows only carry entity_type/entity_id,
// no parent event id, and most entity types have no per-item page in the
// frontend at all yet (no /gear, no per-media-item page, no per-sponsor
// page) — so this only gets as specific as the nearest real section page.
// Kept here rather than in Rust so the route table can change without
// touching main.rs. See desktopplan_windows.md's M2 notes.
const ROUTE_FOR_ENTITY = {
  tournament: (id) => `/tournaments/${id}/bracket`,
  match: () => "/tournaments",
  media: () => "/media",
  schedule_block: () => "/planning",
  sponsor: () => "/tournaments",
  prize: () => "/prizes",
  live_stream: () => "/streams",
  gear_item: () => "/",
  announcement: () => "/",
  chat_message: () => "/craving-chat",
  achievement: () => "/profile#achievements",
  // A game of chess between two members (1.6.0): the game's own page.
  duel: (id) => (id ? `/duels/${id}` : "/minigames"),
};

// Fired by Rust (src-tauri/src/main.rs, show_activity_notification) when the
// user clicks a toast rather than dismissing it.
listen("lpm-notification-clicked", (event) => {
  if (!currentServerOrigin) return;
  const { entity_type, entity_id } = event.payload || {};
  const routeFor = ROUTE_FOR_ENTITY[entity_type] || (() => "/");
  loadApp(currentServerOrigin + routeFor(entity_id));
});

listen("lpm-window-hidden", () => {
  windowHidden = true;
  schedulePark(TRAY_PARK_DELAY_MS);
});

listen("lpm-window-shown", () => {
  windowHidden = false;
  cancelParkTimer();
  if (iframeParked && currentServerOrigin) {
    loadApp(lastAppUrl || currentServerOrigin);
  }
});

// ── Settings panel (M2) ───────────────────────────────────────────────────
//
// Shell-owned UI, not the embedded React app — same reasoning as the
// server-URL form: this is desktop-specific chrome (server switch, tray
// preferences), not something to build into frontend/ and keep in sync.
// Which categories exist lives in the checkboxes' `data-category` attributes
// in index.html, not duplicated here.

function closeSettings() {
  settingsPanel.hidden = true;
}

// __LPM_BUILD_SHA__ is injected by vite.config.js's `define` from the
// LPM_BUILD_SHA env var set by the GitHub Actions release workflow (short
// commit SHA) — see md/6.github_help/desktop_app_CI_github.md. Falls back to "dev" for
// local `tauri dev`/`tauri build` runs where that env var isn't set, so the
// footer never shows a literal unreplaced token.
const BUILD_SHA = typeof __LPM_BUILD_SHA__ !== "undefined" ? __LPM_BUILD_SHA__ : "dev";

let versionLabel = null;

async function getVersionLabel() {
  if (versionLabel) return versionLabel;
  try {
    const appVersion = await getVersion();
    versionLabel = `LAN Party Manager Desktop v${appVersion} (${BUILD_SHA})`;
  } catch (err) {
    console.error("[lpm] getVersion failed:", err);
    versionLabel = `LAN Party Manager Desktop (${BUILD_SHA})`;
  }
  return versionLabel;
}

async function openSettings() {
  settingsServerUrlEl.textContent = currentServerOrigin || "";
  settingsVersionEl.textContent = await getVersionLabel();

  const store = await getStore();
  settingsLaunchMinimized.checked = (await store.get("launchMinimized")) === true;

  const categories = (await store.get("notifyCategories")) || {};
  for (const checkbox of categoryCheckboxes) {
    checkbox.checked = categories[checkbox.dataset.category] !== false;
  }

  // Read by Rust's LoL capture loop (src-tauri/src/lol.rs) on every turn —
  // missing means on, like the notification categories.
  settingsLolCapture.checked = (await store.get("lolCapture")) !== false;
  settingsLolOutsideLan.checked = (await store.get("lolCaptureOutsideLan")) !== false;
  settingsLolOutsideLan.disabled = !settingsLolCapture.checked;

  // One pair for every tracked game (World of Warships first), read by Rust's
  // capture loops (src-tauri/src/tracking.rs) on every turn. Missing means on.
  settingsTrackGames.checked = (await store.get("trackGames")) !== false;
  settingsTrackGamesOutsideLan.checked = (await store.get("trackGamesOutsideLan")) !== false;
  settingsTrackGamesOutsideLan.disabled = !settingsTrackGames.checked;

  // Read by Rust's game time loop (src-tauri/src/gametime.rs) every turn.
  // Counting and "show what I'm playing" default on; outside a LAN defaults
  // off (decided 2026-10-27).
  settingsGametime.checked = (await store.get("gametime")) !== false;
  settingsGametimeVisible.checked = (await store.get("gametimeVisible")) !== false;
  settingsGametimeOutsideLan.checked = (await store.get("gametimeOutsideLan")) === true;
  settingsGametimeVisible.disabled = !settingsGametime.checked;
  settingsGametimeOutsideLan.disabled = !settingsGametime.checked;

  try {
    settingsAutostart.checked = await invoke("get_autostart_enabled");
  } catch (err) {
    console.error("[lpm] get_autostart_enabled failed:", err);
  }

  settingsPanel.hidden = false;
}

settingsBtn.addEventListener("click", openSettings);
settingsCloseBtn.addEventListener("click", closeSettings);

settingsSwitchServerBtn.addEventListener("click", () => {
  closeSettings();
  window.__lpmSwitchServer();
});

settingsOpenLogs.addEventListener("click", () => {
  invoke("open_log_dir").catch((err) => console.error("[lpm] open_log_dir failed:", err));
});

settingsLaunchMinimized.addEventListener("change", async () => {
  const store = await getStore();
  await store.set("launchMinimized", settingsLaunchMinimized.checked);
  await store.save();
});

settingsAutostart.addEventListener("change", async () => {
  const enabled = settingsAutostart.checked;
  try {
    await invoke("set_autostart_enabled", { enabled });
  } catch (err) {
    console.error("[lpm] set_autostart_enabled failed:", err);
    settingsAutostart.checked = !enabled;
  }
});

settingsLolCapture.addEventListener("change", async () => {
  // "Outside a LAN" only means something while sending is on at all.
  settingsLolOutsideLan.disabled = !settingsLolCapture.checked;
  const store = await getStore();
  await store.set("lolCapture", settingsLolCapture.checked);
  await store.save();
});

settingsLolOutsideLan.addEventListener("change", async () => {
  const store = await getStore();
  await store.set("lolCaptureOutsideLan", settingsLolOutsideLan.checked);
  await store.save();
});

settingsTrackGames.addEventListener("change", async () => {
  settingsTrackGamesOutsideLan.disabled = !settingsTrackGames.checked;
  const store = await getStore();
  await store.set("trackGames", settingsTrackGames.checked);
  await store.save();
});

settingsTrackGamesOutsideLan.addEventListener("change", async () => {
  const store = await getStore();
  await store.set("trackGamesOutsideLan", settingsTrackGamesOutsideLan.checked);
  await store.save();
});

settingsGametime.addEventListener("change", async () => {
  settingsGametimeVisible.disabled = !settingsGametime.checked;
  settingsGametimeOutsideLan.disabled = !settingsGametime.checked;
  const store = await getStore();
  await store.set("gametime", settingsGametime.checked);
  await store.save();
});

settingsGametimeVisible.addEventListener("change", async () => {
  const store = await getStore();
  await store.set("gametimeVisible", settingsGametimeVisible.checked);
  await store.save();
});

settingsGametimeOutsideLan.addEventListener("change", async () => {
  const store = await getStore();
  await store.set("gametimeOutsideLan", settingsGametimeOutsideLan.checked);
  await store.save();
});

for (const checkbox of categoryCheckboxes) {
  checkbox.addEventListener("change", async () => {
    const store = await getStore();
    const categories = (await store.get("notifyCategories")) || {};
    categories[checkbox.dataset.category] = checkbox.checked;
    await store.set("notifyCategories", categories);
    await store.save();
  });
}

// Fired by Rust's tray menu ("Settings…" / "Switch Server…" items) — the
// tray has no DOM of its own, so it asks the shell to do this instead.
listen("lpm-open-settings", () => openSettings());
listen("lpm-switch-server", () => {
  closeSettings();
  window.__lpmSwitchServer();
});

init();

// M3: once per launch (same cadence as AuthContext's own sliding-session
// refresh) — checks the manifest at the endpoint configured in
// tauri.conf.json's plugins.updater.endpoints (lanpartymanager.com's
// `latest.json`, written by scripts/desktop_website_release.py — the repo's
// GitHub releases are private, so apps up to 1.3.1 could never reach
// theirs). Deliberately just a `confirm()` for v1, not a styled
// dialog — this is the shell's own chrome, not something worth building out
// until there's an actual update to react to.
async function checkForUpdates() {
  try {
    const update = await check();
    if (!update) return;
    const install = window.confirm(
      `Lan Party Manager ${update.version} is available (you're on ${update.currentVersion}). Install and restart now?`
    );
    if (!install) return;
    await update.downloadAndInstall();
    await relaunch();
  } catch (err) {
    console.error("[lpm] update check failed:", err);
  }
}
checkForUpdates();

// Exposed for the settings panel's "Switch server" button and the tray
// menu's "Switch Server…" item: clears the saved URL and the embedded app
// so init() falls back to the form again.
window.__lpmSwitchServer = async () => {
  const store = await getStore();
  await store.delete(STORE_KEY);
  await store.save();
  await invoke("clear_auth_token").catch(() => {});
  frameEl.hidden = true;
  frameEl.src = "about:blank";
  currentServerOrigin = null;
  showForm();
};
