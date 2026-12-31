<div align="center">

<img src="assets/images/favicon_LPM.png" alt="Logo LAN Party Manager" width="180" height="180" />

# LAN Party Manager

**Une app gratuite, libre et auto-hébergée pour les bandes d'amis (6 à 30 joueurs) qui organisent leurs LAN :**
invitations, tournois, partage des frais au prorata des nuits, plan de salle 3D, photos et écran projecteur — sur un Raspberry Pi, sans compte chez personne.

[![Version](https://img.shields.io/badge/version-1.9.2-FF3D00?style=flat-square)](https://github.com/ChrisBoardoo/Lan-Party-Manager/releases/latest)
[![Licence](https://img.shields.io/badge/licence-AGPL--3.0-4C566A?style=flat-square)](LICENSE)
[![Plateforme](https://img.shields.io/badge/plateforme-amd64%20%7C%20arm64%20(Pi%204%2F5)-555?style=flat-square)](#installation-5-minutes)
[![Docker](https://img.shields.io/badge/Docker-multi--arch-2496ED?style=flat-square&logo=docker&logoColor=white)](https://hub.docker.com/r/crosswax/lanpartymanager-backend)
[![i18n](https://img.shields.io/badge/i18n-FR%20%7C%20EN-3B82F6?style=flat-square)](#)

[Site web](https://lanpartymanager.com/fr/) · [Catalogue de 205 jeux multijoueurs](https://lanpartymanager.com/fr/games/) · [Guides & Outils](https://lanpartymanager.com/fr/guides/) · [Discussions](https://github.com/ChrisBoardoo/Lan-Party-Manager/discussions) · [Docker Hub](https://hub.docker.com/r/crosswax/lanpartymanager-backend) · [Doc technique](docs/README_FR.md) · [English version](README.md)

</div>

---

<p align="center">
  <img src="docs/screenshots/lpm-hub-desktop.webp" alt="Hub LAN Party Manager sur desktop" width="100%" />
</p>

## Pour qui (et pas pour qui)

On organise des LAN entre amis **depuis 2015**, et on en avait marre de jouer au *Simulateur de Tableur* entre Tricount, Challonge, WhatsApp et trois fils Discord.

| LAN Party Manager **est** fait pour | LAN Party Manager **n'est PAS** fait pour |
|---|---|
| Les bandes privées de **6 à 30 amis** qui organisent leurs week-ends LAN | Les LAN publiques de 300 places avec billetterie payante (regarder **BYCEPS** ou **Eventula**) |
| L'auto-hébergement simple en **Docker + SQLite** (Raspberry Pi 4/5 ou n'importe quel PC) | Un service SaaS : pas d'offre payante, pas d'abonnement, zéro télémétrie |
| Les groupes qui utilisent déjà **Discord** (connexion SSO et annonces intégrées) | Remplacer Discord : gardez vos salons vocaux là où ils sont |

## Ce qu'il y a dans la boîte

Chaque module optionnel se désactive dans les réglages Admin (4 préréglages rapides : *Première LAN* — recommandé pour démarrer — *Essentiel*, *LAN entre amis* et *Crew complète*) pour garder l'app aussi simple que souhaité.

| | |
|---|---|
| 🎟️ **Invitations & RSVP** | Codes d'invitation et QR révocables par événement. Les dates d'arrivée/départ alimentent tout le reste. |
| 💸 **Trésorerie au prorata** | Saisissez les dépenses ; chacun paie au prorata des *nuits réellement passées*. Export complet inclus. |
| 🏆 **6 formats de tournois** | Élimination simple et double, Poules → Playoffs, Round-Robin, Suisse et Grand Prix FFA (BO1/BO3/BO5, finales personnalisées, pronostics XP). |
| 🗺️ **Plan de salle 3D** | Dessinez votre salle à l'échelle, placez tables/switchs/projecteur, configurez 1–2 écrans (22"–55") par poste, réservez en 2D/3D et faites le check-in Jour J. |
| 📺 **Kiosque grand écran** | Page projecteur sécurisée par jeton : matchs en direct, classements, plan 3D, `#LoveWall` photo, soundboard et remise des trophées avec confettis. |
| 📸 **Médias, Wrapped & Logistique** | Galerie photo/vidéo partagée, poster LAN Wrapped exportable en PNG, planning agenda, matériel, courses, repas & chefs, covoiturage avec compteur de coffres PC. |
| 🔥 **Vie du crew toute l'année** | Craving Chat, WAN Warm-Ups, 100 succès, Bingo LAN, échecs asynchrones + bots 400–1600 Elo, cartes Souvenirs et [catalogue de 205 jeux multijoueurs](https://lanpartymanager.com/fr/games/). |

Bilingue **FR/EN** au choix de chaque joueur. Installable en **PWA mobile** (iOS/Android avec notifications Web Push).

## Captures d'écran

| Plan de salle 3D & réservation de sièges | Kiosque grand écran (`#LoveWall` & Live) |
|---|---|
| <img src="docs/screenshots/lpm-floorplan-3d-desktop.webp" alt="Plan de salle 3D interactif" width="100%" /> | <img src="docs/screenshots/lpm-kiosk-desktop.webp" alt="Kiosque projecteur grand écran" width="100%" /> |

| Desktop — QG de la LAN & Logistique | PWA Mobile — Hub & Vue LAN |
|---|---|
| <img src="docs/screenshots/lpm-lan-event-desktop.webp" alt="Vue LAN sur desktop" width="100%" /> | <img src="docs/screenshots/lpm-hub-mobile.webp" alt="Hub sur PWA mobile" width="48%" /> <img src="docs/screenshots/lpm-lan-event-mobile.webp" alt="Vue LAN sur PWA mobile" width="48%" /> |

## Essayer en 1 commande (Démo pré-remplie)

Envie de tester une bande de 8 joueurs, deux LAN, un plan 3D, un bracket BO3, des dépenses au prorata et des courbes de stats sans toucher à vos données ?

```bash
git clone https://github.com/ChrisBoardoo/Lan-Party-Manager.git && cd Lan-Party-Manager
docker compose -f docker-compose.demo.yml up --build
```

Ouvrez **http://localhost:3001** et connectez-vous en **`Nova`** (admin) ou **`Mizu`** (trésorier) avec le mot de passe **`lanparty-demo`**.
Pour tout nettoyer ensuite : `docker compose -f docker-compose.demo.yml down -v`.

## Installation (~5 minutes)

Il vous suffit de [Docker](https://docs.docker.com/get-docker/). Un portable, un NAS ou un **Raspberry Pi 4/5** suffisent — images multi-arch `linux/amd64` et `linux/arm64`, avec SQLite (aucun serveur de base de données à administrer).

### Option A — Docker Compose

```bash
mkdir lanpartymanager && cd lanpartymanager
```

Créez `docker-compose.yml` :

```yaml
services:
  backend:
    image: crosswax/lanpartymanager-backend:latest
    # Pas de ports: — le Nginx du frontend le joint via le réseau Docker.
    volumes:
      - ./data:/app/data        # Base SQLite (persistée)
      - ./uploads:/app/uploads  # Avatars, médias, miniatures vidéo (persistés)
    environment:
      # Facultatif : vide, LPM génère sa propre clé au premier démarrage
      # et la garde dans ./data/secret_key.
      SECRET_KEY: ${SECRET_KEY:-}
      DATABASE_URL: sqlite:///./data/lanparty.db
      UPLOAD_DIR: /app/uploads
    restart: unless-stopped

  frontend:
    image: crosswax/lanpartymanager-frontend:latest
    ports:
      - "3001:80"
    environment:
      # D'où votre reverse proxy (Nginx Proxy Manager, Caddy…) se connecte.
      # La valeur par défaut couvre un proxy Docker sur la même machine.
      LPM_TRUSTED_PROXIES: "172.16.0.0/12"
    volumes:
      - ./uploads:/app/uploads  # Nginx sert les uploads directement
    depends_on:
      - backend
    restart: unless-stopped
```

```bash
docker compose up -d
```

Ouvrez **http://localhost:3001** — le **premier compte créé devient admin**. Tous les suivants entrent avec un code ou QR d'invitation révocable.

### Option B — Stack Portainer

Collez le même YAML dans une stack Portainer en remplaçant `SECRET_KEY: ${SECRET_KEY:-}` par `SECRET_KEY: ""` (Portainer n'interprète pas la syntaxe shell `${VAR:-}`). Laisser `SECRET_KEY` vide permet à LPM de générer et persister sa propre clé dans `./data/secret_key` (ne collez jamais une clé d'exemple trop courte : le backend refuse tout ce qui fait moins de 16 caractères).

### Sauvegardes & Mise à jour

- **Sauvegardes :** archive complète (SQLite + uploads) et restauration en un clic dans **Paramètres → Données & Sauvegardes**, plus synchro cloud chiffrée optionnelle via `rclone`.
- **Mise à jour :** faites une sauvegarde puis mettez à jour — les migrations Alembic s'appliquent automatiquement au démarrage :

```bash
docker compose pull && docker compose up -d
```

## App Desktop Windows (optionnelle) 🖥️

Un client léger Tauri/Rust en barre des tâches connecté à **votre** instance — totalement facultatif :

- Notifications natives Windows pour les matchs, annonces, chat et trophées.
- Suivi automatique local des parties terminées sur **League of Legends** (LCU locale), **Counter-Strike 2** (Valve GSI officiel sur `127.0.0.1`) et **World of Warships** — aucune lecture mémoire, aucune injection, toutes les stats restent chez vous.
- Empreinte RAM minimale pendant les parties, mises à jour automatiques intégrées.

**[Télécharger l'installeur Windows (.msi) →](https://lanpartymanager.com/fr/#desktop)**

> **Windows SmartScreen & vérification d'intégrité :** LPM étant un projet libre gratuit sans certificat Authenticode payant, Windows SmartScreen peut afficher *« Windows a protégé votre ordinateur »* au premier lancement (cliquez sur **Informations complémentaires → Exécuter quand même**).
> SHA-256 de `LPM_Desktop_v1.8.0_x64.msi` : `a91bcb594bafa58d623eb01b58d4f35943ed79ff6e95f8894ecb9372ffd9c882`

## Aller plus loin

- **Documentation technique complète** (configuration, API, rôles, calcul du prorata, dépannage) : **[docs/README_FR.md](docs/README_FR.md)**
- **FAQ franche** (« Pourquoi SQLite ? », « Code assisté par IA ? », « Où est le piège ? ») : **[lanpartymanager.com/fr/#faq](https://lanpartymanager.com/fr/#faq)**
- **Politique de sécurité & signalement privé :** **[SECURITY.md](SECURITY.md)**

## Support, Issues & Contributions

- **Questions & « Montrez votre LAN » :** [GitHub Discussions](https://github.com/ChrisBoardoo/Lan-Party-Manager/discussions)
- **Bugs & suggestions :** [Ouvrir une Issue](https://github.com/ChrisBoardoo/Lan-Party-Manager/issues/new/choose) — délai de réponse visé : **48 heures**.
- **Proposer un jeu pour le catalogue (205 jeux multijoueurs) :** utilisez le formulaire **[Propose a LAN Game](https://github.com/ChrisBoardoo/Lan-Party-Manager/issues/new?template=propose_game.yml)**.
- **À propos des Pull Requests :** ce dépôt public reçoit un instantané propre à chaque version (le développement se fait en privé), les PR ne peuvent donc pas être fusionnées telles quelles. Voir **[CONTRIBUTING.md](CONTRIBUTING.md)** et **[CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)**.

## Licence

**AGPL-3.0** — voir [LICENSE](LICENSE). Gratuit pour toujours, sans offre payante ni télémétrie. Vos données tiennent dans un fichier SQLite et un dossier d'images chez vous : si vous arrêtez d'utiliser LPM, vous gardez tout.

---

<div align="center">

Créé par **CrossWax** ([GitHub : `ChrisBoardoo`](https://github.com/ChrisBoardoo) · [Docker Hub : `crosswax`](https://hub.docker.com/u/crosswax) · [lanpartymanager.com](https://lanpartymanager.com/fr/)) avec une bande de 8 habitués de LAN.<br/>
En production sur un Raspberry Pi depuis l'été 2026 — développé avec l'aide de [Claude Code](https://claude.com/claude-code) depuis juillet 2026, appuyé par des tests automatisés et une revue de sécurité mensuelle.

</div>
