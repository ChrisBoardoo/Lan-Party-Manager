<div align="center">

<img src="assets/images/favicon_LPM.png" alt="LAN Party Manager logo" width="180" height="180" />

# LAN Party Manager

**Free, open-source, self-hosted app for groups of friends (6–30 players) who run their own LAN parties:**
invites, brackets, cost splitting by nights stayed, 3D seating, photos, and a projector screen — on a Raspberry Pi, with no account anywhere.

[![Version](https://img.shields.io/badge/version-1.9.0-FF3D00?style=flat-square)](https://github.com/ChrisBoardoo/Lan-Party-Manager/releases/latest)
[![License](https://img.shields.io/badge/license-AGPL--3.0-4C566A?style=flat-square)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-amd64%20%7C%20arm64%20(Pi%204%2F5)-555?style=flat-square)](#get-it-running-5-minutes)
[![Docker](https://img.shields.io/badge/Docker-multi--arch-2496ED?style=flat-square&logo=docker&logoColor=white)](https://hub.docker.com/r/crosswax/lanpartymanager-backend)
[![i18n](https://img.shields.io/badge/i18n-EN%20%7C%20FR-3B82F6?style=flat-square)](#)

[Website](https://lanpartymanager.com) · [Multiplayer Games Catalog (205)](https://lanpartymanager.com/games/) · [Guides & Tools](https://lanpartymanager.com/guides/) · [Discussions](https://github.com/ChrisBoardoo/Lan-Party-Manager/discussions) · [Docker Hub](https://hub.docker.com/r/crosswax/lanpartymanager-backend) · [Technical Docs](docs/README.md) · [Version française](README_FR.md)

</div>

---

<p align="center">
  <img src="docs/screenshots/lpm-hub-desktop.webp" alt="LAN Party Manager Hub on desktop" width="100%" />
</p>

## Who it's for (and who it's not for)

We've been running friend-group LAN parties **since 2015**, and got tired of playing *Spreadsheet Simulator* across Tricount, Challonge, WhatsApp, and three Discord threads.

| LAN Party Manager **is** for | LAN Party Manager **is NOT** for |
|---|---|
| Private crews of **6 to 30 friends** running their own weekend LANs | Public 300-seat LANs needing paid ticketing & checkout (check out **BYCEPS** or **Eventula**) |
| Self-hosters who want one **Docker + SQLite** box (Raspberry Pi 4/5 or any PC) | A hosted SaaS — there is no cloud tier, no subscription, and zero telemetry |
| Crews who already use **Discord** (LPM connects to it with SSO & announcements) | A Discord replacement — keep your voice channels where they are |

## What's in the box

Every optional module can be switched off in Admin Settings (4 quick presets: *First LAN* — recommended for new installs — *Essential*, *Friends LAN*, and *Full Crew*) so your instance stays as minimal or playful as your crew wants.

| | |
|---|---|
| 🎟️ **Invites & RSVP** | Revocable per-event invite codes & QR links. Arrival/departure dates feed everything else. |
| 💸 **Pro-rata Treasury** | Log shared expenses; everyone pays strictly for the *nights they actually stayed*. Exportable audit trail. |
| 🏆 **6 Tournament Formats** | Single & Double Elimination, Groups → Playoffs, Round-Robin, Swiss, and Grand Prix FFA (BO1/BO3/BO5, custom finals, XP predictions). |
| 🗺️ **3D Venue Floorplan** | Draw your room to scale, place tables/switches/projectors, configure 1–2 monitors (22"–55") per seat, book seats in 2D/3D, and check in on Day-D. |
| 📺 **Big-Screen Kiosk** | Token-authorized projector mode: live matches, standings, 3D room view, `#LoveWall` photo drops, soundboard jingles, and trophy ceremonies with confetti. |
| 📸 **Media, Wrapped & Logistics** | Shared photo/video vault, post-LAN Wrapped poster (PNG export), calendar planning, gear pledges, groceries, meals & chefs, and carpool with PC trunk counters. |
| 🔥 **Year-round Crew Life** | Craving Chat, WAN Warm-Ups, 100 achievements, LAN Bingo, async chess + 400–1600 Elo bots, collectible Souvenir cards, and a [205-game multiplayer catalog](https://lanpartymanager.com/games/). |

Bilingual **EN/FR**, chosen per player. Installable as a **mobile PWA** (iOS/Android with Web Push).

## Screenshots

| 3D Venue Floorplan & Seating | Big-Screen Kiosk (`#LoveWall` & Live Mode) |
|---|---|
| <img src="docs/screenshots/lpm-floorplan-3d-desktop.webp" alt="Interactive 3D venue floorplan" width="100%" /> | <img src="docs/screenshots/lpm-kiosk-desktop.webp" alt="Big-screen projector Kiosk" width="100%" /> |

| Desktop — LAN HQ & Logistics | Mobile PWA — Hub & LAN View |
|---|---|
| <img src="docs/screenshots/lpm-lan-event-desktop.webp" alt="LAN event HQ on desktop" width="100%" /> | <img src="docs/screenshots/lpm-hub-mobile.webp" alt="Hub on mobile PWA" width="48%" /> <img src="docs/screenshots/lpm-lan-event-mobile.webp" alt="LAN view on mobile PWA" width="48%" /> |

## Try it in 1 command (Demo with sample data)

Want to click through an 8-player crew, two LANs, a 3D room layout, a BO3 bracket, pro-rata expenses, and stats curves without touching your own data?

```bash
git clone https://github.com/ChrisBoardoo/Lan-Party-Manager.git && cd Lan-Party-Manager
docker compose -f docker-compose.demo.yml up --build
```

Open **http://localhost:3001** and sign in as **`Nova`** (admin) or **`Mizu`** (treasurer) with password **`lanparty-demo`**.
When you're done, wipe everything cleanly with `docker compose -f docker-compose.demo.yml down -v`.

## Get it running (~5 minutes)

You only need [Docker](https://docs.docker.com/get-docker/). Any laptop, NAS, or **Raspberry Pi 4/5** is plenty — multi-arch images ship for `linux/amd64` and `linux/arm64`, and SQLite means zero external database to administer.

### Option A — Docker Compose

```bash
mkdir lanpartymanager && cd lanpartymanager
```

Create `docker-compose.yml`:

```yaml
services:
  backend:
    image: crosswax/lanpartymanager-backend:latest
    # No ports: — the frontend's Nginx reaches it over the Docker network.
    volumes:
      - ./data:/app/data        # SQLite database (persisted)
      - ./uploads:/app/uploads  # Avatars, media, video thumbnails (persisted)
    environment:
      # Optional: left empty, LPM generates its own key on first start
      # and keeps it in ./data/secret_key.
      SECRET_KEY: ${SECRET_KEY:-}
      DATABASE_URL: sqlite:///./data/lanparty.db
      UPLOAD_DIR: /app/uploads
    restart: unless-stopped

  frontend:
    image: crosswax/lanpartymanager-frontend:latest
    ports:
      - "3001:80"
    environment:
      # Where your reverse proxy (Nginx Proxy Manager, Caddy…) connects from.
      # The default covers a proxy running in Docker on the same host.
      LPM_TRUSTED_PROXIES: "172.16.0.0/12"
    volumes:
      - ./uploads:/app/uploads  # Nginx serves uploads directly
    depends_on:
      - backend
    restart: unless-stopped
```

```bash
docker compose up -d
```

Open **http://localhost:3001** — the **first account created becomes admin**. Everyone else joins with a revocable per-event invite code or QR.

### Option B — Portainer stack

Paste the same YAML as a Portainer stack, replacing `SECRET_KEY: ${SECRET_KEY:-}` with a literal `SECRET_KEY: ""` (Portainer does not expand `${VAR:-}` shell defaults). Leaving `SECRET_KEY` empty lets LPM generate and persist its own key in `./data/secret_key` (never paste a short example key: the backend rejects keys under 16 characters).

### Backups & Upgrading

- **Backups:** one-click full archive (SQLite DB + uploads) and one-click restore in **Settings → Data & Backups**, plus optional encrypted cloud sync via `rclone`.
- **Upgrading:** grab a backup first, then pull and recreate — Alembic migrations run automatically on startup:

```bash
docker compose pull && docker compose up -d
```

## Optional Windows Desktop App 🖥️

A lightweight Tauri/Rust tray client that wraps **your** instance — completely optional:

- Native desktop toasts for matches, announcements, chat, and trophies.
- Automatic local match tracking for **League of Legends** (local LCU), **Counter-Strike 2** (official Valve GSI on `127.0.0.1`), and **World of Warships** — zero memory reading, zero injection, all stats stay on your server.
- Minimal RAM footprint while gaming, with built-in auto-updates.

**[Download the Windows installer (.msi) →](https://lanpartymanager.com/#desktop)**

> **Windows SmartScreen & integrity check:** because LPM is a free indie open-source project without a paid Authenticode certificate, Windows SmartScreen may display *"Windows protected your PC"* on first launch (click **More info → Run anyway**).
> `LPM_Desktop_v1.8.0_x64.msi` SHA-256: `a91bcb594bafa58d623eb01b58d4f35943ed79ff6e95f8894ecb9372ffd9c882`

## Going deeper

- **Full technical docs** (configuration, API, roles, pro-rata math, troubleshooting): **[docs/README.md](docs/README.md)**
- **Honest FAQ** ("Why SQLite?", "Smells vibecoded?", "Where's the catch?"): **[lanpartymanager.com/#faq](https://lanpartymanager.com/#faq)**
- **Security policy & private reporting:** **[SECURITY.md](SECURITY.md)**

## Support, Issues & Contributing

- **Questions & "Show your LAN":** [GitHub Discussions](https://github.com/ChrisBoardoo/Lan-Party-Manager/discussions)
- **Bugs & feature ideas:** [Open an Issue](https://github.com/ChrisBoardoo/Lan-Party-Manager/issues/new/choose) — response target: **within 48 hours**.
- **Add a game to the 205-game multiplayer catalog:** use the **[Propose a LAN Game](https://github.com/ChrisBoardoo/Lan-Party-Manager/issues/new?template=propose_game.yml)** form.
- **About Pull Requests:** this public repository receives a clean snapshot of each release (development happens in a private repo), so PRs cannot be merged as-is. See **[CONTRIBUTING.md](CONTRIBUTING.md)** and **[CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)**.

## License

**AGPL-3.0** — see [LICENSE](LICENSE). Free forever, no paid tier, no telemetry. Your data is a SQLite file and an uploads folder on your own machine — if you ever stop using LPM, you keep everything.

---

<div align="center">

Made by **CrossWax** ([GitHub: `ChrisBoardoo`](https://github.com/ChrisBoardoo) · [Docker Hub: `crosswax`](https://hub.docker.com/u/crosswax) · [lanpartymanager.com](https://lanpartymanager.com)) with a crew of 8 LAN regulars.<br/>
Running in production on a Raspberry Pi since summer 2026 — built with AI assistance ([Claude Code](https://claude.com/claude-code) since July 2026), backed by automated tests and monthly security reviews.

</div>
