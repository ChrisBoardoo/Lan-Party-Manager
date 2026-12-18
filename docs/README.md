<div align="center">

<img src="../assets/images/favicon_LPM.png" alt="LAN Party Manager logo" width="200" height="200" />

# LAN Party Manager

**Self-hosted event management for LAN parties** — crew invites, tournaments, treasury,
media, and live streams, all running on hardware you own. From a Raspberry Pi to a NUC.

[![Version](https://img.shields.io/badge/version-1.9.0-FF3D00?style=flat-square)](#)
[![License](https://img.shields.io/badge/license-AGPL--3.0-4C566A?style=flat-square)](../LICENSE)
[![Platform](https://img.shields.io/badge/platform-amd64%20%7C%20arm64%20(Pi%204%2F5)-555?style=flat-square)](#)
[![Docker](https://img.shields.io/badge/Docker-multi--arch-2496ED?style=flat-square&logo=docker&logoColor=white)](https://hub.docker.com/r/crosswax/lanpartymanager-backend)
[![i18n](https://img.shields.io/badge/i18n-EN%20%7C%20FR-3B82F6?style=flat-square)](#localization)

[![FastAPI](https://img.shields.io/badge/FastAPI-009688?style=flat-square&logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com/)
[![Python](https://img.shields.io/badge/Python-3.11-3776AB?style=flat-square&logo=python&logoColor=white)](https://www.python.org/)
[![React](https://img.shields.io/badge/React-18-61DAFB?style=flat-square&logo=react&logoColor=black)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-06B6D4?style=flat-square&logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)
[![SQLite](https://img.shields.io/badge/SQLite-003B57?style=flat-square&logo=sqlite&logoColor=white)](https://www.sqlite.org/)

</div>

---

A single, private, self-hosted app for everything a LAN party needs: gate registration behind
per-event invite codes, RSVP with arrival/departure dates, run single-elimination and round-robin
tournaments, split shared costs pro-rata, curate Twitch streams, collect a shared photo/video
gallery, and keep a full activity and audit trail — all in **English and French**. No cloud account,
no telemetry, no subscription. Your crew's data stays on your box.

## Table of Contents

- [Features](#features)
- [Tech Stack](#tech-stack)
- [Quick Start](#quick-start)
- [Configuration](#configuration)
- [Development](#development)
- [API Reference](#api-reference)
- [Roles & Permissions](#roles--permissions)
- [Pro-Rata Cost Splitting](#pro-rata-cost-splitting)
- [Troubleshooting](#troubleshooting)
- [Desktop App (Windows)](#desktop-app-windows)
- [Project Structure](#project-structure)
- [Localization](#localization)
- [License](#license)

---

## Features

| | |
|---|---|
| **Flexible Sign-In** | Log in with **either your nickname or your email**; optional **Discord SSO** for one-click sign-in and registration; self-service **forgot/reset password** by email (SMTP). Players link/unlink Discord from their profile; admins configure it in Settings. |
| **Crew Management** | Registration gated by a per-event invite code (6-char, seats tied to event capacity); user profiles, t-shirt sizes, WebP avatar uploads, public player profile pages. |
| **LAN Party Calendar** | Schedule events with dates, location, description, and optional capacity cap; RSVP with arrival/departure dates bounded to the event window and a live attendee count; QR-shareable invite code per event; **add-to-calendar** (Google Calendar link or `.ics` download) per event. |
| **Craving Chat** | One continuous chat for the whole crew, all year round: every active member writes in it, the thread keeps its whole history (older messages load as you scroll up) and marks where each LAN starts. Replies, a 10-minute self-edit window, one emoji reaction per person, @mention autocomplete over the whole crew, link previews, an admin-pinned message, a live "typing…" indicator, and message search. Photos and GIFs (a photo is re-encoded without its metadata, so where it was taken never leaves; a GIF is kept as sent, 12 MB at most) and quick polls (2 to 6 choices, one vote each, counts only). An unread count on the Chat icon, a "New messages" line, "seen by N" under your latest message, and, if you ask for it, a notification for every message (one every 10 minutes at most). On a phone: long press for a message's menu, swipe right to reply. Typed shortcuts like `<3`, `:)`, `xD`, and `:rofl:` render as emoji. On by default; admins can turn it off. Until 1.6.0 each LAN had its own room, open around it to its attendees: those rooms now read as one thread. |
| **Planning (Calendar View)** | A calendar of the LAN's days, 10:00 to 04:00 on half-hour slots: select a slot to **lock** it or **propose it to a vote**, and the crew answers "I'm in" / "can't make it" — within each player's RSVP window. Drag and resize slots; pending proposals are listed under the calendar. Two independent toggles (members can propose / vote); both off = only admins plan. Opt-in. |
| **Gear / BYO** | Per-event "who's bringing what": members **pledge** kit they're hauling in, admins post **requests** ("need a 4th monitor") a member can **claim**, and a personal gear locker carries a member's usual kit into the next event in one tap. Opt-in. |
| **Packing Checklist** | A **private**, per-member packing checklist for each event — 9 pre-filled items (computer, screen, cables, headset, …) plus up to 10 custom fields, with one-tap carryover of "your usual list" from the last event. Nobody but the owner can ever see it, not even an admin. Opt-in. |
| **Mini-Games** | Embedded arcade games with a **persistent per-player leaderboard**, to keep the crew coming back between two LANs. Ships with *Neon Survivor* (a roguelite); the schema is multi-game, so more can be added without a migration. Solo runs only are ranked — a 2-player co-op run lasts mechanically longer. Scores are checked server-side against a run token and real elapsed time. Opt-in. |
| **Duels (chess)** | Members challenge each other at **chess, a move at a time**, from the Mini-Games page: half an hour when both are there, days when they aren't. **One game at a time** per member, and up to 3 challenges waiting. No clock: each move has 1, 3 or 7 days (chosen with the challenge); past it the one waiting may claim the win, and after 14 days without a move the game closes by itself, won by whoever lost fewer pieces. The server referees every move of a duel, and any member can watch a game. A leaderboard ranks the crew (1 point a win, ½ a draw), the Hub shows whose move it is, and each player's page their record. A win is worth 35 XP, up to 175 XP (five wins) a month (a game of fewer than 5 moves each pays only if it ends in checkmate), and a move counts as the day's action for the daily booster. Members can also play **the computer**: a ladder of bots from 400 to 1600, played in the browser (no engine on the server). Win and you climb, lose and you step down; only the player's own Elo moves (no record, no XP, no booster, nothing in the feed), shown in the leaderboard's second tab and on each player's page. The game is kept on the device, so a reload resumes it; starting another counts an open one as lost. Opt-in, and needs Mini-Games on. |
| **Games Library & Finder** | Each member keeps a game library (favorites, player counts, a wishlist), optionally imported from a linked Steam account. The finder ranks crewmates by the games they share with you and lists what a whole group owns (and, from three players, what only one of them lacks, with who), for a session that starts without a "who has it?" round; the LAN's players are ticked in one tap. "Pick randomly", at the top of the tab, then draws one of those games after a short reel, seen only by whoever draws. Opt-in. |
| **Riot ID & LoL Stats** | Members set their Riot ID; the desktop app captures the League of Legends games played during a LAN and the Games page shows per-event and all-time stats. Submissions are rate-limited and bounded, a game counts for a member only if their own app sent it, and an admin can remove one that shouldn't count. Opt-in. |
| **Game time** | The desktop app recognises the games running on a member's PC (Steam and Epic libraries, plus a list of known games served by the instance) and counts the time spent in each during a LAN. Games › Game time shows the totals by game and by member, who's playing right now, and the LAN's days × hours. Only the game's name leaves the PC; each member can switch counting off, hide what they play, or count outside LANs too. No XP. Opt-in. |
| **Game tracking** | Matches of other games, sent by the desktop app and shown in Games › Game tracking: each member's board, records and the matches themselves, per LAN or overall. **World of Warships** is the first game: the app sends the battle file as the battle starts, so the board counts battles and the ships each member sailed most (no result or damage yet — the file is written before the battle). Members add their in-game nickname on their profile; players met in matchmaking are never stored, a training room keeps the whole crew. Ship names come from the Wargaming API with an admin's own key (write-only, names kept in memory only). One switch per game, off by default. |
| **XP & Levels** | Crew XP and levels derived on read from tournaments, attendance, chat and media — nothing stored, nothing to migrate — with a Hub leaderboard and a per-profile breakdown. A tournament pays XP only when both sides have linked accounts. Opt-in. Under a separate flag, off by default, spendable XP buys an avatar frame (holo 200, gold 250, rainbow 300 — the Souvenir cards' foils) whose colours slowly turn round the avatar, and with it a colour for the member's name, from a palette checked for contrast: bought once, kept for good, the level never moves; shown on profiles, in the chat, the leaderboards, the Hub and the kiosk. |
| **Collectible Cards & Boosters** | Spend XP on boosters that reveal crew cards (the Epic always last); every member's collection is a showcase the whole crew can browse. Buying and opening are atomic — a double click never spends twice. Opt-in, needs XP. Members can also trade their duplicates — offers, a crew market, suggestions — under a separate flag, off by default. A trade that brings one of the two a card they didn't have pays both 50 XP, five trades a month; a round trip brings nobody anything and pays nothing. Under another flag, off by default, a member recycles a common duplicate for 25 spendable XP (ten paid a month, then recycling only tidies; one copy of each card always stays, Epics never recycle, the level never moves). The first thing a member does with the crew each day (any interaction: a chat message, a reaction, a photo sent, an invitation answered, a planning proposal or vote, an accepted trade, a chess challenge or move, an "I own one" on the merch; opening the app doesn't count) earns a 2-card booster, drawn where that member misses the most: a locked Souvenir deck or the latest LAN's Players, weighted by the cards they miss (commons first, then Epics; only Players while no deck is locked). The Epic chance stays 3 %. Nothing more once both are complete, Epics included. |
| **Monthly Contract** | A set of objectives for the month, worth XP once the required number is met, with each member's progress computed from what they already do. Opt-in, needs XP. |
| **Trophies & Votes** | Crew-defined trophies awarded per event — by attendee vote (open, close, nudge the stragglers, reveal) or by an admin. Drafts stay admin-only until revealed. A member's trophies make their showcase, LAN by LAN, right after their XP, with a trophy count under their name (and a word of encouragement on one's own empty showcase). A revealed trophy stays won: removing it, or the LAN it was won at, means undoing its reveal first. Opt-in. |
| **Groceries** | A per-event food & drink list: attendees add items, assign a buyer, tick them off as bought, or import a whole list at once. Opt-in. |
| **Guest WiFi (QR)** | Admins enter the venue's SSID, security and password once; the event page and the kiosk show a scannable WiFi QR code. An empty SSID hides it. |
| **Game servers** | Admins list the crew's servers in *Settings → Game servers*: the game (picked from the shared catalog, or typed — a new title joins it), the address and port, optionally a name, the server's password and the one LAN it's for. Each upcoming LAN's page shows the permanent servers and its own, with a copy button and, for games Steam can join, a **Join** button (`steam://connect`, hidden on phones). Signed-in members see the password; the kiosk shows the servers without it. LPM never contacts the servers itself. Up to 50 servers; every change is in the audit log (never the password). Opt-in. |
| **Merch** | A showcase of the crew's merch, reached from the footer (and the phone menu), never the navbar. Admins add the items in *Settings → Merch*: name, text, an indicative "from" price, the link to the product on the crew's own shop (https only) and up to 4 photos, re-encoded without metadata — the first is the front, the second the back, and members tap to turn the item over. **Order on …** opens the shop in a new tab: LPM sells nothing, takes no payment and never sees an order. Members can say **I have one**; the item then shows who has it. Up to 50 items; every admin change is in the audit log. Admins can fill the catalogue before switching it on. Opt-in. |
| **Attendance Lock** | From an event's first day, members can no longer change their RSVP (409 with a clear message); a treasurer or admin sets attendance for them, audited and notified — so the pro-rata split rests on real nights. |
| **Treasury** | Expense tracking by category, automatic **pro-rata cost splitting** based on attendance nights, P2P settlement with recorded transfers (partial, catch-up) and a frozen plan, and one-click CSV export. |
| **Prizes** | Showcase per-event prizes (photo + description) for tournament winners. Enabling Prizes hides Treasury — crews giving out prizes don't usually split expenses. Opt-in. |
| **Sponsors** | Sponsor banners (image or video) with a click-through link, shown on the event, tournaments, and player profile pages. Opt-in. |
| **Arena / Tournaments** | Team or solo/individual events; **single-elimination brackets and round-robin** (W/L/D/Pts standings); per-team seeding; **random team draw** (fixed size, redraw at will, leftovers placed by hand); live score tracking; **self-service phone score reporting** (players report, organizer confirms); full-screen bracket view for projecting. |
| **Live Streams** | Twitch channel **and clip** embeds; live status + viewer count via the Twitch Helix API; optional chat iframe. |
| **Media Gallery** | Shared photo/video vault; event-tagged uploads; **emoji reactions**; admin bulk delete; ffmpeg-generated video thumbnails; inline lightbox. |
| **My Setup** | A member's gaming PC showcase on their profile — components, custom fields, up to 5 photos, emoji reactions from crewmates — with an optional public share link they mint and revoke themselves. Opt-in. |
| **Post-Event Recap** | Auto-generated highlight page for a finished event — champion, MVP, nights stayed, best photos, spend, and badges — derived on read from every other feature, nothing duplicated. Optional public share link (never includes money). Opt-in. |
| **Kiosk / Big Screen** | An ambient, read-only projector display for the LAN room, authorized by a revocable token (no personal login on the shared screen). Rotates through activity, standings, streams, and the planning schedule, plus the **#LoveWall**: the latest photos/videos with an animated reveal, the crowd favourite pinned, live reaction emojis, and a full-screen "drop" when someone posts during the LAN (admin-switchable). Opt-in. |
| **Activity & Hall of Fame** | Dashboard feed of the 20 most recent events, plus a player win-rate leaderboard derived from completed tournaments. |
| **Announcements & Presence** | Admin **PA banner** (info/alert, auto-expiry, optional Discord fan-out) shown across the app; the HUB roster shows **who's online right now** via a lightweight browser heartbeat. |
| **Audit Log** | Admin-only trail of sensitive actions — event create/delete, tournament delete, invite codes, every expense and settlement write, role changes, member deactivation/deletion, password resets, announcements, LoL game removal — with actor and timestamp. |
| **Admin Settings** | Twitch + Discord SSO credentials, SMTP (password-reset email), currency, per-feature opt-in/opt-out toggles, and a one-click DB + uploads backup as `tar.gz`. |
| **Role-Based Access** | Admin, Treasurer, and User roles enforced per route — not just hidden in the UI. |

### Which LAN size is this for?

LPM is built for a crew of 10 to 50 people who meet a few times a year, and that is where it is
at home. What the numbers say:

- A Raspberry Pi 4 on an SD card runs the whole stack for that size with room to spare: writes
  are a few per minute at the peak of a LAN, and SQLite in WAL mode absorbs hundreds per second.
- XP, cards, the recap and the hall of fame are derived on read from what the crew already does,
  so they add no rows. A 20-member crew is still a few megabytes of database after years.
- At 250 people with sponsors, the first things to give way are not the database: the single
  uvicorn worker on a Pi, the chat relaying every message to 250 WebSocket connections, ffmpeg
  thumbnails on the Pi and the SD card's `fsync`. The answer is a Pi 5 on NVMe or a small x86
  box and more workers, not another database engine.
- `DATABASE_URL` is an environment variable and SQLAlchemy + Alembic speak PostgreSQL, for the day
  several backend containers, a hundred concurrent writers or a multi-GB database show up. None
  of those is in sight at crew scale.

---

## Tech Stack

| Layer     | Technology                                                              |
|-----------|-------------------------------------------------------------------------|
| Backend   | Python 3.11, FastAPI, SQLAlchemy 2, SQLite (WAL mode), Alembic migrations |
| Auth      | JWT (HS256), Bcrypt passwords, optional Discord OAuth2 SSO              |
| Frontend  | React 18, TypeScript, Tailwind CSS, Vite                                |
| Runtime   | Docker Compose, Nginx (frontend + static files), Uvicorn (API)         |
| Media     | Pillow (image processing), ffmpeg (video thumbnails)                    |
| External  | Twitch Helix API + Discord OAuth2 via httpx (optional, admin-configured) |

Multi-arch images are published for `linux/amd64` and `linux/arm64`, so the same stack runs on a
Raspberry Pi 4/5 or an x86 server without modification.

---

## Quick Start

### Prerequisites

- [Docker](https://docs.docker.com/get-docker/) and Docker Compose v2
- Port `3001` free on your host (plus `8000` on loopback only if you build from source)

### Option A — Pull from Docker Hub (fastest, no build step)

```bash
# 1. Create a working directory
mkdir lanpartymanager && cd lanpartymanager
mkdir -p data uploads

# 2. Create docker-compose.yml
cat > docker-compose.yml << 'EOF'
services:
  backend:
    image: crosswax/lanpartymanager-backend:latest
    # No ports: — the frontend's Nginx reaches it over the Docker network.
    volumes:
      - ./data:/app/data
      - ./uploads:/app/uploads
    environment:
      # Optional — left out or empty, the backend generates a random key on first
      # start and keeps it in ./data/secret_key. Known example values and keys under
      # 16 characters are refused at startup.
      SECRET_KEY: ""
      DATABASE_URL: sqlite:///./data/lanparty.db
      UPLOAD_DIR: /app/uploads
    restart: unless-stopped

  frontend:
    image: crosswax/lanpartymanager-frontend:latest
    ports:
      - "3001:80"
    volumes:
      - ./uploads:/app/uploads
    depends_on:
      - backend
    restart: unless-stopped
EOF

# 3. Run
docker compose up -d
```

> Images on Docker Hub: [`crosswax/lanpartymanager-backend`](https://hub.docker.com/r/crosswax/lanpartymanager-backend) · [`crosswax/lanpartymanager-frontend`](https://hub.docker.com/r/crosswax/lanpartymanager-frontend)

### Portainer and other stack UIs

Portainer turns `${VAR:-default}` into an empty string rather than the default: write literal
values in the stack. Two more habits that pay off on a self-hosted box:

- Pin both `image:` lines to a version (`crosswax/lanpartymanager-backend:1.5.3`, not `:latest`).
  An update is then a deliberate edit, and rolling back is putting the previous number back.
  Every release is pushed under both tags.
- If the backend container can't resolve names (Discord and Steam linking both fail, mail doesn't
  leave), add `dns: [1.1.1.1, 9.9.9.9]` to the backend service.

### Option B — Build from source

```bash
git clone https://github.com/ChrisBoardoo/Lan-Party-Manager.git
cd Lan-Party-Manager
# Optional: without a .env, the backend generates its own key in ./data/secret_key
echo "SECRET_KEY=$(python -c 'import secrets; print(secrets.token_hex(32))')" > .env
docker compose up --build
```

First build takes ~3–5 minutes (installs Python deps + ffmpeg, compiles the React app).

### Access

| Service  | URL                          |
|----------|------------------------------|
| Frontend | http://localhost:3001        |
| API      | http://localhost:3001/api    |
| API docs | http://localhost:8000/docs — build from source only, loopback only |

> The backend is never published on the network: every request goes through the frontend's Nginx,
> which caps request sizes and forwards the client IP the login rate limits rely on. Publishing port
> `8000` on all interfaces would bypass both (and Docker-published ports skip the host firewall).

> **Important:** `SECRET_KEY` signs every session token. Leave it empty and the backend generates
> a random one (kept in `./data/secret_key`), or set your own random 32+ character value. Known
> example values and keys under 16 characters are refused at startup.

### Fronting with your own reverse proxy (Nginx, Caddy, Traefik…)

If you're putting your own reverse proxy in front of the `frontend` container (e.g. to serve
your own domain over HTTPS), make sure it forwards the original request scheme:

```nginx
proxy_set_header X-Forwarded-Proto $scheme;
```

The backend trusts this header (`--proxy-headers`) to build correct `https://` URLs — without
it, any endpoint FastAPI redirects (e.g. a missing trailing slash) comes back as `http://`,
which browsers and HTTP clients then refuse to carry the login token to, breaking that request.

**Tell the frontend where your proxy connects from.** Login, registration and password resets are
rate-limited per client IP. Behind a proxy, every request reaches the `frontend` container from the
proxy's address, so its Nginx only believes the proxy's `X-Forwarded-For` — never a client's, which
anyone could forge to dodge the limits. Set the proxy's address on the `frontend` service:

```yaml
  frontend:
    environment:
      LPM_TRUSTED_PROXIES: "172.16.0.0/12"   # addresses/CIDRs, space- or comma-separated
```

The default, `172.16.0.0/12`, covers a proxy running as a Docker container on the same host (the
usual Nginx Proxy Manager setup). Use your proxy's LAN address if it runs on another machine, or
`none` if nothing sits in front. **Check the backend's logs after deploying**: requests must show
your visitors' own IPs. If every request shows the same private address, that's your proxy's —
add it here, or the whole crew shares a single login rate limit.

### Health checks & automated backups

Both images ship with a `healthcheck:` (see `docker-compose.yml`) so `docker compose ps` and
container orchestrators can tell a hung instance from a working one — the backend's checks
`GET /health`, which actually queries the database rather than just confirming the process is
alive. The backend also snapshots the database + uploads to `./data/backups/` once a day
(03:00 local time), keeping the last 7 by default — on top of, not instead of, the on-demand
"Export data" button in Settings. Tune or disable with `BACKUP_ENABLED` / `BACKUP_KEEP_COUNT`
env vars.

### Cloud copy (optional, off by default)

Those nightly archives sit on the same disk as the database. **Settings → Data backup → Cloud
copy** sends an encrypted copy to a storage of your own every night at 03:30 (Google Drive,
Dropbox, OneDrive, Nextcloud/WebDAV, S3, B2, SFTP… anything [rclone](https://rclone.org) talks to;
rclone ships in the backend image). Nothing leaves the server until an admin switches it on.

1. On your PC, install rclone, then connect your storage — for Google Drive:
   `rclone config create lpm drive scope=drive.file` (a browser window opens; `drive.file` limits
   the token to the files rclone creates). A Drive remote with any other scope, or none, is
   refused.
2. `rclone config show lpm`, and paste all of it in Settings. Option keys that run a program
   (`ssh`, `*_command`) and wrapper types (`crypt`, `alias`, `local`…) are refused. So are options
   that would use the server's own identity (`env_auth`, `use_msi`, `msi_*`, `use_az`,
   `key_use_agent`… unless set to `false`) or name a file on it (`*_file`, `*_path`, `*_socket`,
   `*_ccache`, unless empty): paste the inline form instead, such as `key_pem` or
   `service_account_credentials`.
3. Choose an **encryption password** (12+ characters) and **keep it outside LPM** — in a password
   manager. Without it nobody can read the copies, not even you. Test the connection, send a
   first copy, switch the nightly copy on.

What goes up: the database (a consistent snapshot, gzipped) as `db/lanparty_<UTC stamp>.db.gz`,
kept 30 days by default, and `uploads/` **by addition only** — new files are sent, nothing is ever
deleted remotely. File and folder names are encrypted too. rclone runs one file at a time with a
32 MiB Go memory limit (≈30 MB of private memory measured on amd64 Linux). A failed night shows in
the card and notifies the admins once per failure streak. The token and the password are never
sent back to the browser.

**Restoring on a new server** (with rclone on any machine):

```bash
rclone config create lpm drive scope=drive.file              # the same account as before
rclone config create lpmcrypt crypt remote=lpm:LPM "password=YOUR PASSWORD"   # folder from Settings
rclone lsl lpmcrypt:db                                        # the copies; take the newest
rclone copy lpmcrypt:db/lanparty_YYYYMMDD_HHMMSS.db.gz .
rclone copy lpmcrypt:uploads ./uploads
gunzip lanparty_YYYYMMDD_HHMMSS.db.gz && mv lanparty_YYYYMMDD_HHMMSS.db lanparty.db
tar -czf lpm_restore.tar.gz lanparty.db uploads
```

Then, on the new instance: Settings → Data backup → Restore → `lpm_restore.tar.gz`. (`password=`
on the command line lands in your shell history: `rclone config` asks for it interactively
instead.) `data/secret_key` isn't in any backup: a new server means everyone logs in once more.

The rclone remote and the encryption password aren't in any backup either: exports, nightly
archives and the cloud copies themselves leave them out and come back with the cloud copy
switched off. After a restore, paste the remote and the password again in Settings, then switch
the nightly copy back on.

### Notifications on phones (Web Push, optional, off by default)

LPM can notify members' phones and computers while the app is closed: the notifications addressed
to them (a chat @mention, a card trade, their stay adjusted, the treasury, trophy votes, the
J-10/J-7/J-1 countdown), plus the crew's announcements on the devices that ask for them. An admin
switches it on (`push_enabled`, Settings); each member then turns it on per device, in their
Profile. No account anywhere, no app store: each instance signs its own pushes, and their content
is encrypted end to end (RFC 8291), so Google, Apple, Mozilla or Microsoft carry them without
reading them.

- **HTTPS only.** Browsers allow notifications on an `https://` site (or `localhost`), never on
  `http://<lan-ip>`: an instance reached that way keeps working as before, without notifications.
- **iPhone and iPad: iOS/iPadOS 16.4 or later, and the app added to the Home Screen first**
  (Safari → Share → "Add to Home Screen"), then turned on from that icon. A Safari tab can't
  receive them. Android, and desktop Chrome, Edge, Firefox and Safari (macOS 13+), work from the
  browser.
- **The key pair** that signs the pushes (VAPID) is generated at the first start into
  `./data/vapid_private_key.pem` (readable by the backend's user only; only the public key ever
  leaves the server). Like `data/secret_key`, it's in no backup — neither the export, nor the
  nightly archives, nor the cloud copy: **back up the whole `data/` folder**. A new key pair (the
  file lost or deleted, a new server) silences every device until its owner turns notifications
  on again in their Profile.
- **The backend calls out** to the push services over HTTPS: `fcm.googleapis.com` (Chrome, Edge
  on Android, Opera, Samsung Internet), `updates.push.services.mozilla.com` (Firefox),
  `*.push.apple.com` (Safari), `*.notify.windows.com` (Edge on Windows). A device whose browser
  hands any other address is refused: the server never sends a request anywhere else (and never
  follows a redirect). Allow these hosts if your network filters outgoing traffic.
- **Contact address.** Each push carries a contact for the push services: the `https://` address
  of **App base URL** (Settings) when set, else the e-mail sender address (`smtp_from_address`),
  else `https://lanpartymanager.com`. Set App base URL so they can reach you rather than the
  project.
- **Bounded by design:** one sending thread, a queue of 500 pushes (beyond, a push is dropped and
  logged), 10 s timeouts, 10 devices per member (a new one replaces the oldest). A device whose
  push service answers 404/410 is forgotten; deactivating or deleting an account removes its
  devices. Switching `push_enabled` off stops everything at once and keeps the devices, which
  receive again when it's back on.

### First admin account

Open http://localhost:3001/register — the **first** account registered automatically becomes
**admin**. Every subsequent registration requires an invite code generated from an event.

### Discord SSO (optional)

To let players sign in with Discord:

1. Create an application at [discord.com/developers](https://discord.com/developers/applications) → **OAuth2**. Copy the **Client ID** and **Client Secret** (the app requests the `identify` + `email` scopes automatically).
2. In LPM, go to **Settings** (admin): set `app_base_url` (in the Email section), then under **Discord sign-in (SSO)** paste the Client ID + Secret and enable it. The panel shows the exact redirect URI.
3. In Discord → **OAuth2 → Redirects**, add that exact URI — `{app_base_url}/api/auth/discord/callback` — and **Save Changes**.

A "Continue with Discord" button then appears on the Login and Register pages. New Discord users
still need a valid event invite code (except the first/admin user); existing accounts are auto-linked
when Discord's verified email matches. Credentials live in the database (`app_settings`), never in `.env`.

---

## Configuration

### Docker Compose reference

```yaml
services:
  backend:
    build: ./backend
    ports:
      - "127.0.0.1:8000:8000"   # loopback only — never publish the backend on the network
    volumes:
      - ./data:/app/data        # SQLite database (persisted)
      - ./uploads:/app/uploads  # Avatars, media, thumbnails (persisted)
    environment:
      SECRET_KEY: ${SECRET_KEY:-}
      DATABASE_URL: sqlite:///./data/lanparty.db
      UPLOAD_DIR: /app/uploads

  frontend:
    build: ./frontend
    ports:
      - "3001:80"
    volumes:
      - ./uploads:/app/uploads  # Nginx serves uploads directly (no Python hop)
    depends_on:
      - backend
```

### Environment variables

| Variable       | Default                        | Description                                  |
|----------------|--------------------------------|----------------------------------------------|
| `SECRET_KEY`   | *(generated)*                  | JWT signing secret — empty = random key generated on first start, kept in `./data/secret_key` |
| `DATABASE_URL` | `sqlite:///./data/lanparty.db` | SQLAlchemy connection string                 |
| `UPLOAD_DIR`   | `/app/uploads`                 | Directory for avatars, media, and thumbnails |
| `LPM_TRUSTED_PROXIES` (frontend) | `172.16.0.0/12` | Where your reverse proxy connects from — see [Fronting with your own reverse proxy](#fronting-with-your-own-reverse-proxy-nginx-caddy-traefik) |
| `VAPID_PRIVATE_KEY_FILE` | `data/vapid_private_key.pem` | Web Push's key pair, generated there on first start — see [Notifications on phones](#notifications-on-phones-web-push-optional-off-by-default) |

> Twitch and Discord credentials are **not** environment variables — they're stored in the database
> via the admin **Settings** page, so they survive rebuilds and never land in `.env`.

### Persisted data

These host directories are mounted as Docker volumes and survive container restarts/rebuilds:

```
./data/      → SQLite database (lanparty.db), the session signing key (secret_key) and
               Web Push's key pair (vapid_private_key.pem) — back up the whole folder
./uploads/   → Avatars, media files, and video thumbnails
  ├── media/       uploaded images and videos
  └── thumbnails/  auto-generated video thumbnails (ffmpeg)
```

Create them before first run if you want explicit ownership:

```bash
mkdir -p data uploads
```

### Manual build (without Compose)

<details>
<summary>Backend / frontend <code>docker build</code> commands</summary>

```bash
# Backend
cd backend
docker build -t lanparty-backend .
docker run -p 127.0.0.1:8000:8000 \
  -v $(pwd)/../data:/app/data \
  -v $(pwd)/../uploads:/app/uploads \
  lanparty-backend

# Frontend
cd frontend
docker build -t lanparty-frontend .
docker run -p 3001:80 \
  -v $(pwd)/../uploads:/app/uploads \
  lanparty-frontend
```

> The uploads volume mount is required so Nginx can serve avatars, media, and thumbnails directly.

</details>

---

## Development

Run the stack without Docker for a fast edit/reload loop.

### Backend

```bash
cd backend
python -m venv .venv
# Windows
.venv\Scripts\activate
# macOS/Linux
source .venv/bin/activate

pip install -r requirements.txt
uvicorn main:app --reload --port 8000
```

> Without Docker, `ffmpeg` must be installed for video thumbnail generation (`apt install ffmpeg` / `brew install ffmpeg`).

### Frontend

```bash
cd frontend
npm install
npm run dev   # Vite dev server on http://localhost:5173
```

> The Vite dev server proxies `/api` to `http://localhost:8000` — no CORS config needed locally.

### Tests & checks

```bash
cd backend && pytest -n auto               # backend test suite (~20 s with xdist)
cd backend && ruff check .                 # backend lint
cd frontend && npm run test && npm run lint && npm run build
python scripts/check_i18n_parity.py        # EN/FR translation parity
python scripts/check_version_sync.py       # version consistency (16 locations, desktop included)
```

---

## API Reference

All routes are prefixed `/api`. Interactive docs live at `/docs` (Swagger) and `/redoc`.
List endpoints support `?limit=` and `?offset=` pagination.

### Auth

| Method | Path                          | Auth     | Description                                                             |
|--------|-------------------------------|----------|------------------------------------------------------------------------|
| POST   | `/api/auth/register`          | Public   | Register (invite code + arrival/departure dates required after first user; auto-RSVPs into that event) |
| POST   | `/api/auth/login`             | Public   | Login with `identifier` (**nickname or email**) + password, returns JWT |
| GET    | `/api/auth/me`                | Required | Current user info                                                      |
| GET    | `/api/auth/invite-required`   | Public   | Returns `{ required: bool }`                                           |
| POST   | `/api/auth/forgot-password`   | Public   | Email a password-reset link if the address matches an account (SMTP)  |
| POST   | `/api/auth/reset-password`    | Public   | Set a new password from a valid reset token                           |
| GET    | `/api/auth/discord/config`    | Public   | Returns `{ enabled: bool }` — is Discord SSO configured?              |
| GET    | `/api/auth/discord/authorize` | Public   | Begin Discord login/registration (`?code=` optional invite)           |
| POST   | `/api/auth/discord/link-ticket` | Required | Confirm the account password; returns a 5-minute ticket for `/discord/link` |
| POST   | `/api/auth/desktop/exchange` | Public   | Desktop app 1.6.0+: trade the one-time sign-in code its loopback listener received (with the attempt's nonce) for the session token — good once, for 60 s |
| GET    | `/api/auth/discord/link`      | Required | Begin linking Discord to the current account (`code` = the ticket)    |
| DELETE | `/api/auth/discord/link`      | Required | Unlink Discord (refused if the account has no password)               |
| GET    | `/api/auth/discord/callback`  | Public   | OAuth2 redirect target — completes login/link, hands back the JWT     |

### Users

| Method | Path                     | Auth          | Description                    |
|--------|--------------------------|---------------|--------------------------------|
| GET    | `/api/users/`            | Any           | List all users                 |
| GET    | `/api/users/{id}`        | Any           | Get user                       |
| PUT    | `/api/users/{id}`        | Self or Admin | Update profile                 |
| POST   | `/api/users/{id}/avatar` | Self or Admin | Upload avatar (saved as WebP)  |
| PUT    | `/api/users/{id}/role`   | Admin only    | Change user role               |

### Expenses

| Method | Path                    | Auth              | Description                                                        |
|--------|-------------------------|-------------------|-------------------------------------------------------------------|
| GET    | `/api/expenses/`        | Any               | List expenses                                                     |
| GET    | `/api/expenses/prorata` | Any               | Pro-rata breakdown (`?event_id=` optional, defaults to soonest upcoming event) |
| POST   | `/api/expenses/`        | Treasurer / Admin | Create expense                                                   |
| PUT    | `/api/expenses/{id}`    | Treasurer / Admin | Update expense                                                   |
| DELETE | `/api/expenses/{id}`    | Treasurer / Admin | Delete expense                                                   |
| POST   | `/api/expenses/settlements/mark` | Debtor (Treasurer for an inactive member) | "Payment sent": records a transfer of the line's amount, dated today |
| POST   | `/api/expenses/transfers` | Treasurer / Admin | Record 1–20 transfers between members: any amount (partial), real date (catch-up), optional note; a member outside the split needs `confirm_outside_split` |
| DELETE | `/api/expenses/transfers/{id}` | Treasurer / Admin, or the member for their own "payment sent" | Delete a transfer |
| POST   | `/api/expenses/transfers/recalculate` | Treasurer / Admin | Recompute the settlement plan from what everyone still owes |

### Prizes

*Opt-in — 404 for non-admins while the `prizes` flag is off; enabling it hides Treasury.*

| Method | Path                        | Auth       | Description                        |
|--------|-----------------------------|------------|-------------------------------------|
| GET    | `/api/prizes/`              | Any        | List prizes (`?event_id=` filter)   |
| POST   | `/api/prizes/`              | Admin only | Create a prize                      |
| POST   | `/api/prizes/{id}/photo`    | Admin only | Upload/replace the prize photo      |
| PUT    | `/api/prizes/{id}`          | Admin only | Update title/description            |
| DELETE | `/api/prizes/{id}`          | Admin only | Delete a prize                      |

### Sponsors

*Opt-in — 404 for non-admins while the `sponsors` flag is off.*

| Method | Path                          | Auth       | Description                                    |
|--------|-------------------------------|------------|-------------------------------------------------|
| GET    | `/api/sponsors/`              | Any        | List sponsors (`?event_id=` filter)             |
| GET    | `/api/sponsors/active`        | Any        | Sponsors for the current/soonest event          |
| POST   | `/api/sponsors/`              | Admin only | Create a sponsor                                |
| POST   | `/api/sponsors/{id}/banner`   | Admin only | Upload a banner (image or `.webm` video)        |
| PUT    | `/api/sponsors/{id}`          | Admin only | Update name/link/sort order                     |
| DELETE | `/api/sponsors/{id}`          | Admin only | Delete a sponsor                                |

### Merch

*Opt-in — 404 for non-admins while the `merch` flag is off. LPM takes no order and no payment: each item links out to the crew's own shop (https only). Up to 50 items and 4 photos each; every admin write is in the audit log.*

| Method | Path                                  | Auth       | Description                                                  |
|--------|---------------------------------------|------------|--------------------------------------------------------------|
| GET    | `/api/merch/`                         | Any        | The showcase: featured first, photos, who declared one       |
| POST   | `/api/merch/`                         | Admin only | Add an item (name, text, indicative price in cents, link)    |
| PUT    | `/api/merch/{id}`                     | Admin only | Update an item                                               |
| DELETE | `/api/merch/{id}`                     | Admin only | Delete an item, its photos and its "I own one"               |
| POST   | `/api/merch/{id}/photos`              | Admin only | Add a photo (re-encoded to WebP, metadata stripped)          |
| DELETE | `/api/merch/{id}/photos/{photo_id}`   | Admin only | Remove a photo                                               |
| PUT    | `/api/merch/{id}/owned`               | Any        | "I own one", with an optional size and colour (idempotent)  |
| DELETE | `/api/merch/{id}/owned`               | Any        | Take back your "I own one"                                   |

### Tournaments

| Method | Path                                         | Auth              | Description                              |
|--------|----------------------------------------------|-------------------|------------------------------------------|
| GET    | `/api/tournaments/`                          | Any               | List tournaments                         |
| GET    | `/api/tournaments/hall-of-fame`              | Any               | Player win-rate leaderboard              |
| GET    | `/api/tournaments/{id}`                      | Any               | Tournament detail                        |
| GET    | `/api/tournaments/{id}/standings`            | Any               | Round-robin standings (W/L/D/Pts)        |
| POST   | `/api/tournaments/`                          | Organizer+        | Create tournament                        |
| PUT    | `/api/tournaments/{id}`                      | Organizer / Admin | Update name or status; format, team size, best-of (and final's), draws while pending |
| DELETE | `/api/tournaments/{id}`                      | Organizer / Admin | Delete tournament                        |
| POST   | `/api/tournaments/{id}/teams`                | Organizer / Admin | Add team                                 |
| PUT    | `/api/tournaments/{id}/teams`                | Organizer / Admin | Replace every team at once (random draw), while pending |
| PUT    | `/api/tournaments/{id}/teams/{team_id}`      | Organizer / Admin | Update team                              |
| PATCH  | `/api/tournaments/{id}/teams/{team_id}/seed` | Organizer / Admin | Set team seed                            |
| DELETE | `/api/tournaments/{id}/teams/{team_id}`      | Organizer / Admin | Remove team                              |
| POST   | `/api/tournaments/{id}/generate-brackets`    | Organizer / Admin | Generate brackets / round-robin schedule |
| POST   | `/api/tournaments/{id}/reset-brackets`       | Organizer / Admin | Delete the matches and go back to pending, while nothing has been played |
| PUT    | `/api/tournaments/{id}/matches/{match_id}/result` | Organizer / Admin | Record the result game by game (`{games: [{winner, points_a, points_b}]}`); empty list reopens |
| POST   | `/api/tournaments/{id}/matches/{match_id}/report` | Player in the match | Declare the result, same body; an organizer confirms (`…/confirm`) or rejects (`DELETE …/report`) |
| PUT    | `/api/tournaments/{id}/matches/{match_id}`   | Organizer / Admin | Historical route: status, scores, winner of a best-of-1 match without games |

### LAN Events

| Method | Path                                 | Auth       | Description                                                           |
|--------|--------------------------------------|------------|----------------------------------------------------------------------|
| GET    | `/api/events/`                       | Any        | List all events (enriched with RSVP + my dates)                      |
| POST   | `/api/events/`                       | Admin only | Create event (optional capacity)                                    |
| PUT    | `/api/events/{id}`                   | Admin only | Update event                                                        |
| DELETE | `/api/events/{id}`                   | Admin only | Delete event                                                        |
| POST   | `/api/events/{id}/rsvp`              | Any        | RSVP "in" with `{arrival_date, departure_date}` bounded to the event window; 409 from the event's first day |
| DELETE | `/api/events/{id}/rsvp`              | Any        | Set RSVP status = "out"; 409 from the event's first day             |
| PUT    | `/api/events/{id}/rsvps/{user_id}`   | Treasurer  | Set a member's attendance `{status, arrival_date, departure_date}` — the only way once the LAN started; logged, member notified |
| GET    | `/api/events/{id}/invite`            | Admin only | Get this event's invite code (or `null`)                            |
| POST   | `/api/events/{id}/invite`            | Admin only | Generate/regenerate this event's invite code                        |
| DELETE | `/api/events/{id}/invite`            | Admin only | Revoke this event's invite code                                     |
| GET    | `/api/events/invite/validate/{code}` | Public     | Validate a code — `{valid, full, event_title, event_start, event_end}` |

### Craving Chat

*On by default — 404 for non-admins while the `craving_chat` flag is off. One thread for the crew
since 1.6.0: every active member reads and writes, all year round. A message belongs to the LAN in
progress, else the next one, else the latest; with no LAN at all the thread is read-only (409 on
post).*

| Method | Path                                    | Auth       | Description |
|--------|-----------------------------------------|------------|-------------|
| GET    | `/api/chat/messages`                    | Any        | A page of the thread, oldest first: the latest `limit` (100, max 200), or those before `before_id`; with `has_more`, the LANs (separators), the members (@-mentions) and `can_write` |
| POST   | `/api/chat/messages`                    | Any        | Post a message (optional `reply_to_id`); @mentions resolved server-side, link previews fetched in the background. With `poll_options` (2 to 6, 60 characters each), a poll whose question is `content`. 30 per minute per account |
| POST   | `/api/chat/messages/image`              | Any        | Multipart: `file` (JPEG, PNG, WebP or GIF, 12 MB), optional `content` (caption) and `reply_to_id`. A photo is re-encoded to WebP without metadata, a GIF kept as sent (4 megapixels at most). 10 per minute per account |
| POST   | `/api/chat/messages/{message_id}/vote`  | Any        | Vote on a poll `{option_id}`: another choice moves your vote, the same one takes it back. Votes, reactions, edits, deletes and read marks: 60 per minute per account, each route its own |
| GET    | `/api/chat/unread`                      | Any        | Messages of others since the last one you read (stops at 100: the badge shows 99+), and your notification choice |
| POST   | `/api/chat/read`                        | Any        | Read up to `{message_id}` (only ever forward, never past the latest message) |
| PUT    | `/api/chat/notify`                      | Any        | `{enabled}`: a notification for every message (one every 10 minutes at most), or mentions only (the default) |
| PATCH  | `/api/chat/messages/{message_id}`       | Owner      | Edit your own message (10-minute window) |
| DELETE | `/api/chat/messages/{message_id}`       | Owner      | Delete your own message (a reply keeps its text, the pin goes, and so do its picture, its poll choices and votes) |
| POST   | `/api/chat/messages/{message_id}/react` | Any        | Set your one emoji reaction (sending the same emoji again clears it) |
| GET    | `/api/chat/pinned`                      | Any        | The thread's pinned message, if any |
| POST   | `/api/chat/pin/{message_id}`            | Admin only | Pin a message (replaces any previous pin) |
| DELETE | `/api/chat/pin`                         | Admin only | Unpin |
| WS     | `/api/chat/ws`                          | Any        | Live push of changed messages and the pin, plus a "typing…" relay. First frame: `{"type": "auth", "token": "<JWT>"}` (never in the URL) |

### Planning (Calendar View)

*Opt-in — 404 for non-admins while the `planning` flag is off; per-event `can_propose`/`can_vote` toggles further gate individual endpoints. Both off = "Professional LAN": only admins create, change, lock and delete slots. Times are naive local times (no timezone), on the hour or half hour, and a slot fits in one day of the planning (10:00 to 04:00 the next morning) within the event's days — 400 otherwise.*

| Method | Path                                    | Auth | Description                                              |
|--------|------------------------------------------|------|-----------------------------------------------------------|
| GET    | `/api/planning/events/{event_id}`         | Any  | The event's calendar: every slot with its answers to the current slot (`yes_count`, `no_count`, `yes_users`, `my_response`) and what you may do with it (`can_edit`, `can_lock`) |
| POST   | `/api/planning/events/{event_id}/blocks`  | `can_propose` or admin | Create a slot `{game, color?, start, end, lock}`: proposed to the crew, or locked straight away (409 if the same game already holds that slot). A member needs an "in" RSVP to the event; 40 slots per member (admins aside), 300 per event, 20 per minute per account |
| PATCH  | `/api/planning/blocks/{block_id}`         | Author or admin | Move, resize, rename or recolor the current slot; moving a proposal makes its answers stale |
| DELETE | `/api/planning/blocks/{block_id}`         | Author or admin | Delete a slot and its answers                             |
| PUT    | `/api/planning/blocks/{block_id}/response` | `can_vote` or admin | Answer a placed proposal `{available: true / false / null}` ("I'm in" / "can't make it" / take it back); needs an "in" RSVP whose dates cover the slot's day |
| POST   | `/api/planning/blocks/{block_id}/lock`    | Author or admin | Lock a proposal, on its proposed slot unless the body gives `{start?, end?, color?}` |
| POST   | `/api/planning/blocks/{block_id}/unlock`  | Author or admin | Back to a proposal, on the slot it was locked on          |
| PATCH  | `/api/planning/view-preference`           | Any  | Save your list/calendar view                              |

### Gear / BYO

*Opt-in — 404 for non-admins while the `gear` flag is off.*

| Method | Path                                        | Auth       | Description                                                    |
|--------|----------------------------------------------|------------|-------------------------------------------------------------------|
| GET    | `/api/gear/events/{event_id}`                 | Any        | The whole gear list for one event (pledges + open requests)       |
| GET    | `/api/gear/suggestions`                       | Any        | Your personal gear locker — everything you've pledged before      |
| POST   | `/api/gear/events/{event_id}/items`           | Any        | Pledge kit you're bringing                                        |
| POST   | `/api/gear/events/{event_id}/requests`        | Admin only | Post a "we need X" request a member can claim                     |
| POST   | `/api/gear/events/{event_id}/carryover`       | Any        | Bulk-pledge your usual kit from your gear locker (idempotent)      |
| POST   | `/api/gear/items/{item_id}/claim`             | Any        | Claim an open request                                              |
| POST   | `/api/gear/items/{item_id}/unclaim`           | Any        | Release a claimed request                                          |
| PUT    | `/api/gear/items/{item_id}`                   | Any        | Update a pledge/request                                            |
| DELETE | `/api/gear/items/{item_id}`                   | Any        | Remove a pledge/request                                            |

### Packing Checklist

*Opt-in — 404 for non-admins while the `checklist` flag is off. **Private by design:** every route resolves "the caller's own checklist" — there is no route that can read or write another member's list, not even for an admin.*

| Method | Path                                              | Auth | Description                                                     |
|--------|-----------------------------------------------------|------|-------------------------------------------------------------------|
| GET    | `/api/checklist/events/{event_id}`                    | Any  | Your checklist for this event (empty shape if unsaved)            |
| PUT    | `/api/checklist/events/{event_id}`                    | Any  | Save the 9 fixed items + up to 10 custom fields (replace-all)     |
| GET    | `/api/checklist/suggestions`                          | Any  | Your most recent non-empty checklist from another event           |
| POST   | `/api/checklist/events/{event_id}/carryover`          | Any  | Merge your usual list into this event's checklist (safe to repeat) |

### Mini-Games

*Opt-in — 404 for non-admins while the `minigames` flag is off.*

Scoring is a two-step handshake so a submitted score can be checked rather than trusted:
`POST /runs` records a start time and returns a single-use token, and the eventual submit is
validated against it. Three gates apply — a per-game maximum, the wall-clock time actually
elapsed since the run opened, and per-game coherence rules (for *Neon Survivor*, the wave
number is a pure function of the score, so any other pairing is a forged payload). This stops
an opportunist opening the console; it is not proof against a determined attacker, which
would mean replaying the simulation server-side. The admin `DELETE` is the honest backstop.

Everything game-specific — what `score` counts, its ceiling, its sort direction — lives in
`backend/minigames_registry.py`. Adding a game is one entry there plus a folder under
`frontend/public/games/<slug>/`: no migration, no new endpoint.

| Method | Path                                     | Access | Description                                                    |
|--------|------------------------------------------|--------|----------------------------------------------------------------|
| GET    | `/api/minigames/games`                   | Any    | The registry — slug, ranked metric, ceiling, sort direction     |
| POST   | `/api/minigames/runs`                    | Any    | Open a scored run; returns a single-use token                   |
| POST   | `/api/minigames/runs/{token}/submit`     | Any    | Submit a finished run (validated, token consumed either way)    |
| GET    | `/api/minigames/leaderboard?game=`       | Any    | Best run per player, best first — one row per player            |
| GET    | `/api/minigames/me/best?game=`           | Any    | Your own record for a game                                      |
| DELETE | `/api/minigames/scores/{score_id}`       | Admin  | Remove an outlier by hand                                       |

### Duels (chess)

*Opt-in — 404 for non-admins while the `duels` flag is off (it also needs `minigames` on). The server is the only referee: a client sends a move and the half-move it believes it is playing, and reads back the position (FEN) and, for the player to move only, the legal moves. One game at a time per member; up to 3 challenges wait per member; a challenge waits 14 days.*

| Method | Path                               | Auth | Description                                                              |
|--------|------------------------------------|------|--------------------------------------------------------------------------|
| GET    | `/api/duels/`                      | Any  | My game, the challenges received and sent, the crew's games, my record   |
| GET    | `/api/duels/members`               | Any  | Who can be challenged, and why not (`reason`)                            |
| GET    | `/api/duels/history`               | Any  | Finished games, latest first (`user_id`, `limit`, `offset`)              |
| GET    | `/api/duels/leaderboard`           | Any  | The crew's chess players: 1 point a win, ½ a draw (`limit`, 100 max)     |
| GET    | `/api/duels/record/{user_id}`      | Any  | Wins, draws, losses — and the same against the caller; `bot`: their Elo against the computer, or null |
| POST   | `/api/duels/challenges`            | Any  | Challenge a member (`opponent_id`, `move_days`: 1, 3 or 7)               |
| POST   | `/api/duels/{id}/accept`           | Any  | Accept (the challenged member; both must be free). Colours are drawn     |
| POST   | `/api/duels/{id}/decline`          | Any  | Decline (the challenged member)                                          |
| POST   | `/api/duels/{id}/cancel`           | Any  | Withdraw one's own challenge                                             |
| GET    | `/api/duels/{id}`                  | Any  | One game with its moves. With `?rev=N`: 204 when nothing changed         |
| POST   | `/api/duels/{id}/moves`            | Any  | Play (`uci`, e.g. `e2e4` or `e7e8q`; `ply`). 409 on a stale board         |
| POST   | `/api/duels/{id}/resign`           | Any  | Resign                                                                   |
| POST   | `/api/duels/{id}/draw-offer`       | Any  | Offer a draw (a move takes it back)                                      |
| POST   | `/api/duels/{id}/draw-accept`      | Any  | Accept the opponent's offer                                              |
| POST   | `/api/duels/{id}/draw-decline`     | Any  | Decline it                                                               |
| POST   | `/api/duels/{id}/claim-timeout`    | Any  | Claim the win once the opponent's time for a move has run out            |
| POST   | `/api/duels/{id}/messages`         | Any  | A line in the game's chat (`content`, 200 characters; the two players)   |
| DELETE | `/api/duels/{id}/messages/{msg_id}`| Any  | Take a line back (its author), or remove one (admin, audited)            |

The two players of a game chat while it is played and for a day after it ends; the crew watching reads the chat and doesn't write in it. Up to 100 lines a game, kept with the game, returned with it (`messages`, `can_chat`); a line comes to the others with the board's poll. A line earns no XP and sends no notification.

A game ends by checkmate, stalemate, insufficient material, the same position three times, fifty moves without a capture (all detected by the server), resignation, agreement, a claimed timeout, or by itself after 14 days without a move — won then by whoever lost fewer pieces. A challenge is visible to its two members only; a game can be watched by any member. Once per move, the player to move gets a reminder before the deadline: 24 hours ahead with 3 or 7 days per move, 6 hours ahead with 1 day.

### Chess against the computer

*Behind the same `duels` flag. The bot plays in the member's browser (`frontend/src/lib/chessBot`, in a Web Worker); the server never runs it. The server keeps the games and the member's Elo against the bot, and replays every game with python-chess when it ends. Only the Elo moves: a game against the computer counts in no record, leaderboard, XP, booster or feed.*

| Method | Path                               | Auth | Description                                                              |
|--------|------------------------------------|------|--------------------------------------------------------------------------|
| GET    | `/api/duels/bot/me`                | Any  | My Elo (provisional for the first 10 games), best win, open and last game, next colour, and what each bot is worth now (`levels`: win, draw, loss) |
| GET    | `/api/duels/bot/leaderboard`       | Any  | The crew's Elo against the computer, best first (`limit`, 100 max)       |
| POST   | `/api/duels/bot/start`             | Any  | Start a game (`bot_elo`: 400 to 1600 by 100). A game still open is counted lost (`abandoned`); the same start twice within 10 s is the same game. 30 an hour |
| POST   | `/api/duels/bot/{id}/finish`       | Any  | End it: every move from the start (`moves`, UCI) and how it ended (`end`). Replayed; the end must be true on the board, or `resignation`. Sent twice, counted once. 20 a minute |

The Elo is the standard formula against the bot's number: K = 40 for the first 10 games, then 20, never below 100. A win against a bot more than 400 below the player's Elo brings nothing; a loss always costs. Colours alternate, White first. A member keeps their last 50 games; deleting the account deletes them. Known limit: the server can't tell that the bot's moves were the bot's (it runs in the browser), so a crafted request can fake a win — one more reason nothing is won here but the number.

### Live Streams

| Method | Path                       | Auth          | Description                             |
|--------|----------------------------|---------------|-----------------------------------------|
| GET    | `/api/streams/`            | Any           | List streams                            |
| GET    | `/api/streams/live-status` | Any           | Fetch live status from Twitch Helix API |
| POST   | `/api/streams/`            | Any           | Add stream (channel name or clip URL)   |
| PUT    | `/api/streams/{id}`        | Owner / Admin | Update stream                           |
| DELETE | `/api/streams/{id}`        | Owner / Admin | Remove stream                           |

### Media

| Method | Path                     | Auth          | Description                                            |
|--------|--------------------------|---------------|--------------------------------------------------------|
| GET    | `/api/media/`            | Any           | List media (`?event_id=` filter supported)             |
| POST   | `/api/media/upload`      | Any           | Upload image or video (max 100 MB); ffmpeg thumbnails  |
| POST   | `/api/media/bulk-delete` | Admin only    | Delete multiple items by ID list                       |
| DELETE | `/api/media/{id}`        | Owner / Admin | Delete media item                                      |

### My Setup

*Opt-in — 404 while the `setup` flag is off. Every route that writes is `/me` — there is no `/{user_id}` write route, so the owner-only rule is enforced by the URL space itself, not a role check.*

| Method | Path                              | Auth          | Description                                                        |
|--------|------------------------------------|---------------|----------------------------------------------------------------------|
| GET    | `/api/setup/shared`                 | Public (token) | A setup fetched by its public share token — no login, rate-limited |
| GET    | `/api/setup/me`                     | Any           | Your own setup (empty shape if unsaved)                              |
| PUT    | `/api/setup/me`                     | Any           | Save the 14 components + custom fields                               |
| POST   | `/api/setup/me/photos`              | Any           | Add a photo (up to 5)                                                 |
| PATCH  | `/api/setup/me/photos/{photo_id}`   | Any           | Caption a photo (blank clears it)                                    |
| DELETE | `/api/setup/me/photos/{photo_id}`   | Any           | Delete a photo                                                        |
| GET    | `/api/setup/me/share`               | Any           | Your current public share link, if any                               |
| POST   | `/api/setup/me/share`               | Any           | Mint/rotate your public share link                                   |
| DELETE | `/api/setup/me/share`               | Any           | Revoke your public share link                                        |
| GET    | `/api/setup/{user_id}`              | Any           | View another member's setup in-app                                    |
| POST   | `/api/setup/{user_id}/react`        | Any           | React to a member's rig with an emoji                                 |

### Post-Event Recap

*Opt-in — 404 for non-admins while the `recap` flag is off. Financial figures are included for signed-in members (when Treasury is on) but never in the publicly shared version.*

| Method | Path                             | Auth       | Description                                                     |
|--------|------------------------------------|------------|--------------------------------------------------------------------|
| GET    | `/api/recap/shared`                 | Public (token) | A recap fetched by its public share token — no login, no money |
| GET    | `/api/recap/{event_id}`             | Any        | Full recap for a member — champion, MVP, nights, photos, spend    |
| GET    | `/api/recap/{event_id}/share`       | Admin only | Current public share link, if any                                 |
| POST   | `/api/recap/{event_id}/share`       | Admin only | Mint/rotate the event's public share link                         |
| DELETE | `/api/recap/{event_id}/share`       | Admin only | Revoke the event's public share link                              |

### Kiosk / Big Screen

*Opt-in — the `/summary` read is authorized only by a revocable kiosk token (constant-time compare), never a personal JWT, so it's safe to leave running on a shared projector.*

| Method | Path                     | Auth            | Description                                              |
|--------|---------------------------|-----------------|--------------------------------------------------------------|
| GET    | `/api/kiosk/admin`          | Admin only      | Current kiosk state (token minted? enabled?)                  |
| POST   | `/api/kiosk/admin/token`    | Admin only      | Generate/rotate the kiosk token (invalidates any old URL)     |
| DELETE | `/api/kiosk/admin/token`    | Admin only      | Clear the token — no kiosk URL works until a new one is minted |
| GET    | `/api/kiosk/summary`        | Public (token)  | Everything the projector display rotates through, in one poll |

### Announcements & Presence

| Method | Path                       | Auth       | Description                                                    |
|--------|-----------------------------|------------|-------------------------------------------------------------------|
| GET    | `/api/announcements/`         | Any        | Currently active announcements (expired ones filtered out)        |
| POST   | `/api/announcements/`         | Admin only | Post an announcement (optional Discord fan-out)                    |
| DELETE | `/api/announcements/{id}`     | Admin only | Delete/dismiss an announcement                                     |
| POST   | `/api/presence/ping`          | Any        | Browser heartbeat — powers the HUB roster's "who's online" list   |

### Groceries

*Opt-in — 404 while the `groceries` flag is off.*

| Method | Path                                         | Auth                       | Description                                                   |
|--------|-----------------------------------------------|----------------------------|---------------------------------------------------------------|
| GET    | `/api/groceries/events/{event_id}`            | Any                        | The event's whole list in one call                            |
| POST   | `/api/groceries/events/{event_id}/items`      | Any                        | Add an item, optionally assigning who buys it                 |
| POST   | `/api/groceries/events/{event_id}/import`     | Any                        | Bulk-add items (the CSV import)                               |
| PUT    | `/api/groceries/items/{item_id}`              | Creator, assignee or admin | Edit name, category, quantity, assignee, or tick it off as bought |
| DELETE | `/api/groceries/items/{item_id}`              | Creator, assignee or admin | Remove an item                                                |

### Games Library

*Opt-in — 404 while the `games` flag is off. The Steam import needs a Steam account linked from the profile (`/api/auth/steam/link`).*

| Method | Path                                      | Auth | Description                                                          |
|--------|-------------------------------------------|------|----------------------------------------------------------------------|
| GET    | `/api/games/catalog`                      | Any  | The shared catalog (seed titles + every custom addition)             |
| GET    | `/api/games/me`                           | Any  | My library, wishlist and saved filters                               |
| PUT    | `/api/games/me/filters`                   | Any  | Save my library filters                                              |
| POST   | `/api/games/me/library`                   | Any  | Add a game to my library                                             |
| PUT    | `/api/games/me/library/{game_id}`         | Any  | Update an entry (player count, …)                                    |
| PUT    | `/api/games/me/library/{game_id}/favorite`| Any  | Set or clear the favorite flag                                       |
| DELETE | `/api/games/me/library/{game_id}`         | Any  | Remove a game from my library                                        |
| POST   | `/api/games/me/wishlist`                  | Any  | Add a game to my wishlist                                            |
| DELETE | `/api/games/me/wishlist/{game_id}`        | Any  | Remove it from my wishlist                                           |
| GET    | `/api/games/matches`                      | Any  | Every other member, ranked by the games they share with me           |
| POST   | `/api/games/session`                      | Any  | Games owned by every listed member, then (3+) those one of them lacks, with who; within the group's player ceiling |
| POST   | `/api/games/me/import-steam`              | Any  | Import my Steam-owned games into my library                          |

### Trophies

*Opt-in — 404 while the `trophies` flag is off. Draft editions are admin-only until revealed.*

| Method | Path                                              | Auth       | Description                                                        |
|--------|---------------------------------------------------|------------|--------------------------------------------------------------------|
| GET    | `/api/trophies/`                                  | Admin only | The whole cabinet, archived trophies last                          |
| POST   | `/api/trophies/`                                  | Admin only | Create a trophy                                                    |
| PUT    | `/api/trophies/{trophy_id}`                       | Admin only | Update a trophy                                                    |
| DELETE | `/api/trophies/{trophy_id}`                       | Admin only | Delete a trophy nobody has won yet (won ones get archived instead) |
| POST   | `/api/trophies/{trophy_id}/image`                 | Admin only | Upload its image                                                   |
| DELETE | `/api/trophies/{trophy_id}/image`                 | Admin only | Remove its image                                                   |
| GET    | `/api/trophies/events/{event_id}`                 | Any        | An event's trophies, as the viewer may see them                    |
| POST   | `/api/trophies/events/{event_id}`                 | Admin only | Add a trophy edition to an event                                   |
| PATCH  | `/api/trophies/editions/{edition_id}`             | Admin only | Update an edition                                                  |
| DELETE | `/api/trophies/editions/{edition_id}`             | Admin only | Delete an edition                                                  |
| PUT    | `/api/trophies/editions/{edition_id}/winners`     | Admin only | Set the winners by hand                                            |
| POST   | `/api/trophies/editions/{edition_id}/vote`        | Any        | Cast my vote — one ballot per member and edition, a retry never counts twice |
| POST   | `/api/trophies/editions/{edition_id}/reveal`      | Admin only | Reveal the winners                                                 |
| POST   | `/api/trophies/events/{event_id}/open-votes`      | Admin only | Open the votes of an event's editions                              |
| POST   | `/api/trophies/events/{event_id}/close-votes`     | Admin only | Close every open vote and propose the winners                      |
| POST   | `/api/trophies/events/{event_id}/nudge`           | Admin only | Remind the attendees who still have to vote                        |
| GET    | `/api/trophies/ballot`                            | Any        | My open votes, or `null` (polled by open tabs)                     |
| GET    | `/api/trophies/users/{user_id}`                   | Any        | A member's revealed trophies, newest event first                   |

### League of Legends (desktop capture)

*Opt-in — 404 while the `lol_stats` flag is off. Games are sent by the desktop app's capture, never typed in by hand.*

| Method | Path                           | Auth              | Description                                                                 |
|--------|--------------------------------|-------------------|-----------------------------------------------------------------------------|
| POST   | `/api/lol/matches`             | Any, 30 per hour  | Submit a captured game. Values are bounded (K/D/A, damage, duration, 10 players at most) and the game counts for a member only if their own app sent it |
| GET    | `/api/lol/capture-status`      | Any               | What a member's desktop app polls to know whether to capture (answers even with the flag off, so the app stops) |
| GET    | `/api/lol/stats`               | Any               | Aggregated stats (`?event_id=`, or all-time)                                |
| GET    | `/api/lol/matches`             | Any               | Captured games (`?event_id=`)                                               |
| DELETE | `/api/lol/matches/{match_id}`  | Admin only        | Remove a game that shouldn't count (a test, a remake); audited              |

### Game time (desktop detection)

*Opt-in — 404 while the `gametime` flag is off. Sessions are built from the desktop app's heartbeats, on the server's clock.*

| Method | Path                               | Auth | Description                                                                 |
|--------|------------------------------------|------|-----------------------------------------------------------------------------|
| POST   | `/api/gametime/heartbeat`          | Any  | "I'm playing X" (up to 3 games), sent every minute while a game runs; extends the open session or starts one. Filed under the LAN the member attends today, else under none |
| GET    | `/api/gametime/status`             | Any  | What the desktop app polls to know whether to count (answers even with the flag off, so the app stops) |
| GET    | `/api/gametime/catalog`            | Any  | The executables the app recognises and the ones it ignores (`backend/gametime_catalog.json`) |
| GET    | `/api/gametime/events/{event_id}`  | Any  | A LAN's game time: totals by game and member, heatmap by local day and hour, playing now, longest session |

### Game tracking (desktop capture)

*One switch per game, `tracking_<game>_enabled`, off by default — 404 to members while a game is off. `{game}` is a key of the registry (`backend/tracked_games.py`): `wows` (World of Warships) today.*

| Method | Path                                   | Auth             | Description                                                                 |
|--------|----------------------------------------|------------------|-----------------------------------------------------------------------------|
| GET    | `/api/tracking/games`                  | Any              | The tracked games, in the tab's order: key, name, whether it's on, how members are recognised (Steam link or a game account), regions, categories, stats |
| GET    | `/api/tracking/capture-status`         | Any              | What the desktop app polls: which games are on, and whether a LAN the member attends is running |
| POST   | `/api/tracking/{game}/matches`         | Any, 30 per hour | Send a match: `{"data": …}`, the game's own data, untouched (World of Warships: `replays/tempArenaInfo.json` as it appears at battle start). 201 created, 200 already there (another member's app sent it — for World of Warships, recognised by the battle's fingerprint and a start time within 3 minutes), 400 no account set, 403 not one of the players, 422 refused |
| GET    | `/api/tracking/{game}/stats`           | Any              | Each linked member's board (games, results, stats, most played picks — ships), and the records (`?event_id=`, `?category=`) |
| GET    | `/api/tracking/{game}/matches`         | Any              | Matches, newest first, pages of up to 100 (`?event_id=`, `?limit=`, `?offset=`); each player's pick with its label when known |
| DELETE | `/api/tracking/matches/{match_id}`     | Admin only       | Remove a match that shouldn't count; audited                               |
| GET    | `/api/tracking/accounts`               | Any              | My game accounts                                                            |
| PUT    | `/api/tracking/accounts/{game}`        | Any              | Set my in-game name (and region, for a game that has them; World of Warships: the nickname alone). One account, one member |
| DELETE | `/api/tracking/accounts/{game}`        | Any              | Forget my account (matches already played keep their lines)                |
| GET    | `/api/tracking/member-accounts`        | Admin only       | Who declared which account, `?game_key=` to filter (500 at most)            |
| DELETE | `/api/tracking/member-accounts/{user_id}/{game}` | Admin only | Free a member's account, taken by mistake or by someone else (audited; their matches keep their lines). Deleting a member frees theirs too |
| GET    | `/api/tracking/wargaming`              | Admin only       | World of Warships ship names: whether a Wargaming key is set (never the key), realm, ships known, last refresh and error |
| PUT    | `/api/tracking/wargaming`              | Admin only       | `{application_id?, realm?, clear?}`. A new key is tried with one call first; a refusal is a 400 whose detail is Wargaming's error code (`INVALID_APPLICATION_ID`, `INVALID_IP_ADDRESS`…). Write-only, audited without its value, cleared from every copy of the database |

### XP & Levels

*Opt-in — 404 while the `xp` flag is off. Derived on read from tournaments, attendance, chat and media; the ledger is cached 30 s per process and invalidated by any write that counts.*

| Method | Path                       | Auth | Description                                                       |
|--------|----------------------------|------|-------------------------------------------------------------------|
| GET    | `/api/xp/crew`             | Any  | Every active member's XP and level, best first (the Hub leaderboard) |
| GET    | `/api/xp/users/{user_id}`  | Any  | One member's XP with its breakdown                                |

### Avatar Frames

*Opt-in — 404 while the `avatar_frames` flag is off (it needs `xp` too). Paid from the spendable balance, like boosters; the level never moves.*

| Method | Path                                  | Auth | Description |
|--------|---------------------------------------|------|-------------|
| GET    | `/api/cosmetics/me`                   | Any  | My spendable balance, the three frames (price, owned) and what I wear |
| POST   | `/api/cosmetics/frames/{frame}/buy`   | Any  | Buy a frame (`holo`, `gold`, `rainbow`) and wear it; 400 when the balance doesn't cover it, 409 when it's already mine |
| PUT    | `/api/cosmetics/wear`                 | Any  | Wear a frame I own and a name colour (`frame`, `name_color`: gold, coral, rose, lilac, sky, cyan, mint or lime, with any frame owned; null for none) |
| GET    | `/api/cosmetics/crew`                 | Any  | What every active member wears, by user id — only those wearing something |

### Cards & Boosters

*Opt-in — 404 while the `cards` flag is off; needs XP.*

| Method | Path                                      | Auth | Description                                                                     |
|--------|-------------------------------------------|------|---------------------------------------------------------------------------------|
| GET    | `/api/cards/me`                           | Any  | My unopened boosters, after granting whatever I earned since my last visit (today's daily booster included, with its status) |
| POST   | `/api/cards/boosters/buy`                 | Any  | Buy a booster with spendable XP; 409 when the balance no longer covers it       |
| POST   | `/api/cards/boosters/{booster_id}/open`   | Any  | Reveal a booster's cards in slot order (the Epic last); a second open is refused |
| GET    | `/api/cards/collection/{user_id}`         | Any  | A member's collection, readable by the whole crew                               |
| POST   | `/api/cards/recycle`                      | Any  | Recycle common duplicates for spendable XP: `count` copies of one type (`face_id`), or all of them (`face_id` null); one copy of each stays. 409 when none is left; 404 while `cards_recycling` is off |

### Card Trades

*Opt-in — 404 while the `cards_trading` flag is off (it needs `cards` too). Only duplicates move: everyone keeps one copy of each card, the signature card never moves, and nobody receives a card of themselves. Nothing is reserved while an offer is pending; everything is checked again, serialized, when it's accepted.*

| Method | Path                                   | Auth      | Description                                                                                                                                                                      |
|--------|----------------------------------------|-----------|----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| GET    | `/api/cards/trades`                    | Any       | My offers: received and sent (pending), and the history. Offers that lapsed (7 days) or became impossible are closed on read                                                     |
| POST   | `/api/cards/trades`                    | Any       | Offer 1–3 of my duplicates for 1–3 of theirs (`recipient_id`, `give`, `take`, optional `listing_id` and `note`); one 400 for any card that can't be traded, without saying which |
| POST   | `/api/cards/trades/{trade_id}/accept`  | Recipient | Swap the cards, every rule checked again; 409 when a card has moved since (the offer is then cancelled)                                                                          |
| POST   | `/api/cards/trades/{trade_id}/decline` | Recipient | Decline the offer                                                                                                                                                                |
| POST   | `/api/cards/trades/{trade_id}/cancel`  | Proposer  | Withdraw the offer                                                                                                                                                               |
| GET    | `/api/cards/listings`                  | Any       | The crew's market: duplicates put up for trade                                                                                                                                   |
| POST   | `/api/cards/listings`                  | Any       | Put a duplicate up for trade (`face_id`, `rarity`, optional `note`)                                                                                                              |
| DELETE | `/api/cards/listings/{listing_id}`     | Author    | Take a listing down                                                                                                                                                              |
| GET    | `/api/cards/trade-suggestions`         | Any       | Up to three members with whom a trade suits both sides                                                                                                                           |

### Monthly Contract

*Opt-in — 404 while the `quests` flag is off, and only with XP on.*

| Method | Path                   | Auth | Description                                                               |
|--------|------------------------|------|---------------------------------------------------------------------------|
| GET    | `/api/quests/current`  | Any  | This month's contract and my progress (the month's first look creates it) |

### Web Push

*Opt-in — every route but `public-key` answers 404 while `push_enabled` is off, admins included. A subscription is named by its `endpoint`, sent in the JSON body (`DELETE` included); it must be an `https` URL of a known push service (FCM, Mozilla, Apple, Microsoft WNS), anything else is a 422.*

| Method | Path                       | Auth | Description |
|--------|----------------------------|------|-------------|
| GET    | `/api/push/public-key`     | Any  | `{public_key, enabled}`: the VAPID public key (base64url, the browser's `applicationServerKey`), `null` while push is off; 503 if the key file can't be read |
| POST   | `/api/push/subscriptions`  | Any  | Subscribe this device: `PushSubscription.toJSON()` (`endpoint`, `keys.p256dh`, `keys.auth`) plus optional `announcements`. `201 {endpoint, announcements}`. An endpoint already known is attached to the caller; `announcements` left out keeps the device's choice (false when new). 10 devices per member, the oldest leaving |
| PATCH  | `/api/push/subscriptions`  | Any  | `{endpoint, announcements}`: whether this device also gets the crew's announcements; 404 if it isn't the caller's |
| DELETE | `/api/push/subscriptions`  | Any  | `{endpoint}`: forget this device; `204`, also when there was nothing to forget. Never someone else's |
| POST   | `/api/push/test`           | Any  | A test notification to my own devices: `{devices, queued}`. 3 per minute per account |

### Settings, Activity, Audit & Backup

| Method | Path                  | Auth       | Description                                                                 |
|--------|-----------------------|------------|-----------------------------------------------------------------------------|
| GET    | `/api/settings/`      | Admin only | List all configurable settings                                             |
| PUT    | `/api/settings/{key}` | Admin only | Upsert a setting (twitch_client_id/secret, discord_oauth_enabled/client_id/client_secret, push_enabled, …) |
| GET    | `/api/activity/`      | Any        | Paginated activity feed (`?limit=`)                                        |
| GET    | `/api/audit/`         | Admin only | Paginated admin audit log                                                  |
| GET    | `/api/backup/export`  | Admin only | Download `tar.gz` of DB + uploads folder (a consistent SQLite snapshot; `X-Backup-Estimate` carries the size) |
| GET    | `/api/backup/storage` | Admin only | Disk space on the uploads volume                                           |
| POST   | `/api/backup/import`  | Admin only | Restore an `/export` archive (raw `application/gzip` body): replaces DB + uploads, then restarts the backend |
| GET    | `/api/backup/cloud`   | Admin only | Cloud copy settings and last run (the rclone remote and the password are never returned) |
| PUT    | `/api/backup/cloud`   | Admin only | Set `remote` (pasted `rclone config show`), `password`, `path`, `keep_days`, `enabled` |
| DELETE | `/api/backup/cloud`   | Admin only | Disconnect: forget the remote and the password                              |
| POST   | `/api/backup/cloud/test` | Admin only | Write then delete a probe file through the encryption layer              |
| POST   | `/api/backup/cloud/run`  | Admin only | Send a copy now, in the background (`202`; `409` if one is running)      |

---

## Roles & Permissions

| Role        | Capabilities                                                                             |
|-------------|------------------------------------------------------------------------------------------|
| `admin`     | Everything — user management, roles, invites, expenses, tournaments, settings, audit log |
| `treasurer` | Create / edit / delete expenses; view all data                                          |
| `user`      | View all data; manage own profile; RSVP to events; participate in tournaments           |

The first registered account is automatically promoted to `admin`.

---

## Pro-Rata Cost Splitting

Expenses are split proportionally by the number of nights each attendee is present:

```
person_nights(user) = departure_date - arrival_date
share(user)         = person_nights(user) / total_person_nights * total_expenses
```

Dates are set **per event**, not globally: RSVP "in" on the **LAN Party** page and confirm your
arrival/departure within that event's window to appear in its breakdown. The Treasury Pro-Rata tab
lets you pick which event to split (defaults to the soonest upcoming one) and export the result as CSV.

**Who owes whom** is a minimal set of transfers, computed in integer cents. Since 1.4.2 every
payment is a **transfer** (amount, real date, note, who entered it): the debtor clicks "payment
sent" on their line, or the treasurer/an admin records any transfer — a partial reimbursement, a
payment made outside the plan, or a catch-up of bank transfers made during the LAN. The plan is
**frozen** at the first payment, so a payment only changes the lines of the people it concerns. It
is recomputed when an expense or a stay changes, when a transfer it counted is deleted, when a
transfer dated before it is entered, or on the treasurer's "Recalculate the plan". Every transfer is
audited; both members are notified, and so is anyone whose own payments change.

---

## Troubleshooting

**Port already in use** — change the host port in `docker-compose.yml`:
```yaml
ports:
  - "127.0.0.1:8001:8000"   # backend (loopback only)
  - "3002:80"     # frontend
```

**Database reset**
```bash
docker compose down
rm -rf data/
docker compose up
```

**Rebuild after code changes**
```bash
docker compose up --build          # normal
docker compose build --no-cache    # from scratch
```

**View logs**
```bash
docker compose logs -f backend
docker compose logs -f frontend
```

**Discord "Invalid OAuth2 redirect_uri"** — the URI registered in the Discord portal must exactly
match `{app_base_url}/api/auth/discord/callback` (same scheme, host, port, no trailing slash), and
you must click **Save Changes** in Discord.

**ARM / Raspberry Pi** — the backend Dockerfile installs native Pillow libs (`libjpeg-dev`,
`zlib1g-dev`, `libpng-dev`) and `ffmpeg`, all available for ARM64 (Pi 4/5) via the standard Debian
repos. The build runs unmodified on ARM64.

---

## Desktop App (Windows)

A native Windows tray client for crews who'd rather not keep a browser tab open — same login, same
everything, unmodified, plus native notifications and background updates.

- **Same app, real window.** A [Tauri](https://tauri.app/) shell asks for your instance's server URL
  once (like picking a Slack workspace), then embeds the actual web app unmodified — no separate UI
  to build or keep in sync.
- **Stays signed in.** 30-day sliding-session tokens; no daily re-login.
- **Lives in the tray.** Minimizes instead of quitting; native Windows toast notifications for new
  tournaments, media, planning updates, and gear requests, with per-category toggles, and a click on
  a toast jumps straight to the relevant page.
- **Discord SSO** opens in your system browser rather than an embedded popup, and hands control back
  automatically once you're signed in.
- **Auto-updates itself** once installed — checks once per launch, no manual re-downloads.

A signed Windows installer (`LPM_Desktop_v<version>_x64.msi`) is published on
[lanpartymanager.com](https://lanpartymanager.com) — the site's Desktop section links the current one.
Installed apps check `https://lanpartymanager.com/assets/desktop/latest.json` once per launch and only
accept an update whose signature verifies against the public key compiled into them. Source lives in
[`desktopapp/`](../desktopapp/) — see [`desktopapp/README.md`](../desktopapp/README.md) to build and
run it from source:

```powershell
cd desktopapp
npm install
npm run dev
```

---

## Project Structure

```
Lan-Party-Manager/
├── docker-compose.yml
├── data/                      # SQLite DB (auto-created, gitignored)
├── uploads/                   # Avatars, media, thumbnails (auto-created, gitignored)
│
├── backend/
│   ├── Dockerfile             # python:3.11-slim + Pillow libs + ffmpeg
│   ├── requirements.txt
│   ├── main.py                # FastAPI app, middleware, startup migrations
│   ├── database.py            # SQLAlchemy engine, session, SQLite WAL mode
│   ├── models.py              # ORM models
│   ├── schemas.py             # Pydantic request/response schemas
│   ├── auth.py                # JWT helpers, password hashing, unusable-password sentinel
│   ├── oauth_discord.py       # Discord OAuth2 client + signed-state (SSO) helpers
│   ├── activity.py            # Activity + audit log helpers
│   ├── prorata.py             # Pro-rata calculation logic (per event)
│   ├── link_preview.py        # Fetches title/description/image for a link shared in chat
│   ├── alembic/               # Schema migrations (versioned)
│   ├── router_auth.py         # /api/auth (login by nickname/email, invite gate, Discord SSO, password reset)
│   ├── router_users.py        # /api/users
│   ├── router_expenses.py     # /api/expenses (prorata takes ?event_id=)
│   ├── router_prizes.py       # /api/prizes (opt-in, replaces Treasury when on)
│   ├── router_sponsors.py     # /api/sponsors (opt-in banners: image/webm + link)
│   ├── router_tournaments.py  # /api/tournaments (round-robin, standings, HoF, seeding)
│   ├── router_events.py       # /api/events (RSVP with dates, capacity, per-event invite codes)
│   ├── router_chat.py         # /api/chat (opt-in Craving Chat: messages, reactions, pin, WebSocket push)
│   ├── router_planning.py     # /api/planning (opt-in calendar: propose, answer, lock slots)
│   ├── router_gear.py         # /api/gear (opt-in BYO pledges, requests, gear locker carryover)
│   ├── router_checklist.py    # /api/checklist (opt-in, private per-event packing checklist)
│   ├── router_minigames.py    # /api/minigames (opt-in, run tokens + score leaderboard)
│   ├── minigames_registry.py  # Per-game metric, ceiling & validation — add a game here
│   ├── router_duels.py        # /api/duels (opt-in, chess between two members)
│   ├── duels.py               # Duel rules: one game at a time, deadlines, python-chess as referee
│   ├── router_duel_bot.py     # /api/duels/bot (opt-in, chess against the computer: the Elo ladder)
│   ├── bot_games.py           # The bot's games and Elo, replayed with python-chess (the bot plays in the browser)
│   ├── router_streams.py      # /api/streams (clip detection, Twitch live status)
│   ├── router_media.py        # /api/media (event filter, reactions, bulk delete)
│   ├── router_setup.py        # /api/setup (opt-in "My Setup" showcase + public share link)
│   ├── router_recap.py        # /api/recap (opt-in post-event highlight page + public share link)
│   ├── router_kiosk.py        # /api/kiosk (opt-in token-authorized projector display)
│   ├── router_announcements.py# /api/announcements (admin PA banner + Discord fan-out)
│   ├── router_presence.py     # /api/presence (browser heartbeat, who's online)
│   ├── router_groceries.py    # /api/groceries (opt-in per-event food & drink list)
│   ├── router_games.py        # /api/games (opt-in library, wishlist, Steam import, finder)
│   ├── router_trophies.py     # /api/trophies (opt-in trophies: editions, votes, reveal)
│   ├── router_lol.py          # /api/lol (opt-in LoL games captured by the desktop app)
│   ├── router_tracking.py     # /api/tracking (other tracked games: World of Warships…)
│   ├── router_xp.py           # /api/xp (opt-in XP and levels, derived on read — xp.py)
│   ├── router_cards.py        # /api/cards (opt-in cards and boosters — cards.py)
│   ├── router_quests.py       # /api/quests (opt-in monthly contract — quests.py)
│   ├── router_settings.py     # /api/settings
│   ├── router_activity.py     # /api/activity
│   ├── router_audit.py        # /api/audit
│   ├── router_backup.py       # /api/backup
│   ├── mailer.py               # SMTP client — password-reset emails
│   └── discord_notify.py       # Discord webhook — announcements + RSVP reminders
│
├── frontend/
    ├── Dockerfile             # node:20-alpine build → nginx:alpine serve
    ├── nginx.conf             # SPA fallback, /api proxy, /uploads direct serve
    ├── package.json
    └── src/
        ├── App.tsx            # Router, auth context, shared Layout
        ├── contexts/          # AuthContext, AppConfigContext
        ├── lib/api.ts         # Axios client + all API functions
        ├── types/index.ts     # TypeScript interfaces
        ├── i18n/              # i18next setup + EN/FR locale files
        ├── hooks/             # useActivityFeed, useCravingChat (WebSocket), usePresenceHeartbeat, useNoindex
        ├── components/
        │   ├── Navbar.tsx     # Responsive nav; feature-gated links; admin-only Settings + Audit
        │   ├── Footer.tsx
        │   ├── TournamentBracket.tsx
        │   ├── ProRataTable.tsx
        │   ├── ChecklistSection.tsx  # Packing checklist widget (event detail page)
        │   ├── CravingChatSection.tsx # Chat bubble list — mentions, replies, reactions, pin, search (Hub + standalone page)
        │   ├── MiniGames.tsx        # Game picker + embedded game + leaderboard (Arena tab)
        │   ├── AnnouncementsManager.tsx # Admin: compose/expire the PA banner
        │   ├── KioskManager.tsx      # Admin: mint/revoke the kiosk token
        │   ├── MediaReactions.tsx    # Emoji reactions (shared by Media and My Setup)
        │   └── ui/            # QRModal, Lightbox, DiscordButton, LanguageToggle, …
        └── pages/
            ├── Login.tsx          # Nickname/email + password, invite quick-entry, Discord SSO
            ├── Register.tsx       # Invite code validation, event context, RSVP dates, Discord SSO
            ├── ForgotPassword.tsx # Request a reset link by email
            ├── ResetPassword.tsx  # Set a new password from a reset token
            ├── DiscordComplete.tsx # OAuth2 landing — reads JWT from URL fragment, then redirects
            ├── Dashboard.tsx      # Crew roster, activity feed, hall of fame, inline Craving Chat
            ├── CravingChatPage.tsx # Standalone full-width chat page, reachable from the Navbar icon
            ├── Profile.tsx        # Avatar, t-shirt, roles, Discord link, My Setup, upcoming events
            ├── PlayerProfile.tsx  # A crewmate's public-in-app profile (setup, sponsors, stats)
            ├── Events.tsx         # RSVP with dates, capacity display, admin invite codes
            ├── EventDetailPage.tsx # Gear, Checklist, Planning, Sponsors for one event
            ├── Planning.tsx       # Calendar of the LAN: select a slot to lock or propose, answer proposals
            ├── Finances.tsx       # Expenses + pro-rata CSV export
            ├── Prizes.tsx         # Per-event prize board (photo + description)
            ├── Tournaments.tsx    # Round-robin standings + seeding UI
            ├── Streams.tsx        # Clip + channel embeds, live badge, chat toggle
            ├── Media.tsx          # Event filter, reactions, bulk delete, video thumbnails
            ├── RecapPage.tsx      # Post-event highlight page (+ SharedRecapPage, token-based)
            ├── SharedSetupPage.tsx # Public "My Setup" view via share token
            ├── Kiosk.tsx          # Token-authorized, read-only projector display
            ├── Settings.tsx       # Admin: Twitch + Discord SSO, SMTP, currency, feature toggles, backup
            └── AuditLog.tsx       # Admin: audit trail
│
└── desktopapp/                # Windows tray client (Tauri) — see "Desktop App" above
    ├── ui/                     # the embedded shell — server-URL screen, tray settings panel
    └── src-tauri/              # Rust: window/tray, activity polling, Discord SSO, auto-updater
```

---

## Localization

The entire UI ships in **English and French**, switchable from the navbar (and the Login/Register
pages for guests). Language choice persists to `localStorage`. Translations live in
`frontend/src/i18n/locales/{en,fr}.json`, and CI enforces full key parity between the two via
`scripts/check_i18n_parity.py`.

---

## License

Released under the **GNU Affero General Public License v3.0** — see [LICENSE](../LICENSE).
(Versions up to 1.3.2 were GPL-2.0; the move to AGPL-3.0 starts with 1.3.3.)
