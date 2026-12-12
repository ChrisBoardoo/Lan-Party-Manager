<div align="center">

<img src="../assets/images/favicon_LPM.png" alt="Logo LAN Party Manager" width="200" height="200" />

# LAN Party Manager

**Gestion d'événements auto-hébergée pour LAN parties** — invitations, tournois, trésorerie,
médias et streams en direct, le tout sur votre propre matériel. D'un Raspberry Pi à un NUC.

[![Version](https://img.shields.io/badge/version-1.6.0-FF3D00?style=flat-square)](#)
[![Licence](https://img.shields.io/badge/licence-AGPL--3.0-4C566A?style=flat-square)](../LICENSE)
[![Plateforme](https://img.shields.io/badge/plateforme-amd64%20%7C%20arm64%20(Pi%204%2F5)-555?style=flat-square)](#)
[![Docker](https://img.shields.io/badge/Docker-multi--arch-2496ED?style=flat-square&logo=docker&logoColor=white)](https://hub.docker.com/r/crosswax/lanpartymanager-backend)
[![i18n](https://img.shields.io/badge/i18n-EN%20%7C%20FR-3B82F6?style=flat-square)](#localisation)

[![FastAPI](https://img.shields.io/badge/FastAPI-009688?style=flat-square&logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com/)
[![Python](https://img.shields.io/badge/Python-3.11-3776AB?style=flat-square&logo=python&logoColor=white)](https://www.python.org/)
[![React](https://img.shields.io/badge/React-18-61DAFB?style=flat-square&logo=react&logoColor=black)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-06B6D4?style=flat-square&logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)
[![SQLite](https://img.shields.io/badge/SQLite-003B57?style=flat-square&logo=sqlite&logoColor=white)](https://www.sqlite.org/)

**Français** · [English](README.md)

</div>

---

Une application unique, privée et auto-hébergée pour tout ce dont une LAN party a besoin : protéger
l'inscription derrière des codes d'invitation par événement, gérer les RSVP avec dates d'arrivée et
de départ, organiser des tournois à élimination directe et en toutes rondes, répartir les frais
partagés au prorata, mettre en avant des streams Twitch, rassembler une galerie photo/vidéo partagée
et conserver un journal d'activité et d'audit complet — le tout en **français et en anglais**. Aucun
compte cloud, aucune télémétrie, aucun abonnement. Les données de votre équipe restent sur votre machine.

## Sommaire

- [Fonctionnalités](#fonctionnalités)
- [Stack technique](#stack-technique)
- [Démarrage rapide](#démarrage-rapide)
- [Configuration](#configuration)
- [Développement](#développement)
- [Référence API](#référence-api)
- [Rôles et permissions](#rôles-et-permissions)
- [Répartition des coûts au prorata](#répartition-des-coûts-au-prorata)
- [Dépannage](#dépannage)
- [Application de bureau (Windows)](#application-de-bureau-windows)
- [Structure du projet](#structure-du-projet)
- [Localisation](#localisation)
- [Licence](#licence)

---

## Fonctionnalités

| | |
|---|---|
| **Connexion flexible** | Connectez-vous avec **votre pseudo ou votre e-mail** ; **SSO Discord** optionnel pour une connexion et une inscription en un clic ; **mot de passe oublié / réinitialisation** en libre-service par e-mail (SMTP). Les joueurs lient/délient Discord depuis leur profil ; les admins le configurent dans les Réglages. |
| **Gestion de l'équipe** | Inscription protégée par un code d'invitation par événement (6 caractères, places liées à la capacité de l'événement) ; profils, tailles de t-shirt, avatars WebP, pages de profil joueur. |
| **Calendrier des LAN** | Planifiez des événements avec dates, lieu, description et capacité optionnelle ; RSVP avec dates d'arrivée/départ bornées à la fenêtre de l'événement et décompte en direct des participants ; code d'invitation partageable par QR pour chaque événement ; **ajout au calendrier** (lien Google Agenda ou fichier `.ics`) pour chaque événement. |
| **Craving Chat** | Un seul chat pour toute la crew, toute l'année : chaque membre actif y écrit, le fil garde tout son historique (les messages plus anciens se chargent en remontant) et marque le début de chaque LAN. Réponses, modification de ses messages pendant 10 minutes, une réaction emoji par personne, auto-complétion des @mentions sur toute la crew, aperçus de liens, un message épinglé par un admin, indicateur « en train d'écrire… » en direct et recherche dans les messages. Photos et GIF (une photo est réencodée sans ses métadonnées : l'endroit où elle a été prise ne sort jamais ; un GIF est gardé tel quel, 12 Mo au plus) et sondages rapides (2 à 6 choix, un vote chacun, des compteurs seulement). Un compteur de non-lus sur l'icône Chat, une ligne « Nouveaux messages », « vu par N » sous son dernier message et, si on le demande, une notification pour chaque message (une toutes les 10 minutes au plus). Au téléphone : appui long pour le menu d'un message, glisser vers la droite pour répondre. Des raccourcis comme `<3`, `:)`, `xD` ou `:rofl:` s'affichent en emoji. Activé par défaut ; un admin peut le désactiver. Jusqu'à la 1.6.0, chaque LAN avait son salon, ouvert autour d'elle à ses participants : ces salons se lisent maintenant comme un seul fil. |
| **Planification (vue calendrier)** | Un calendrier des jours de la LAN, de 10:00 à 04:00 par demi-heure : sélectionnez un créneau pour le **verrouiller** ou le **proposer au vote**, et la crew répond « Je joue » / « Pas dispo » — dans les limites de la présence de chacun. Les créneaux se déplacent et s'étirent ; les propositions en attente sont listées sous le calendrier. Deux bascules indépendantes (proposer / voter) ; les deux coupées = seuls les admins planifient. Optionnel. |
| **Matériel BYO** | « Qui apporte quoi » par événement : les membres **annoncent** le matériel qu'ils apportent, les admins publient des **demandes** (« il nous faut un 4ᵉ écran ») qu'un membre peut **réclamer**, et un casier de matériel personnel reprend le kit habituel d'un membre en un clic pour le prochain événement. Optionnel. |
| **Checklist de préparation** | Une checklist de préparation **privée**, par membre et par événement — 9 objets pré-remplis (ordinateur, écran, câbles, casque…) plus jusqu'à 10 champs personnalisés, avec reprise en un clic de « votre liste habituelle » depuis le dernier événement. Personne d'autre que le propriétaire ne peut jamais la voir, pas même un admin. Optionnel. |
| **Mini-Jeux** | Jeux d'arcade intégrés avec un **classement persistant par joueur**, pour faire revenir le crew entre deux LAN. Livré avec *Neon Survivor* (un roguelite) ; le schéma est multi-jeux, d'autres peuvent donc être ajoutés sans migration. Seules les parties solo sont classées — une partie coop à deux dure mécaniquement plus longtemps. Les scores sont vérifiés côté serveur contre un jeton de partie et le temps réellement écoulé. Optionnel. |
| **Duels (échecs)** | Les membres se défient aux **échecs, un coup à la fois**, depuis la page des Mini-Jeux : une demi-heure si les deux sont là, plusieurs jours sinon. **Une partie à la fois** par membre, et jusqu'à 3 défis en attente. Pas de pendule : chaque coup a 1, 3 ou 7 jours (choisi au défi) ; passé ce délai, celui qui attend peut réclamer la victoire, et après 14 jours sans coup la partie se ferme seule, gagnée par celui qui a perdu le moins de pièces. Le serveur arbitre chaque coup d'un duel, et tout membre peut regarder une partie. Un classement range la crew (1 point par victoire, ½ par nulle), le Hub montre à qui c'est de jouer, et la fiche de chaque joueur son bilan. Une victoire rapporte 35 XP, jusqu'à 175 XP (cinq victoires) par mois (une partie de moins de 5 coups chacun ne paie que si elle finit par un mat), et un coup compte comme l'action du jour pour le booster quotidien. Les membres peuvent aussi jouer contre **l'ordinateur** : une échelle de bots de 400 à 1600, qui jouent dans le navigateur (aucun moteur sur le serveur). Tu gagnes, tu montes ; tu perds, tu descends. Seul l'Elo du joueur bouge (ni bilan, ni XP, ni booster, rien dans le fil), visible dans le second onglet du classement et sur la fiche de chaque joueur. La partie est gardée sur l'appareil, un rechargement la reprend ; en lancer une autre compte perdue celle qui était ouverte. Optionnel, et demande que les Mini-Jeux soient activés. |
| **Ludothèque et recherche de jeux** | Chaque membre tient sa ludothèque (favoris, nombre de joueurs, liste de souhaits), importable depuis un compte Steam lié. La recherche classe les coéquipiers par jeux en commun et liste ce que tout un groupe possède (et, dès trois joueurs, ce qui ne manque qu'à l'un d'eux, avec son nom), pour une session qui démarre sans le tour de « qui l'a ? » ; les joueurs de la LAN se cochent d'un geste. « Tirer au sort », en haut de l'onglet, choisit ensuite l'un de ces jeux après un court défilement, visible seulement par celui qui tire. Optionnel. |
| **Riot ID et stats LoL** | Les membres renseignent leur Riot ID ; l'application de bureau capture les parties de League of Legends jouées pendant une LAN, et la page Jeux affiche les stats par événement et globales. Les envois sont limités et bornés, une partie ne compte pour un membre que si sa propre application l'a envoyée, et un admin peut retirer une partie qui ne devrait pas compter. Optionnel. |
| **Temps de jeu** | L'application de bureau reconnaît les jeux lancés sur le PC d'un membre (bibliothèques Steam et Epic, plus une liste de jeux connus servie par l'instance) et compte le temps passé dans chacun pendant une LAN. Jeux › Temps de jeu affiche les totaux par jeu et par membre, qui joue en ce moment, et les jours × heures de la LAN. Seul le nom du jeu quitte le PC ; chaque membre peut couper le comptage, cacher ce à quoi il joue, ou compter aussi hors LAN. Pas d'XP. Optionnel. |
| **Suivi jeux** | Les matchs d'autres jeux, envoyés par l'application de bureau et affichés dans Jeux › Suivi jeux : le classement de chaque membre, les records et les matchs eux-mêmes, par LAN ou au global. **World of Warships** est le premier jeu : l'application envoie le fichier de la bataille dès qu'elle commence, donc le classement compte les batailles et les navires que chacun a le plus joués (pas encore de résultat ni de dégâts — le fichier est écrit avant la bataille). Chaque membre ajoute son pseudo en jeu sur son profil ; les joueurs croisés en matchmaking ne sont jamais enregistrés, une salle d'entraînement garde tout le crew. Les noms des navires viennent de l'API Wargaming, avec la clé d'un admin (en écriture seule, noms gardés en mémoire seulement). Un interrupteur par jeu, éteint par défaut. |
| **XP et niveaux** | XP et niveaux du crew dérivés à la lecture des tournois, des présences, du chat et des médias — rien n'est stocké, rien à migrer — avec un classement sur le Hub et le détail sur chaque profil. Un tournoi ne rapporte d'XP que si les deux camps ont des comptes liés. Optionnel. Sous un drapeau à part, désactivé par défaut, l'XP à dépenser achète un cadre d'avatar (holo 200, or 250, arc-en-ciel 300 — les reflets des cartes Souvenirs) dont les couleurs tournent lentement autour de l'avatar, et avec lui une couleur pour le pseudo, dans une palette vérifiée pour le contraste : acheté une fois, gardé pour toujours, le niveau ne bouge pas ; visible sur les profils, dans le chat, les classements, le Hub et le kiosque. |
| **Cartes à collectionner et boosters** | Dépensez de l'XP en boosters qui révèlent des cartes du crew (l'Épique toujours en dernier) ; la collection de chaque membre est une vitrine que tout le crew peut parcourir. Achat et ouverture sont atomiques — un double clic ne dépense jamais deux fois. Optionnel, nécessite l'XP. Les membres peuvent aussi échanger leurs doublons — offres, Bourse du crew, suggestions — sous un drapeau à part, désactivé par défaut. Un échange qui apporte à l'un des deux une carte qu'il n'avait pas rapporte 50 XP à chacun, cinq échanges par mois ; un aller-retour n'apporte rien à personne et ne rapporte rien. Sous un autre drapeau, désactivé par défaut, un membre recycle un doublon de carte commune contre 25 XP à dépenser (dix payés par mois, ensuite le recyclage range seulement ; un exemplaire de chaque carte reste toujours, les Épiques ne se recyclent pas, le niveau ne bouge jamais). La première action de chaque jour avec le crew (toute interaction : un message, une réaction, une photo envoyée, une réponse à une invitation, une proposition ou un vote de planning, un échange accepté, un défi ou un coup aux échecs, un « J'en ai un » sur le merch ; ouvrir l'app ne compte pas) rapporte un booster de 2 cartes, tiré là où il manque le plus de cartes à ce membre : un deck Souvenirs verrouillé ou les Joueurs de la dernière LAN, selon les cartes qui lui manquent (les normales d'abord, puis les Épiques ; uniquement des Joueurs tant qu'aucun deck n'est verrouillé). La chance d'Épique reste de 3 %. Plus rien une fois les deux complets, Épiques comprises. |
| **Contrat mensuel** | Une série d'objectifs pour le mois, qui rapporte de l'XP une fois le nombre requis atteint, avec la progression de chaque membre calculée à partir de ce qu'il fait déjà. Optionnel, nécessite l'XP. |
| **Trophées et votes** | Des trophées définis par le crew et décernés par événement — par vote des participants (ouverture, clôture, relance des retardataires, révélation) ou par un admin. Les brouillons restent réservés aux admins jusqu'à la révélation. Les trophées d'un membre font sa vitrine, LAN par LAN, juste après son XP, avec le nombre de trophées sous son pseudo (et un mot d'encouragement sur sa propre vitrine encore vide). Un trophée révélé reste gagné : pour le retirer, ou supprimer la LAN où il a été gagné, il faut d'abord annuler sa révélation. Optionnel. |
| **Courses** | Une liste de courses par événement : les participants ajoutent des articles, désignent qui achète, cochent ce qui est acheté, ou importent toute une liste d'un coup. Optionnel. |
| **WiFi invités (QR)** | Les admins saisissent une fois le SSID, la sécurité et le mot de passe du lieu ; la page de l'événement et le kiosque affichent un QR code WiFi à scanner. Un SSID vide le masque. |
| **Serveurs de jeu** | Les admins listent les serveurs de la crew dans *Paramètres → Serveurs de jeu* : le jeu (choisi dans le catalogue partagé, ou tapé : un nouveau titre y entre), l'adresse et le port, et au besoin un nom, le mot de passe du serveur et la LAN à laquelle il est réservé. La page de chaque LAN à venir affiche les serveurs permanents et les siens, avec un bouton pour copier et, pour les jeux que Steam sait rejoindre, un bouton **Rejoindre** (`steam://connect`, masqué sur téléphone). Les membres connectés voient le mot de passe ; le kiosque affiche les serveurs sans lui. LPM ne contacte jamais les serveurs. 50 serveurs au plus ; chaque modification est dans le journal d'audit (jamais le mot de passe). Optionnel. |
| **Merch** | Une vitrine du merch de la crew, accessible depuis le pied de page (et le menu du téléphone), jamais depuis la barre de navigation. Les admins ajoutent les articles dans *Paramètres → Merch* : nom, texte, prix indicatif « à partir de », lien vers le produit sur la boutique de la crew (https seulement) et jusqu'à 4 photos, réencodées sans métadonnées. La première est le devant, la deuxième le dos : les membres touchent l'article pour le retourner. **Commander sur …** ouvre la boutique dans un nouvel onglet : LPM ne vend rien, n'encaisse rien et ne voit aucune commande. Les membres peuvent dire **J'en ai un** ; l'article montre alors qui l'a. 50 articles au plus ; chaque modification d'un admin est dans le journal d'audit. Les admins peuvent remplir le catalogue avant de l'activer. Optionnel. |
| **Verrou des présences** | Dès le premier jour d'un événement, les membres ne peuvent plus changer leur réponse (409 avec un message clair) ; un trésorier ou un admin la fixe pour eux, avec trace d'audit et notification — le prorata repose ainsi sur les nuits réelles. |
| **Trésorerie** | Suivi des dépenses par catégorie, **répartition automatique au prorata** selon les nuits de présence, règlement entre pairs (P2P) avec transferts enregistrés (partiels, rattrapage) et plan figé, et export CSV en un clic. |
| **Lots** | Présentez les lots (photo + description) par événement pour récompenser les vainqueurs des tournois. Activer les Lots masque la Trésorerie — les équipes qui offrent des lots ne partagent généralement pas les dépenses. Optionnel. |
| **Sponsors** | Bannières de sponsors (image ou vidéo) avec lien cliquable, affichées sur les pages événement, tournois et profil joueur. Optionnel. |
| **Arène / Tournois** | Événements par équipe ou solo/individuel ; **arbres à élimination directe et toutes rondes** (classement V/D/N/Pts) ; têtes de série par équipe ; **tirage aléatoire des équipes** (taille fixe, relance à volonté, restants placés à la main) ; suivi des scores en direct ; **signalement des scores depuis le téléphone** (les joueurs signalent, l'organisateur confirme) ; vue plein écran de l'arbre pour la projection. |
| **Streams en direct** | Intégration des chaînes **et clips** Twitch ; statut en direct + nombre de spectateurs via l'API Twitch Helix ; iframe de chat optionnelle. |
| **Galerie média** | Espace photo/vidéo partagé ; envois taggés par événement ; **réactions en emoji** ; suppression groupée (admin) ; miniatures vidéo générées par ffmpeg ; lightbox intégrée. |
| **Ma configuration** | Une vitrine du PC gaming d'un membre sur son profil — composants, champs personnalisés, jusqu'à 5 photos, réactions en emoji des coéquipiers — avec un lien public optionnel qu'il crée et révoque lui-même. Optionnel. |
| **Rétrospective d'après-événement** | Page de temps forts générée automatiquement pour un événement terminé — champion, MVP, nuits passées, meilleures photos, dépenses et badges — dérivée à la volée depuis les autres fonctionnalités, rien n'est dupliqué. Lien de partage public optionnel (n'inclut jamais les montants). Optionnel. |
| **Kiosque / Grand écran** | Un affichage ambiant, en lecture seule, pour la salle de LAN, autorisé par un jeton révocable (aucune connexion personnelle sur l'écran partagé). Fait défiler activité, classements, streams et planning, plus le **#LoveWall** : dernières photos/vidéos révélées en animation, coup de cœur épinglé, emojis de réaction en direct, et un « drop » plein écran quand quelqu'un poste pendant la LAN (désactivable par un admin). Optionnel. |
| **Activité et Panthéon** | Fil des 20 événements les plus récents sur le tableau de bord, plus un classement des joueurs par taux de victoire issu des tournois terminés. |
| **Annonces et présence** | **Bannière PA** admin (info/alerte, expiration auto, relais Discord optionnel) affichée dans toute l'app ; la liste du HUB montre **qui est en ligne** via un heartbeat léger du navigateur. |
| **Journal d'audit** | Trace réservée aux admins des actions sensibles — création/suppression d'événement, suppression de tournoi, codes d'invitation, chaque écriture de dépense et de règlement, changements de rôle, désactivation/suppression de membre, réinitialisations de mot de passe, annonces, retrait d'une partie LoL — avec auteur et horodatage. |
| **Réglages admin** | Identifiants Twitch + SSO Discord, SMTP (e-mails de réinitialisation), devise, bascules d'activation par fonctionnalité, et sauvegarde en un clic de la BDD + envois au format `tar.gz`. |
| **Accès par rôle** | Rôles Admin, Trésorier et Utilisateur appliqués côté serveur pour chaque route — pas seulement masqués dans l'interface. |

### Pour quelle taille de LAN ?

LPM est conçu pour un crew de 10 à 50 personnes qui se retrouve quelques fois par an, et c'est là
qu'il est chez lui. Ce que disent les chiffres :

- Un Raspberry Pi 4 sur carte SD fait tourner toute la pile à cette taille avec de la marge : les
  écritures se comptent en quelques-unes par minute au pic d'une LAN, et SQLite en mode WAL en
  absorbe des centaines par seconde.
- L'XP, les cartes, la rétrospective et le panthéon sont dérivés à la lecture de ce que le crew fait
  déjà : ils n'ajoutent aucune ligne. Un crew de 20 reste à quelques mégaoctets de base après des
  années.
- À 250 personnes avec sponsors, ce qui cède en premier n'est pas la base : le worker uvicorn unique
  sur un Pi, le chat qui relaie chaque message à 250 connexions WebSocket, les miniatures ffmpeg sur
  le Pi et le `fsync` de la carte SD. La réponse est un Pi 5 sur NVMe ou une petite machine x86 et
  plus de workers, pas un autre moteur de base de données.
- `DATABASE_URL` est une variable d'environnement et SQLAlchemy + Alembic parlent PostgreSQL, pour le
  jour où plusieurs conteneurs backend, une centaine d'écrivains simultanés ou une base de plusieurs
  Go se présenteront. Rien de tout cela n'est en vue à l'échelle d'un crew.

---

## Stack technique

| Couche    | Technologie                                                             |
|-----------|-------------------------------------------------------------------------|
| Backend   | Python 3.11, FastAPI, SQLAlchemy 2, SQLite (mode WAL), migrations Alembic |
| Auth      | JWT (HS256), mots de passe Bcrypt, SSO Discord OAuth2 optionnel         |
| Frontend  | React 18, TypeScript, Tailwind CSS, Vite                                |
| Exécution | Docker Compose, Nginx (frontend + fichiers statiques), Uvicorn (API)    |
| Média     | Pillow (traitement d'images), ffmpeg (miniatures vidéo)                 |
| Externe   | API Twitch Helix + Discord OAuth2 via httpx (optionnel, configuré par l'admin) |

Des images multi-architectures sont publiées pour `linux/amd64` et `linux/arm64` : la même stack
tourne sur un Raspberry Pi 4/5 comme sur un serveur x86, sans modification.

---

## Démarrage rapide

### Prérequis

- [Docker](https://docs.docker.com/get-docker/) et Docker Compose v2
- Port `3001` libre sur votre hôte (plus `8000` en boucle locale seulement si vous compilez depuis les sources)

### Option A — Depuis Docker Hub (le plus rapide, sans build)

```bash
# 1. Créer un répertoire de travail
mkdir lanpartymanager && cd lanpartymanager
mkdir -p data uploads

# 2. Créer le fichier docker-compose.yml
cat > docker-compose.yml << 'EOF'
services:
  backend:
    image: crosswax/lanpartymanager-backend:latest
    # Pas de ports: — le Nginx du frontend le joint par le réseau Docker.
    volumes:
      - ./data:/app/data
      - ./uploads:/app/uploads
    environment:
      # Facultatif — absente ou vide, le backend génère une clé aléatoire au premier
      # démarrage et la garde dans ./data/secret_key. Les valeurs d'exemple connues
      # et les clés de moins de 16 caractères sont refusées au démarrage.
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

# 3. Démarrer
docker compose up -d
```

> Images sur Docker Hub : [`crosswax/lanpartymanager-backend`](https://hub.docker.com/r/crosswax/lanpartymanager-backend) · [`crosswax/lanpartymanager-frontend`](https://hub.docker.com/r/crosswax/lanpartymanager-frontend)

### Portainer et autres interfaces de stack

Portainer transforme `${VAR:-défaut}` en chaîne vide au lieu de la valeur par défaut : écrivez des
valeurs littérales dans la stack. Deux autres habitudes qui payent sur une machine auto-hébergée :

- Épinglez les deux lignes `image:` à un numéro de version (`crosswax/lanpartymanager-backend:1.5.3`,
  pas `:latest`). Une mise à jour devient une modification délibérée, et revenir en arrière consiste
  à remettre le numéro précédent. Chaque version est poussée sous les deux tags.
- Si le conteneur backend ne résout plus les noms (liaison Discord et Steam en échec toutes les deux,
  mails qui ne partent pas), ajoutez `dns: [1.1.1.1, 9.9.9.9]` au service backend.

### Option B — Compilation depuis les sources

```bash
git clone https://github.com/ChrisBoardoo/Lan-Party-Manager.git
cd Lan-Party-Manager
# Facultatif : sans .env, le backend génère sa propre clé dans ./data/secret_key
echo "SECRET_KEY=$(python -c 'import secrets; print(secrets.token_hex(32))')" > .env
docker compose up --build
```

La première compilation prend ~3 à 5 minutes (installation des dépendances Python + ffmpeg,
compilation de l'application React).

### Accès

| Service     | URL                          |
|-------------|------------------------------|
| Frontend    | http://localhost:3001        |
| API         | http://localhost:3001/api    |
| Docs de l'API | http://localhost:8000/docs — compilation depuis les sources uniquement, en boucle locale |

> Le backend n'est jamais publié sur le réseau : toutes les requêtes passent par le Nginx du
> frontend, qui plafonne la taille des requêtes et transmet l'IP du client sur laquelle reposent les
> limites de tentatives de connexion. Publier le port `8000` sur toutes les interfaces contournerait
> les deux (et les ports publiés par Docker passent devant le pare-feu de l'hôte).

> **Important :** `SECRET_KEY` signe tous les jetons de session. Laissez-la vide et le backend en génère
> une aléatoire (gardée dans `./data/secret_key`), ou fournissez la vôtre, aléatoire et d'au moins
> 32 caractères. Les valeurs d'exemple connues et les clés de moins de 16 caractères sont refusées
> au démarrage.

### Utiliser votre propre reverse proxy (Nginx, Caddy, Traefik…)

Si vous placez votre propre reverse proxy devant le conteneur `frontend` (par exemple pour
servir votre propre domaine en HTTPS), assurez-vous qu'il transmet le schéma d'origine de la
requête :

```nginx
proxy_set_header X-Forwarded-Proto $scheme;
```

Le backend fait confiance à cet en-tête (`--proxy-headers`) pour construire des URLs `https://`
correctes — sans lui, toute redirection émise par FastAPI (par exemple un slash final manquant)
revient en `http://`, ce que les navigateurs et clients HTTP refusent ensuite de transmettre
avec le jeton de connexion, ce qui casse la requête suivante.

**Indiquez au frontend d'où se connecte votre proxy.** La connexion, l'inscription et la
réinitialisation de mot de passe sont limitées par IP client. Derrière un proxy, toutes les requêtes
arrivent au conteneur `frontend` depuis l'adresse du proxy : son Nginx ne croit donc que le
`X-Forwarded-For` du proxy, jamais celui d'un client, que n'importe qui pourrait falsifier pour
contourner les limites. Renseignez l'adresse du proxy sur le service `frontend` :

```yaml
  frontend:
    environment:
      LPM_TRUSTED_PROXIES: "172.16.0.0/12"   # adresses/CIDR, séparées par des espaces ou des virgules
```

La valeur par défaut, `172.16.0.0/12`, couvre un proxy qui tourne en conteneur Docker sur la même
machine (l'installation habituelle de Nginx Proxy Manager). Mettez l'adresse réseau de votre proxy
s'il tourne sur une autre machine, ou `none` si rien n'est placé devant. **Vérifiez les logs du
backend après le déploiement** : les requêtes doivent montrer les IP de vos visiteurs. Si toutes
affichent la même adresse privée, c'est celle de votre proxy : ajoutez-la ici, sinon tout le crew
partage une seule limite de connexion.

### Health checks & sauvegardes automatiques

Les deux images embarquent un `healthcheck:` (voir `docker-compose.yml`) afin que
`docker compose ps` et les orchestrateurs de conteneurs puissent distinguer une instance
bloquée d'une instance fonctionnelle — le contrôle du backend interroge réellement la base de
données (`GET /health`) plutôt que de simplement confirmer que le processus tourne. Le backend
prend aussi un instantané de la base + des fichiers uploadés dans `./data/backups/` une fois
par jour (03h00, heure locale), en conservant les 7 derniers par défaut — en plus, et non à la
place, du bouton « Exporter les données » dans Settings. Réglable ou désactivable via les
variables d'environnement `BACKUP_ENABLED` / `BACKUP_KEEP_COUNT`.

### Copie dans le cloud (optionnelle, éteinte par défaut)

Ces archives de nuit sont sur le même disque que la base. **Réglages → Sauvegarde des données →
Copie dans le cloud** envoie chaque nuit à 03:30 une copie chiffrée vers un stockage à vous
(Google Drive, Dropbox, OneDrive, Nextcloud/WebDAV, S3, B2, SFTP… tout ce que
[rclone](https://rclone.org) sait joindre ; rclone est inclus dans l'image backend). Rien ne quitte
le serveur tant qu'un admin ne l'a pas allumée.

1. Sur votre PC, installez rclone, puis connectez votre stockage. Pour Google Drive :
   `rclone config create lpm drive scope=drive.file` (une fenêtre du navigateur s'ouvre ;
   `drive.file` limite le jeton aux fichiers que rclone crée). Un remote Drive avec un autre
   scope, ou sans scope, est refusé.
2. `rclone config show lpm`, et collez le tout dans Réglages. Les options qui lancent un programme
   (`ssh`, `*_command`) et les types « enveloppe » (`crypt`, `alias`, `local`…) sont refusés. De
   même pour les options qui feraient utiliser à rclone l'identité du serveur lui-même
   (`env_auth`, `use_msi`, `msi_*`, `use_az`, `key_use_agent`…, sauf à `false`) ou qui désignent
   un fichier sur ce serveur (`*_file`, `*_path`, `*_socket`, `*_ccache`, sauf vides) : collez
   plutôt leur forme en ligne, comme `key_pem` ou `service_account_credentials`.
3. Choisissez un **mot de passe de chiffrement** (12 caractères ou plus) et **gardez-le hors de
   LPM**, dans un gestionnaire de mots de passe. Sans lui, personne ne peut lire les copies, même
   pas vous. Testez la connexion, envoyez une première copie, allumez la copie de nuit.

Ce qui part : la base (un instantané cohérent, compressé) sous `db/lanparty_<horodatage UTC>.db.gz`,
gardée 30 jours par défaut, et `uploads/` **par ajout seulement** : les nouveaux fichiers partent,
rien n'est jamais supprimé à distance. Les noms de fichiers et de dossiers sont chiffrés aussi.
rclone envoie un fichier à la fois avec une limite mémoire Go de 32 Mio (≈30 Mo de mémoire privée
mesurés sous Linux amd64). Une nuit en échec s'affiche dans la carte et prévient les admins une
fois par série d'échecs. Le jeton et le mot de passe ne repartent jamais vers le navigateur.

**Restaurer sur un nouveau serveur** (avec rclone sur n'importe quelle machine) :

```bash
rclone config create lpm drive scope=drive.file              # le même compte qu'avant
rclone config create lpmcrypt crypt remote=lpm:LPM "password=VOTRE MOT DE PASSE"   # dossier de Réglages
rclone lsl lpmcrypt:db                                        # les copies ; prenez la plus récente
rclone copy lpmcrypt:db/lanparty_AAAAMMJJ_HHMMSS.db.gz .
rclone copy lpmcrypt:uploads ./uploads
gunzip lanparty_AAAAMMJJ_HHMMSS.db.gz && mv lanparty_AAAAMMJJ_HHMMSS.db lanparty.db
tar -czf lpm_restore.tar.gz lanparty.db uploads
```

Puis, sur la nouvelle instance : Réglages → Sauvegarde des données → Restaurer →
`lpm_restore.tar.gz`. (`password=` en ligne de commande finit dans l'historique du shell :
`rclone config` le demande de façon interactive.) `data/secret_key` n'est dans aucune sauvegarde :
un nouveau serveur, et chacun se reconnecte une fois.

Le remote rclone et le mot de passe de chiffrement ne sont dans aucune sauvegarde non plus : les
exports, les archives de nuit et les copies dans le cloud elles-mêmes les laissent de côté, et
reviennent avec la copie dans le cloud éteinte. Après une restauration, recollez le remote et le
mot de passe dans Réglages, puis rallumez la copie de nuit.

### Notifications sur téléphone (Web Push, optionnel, éteint par défaut)

LPM peut prévenir les téléphones et les ordinateurs des membres quand l'app est fermée : les
notifications qui leur sont adressées (une @mention dans le chat, un échange de cartes, leur séjour
ajusté, la trésorerie, les votes des trophées, le compte à rebours J-10/J-7/J-1), et les annonces de
la crew sur les appareils qui les demandent. Un admin l'allume (`push_enabled`, Réglages) ; chaque
membre l'active ensuite appareil par appareil, dans son Profil. Aucun compte nulle part, aucun
store : chaque instance signe ses propres envois, et leur contenu est chiffré de bout en bout
(RFC 8291) : Google, Apple, Mozilla ou Microsoft les transportent sans pouvoir les lire.

- **HTTPS seulement.** Les navigateurs n'autorisent les notifications que sur un site en
  `https://` (ou `localhost`), jamais en `http://<ip-du-lan>` : une instance atteinte ainsi marche
  comme avant, sans notifications.
- **iPhone et iPad : iOS/iPadOS 16.4 ou plus récent, et l'app ajoutée d'abord à l'écran d'accueil**
  (Safari → Partager → « Sur l'écran d'accueil »), puis activée depuis cette icône. Un onglet Safari
  ne peut pas les recevoir. Android, et Chrome, Edge, Firefox et Safari (macOS 13+) sur ordinateur,
  marchent depuis le navigateur.
- **La paire de clés** qui signe les envois (VAPID) est générée au premier démarrage dans
  `./data/vapid_private_key.pem` (lisible par le seul utilisateur du backend ; seule la clé
  publique quitte le serveur). Comme `data/secret_key`, elle n'est dans aucune sauvegarde (ni
  l'export, ni les archives de nuit, ni la copie dans le cloud) : **sauvegardez tout le dossier
  `data/`**. Une nouvelle paire de clés (fichier perdu ou supprimé, nouveau serveur) rend muets
  tous les appareils, jusqu'à ce que chacun réactive les notifications dans son Profil.
- **Le backend appelle** les services de push en HTTPS : `fcm.googleapis.com` (Chrome, Edge sur
  Android, Opera, Samsung Internet), `updates.push.services.mozilla.com` (Firefox),
  `*.push.apple.com` (Safari), `*.notify.windows.com` (Edge sur Windows). Un appareil dont le
  navigateur donne une autre adresse est refusé : le serveur n'envoie jamais de requête ailleurs (et
  ne suit jamais une redirection). Autorisez ces hôtes si votre réseau filtre le trafic sortant.
- **Adresse de contact.** Chaque envoi porte un contact pour les services de push : l'adresse
  `https://` de **l'URL de base de l'app** (Réglages) si elle est renseignée, sinon l'adresse
  d'expédition des e-mails (`smtp_from_address`), sinon `https://lanpartymanager.com`. Renseignez
  l'URL de base pour qu'ils puissent vous joindre, vous, plutôt que le projet.
- **Borné par construction :** un seul fil d'envoi, une file de 500 envois (au-delà, l'envoi est
  jeté et journalisé), des délais de 10 s, 10 appareils par membre (un nouveau remplace le plus
  ancien). Un appareil dont le service de push répond 404/410 est oublié ; désactiver ou supprimer
  un compte retire ses appareils. Éteindre `push_enabled` arrête tout d'un coup et garde les
  appareils, qui reçoivent de nouveau quand on le rallume.

### Premier compte administrateur

Ouvrez http://localhost:3001/register — le **premier** compte inscrit devient automatiquement
**administrateur**. Toute inscription suivante nécessite un code d'invitation généré depuis un événement.

### SSO Discord (optionnel)

Pour permettre aux joueurs de se connecter avec Discord :

1. Créez une application sur [discord.com/developers](https://discord.com/developers/applications) → **OAuth2**. Copiez le **Client ID** et le **Client Secret** (l'application demande automatiquement les scopes `identify` + `email`).
2. Dans LPM, allez dans **Réglages** (admin) : renseignez `app_base_url` (section E-mail), puis, sous **Connexion Discord (SSO)**, collez le Client ID + Secret et activez-le. Le panneau affiche l'URI de redirection exacte.
3. Dans Discord → **OAuth2 → Redirects**, ajoutez cette URI exacte — `{app_base_url}/api/auth/discord/callback` — et cliquez sur **Save Changes**.

Un bouton « Continuer avec Discord » apparaît alors sur les pages de connexion et d'inscription. Les
nouveaux utilisateurs Discord ont toujours besoin d'un code d'invitation valide (sauf le premier
compte/admin) ; les comptes existants sont liés automatiquement lorsque l'e-mail vérifié de Discord
correspond. Les identifiants sont stockés en base (`app_settings`), jamais dans `.env`.

---

## Configuration

### Référence Docker Compose

```yaml
services:
  backend:
    build: ./backend
    ports:
      - "127.0.0.1:8000:8000"   # boucle locale uniquement — ne jamais publier le backend sur le réseau
    volumes:
      - ./data:/app/data        # Base de données SQLite (persistée)
      - ./uploads:/app/uploads  # Avatars, médias, miniatures (persistés)
    environment:
      SECRET_KEY: ${SECRET_KEY:-}
      DATABASE_URL: sqlite:///./data/lanparty.db
      UPLOAD_DIR: /app/uploads

  frontend:
    build: ./frontend
    ports:
      - "3001:80"
    volumes:
      - ./uploads:/app/uploads  # Nginx sert les envois directement (sans passer par Python)
    depends_on:
      - backend
```

### Variables d'environnement

| Variable       | Défaut                         | Description                                    |
|----------------|--------------------------------|------------------------------------------------|
| `SECRET_KEY`   | *(générée)*                    | Secret de signature JWT — vide = clé aléatoire générée au premier démarrage, gardée dans `./data/secret_key` |
| `DATABASE_URL` | `sqlite:///./data/lanparty.db` | Chaîne de connexion SQLAlchemy                 |
| `UPLOAD_DIR`   | `/app/uploads`                 | Répertoire des avatars, médias et miniatures   |
| `LPM_TRUSTED_PROXIES` (frontend) | `172.16.0.0/12` | D'où se connecte votre reverse proxy — voir [Utiliser votre propre reverse proxy](#utiliser-votre-propre-reverse-proxy-nginx-caddy-traefik) |
| `VAPID_PRIVATE_KEY_FILE` | `data/vapid_private_key.pem` | La paire de clés du Web Push, générée là au premier démarrage — voir [Notifications sur téléphone](#notifications-sur-téléphone-web-push-optionnel-éteint-par-défaut) |

> Les identifiants Twitch et Discord ne sont **pas** des variables d'environnement — ils sont
> stockés en base via la page **Réglages** (admin), et survivent donc aux reconstructions sans jamais
> atterrir dans `.env`.

### Données persistées

Ces répertoires hôtes sont montés comme volumes Docker et survivent aux redémarrages/reconstructions :

```
./data/      → Base de données SQLite (lanparty.db), la clé de signature des sessions
               (secret_key) et la paire de clés du Web Push (vapid_private_key.pem) —
               sauvegardez tout le dossier
./uploads/   → Avatars, fichiers médias et miniatures vidéo
  ├── media/       images et vidéos envoyées
  └── thumbnails/  miniatures vidéo auto-générées (ffmpeg)
```

Créez-les avant le premier démarrage si vous voulez une propriété explicite :

```bash
mkdir -p data uploads
```

### Compilation manuelle (sans Compose)

<details>
<summary>Commandes <code>docker build</code> backend / frontend</summary>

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

> Le montage du volume uploads est requis pour que Nginx serve directement avatars, médias et miniatures.

</details>

---

## Développement

Lancez la stack sans Docker pour une boucle édition/rechargement rapide.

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

> Sans Docker, `ffmpeg` doit être installé pour la génération des miniatures vidéo (`apt install ffmpeg` / `brew install ffmpeg`).

### Frontend

```bash
cd frontend
npm install
npm run dev   # Serveur de dev Vite sur http://localhost:5173
```

> Le serveur de dev Vite relaie `/api` vers `http://localhost:8000` — aucune config CORS nécessaire en local.

### Tests et vérifications

```bash
cd backend && pytest -n auto               # suite de tests backend (~20 s avec xdist)
cd backend && ruff check .                 # lint backend
cd frontend && npm run test && npm run lint && npm run build
python scripts/check_i18n_parity.py        # parité des traductions EN/FR
python scripts/check_version_sync.py       # cohérence de version (16 emplacements, desktop compris)
```

---

## Référence API

Toutes les routes sont préfixées par `/api`. Documentation interactive sur `/docs` (Swagger) et `/redoc`.
Les endpoints de liste acceptent la pagination `?limit=` et `?offset=`.

### Authentification

| Méthode | Chemin                        | Accès    | Description                                                            |
|---------|-------------------------------|----------|-----------------------------------------------------------------------|
| POST    | `/api/auth/register`          | Public   | Inscription (code d'invitation + dates d'arrivée/départ requis après le premier utilisateur ; RSVP automatique dans l'événement) |
| POST    | `/api/auth/login`             | Public   | Connexion avec `identifier` (**pseudo ou e-mail**) + mot de passe, renvoie un JWT |
| GET     | `/api/auth/me`                | Requis   | Informations de l'utilisateur courant                                 |
| GET     | `/api/auth/invite-required`   | Public   | Renvoie `{ required: bool }`                                          |
| POST    | `/api/auth/forgot-password`   | Public   | Envoie un lien de réinitialisation par e-mail si l'adresse correspond à un compte (SMTP) |
| POST    | `/api/auth/reset-password`    | Public   | Définit un nouveau mot de passe à partir d'un jeton de réinitialisation valide |
| GET     | `/api/auth/discord/config`    | Public   | Renvoie `{ enabled: bool }` — le SSO Discord est-il configuré ?       |
| GET     | `/api/auth/discord/authorize` | Public   | Démarre la connexion/inscription Discord (`?code=` invitation optionnelle) |
| POST    | `/api/auth/discord/link-ticket` | Requis | Confirme le mot de passe du compte ; renvoie un ticket de 5 minutes pour `/discord/link` |
| POST    | `/api/auth/desktop/exchange` | Public | App desktop 1.6.0+ : échange le code de connexion à usage unique reçu par son écoute locale (avec le nonce de la tentative) contre le jeton de session — valable une fois, 60 s |
| GET     | `/api/auth/discord/link`      | Requis   | Démarre la liaison de Discord au compte courant (`code` = le ticket)  |
| DELETE  | `/api/auth/discord/link`      | Requis   | Délie Discord (refusé si le compte n'a pas de mot de passe)           |
| GET     | `/api/auth/discord/callback`  | Public   | Cible de redirection OAuth2 — finalise la connexion/liaison, renvoie le JWT |

### Utilisateurs

| Méthode | Chemin                   | Accès           | Description                       |
|---------|--------------------------|-----------------|-----------------------------------|
| GET     | `/api/users/`            | Tous            | Lister tous les utilisateurs      |
| GET     | `/api/users/{id}`        | Tous            | Récupérer un utilisateur          |
| PUT     | `/api/users/{id}`        | Soi ou admin    | Modifier le profil                |
| POST    | `/api/users/{id}/avatar` | Soi ou admin    | Envoyer un avatar (converti en WebP) |
| PUT     | `/api/users/{id}/role`   | Admin uniquement | Changer le rôle d'un utilisateur  |

### Dépenses

| Méthode | Chemin                  | Accès             | Description                                                        |
|---------|-------------------------|-------------------|-------------------------------------------------------------------|
| GET     | `/api/expenses/`        | Tous              | Lister les dépenses                                               |
| GET     | `/api/expenses/prorata` | Tous              | Répartition au prorata (`?event_id=` optionnel, par défaut l'événement à venir le plus proche) |
| POST    | `/api/expenses/`        | Trésorier / Admin | Créer une dépense                                                |
| PUT     | `/api/expenses/{id}`    | Trésorier / Admin | Modifier une dépense                                             |
| DELETE  | `/api/expenses/{id}`    | Trésorier / Admin | Supprimer une dépense                                           |
| POST    | `/api/expenses/settlements/mark` | Débiteur (trésorier pour un membre inactif) | « Paiement envoyé » : enregistre un transfert du montant de la ligne, daté du jour |
| POST    | `/api/expenses/transfers` | Trésorier / Admin | Enregistrer 1 à 20 transferts entre membres : montant libre (partiel), date réelle (rattrapage), note facultative ; un membre hors partage demande `confirm_outside_split` |
| DELETE  | `/api/expenses/transfers/{id}` | Trésorier / Admin, ou le membre pour son propre « paiement envoyé » | Supprimer un transfert |
| POST    | `/api/expenses/transfers/recalculate` | Trésorier / Admin | Recalculer le plan de remboursement à partir de ce que chacun doit encore |

### Lots

*Optionnel — 404 pour les non-admins tant que l'option `prizes` est désactivée ; l'activer masque la Trésorerie.*

| Méthode | Chemin                      | Accès      | Description                          |
|---------|------------------------------|------------|----------------------------------------|
| GET     | `/api/prizes/`                | Tous       | Lister les lots (filtre `?event_id=`)  |
| POST    | `/api/prizes/`                | Admin uniquement | Créer un lot                    |
| POST    | `/api/prizes/{id}/photo`      | Admin uniquement | Envoyer/remplacer la photo du lot |
| PUT     | `/api/prizes/{id}`            | Admin uniquement | Modifier titre/description       |
| DELETE  | `/api/prizes/{id}`            | Admin uniquement | Supprimer un lot                 |

### Sponsors

*Optionnel — 404 pour les non-admins tant que l'option `sponsors` est désactivée.*

| Méthode | Chemin                          | Accès      | Description                                       |
|---------|----------------------------------|------------|-----------------------------------------------------|
| GET     | `/api/sponsors/`                  | Tous       | Lister les sponsors (filtre `?event_id=`)            |
| GET     | `/api/sponsors/active`            | Tous       | Sponsors de l'événement en cours/à venir             |
| POST    | `/api/sponsors/`                  | Admin uniquement | Créer un sponsor                              |
| POST    | `/api/sponsors/{id}/banner`       | Admin uniquement | Envoyer une bannière (image ou vidéo `.webm`) |
| PUT     | `/api/sponsors/{id}`              | Admin uniquement | Modifier nom/lien/ordre d'affichage           |
| DELETE  | `/api/sponsors/{id}`              | Admin uniquement | Supprimer un sponsor                          |

### Merch

*Optionnel — 404 pour les non-admins tant que l'option `merch` est désactivée. LPM ne prend ni commande ni paiement : chaque article renvoie vers la boutique de la crew (https seulement). 50 articles et 4 photos par article au plus ; chaque écriture d'un admin est dans le journal d'audit.*

| Méthode | Chemin                                | Accès            | Description                                                        |
|---------|----------------------------------------|------------------|----------------------------------------------------------------------|
| GET     | `/api/merch/`                          | Tous             | La vitrine : articles mis en avant d'abord, photos, qui en a un       |
| POST    | `/api/merch/`                          | Admin uniquement | Ajouter un article (nom, texte, prix indicatif en centimes, lien)     |
| PUT     | `/api/merch/{id}`                      | Admin uniquement | Modifier un article                                                  |
| DELETE  | `/api/merch/{id}`                      | Admin uniquement | Supprimer un article, ses photos et ses « J'en ai un »               |
| POST    | `/api/merch/{id}/photos`               | Admin uniquement | Ajouter une photo (réencodée en WebP, métadonnées retirées)          |
| DELETE  | `/api/merch/{id}/photos/{photo_id}`    | Admin uniquement | Retirer une photo                                                    |
| PUT     | `/api/merch/{id}/owned`                | Tous             | « J'en ai un », avec une taille et une couleur facultatives (idempotent) |
| DELETE  | `/api/merch/{id}/owned`                | Tous             | Retirer son « J'en ai un »                                           |

### Tournois

| Méthode | Chemin                                       | Accès               | Description                                  |
|---------|----------------------------------------------|---------------------|----------------------------------------------|
| GET     | `/api/tournaments/`                          | Tous                | Lister les tournois                          |
| GET     | `/api/tournaments/hall-of-fame`              | Tous                | Classement des joueurs par taux de victoire  |
| GET     | `/api/tournaments/{id}`                      | Tous                | Détail d'un tournoi                          |
| GET     | `/api/tournaments/{id}/standings`            | Tous                | Classement toutes rondes (V/D/N/Pts)         |
| POST    | `/api/tournaments/`                          | Organisateur+       | Créer un tournoi                             |
| PUT     | `/api/tournaments/{id}`                      | Organisateur / Admin | Modifier le nom ou le statut ; format, taille d'équipe, BO (et celui de la finale), nuls tant qu'il est en attente |
| DELETE  | `/api/tournaments/{id}`                      | Organisateur / Admin | Supprimer un tournoi                        |
| POST    | `/api/tournaments/{id}/teams`                | Organisateur / Admin | Ajouter une équipe                          |
| PUT     | `/api/tournaments/{id}/teams`                | Organisateur / Admin | Remplacer toutes les équipes (tirage aléatoire), tant qu'il est en attente |
| PUT     | `/api/tournaments/{id}/teams/{team_id}`      | Organisateur / Admin | Modifier une équipe                         |
| PATCH   | `/api/tournaments/{id}/teams/{team_id}/seed` | Organisateur / Admin | Définir la tête de série                    |
| DELETE  | `/api/tournaments/{id}/teams/{team_id}`      | Organisateur / Admin | Retirer une équipe                          |
| POST    | `/api/tournaments/{id}/generate-brackets`    | Organisateur / Admin | Générer l'arbre / le calendrier toutes rondes |
| POST    | `/api/tournaments/{id}/reset-brackets`       | Organisateur / Admin | Supprimer les matchs et revenir en attente, tant que rien n'est joué |
| PUT     | `/api/tournaments/{id}/matches/{match_id}/result` | Organisateur / Admin | Saisir le résultat manche par manche (`{games: [{winner, points_a, points_b}]}`) ; liste vide = match rouvert |
| POST    | `/api/tournaments/{id}/matches/{match_id}/report` | Joueur du match | Déclarer le résultat, même corps ; un organisateur confirme (`…/confirm`) ou rejette (`DELETE …/report`) |
| PUT     | `/api/tournaments/{id}/matches/{match_id}`   | Organisateur / Admin | Chemin historique : statut, scores, vainqueur d'un match BO1 sans manches |

### Événements LAN

| Méthode | Chemin                               | Accès           | Description                                                          |
|---------|--------------------------------------|-----------------|---------------------------------------------------------------------|
| GET     | `/api/events/`                       | Tous            | Lister tous les événements (enrichis avec RSVP + mes dates)         |
| POST    | `/api/events/`                       | Admin uniquement | Créer un événement (capacité optionnelle)                          |
| PUT     | `/api/events/{id}`                   | Admin uniquement | Modifier un événement                                              |
| DELETE  | `/api/events/{id}`                   | Admin uniquement | Supprimer un événement                                            |
| POST    | `/api/events/{id}/rsvp`              | Tous            | RSVP « présent » avec `{arrival_date, departure_date}` bornées à la fenêtre de l'événement ; 409 dès le premier jour |
| DELETE  | `/api/events/{id}/rsvp`              | Tous            | Passer le statut RSVP à « absent » ; 409 dès le premier jour        |
| PUT     | `/api/events/{id}/rsvps/{user_id}`   | Trésorier       | Fixer la présence d'un membre `{status, arrival_date, departure_date}` — seul moyen une fois la LAN commencée ; journalisé, membre prévenu |
| GET     | `/api/events/{id}/invite`            | Admin uniquement | Récupérer le code d'invitation de l'événement (ou `null`)          |
| POST    | `/api/events/{id}/invite`            | Admin uniquement | Générer/régénérer le code d'invitation de l'événement              |
| DELETE  | `/api/events/{id}/invite`            | Admin uniquement | Révoquer le code d'invitation de l'événement                       |
| GET     | `/api/events/invite/validate/{code}` | Public          | Valider un code — `{valid, full, event_title, event_start, event_end}` |

### Craving Chat

*Activé par défaut — 404 pour les non-admins tant que le drapeau `craving_chat` est désactivé. Un
seul fil pour la crew depuis la 1.6.0 : chaque membre actif lit et écrit, toute l'année. Un message
appartient à la LAN en cours, sinon à la suivante, sinon à la dernière ; sans aucune LAN, le fil se
lit sans pouvoir y écrire (409 à l'envoi).*

| Méthode | Chemin                                  | Accès       | Description |
|---------|-----------------------------------------|-------------|-------------|
| GET     | `/api/chat/messages`                    | Tous        | Une page du fil, du plus ancien au plus récent : les `limit` derniers (100, 200 au plus), ou ceux d'avant `before_id` ; avec `has_more`, les LAN (séparateurs), les membres (@mentions) et `can_write` |
| POST    | `/api/chat/messages`                    | Tous        | Envoyer un message (`reply_to_id` facultatif) ; @mentions résolues côté serveur, aperçus de liens récupérés en arrière-plan. Avec `poll_options` (2 à 6, 60 caractères chacun), un sondage dont `content` est la question. 30 par minute et par compte |
| POST    | `/api/chat/messages/image`              | Tous        | Multipart : `file` (JPEG, PNG, WebP ou GIF, 12 Mo), `content` (légende) et `reply_to_id` facultatifs. Une photo est réencodée en WebP sans métadonnées, un GIF gardé tel quel (4 mégapixels au plus). 10 par minute et par compte |
| POST    | `/api/chat/messages/{message_id}/vote`  | Tous        | Voter à un sondage `{option_id}` : un autre choix déplace le vote, le même le retire. Votes, réactions, modifications, suppressions et marques de lecture : 60 par minute et par compte, chaque route la sienne |
| GET     | `/api/chat/unread`                      | Tous        | Les messages des autres depuis le dernier lu (compte arrêté à 100 : le badge affiche 99+), et son choix de notifications |
| POST    | `/api/chat/read`                        | Tous        | Lu jusqu'à `{message_id}` (n'avance que vers l'avant, jamais au-delà du dernier message) |
| PUT     | `/api/chat/notify`                      | Tous        | `{enabled}` : une notification pour chaque message (une toutes les 10 minutes au plus), ou les mentions seulement (par défaut) |
| PATCH   | `/api/chat/messages/{message_id}`       | Auteur      | Modifier son message (fenêtre de 10 minutes) |
| DELETE  | `/api/chat/messages/{message_id}`       | Auteur      | Supprimer son message (une réponse garde son texte ; l'épinglé, l'image, les choix et votes du sondage s'en vont) |
| POST    | `/api/chat/messages/{message_id}/react` | Tous        | Poser sa réaction emoji (le même emoji une deuxième fois la retire) |
| GET     | `/api/chat/pinned`                      | Tous        | Le message épinglé du fil, s'il y en a un |
| POST    | `/api/chat/pin/{message_id}`            | Admin seul  | Épingler un message (remplace l'épinglé précédent) |
| DELETE  | `/api/chat/pin`                         | Admin seul  | Désépingler |
| WS      | `/api/chat/ws`                          | Tous        | Diffusion en direct des messages modifiés et de l'épinglé, plus le relais « en train d'écrire… ». Premier message : `{"type": "auth", "token": "<JWT>"}` (jamais dans l'URL) |

### Planification (vue calendrier)

*Optionnel — 404 pour les non-admins tant que l'option `planning` est désactivée ; les bascules par événement `can_propose`/`can_vote` filtrent en plus certaines routes. Les deux coupées = « LAN pro » : seuls les admins créent, modifient, verrouillent et suppriment les créneaux. Les heures sont locales, sans fuseau, à l'heure ou à la demi-heure, et un créneau tient dans une journée de planning (de 10:00 à 04:00 le lendemain) comprise dans les jours de l'événement — 400 sinon.*

| Méthode | Chemin                                     | Accès | Description                                                     |
|---------|----------------------------------------------|-------|--------------------------------------------------------------------|
| GET     | `/api/planning/events/{event_id}`              | Tous  | Le calendrier de l'événement : chaque créneau avec les réponses au créneau actuel (`yes_count`, `no_count`, `yes_users`, `my_response`) et ce que l'on peut en faire (`can_edit`, `can_lock`) |
| POST    | `/api/planning/events/{event_id}/blocks`       | `can_propose` ou admin | Créer un créneau `{game, color?, start, end, lock}` : proposé à la crew, ou verrouillé d'emblée (409 si le même jeu occupe déjà ce créneau). Un membre doit avoir répondu « in » à l'événement ; 40 créneaux par membre (admins exceptés), 300 par événement, 20 par minute et par compte |
| PATCH   | `/api/planning/blocks/{block_id}`              | Auteur ou admin | Déplacer, redimensionner, renommer ou recolorer le créneau ; déplacer une proposition rend ses réponses caduques |
| DELETE  | `/api/planning/blocks/{block_id}`              | Auteur ou admin | Supprimer un créneau et ses réponses                       |
| PUT     | `/api/planning/blocks/{block_id}/response`     | `can_vote` ou admin | Répondre à une proposition placée `{available: true / false / null}` (« Je joue » / « Pas dispo » / retirer sa réponse) ; il faut un RSVP « in » dont les dates couvrent la journée du créneau |
| POST    | `/api/planning/blocks/{block_id}/lock`         | Auteur ou admin | Verrouiller une proposition, sur son créneau proposé sauf si le corps donne `{start?, end?, color?}` |
| POST    | `/api/planning/blocks/{block_id}/unlock`       | Auteur ou admin | Revenir à une proposition, sur le créneau verrouillé       |
| PATCH   | `/api/planning/view-preference`                | Tous  | Enregistrer sa vue liste/calendrier                        |

### Matériel BYO

*Optionnel — 404 pour les non-admins tant que l'option `gear` est désactivée.*

| Méthode | Chemin                                         | Accès      | Description                                                       |
|---------|--------------------------------------------------|------------|-----------------------------------------------------------------------|
| GET     | `/api/gear/events/{event_id}`                     | Tous       | Toute la liste de matériel d'un événement (annonces + demandes ouvertes) |
| GET     | `/api/gear/suggestions`                           | Tous       | Votre casier de matériel personnel — tout ce que vous avez déjà annoncé |
| POST    | `/api/gear/events/{event_id}/items`               | Tous       | Annoncer le matériel que vous apportez                                |
| POST    | `/api/gear/events/{event_id}/requests`            | Admin uniquement | Publier une demande (« il nous faut X ») qu'un membre peut réclamer |
| POST    | `/api/gear/events/{event_id}/carryover`           | Tous       | Reprendre en bloc votre kit habituel depuis votre casier (idempotent) |
| POST    | `/api/gear/items/{item_id}/claim`                 | Tous       | Réclamer une demande ouverte                                          |
| POST    | `/api/gear/items/{item_id}/unclaim`               | Tous       | Libérer une demande réclamée                                          |
| PUT     | `/api/gear/items/{item_id}`                       | Tous       | Modifier une annonce/demande                                          |
| DELETE  | `/api/gear/items/{item_id}`                       | Tous       | Supprimer une annonce/demande                                         |

### Checklist de préparation

*Optionnel — 404 pour les non-admins tant que l'option `checklist` est désactivée. **Privée par conception :** chaque route ne résout que « la checklist du membre qui appelle » — aucune route ne peut lire ou modifier la liste d'un autre membre, pas même pour un admin.*

| Méthode | Chemin                                              | Accès | Description                                                       |
|---------|--------------------------------------------------------|-------|------------------------------------------------------------------|
| GET     | `/api/checklist/events/{event_id}`                       | Tous  | Votre checklist pour cet événement (forme vide si rien d'enregistré) |
| PUT     | `/api/checklist/events/{event_id}`                       | Tous  | Enregistrer les 9 objets fixes + jusqu'à 10 champs personnalisés (remplace tout) |
| GET     | `/api/checklist/suggestions`                             | Tous  | Votre dernière checklist non vide provenant d'un autre événement    |
| POST    | `/api/checklist/events/{event_id}/carryover`             | Tous  | Fusionner votre liste habituelle dans la checklist de cet événement (répétable sans risque) |

### Mini-Jeux

*Optionnel — 404 pour les non-admins tant que l'option `minigames` est désactivée.*

L'enregistrement d'un score se fait en deux temps, pour qu'il puisse être vérifié plutôt que
cru sur parole : `POST /runs` enregistre une heure de début et renvoie un jeton à usage unique,
contre lequel la soumission finale est validée. Trois barrières s'appliquent — un maximum
propre au jeu, le temps réellement écoulé depuis l'ouverture de la partie, et des règles de
cohérence propres au jeu (pour *Neon Survivor*, le numéro de vague est une fonction pure du
score : tout autre couple est une charge forgée). Cela arrête l'opportuniste qui ouvre la
console ; ce n'est pas une preuve contre un attaquant motivé, ce qui supposerait de rejouer la
simulation côté serveur. Le `DELETE` admin est le garde-fou honnête.

Tout ce qui est propre à un jeu — ce que compte `score`, son plafond, son sens de tri — vit
dans `backend/minigames_registry.py`. Ajouter un jeu, c'est une entrée là plus un dossier sous
`frontend/public/games/<slug>/` : aucune migration, aucun nouvel endpoint.

| Méthode | Chemin                                   | Accès | Description                                                    |
|---------|------------------------------------------|-------|----------------------------------------------------------------|
| GET     | `/api/minigames/games`                   | Tous  | Le registre — slug, métrique classée, plafond, sens de tri      |
| POST    | `/api/minigames/runs`                    | Tous  | Ouvrir une partie classée ; renvoie un jeton à usage unique     |
| POST    | `/api/minigames/runs/{token}/submit`     | Tous  | Soumettre une partie finie (validée, jeton consommé quoi qu'il arrive) |
| GET     | `/api/minigames/leaderboard?game=`       | Tous  | Meilleure partie par joueur, la meilleure d'abord — une ligne par joueur |
| GET     | `/api/minigames/me/best?game=`           | Tous  | Votre propre record sur un jeu                                  |
| DELETE  | `/api/minigames/scores/{score_id}`       | Admin | Supprimer une entrée aberrante à la main                        |

### Duels (échecs)

*Optionnel — 404 pour les non-admins tant que l'option `duels` est désactivée (elle demande aussi `minigames`). Le serveur est le seul arbitre : le client envoie un coup et le demi-coup qu'il croit jouer, et reçoit la position (FEN) et, pour le joueur au trait seulement, les coups légaux. Une partie à la fois par membre ; jusqu'à 3 défis en attente par membre ; un défi attend 14 jours.*

| Méthode | Chemin                             | Auth | Description                                                                 |
|---------|------------------------------------|------|-----------------------------------------------------------------------------|
| GET     | `/api/duels/`                      | Tous | Ma partie, les défis reçus et envoyé, les parties de la crew, mon bilan     |
| GET     | `/api/duels/members`               | Tous | Qui peut être défié, et pourquoi pas (`reason`)                             |
| GET     | `/api/duels/history`               | Tous | Parties finies, la plus récente d'abord (`user_id`, `limit`, `offset`)      |
| GET     | `/api/duels/leaderboard`           | Tous | Le classement de la crew : 1 point par victoire, ½ par nulle (`limit`, 100 au plus) |
| GET     | `/api/duels/record/{user_id}`      | Tous | Victoires, nulles, défaites — et le même compte face à l'appelant ; `bot` : son Elo contre l'ordinateur, ou null |
| POST    | `/api/duels/challenges`            | Tous | Défier un membre (`opponent_id`, `move_days` : 1, 3 ou 7)                   |
| POST    | `/api/duels/{id}/accept`           | Tous | Accepter (le membre défié ; les deux doivent être libres). Couleurs tirées au sort |
| POST    | `/api/duels/{id}/decline`          | Tous | Refuser (le membre défié)                                                   |
| POST    | `/api/duels/{id}/cancel`           | Tous | Retirer son propre défi                                                     |
| GET     | `/api/duels/{id}`                  | Tous | Une partie avec ses coups. Avec `?rev=N` : 204 si rien n'a changé           |
| POST    | `/api/duels/{id}/moves`            | Tous | Jouer (`uci`, par exemple `e2e4` ou `e7e8q` ; `ply`). 409 si l'échiquier est périmé |
| POST    | `/api/duels/{id}/resign`           | Tous | Abandonner                                                                  |
| POST    | `/api/duels/{id}/draw-offer`       | Tous | Proposer la nulle (un coup la retire)                                       |
| POST    | `/api/duels/{id}/draw-accept`      | Tous | Accepter la proposition de l'adversaire                                     |
| POST    | `/api/duels/{id}/draw-decline`     | Tous | La refuser                                                                  |
| POST    | `/api/duels/{id}/claim-timeout`    | Tous | Réclamer la victoire quand le délai de l'adversaire pour jouer est dépassé  |
| POST    | `/api/duels/{id}/messages`         | Tous | Un message dans la discussion de la partie (`content`, 200 caractères ; les deux joueurs) |
| DELETE  | `/api/duels/{id}/messages/{msg_id}`| Tous | Retirer son message (l'auteur), ou en supprimer un (admin, journalisé)      |

Les deux joueurs d'une partie discutent pendant qu'elle se joue et un jour après la fin ; la crew qui regarde lit la discussion sans y écrire. Jusqu'à 100 messages par partie, gardés avec elle et renvoyés avec elle (`messages`, `can_chat`) ; un message arrive chez les autres avec le suivi de l'échiquier. Un message ne rapporte pas d'XP et n'envoie pas de notification.

Une partie se termine par mat, pat, matériel insuffisant, trois fois la même position, cinquante coups sans prise (tous détectés par le serveur), abandon, accord, délai réclamé, ou toute seule après 14 jours sans coup — gagnée alors par celui qui a perdu le moins de pièces. Un défi n'est visible que de ses deux membres ; une partie peut être regardée par tout membre. Une fois par coup, le joueur au trait reçoit un rappel avant la fin du délai : 24 heures avant avec 3 ou 7 jours par coup, 6 heures avant avec 1 jour.

### Échecs contre l'ordinateur

*Derrière la même option `duels`. Le bot joue dans le navigateur du membre (`frontend/src/lib/chessBot`, dans un Web Worker) ; le serveur ne le fait jamais tourner. Le serveur garde les parties et l'Elo du membre contre le bot, et rejoue chaque partie avec python-chess quand elle se termine. Seul l'Elo bouge : une partie contre l'ordinateur ne compte dans aucun bilan, classement, XP, booster ni fil.*

| Méthode | Chemin                             | Auth | Description                                                                 |
|---------|------------------------------------|------|-----------------------------------------------------------------------------|
| GET     | `/api/duels/bot/me`                | Tous | Mon Elo (provisoire sur les 10 premières parties), ma meilleure victoire, la partie ouverte et la dernière, la prochaine couleur, et ce que vaut chaque bot maintenant (`levels` : victoire, nulle, défaite) |
| GET     | `/api/duels/bot/leaderboard`       | Tous | L'Elo de la crew contre l'ordinateur, le meilleur d'abord (`limit`, 100 au plus) |
| POST    | `/api/duels/bot/start`             | Tous | Commencer une partie (`bot_elo` : de 400 à 1600 par 100). Une partie encore ouverte compte perdue (`abandoned`) ; le même départ deux fois en 10 s est la même partie. 30 par heure |
| POST    | `/api/duels/bot/{id}/finish`       | Tous | La terminer : tous les coups depuis le départ (`moves`, UCI) et sa fin (`end`). Rejouée ; la fin doit être vraie sur l'échiquier, ou `resignation`. Envoyée deux fois, comptée une fois. 20 par minute |

L'Elo suit la formule standard contre le chiffre du bot : K = 40 sur les 10 premières parties, puis 20, jamais sous 100. Une victoire contre un bot à plus de 400 points sous l'Elo du joueur ne rapporte rien ; une défaite coûte toujours. Les couleurs alternent, les blancs d'abord. Un membre garde ses 50 dernières parties ; supprimer le compte les supprime. Limite connue : le serveur ne peut pas vérifier que les coups du bot sont les siens (il tourne dans le navigateur), donc une requête fabriquée peut se donner une victoire — une raison de plus pour que rien ne s'y gagne que le chiffre.

### Streams

| Méthode | Chemin                     | Accès               | Description                                |
|---------|----------------------------|---------------------|--------------------------------------------|
| GET     | `/api/streams/`            | Tous                | Lister les streams                         |
| GET     | `/api/streams/live-status` | Tous                | Récupérer le statut en direct via l'API Twitch Helix |
| POST    | `/api/streams/`            | Tous                | Ajouter un stream (nom de chaîne ou URL de clip) |
| PUT     | `/api/streams/{id}`        | Propriétaire / Admin | Modifier un stream                        |
| DELETE  | `/api/streams/{id}`        | Propriétaire / Admin | Supprimer un stream                       |

### Média

| Méthode | Chemin                   | Accès               | Description                                              |
|---------|--------------------------|---------------------|---------------------------------------------------------|
| GET     | `/api/media/`            | Tous                | Lister les médias (filtre `?event_id=` supporté)        |
| POST    | `/api/media/upload`      | Tous                | Envoyer une image ou une vidéo (max 100 Mo) ; miniatures ffmpeg |
| POST    | `/api/media/bulk-delete` | Admin uniquement    | Supprimer plusieurs éléments par liste d'ID             |
| DELETE  | `/api/media/{id}`        | Propriétaire / Admin | Supprimer un média                                     |

### Ma configuration

*Optionnel — 404 tant que l'option `setup` est désactivée. Chaque route d'écriture passe par `/me` — il n'existe aucune route d'écriture `/{user_id}` : la règle « seul le propriétaire » est imposée par la structure même des URL, pas par une vérification de rôle.*

| Méthode | Chemin                              | Accès           | Description                                                        |
|---------|---------------------------------------|-----------------|------------------------------------------------------------------------|
| GET     | `/api/setup/shared`                     | Public (jeton)  | Une configuration via son jeton de partage public — sans connexion, limité en fréquence |
| GET     | `/api/setup/me`                         | Tous            | Votre propre configuration (forme vide si rien d'enregistré)            |
| PUT     | `/api/setup/me`                         | Tous            | Enregistrer les 14 composants + champs personnalisés                    |
| POST    | `/api/setup/me/photos`                  | Tous            | Ajouter une photo (jusqu'à 5)                                            |
| PATCH   | `/api/setup/me/photos/{photo_id}`       | Tous            | Légender une photo (vide pour effacer)                                  |
| DELETE  | `/api/setup/me/photos/{photo_id}`       | Tous            | Supprimer une photo                                                      |
| GET     | `/api/setup/me/share`                   | Tous            | Votre lien de partage public actuel, s'il existe                        |
| POST    | `/api/setup/me/share`                   | Tous            | Créer/renouveler votre lien de partage public                           |
| DELETE  | `/api/setup/me/share`                   | Tous            | Révoquer votre lien de partage public                                   |
| GET     | `/api/setup/{user_id}`                  | Tous            | Voir la configuration d'un autre membre dans l'app                       |
| POST    | `/api/setup/{user_id}/react`            | Tous            | Réagir avec un emoji à la config d'un membre                            |

### Rétrospective d'après-événement

*Optionnel — 404 pour les non-admins tant que l'option `recap` est désactivée. Les chiffres financiers apparaissent pour les membres connectés (si la Trésorerie est active) mais jamais dans la version partagée publiquement.*

| Méthode | Chemin                              | Accès      | Description                                                      |
|---------|----------------------------------------|------------|----------------------------------------------------------------------|
| GET     | `/api/recap/shared`                     | Public (jeton) | Une rétrospective via son jeton de partage public — sans connexion, sans montants |
| GET     | `/api/recap/{event_id}`                 | Tous       | Rétrospective complète pour un membre — champion, MVP, nuits, photos, dépenses |
| GET     | `/api/recap/{event_id}/share`           | Admin uniquement | Lien de partage public actuel, s'il existe                    |
| POST    | `/api/recap/{event_id}/share`           | Admin uniquement | Créer/renouveler le lien de partage public de l'événement     |
| DELETE  | `/api/recap/{event_id}/share`           | Admin uniquement | Révoquer le lien de partage public de l'événement              |

### Kiosque / Grand écran

*Optionnel — la lecture `/summary` n'est autorisée que par un jeton kiosque révocable (comparaison en temps constant), jamais par un JWT personnel : sans risque de laisser tourner sur un projecteur partagé.*

| Méthode | Chemin                     | Accès            | Description                                                    |
|---------|------------------------------|------------------|--------------------------------------------------------------------|
| GET     | `/api/kiosk/admin`             | Admin uniquement | État actuel du kiosque (jeton créé ? activé ?)                     |
| POST    | `/api/kiosk/admin/token`       | Admin uniquement | Générer/renouveler le jeton kiosque (invalide toute ancienne URL)   |
| DELETE  | `/api/kiosk/admin/token`       | Admin uniquement | Effacer le jeton — aucune URL kiosque ne fonctionne tant qu'un nouveau n'est pas créé |
| GET     | `/api/kiosk/summary`           | Public (jeton)   | Tout ce que l'affichage projecteur fait défiler, en un seul appel   |

### Annonces et présence

| Méthode | Chemin                       | Accès      | Description                                                       |
|---------|--------------------------------|------------|------------------------------------------------------------------------|
| GET     | `/api/announcements/`            | Tous       | Annonces actuellement actives (les expirées sont filtrées)              |
| POST    | `/api/announcements/`            | Admin uniquement | Publier une annonce (relais Discord optionnel)                   |
| DELETE  | `/api/announcements/{id}`        | Admin uniquement | Supprimer/masquer une annonce                                    |
| POST    | `/api/presence/ping`             | Tous       | Heartbeat du navigateur — alimente la liste « qui est en ligne » du HUB |

### Courses

*Optionnel — 404 tant que le drapeau `groceries` est désactivé.*

| Méthode | Chemin                                        | Accès                          | Description                                                        |
|---------|-----------------------------------------------|--------------------------------|--------------------------------------------------------------------|
| GET     | `/api/groceries/events/{event_id}`            | Tous                           | Toute la liste de l'événement en un appel                          |
| POST    | `/api/groceries/events/{event_id}/items`      | Tous                           | Ajouter un article, en désignant éventuellement qui l'achète       |
| POST    | `/api/groceries/events/{event_id}/import`     | Tous                           | Ajouter des articles en masse (l'import CSV)                       |
| PUT     | `/api/groceries/items/{item_id}`              | Créateur, acheteur désigné ou admin | Modifier nom, catégorie, quantité, acheteur, ou cocher comme acheté |
| DELETE  | `/api/groceries/items/{item_id}`              | Créateur, acheteur désigné ou admin | Retirer un article                                            |

### Ludothèque

*Optionnel — 404 tant que le drapeau `games` est désactivé. L'import Steam demande un compte Steam lié depuis le profil (`/api/auth/steam/link`).*

| Méthode | Chemin                                     | Accès | Description                                                             |
|---------|--------------------------------------------|-------|-------------------------------------------------------------------------|
| GET     | `/api/games/catalog`                       | Tous  | Le catalogue partagé (titres de base + chaque ajout personnalisé)       |
| GET     | `/api/games/me`                            | Tous  | Ma ludothèque, ma liste de souhaits et mes filtres                      |
| PUT     | `/api/games/me/filters`                    | Tous  | Enregistrer mes filtres                                                 |
| POST    | `/api/games/me/library`                    | Tous  | Ajouter un jeu à ma ludothèque                                          |
| PUT     | `/api/games/me/library/{game_id}`          | Tous  | Modifier une entrée (nombre de joueurs, …)                              |
| PUT     | `/api/games/me/library/{game_id}/favorite` | Tous  | Mettre ou retirer le favori                                             |
| DELETE  | `/api/games/me/library/{game_id}`          | Tous  | Retirer un jeu de ma ludothèque                                         |
| POST    | `/api/games/me/wishlist`                   | Tous  | Ajouter un jeu à ma liste de souhaits                                   |
| DELETE  | `/api/games/me/wishlist/{game_id}`         | Tous  | L'en retirer                                                            |
| GET     | `/api/games/matches`                       | Tous  | Chaque autre membre, classé par jeux en commun avec moi                 |
| POST    | `/api/games/session`                       | Tous  | Les jeux possédés par tous les membres listés, puis (dès 3) ceux qui ne manquent qu'à l'un d'eux, avec son nom ; dans le plafond de joueurs du groupe |
| POST    | `/api/games/me/import-steam`               | Tous  | Importer mes jeux Steam dans ma ludothèque                              |

### Trophées

*Optionnel — 404 tant que le drapeau `trophies` est désactivé. Les éditions en brouillon restent réservées aux admins jusqu'à la révélation.*

| Méthode | Chemin                                            | Accès            | Description                                                              |
|---------|---------------------------------------------------|------------------|--------------------------------------------------------------------------|
| GET     | `/api/trophies/`                                  | Admin uniquement | Toute la vitrine, trophées archivés en dernier                           |
| POST    | `/api/trophies/`                                  | Admin uniquement | Créer un trophée                                                         |
| PUT     | `/api/trophies/{trophy_id}`                       | Admin uniquement | Modifier un trophée                                                      |
| DELETE  | `/api/trophies/{trophy_id}`                       | Admin uniquement | Supprimer un trophée que personne n'a encore gagné (sinon il est archivé) |
| POST    | `/api/trophies/{trophy_id}/image`                 | Admin uniquement | Envoyer son image                                                        |
| DELETE  | `/api/trophies/{trophy_id}/image`                 | Admin uniquement | Retirer son image                                                        |
| GET     | `/api/trophies/events/{event_id}`                 | Tous             | Les trophées d'un événement, tels que le lecteur peut les voir           |
| POST    | `/api/trophies/events/{event_id}`                 | Admin uniquement | Ajouter une édition de trophée à un événement                            |
| PATCH   | `/api/trophies/editions/{edition_id}`             | Admin uniquement | Modifier une édition                                                     |
| DELETE  | `/api/trophies/editions/{edition_id}`             | Admin uniquement | Supprimer une édition                                                    |
| PUT     | `/api/trophies/editions/{edition_id}/winners`     | Admin uniquement | Fixer les vainqueurs à la main                                           |
| POST    | `/api/trophies/editions/{edition_id}/vote`        | Tous             | Voter — un bulletin par membre et par édition, une relance ne compte jamais deux fois |
| POST    | `/api/trophies/editions/{edition_id}/reveal`      | Admin uniquement | Révéler les vainqueurs                                                   |
| POST    | `/api/trophies/events/{event_id}/open-votes`      | Admin uniquement | Ouvrir les votes des éditions d'un événement                             |
| POST    | `/api/trophies/events/{event_id}/close-votes`     | Admin uniquement | Clore tous les votes ouverts et proposer les vainqueurs                  |
| POST    | `/api/trophies/events/{event_id}/nudge`           | Admin uniquement | Relancer les participants qui n'ont pas encore voté                      |
| GET     | `/api/trophies/ballot`                            | Tous             | Mes votes ouverts, ou `null` (interrogé par les onglets ouverts)         |
| GET     | `/api/trophies/users/{user_id}`                   | Tous             | Les trophées révélés d'un membre, événement le plus récent en premier    |

### League of Legends (capture par l'application de bureau)

*Optionnel — 404 tant que le drapeau `lol_stats` est désactivé. Les parties sont envoyées par la capture de l'application de bureau, jamais saisies à la main.*

| Méthode | Chemin                          | Accès               | Description                                                                 |
|---------|---------------------------------|---------------------|-----------------------------------------------------------------------------|
| POST    | `/api/lol/matches`              | Tous, 30 par heure  | Envoyer une partie capturée. Les valeurs sont bornées (K/D/A, dégâts, durée, 10 joueurs au plus) et la partie ne compte pour un membre que si sa propre application l'a envoyée |
| GET     | `/api/lol/capture-status`       | Tous                | Ce que l'application de bureau d'un membre interroge pour savoir si elle doit capturer (répond même drapeau éteint, pour que l'application s'arrête) |
| GET     | `/api/lol/stats`                | Tous                | Statistiques agrégées (`?event_id=`, ou globales)                           |
| GET     | `/api/lol/matches`              | Tous                | Parties capturées (`?event_id=`)                                            |
| DELETE  | `/api/lol/matches/{match_id}`   | Admin uniquement    | Retirer une partie qui ne devrait pas compter (un test, un remake) ; audité |

### Temps de jeu (détection par l'application de bureau)

*Optionnel — 404 tant que le drapeau `gametime` est éteint. Les sessions sont construites à partir des battements de l'application de bureau, sur l'horloge du serveur.*

| Méthode | Chemin                             | Accès | Description                                                                 |
|---------|------------------------------------|-------|-----------------------------------------------------------------------------|
| POST    | `/api/gametime/heartbeat`          | Tous  | « Je joue à X » (3 jeux au plus), envoyé chaque minute tant qu'un jeu tourne ; prolonge la session ouverte ou en ouvre une. Classé sous la LAN à laquelle le membre participe aujourd'hui, sinon sous aucune |
| GET     | `/api/gametime/status`             | Tous  | Ce que l'application de bureau interroge pour savoir si elle doit compter (répond même drapeau éteint, pour que l'application s'arrête) |
| GET     | `/api/gametime/catalog`            | Tous  | Les exécutables que l'application reconnaît et ceux qu'elle ignore (`backend/gametime_catalog.json`) |
| GET     | `/api/gametime/events/{event_id}`  | Tous  | Le temps de jeu d'une LAN : totaux par jeu et par membre, carte par jour et heure locaux, en jeu maintenant, plus longue session |

### Suivi jeux (capture par l'application de bureau)

*Un interrupteur par jeu, `tracking_<jeu>_enabled`, éteint par défaut — 404 pour les membres tant qu'un jeu est éteint. `{game}` est une clé du registre (`backend/tracked_games.py`) : `wows` (World of Warships) aujourd'hui.*

| Méthode | Chemin                                 | Accès              | Description                                                                 |
|---------|----------------------------------------|--------------------|-----------------------------------------------------------------------------|
| GET     | `/api/tracking/games`                  | Tous               | Les jeux suivis, dans l'ordre de l'onglet : clé, nom, allumé ou non, comment un membre est reconnu (lien Steam ou compte de jeu), régions, catégories, stats |
| GET     | `/api/tracking/capture-status`         | Tous               | Ce que l'application de bureau interroge : quels jeux sont allumés, et si une LAN à laquelle le membre participe est en cours |
| POST    | `/api/tracking/{game}/matches`         | Tous, 30 par heure | Envoyer un match : `{"data": …}`, les données du jeu telles quelles (World of Warships : `replays/tempArenaInfo.json` tel qu'il apparaît au début de la bataille). 201 créé, 200 déjà là (l'application d'un autre membre l'a envoyé — pour World of Warships, reconnu à l'empreinte de la bataille et à une heure de début à moins de 3 minutes), 400 pas de compte renseigné, 403 pas parmi les joueurs, 422 refusé |
| GET     | `/api/tracking/{game}/stats`           | Tous               | Le classement de chaque membre lié (matchs, résultats, stats, ce qu'il a le plus joué — les navires), et les records (`?event_id=`, `?category=`) |
| GET     | `/api/tracking/{game}/matches`         | Tous               | Les matchs, du plus récent au plus ancien, par pages de 100 au plus (`?event_id=`, `?limit=`, `?offset=`) ; ce que chaque joueur a joué, avec son nom quand il est connu |
| DELETE  | `/api/tracking/matches/{match_id}`     | Admin uniquement   | Retirer un match qui ne devrait pas compter ; audité                        |
| GET     | `/api/tracking/accounts`               | Tous               | Mes comptes de jeu                                                          |
| PUT     | `/api/tracking/accounts/{game}`        | Tous               | Renseigner mon pseudo en jeu (et la région, pour un jeu qui en a ; World of Warships : le pseudo seul). Un compte, un membre |
| DELETE  | `/api/tracking/accounts/{game}`        | Tous               | Oublier mon compte (les matchs déjà joués gardent leurs lignes)             |
| GET     | `/api/tracking/member-accounts`        | Admin uniquement   | Qui a déclaré quel compte, `?game_key=` pour filtrer (500 au plus)          |
| DELETE  | `/api/tracking/member-accounts/{user_id}/{game}` | Admin uniquement | Libérer le compte d'un membre, pris par erreur ou par quelqu'un d'autre (journalisé ; ses matchs gardent leurs lignes). Supprimer un membre libère aussi les siens |
| GET     | `/api/tracking/wargaming`              | Admin uniquement   | Noms des navires de World of Warships : si une clé Wargaming est enregistrée (jamais la clé), le serveur, le nombre de navires connus, la dernière récupération et la dernière erreur |
| PUT     | `/api/tracking/wargaming`              | Admin uniquement   | `{application_id?, realm?, clear?}`. Une nouvelle clé est d'abord essayée par un appel ; un refus est un 400 dont le détail est le code d'erreur de Wargaming (`INVALID_APPLICATION_ID`, `INVALID_IP_ADDRESS`…). En écriture seule, auditée sans sa valeur, effacée de toute copie de la base |

### XP et niveaux

*Optionnel — 404 tant que le drapeau `xp` est désactivé. Dérivé à la lecture des tournois, présences, chat et médias ; le registre est mis en cache 30 s par processus et invalidé par toute écriture qui compte.*

| Méthode | Chemin                      | Accès | Description                                                                 |
|---------|-----------------------------|-------|-----------------------------------------------------------------------------|
| GET     | `/api/xp/crew`              | Tous  | L'XP et le niveau de chaque membre actif, du meilleur au dernier (classement du Hub) |
| GET     | `/api/xp/users/{user_id}`   | Tous  | L'XP d'un membre avec son détail                                            |

### Cadres d'avatar

*Optionnel — 404 tant que le drapeau `avatar_frames` est désactivé (il demande aussi `xp`). Payé avec le solde à dépenser, comme les boosters ; le niveau ne bouge pas.*

| Méthode | Chemin                                | Accès | Description |
|---------|---------------------------------------|-------|-------------|
| GET     | `/api/cosmetics/me`                   | Tous  | Mon solde à dépenser, les trois cadres (prix, possédés) et ce que je porte |
| POST    | `/api/cosmetics/frames/{frame}/buy`   | Tous  | Acheter un cadre (`holo`, `gold`, `rainbow`) et le porter ; 400 si le solde ne suffit pas, 409 s'il est déjà à moi |
| PUT     | `/api/cosmetics/wear`                 | Tous  | Porter un cadre que je possède et une couleur de pseudo (`frame`, `name_color` : gold, coral, rose, lilac, sky, cyan, mint ou lime, avec un cadre possédé ; null pour aucun) |
| GET     | `/api/cosmetics/crew`                 | Tous  | Ce que porte chaque membre actif, par id — seulement ceux qui portent quelque chose |

### Cartes et boosters

*Optionnel — 404 tant que le drapeau `cards` est désactivé ; nécessite l'XP.*

| Méthode | Chemin                                     | Accès | Description                                                                          |
|---------|--------------------------------------------|-------|--------------------------------------------------------------------------------------|
| GET     | `/api/cards/me`                            | Tous  | Mes boosters non ouverts, après attribution de ce que j'ai gagné depuis ma dernière visite (booster du jour compris, avec son état) |
| POST    | `/api/cards/boosters/buy`                  | Tous  | Acheter un booster avec l'XP dépensable ; 409 quand le solde ne couvre plus         |
| POST    | `/api/cards/boosters/{booster_id}/open`    | Tous  | Révéler les cartes d'un booster dans l'ordre des emplacements (l'Épique en dernier) ; une seconde ouverture est refusée |
| GET     | `/api/cards/collection/{user_id}`          | Tous  | La collection d'un membre, visible par tout le crew                                  |
| POST    | `/api/cards/recycle`                       | Tous  | Recycler des doublons de cartes communes contre de l'XP à dépenser : `count` exemplaires d'un type (`face_id`), ou tous (`face_id` nul) ; un exemplaire de chaque reste. 409 quand il n'en reste plus ; 404 tant que `cards_recycling` est désactivé |

### Échanges de cartes

*Optionnel — 404 tant que le drapeau `cards_trading` est désactivé (il nécessite aussi `cards`). Seuls les doublons circulent : chacun garde un exemplaire de chaque carte, la carte signature ne bouge jamais, et personne ne reçoit sa propre carte. Rien n'est réservé tant qu'une offre attend ; tout est revérifié, en série, à l'acceptation.*

| Méthode | Chemin                                 | Accès        | Description                                                                                                                                                                                   |
|---------|----------------------------------------|--------------|-----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| GET     | `/api/cards/trades`                    | Tous         | Mes offres : reçues et envoyées (en attente), et l'historique. Les offres expirées (7 jours) ou devenues impossibles sont fermées à la lecture                                                |
| POST    | `/api/cards/trades`                    | Tous         | Proposer 1 à 3 de mes doublons contre 1 à 3 des siens (`recipient_id`, `give`, `take`, `listing_id` et `note` facultatifs) ; un même 400 pour toute carte non échangeable, sans dire laquelle |
| POST    | `/api/cards/trades/{trade_id}/accept`  | Destinataire | Échanger les cartes, toutes les règles revérifiées ; 409 si une carte a bougé depuis (l'offre est alors annulée)                                                                              |
| POST    | `/api/cards/trades/{trade_id}/decline` | Destinataire | Refuser l'offre                                                                                                                                                                               |
| POST    | `/api/cards/trades/{trade_id}/cancel`  | Auteur       | Retirer l'offre                                                                                                                                                                               |
| GET     | `/api/cards/listings`                  | Tous         | La Bourse du crew : les doublons mis à l'échange                                                                                                                                              |
| POST    | `/api/cards/listings`                  | Tous         | Mettre un doublon à l'échange (`face_id`, `rarity`, `note` facultative)                                                                                                                       |
| DELETE  | `/api/cards/listings/{listing_id}`     | Auteur       | Retirer une annonce                                                                                                                                                                           |
| GET     | `/api/cards/trade-suggestions`         | Tous         | Jusqu'à trois membres avec qui un échange arrange les deux côtés                                                                                                                              |

### Contrat mensuel

*Optionnel — 404 tant que le drapeau `quests` est désactivé, et seulement avec l'XP activée.*

| Méthode | Chemin                  | Accès | Description                                                                      |
|---------|-------------------------|-------|----------------------------------------------------------------------------------|
| GET     | `/api/quests/current`   | Tous  | Le contrat du mois et ma progression (le premier regard du mois le crée)         |

### Web Push

*Optionnel — toutes les routes sauf `public-key` répondent 404 tant que `push_enabled` est éteint, admins compris. Un abonnement est désigné par son `endpoint`, envoyé dans le corps JSON (`DELETE` compris) ; ce doit être une URL `https` d'un service de push connu (FCM, Mozilla, Apple, Microsoft WNS), tout le reste est un 422.*

| Méthode | Chemin                     | Accès | Description |
|---------|----------------------------|-------|-------------|
| GET     | `/api/push/public-key`     | Tous  | `{public_key, enabled}` : la clé publique VAPID (base64url, l'`applicationServerKey` du navigateur), `null` tant que le push est éteint ; 503 si le fichier de clés est illisible |
| POST    | `/api/push/subscriptions`  | Tous  | Abonner cet appareil : `PushSubscription.toJSON()` (`endpoint`, `keys.p256dh`, `keys.auth`) et `announcements` facultatif. `201 {endpoint, announcements}`. Un endpoint déjà connu est rattaché au compte appelant ; sans `announcements`, l'appareil garde son choix (faux s'il est nouveau). 10 appareils par membre, le plus ancien partant |
| PATCH   | `/api/push/subscriptions`  | Tous  | `{endpoint, announcements}` : cet appareil reçoit-il aussi les annonces de la crew ; 404 s'il n'est pas à l'appelant |
| DELETE  | `/api/push/subscriptions`  | Tous  | `{endpoint}` : oublier cet appareil ; `204`, aussi quand il n'y avait rien à oublier. Jamais celui d'un autre |
| POST    | `/api/push/test`           | Tous  | Une notification de test vers mes propres appareils : `{devices, queued}`. 3 par minute et par compte |

### Réglages, Activité, Audit et Sauvegarde

| Méthode | Chemin                | Accès           | Description                                                                  |
|---------|-----------------------|-----------------|------------------------------------------------------------------------------|
| GET     | `/api/settings/`      | Admin uniquement | Lister tous les réglages configurables                                      |
| PUT     | `/api/settings/{key}` | Admin uniquement | Enregistrer un réglage (twitch_client_id/secret, discord_oauth_enabled/client_id/client_secret, push_enabled, …) |
| GET     | `/api/activity/`      | Tous            | Fil d'activité paginé (`?limit=`)                                            |
| GET     | `/api/audit/`         | Admin uniquement | Journal d'audit admin paginé                                                |
| GET     | `/api/backup/export`  | Admin uniquement | Télécharger un `tar.gz` de la BDD + du dossier uploads (instantané SQLite cohérent ; `X-Backup-Estimate` porte la taille) |
| GET     | `/api/backup/storage` | Admin uniquement | Espace disque du volume des envois                                           |
| POST    | `/api/backup/import`  | Admin uniquement | Restaurer une archive d'`/export` (corps brut `application/gzip`) : remplace BDD + envois, puis redémarre le backend |

---

## Rôles et permissions

| Rôle        | Capacités                                                                                        |
|-------------|--------------------------------------------------------------------------------------------------|
| `admin`     | Tout — gestion des utilisateurs, rôles, invitations, dépenses, tournois, réglages, journal d'audit |
| `treasurer` | Créer / modifier / supprimer des dépenses ; consulter toutes les données                         |
| `user`      | Consulter toutes les données ; gérer son propre profil ; RSVP aux événements ; participer aux tournois |

Le premier compte inscrit est automatiquement promu `admin`.

---

## Répartition des coûts au prorata

Les dépenses sont réparties proportionnellement au nombre de nuits de présence de chaque participant :

```
nuits(utilisateur) = date_depart - date_arrivee
part(utilisateur)  = nuits(utilisateur) / total_nuits * total_depenses
```

Les dates sont définies **par événement**, pas globalement : indiquez RSVP « présent » sur la page
**LAN Party** et confirmez vos dates d'arrivée/départ dans la fenêtre de l'événement pour apparaître
dans sa répartition. L'onglet Prorata de la Trésorerie permet de choisir l'événement à répartir (par
défaut le plus proche à venir) et d'exporter le résultat en CSV.

**Qui doit à qui** est un ensemble minimal de transferts, calculé en centimes. Depuis la 1.4.2,
chaque paiement est un **transfert** (montant, date réelle, note, qui l'a saisi) : le débiteur
clique « paiement envoyé » sur sa ligne, ou le trésorier / un admin saisit n'importe quel transfert
— un remboursement partiel, un paiement fait en dehors du plan, ou le rattrapage de virements faits
pendant la LAN. Le plan est **figé** au premier paiement : un paiement ne change que les lignes des
personnes concernées. Il est recalculé quand une dépense ou une présence change, quand un transfert
qu'il comptait est supprimé, quand un transfert daté d'avant lui est saisi, ou avec le bouton
« Recalculer le plan » du trésorier. Chaque transfert est audité ; les deux membres sont prévenus,
ainsi que toute personne dont les paiements à faire changent.

---

## Dépannage

**Port déjà utilisé** — changez le port hôte dans `docker-compose.yml` :
```yaml
ports:
  - "127.0.0.1:8001:8000"   # backend (boucle locale uniquement)
  - "3002:80"     # frontend
```

**Réinitialiser la base de données**
```bash
docker compose down
rm -rf data/
docker compose up
```

**Reconstruire après modification du code**
```bash
docker compose up --build          # normal
docker compose build --no-cache    # à partir de zéro
```

**Consulter les logs**
```bash
docker compose logs -f backend
docker compose logs -f frontend
```

**Discord « Invalid OAuth2 redirect_uri »** — l'URI enregistrée dans le portail Discord doit
correspondre **exactement** à `{app_base_url}/api/auth/discord/callback` (même schéma, hôte, port,
sans slash final), et vous devez cliquer sur **Save Changes** dans Discord.

**ARM / Raspberry Pi** — le Dockerfile backend installe les bibliothèques natives de Pillow
(`libjpeg-dev`, `zlib1g-dev`, `libpng-dev`) et `ffmpeg`, toutes disponibles pour ARM64 (Pi 4/5) via
les dépôts Debian standard. La compilation fonctionne sans modification sur ARM64.

---

## Application de bureau (Windows)

Un client Windows natif dans la zone de notification, pour les équipes qui préfèrent ne pas garder
un onglet de navigateur ouvert — même connexion, tout identique, plus les notifications natives et
les mises à jour automatiques.

- **La même appli, dans une vraie fenêtre.** Une coquille [Tauri](https://tauri.app/) demande une
  fois l'URL de votre instance (comme choisir un espace de travail Slack), puis embarque l'appli web
  telle quelle — aucune interface séparée à maintenir.
- **Reste connectée.** Jetons à session glissante de 30 jours ; pas de reconnexion quotidienne.
- **Vit dans la zone de notification.** Se réduit au lieu de quitter ; notifications Windows natives
  pour les nouveaux tournois, médias, mises à jour de planification et demandes de matériel, avec des
  bascules par catégorie, et un clic sur une notification ouvre directement la page concernée.
- **Le SSO Discord** s'ouvre dans votre navigateur système plutôt que dans une fenêtre intégrée, et
  reprend automatiquement la main une fois connecté.
- **Se met à jour automatiquement** une fois installée — vérifie une fois par lancement, aucun
  téléchargement manuel par la suite.

Un installeur Windows signé (`LPM_Desktop_v<version>_x64.msi`) est publié sur
[lanpartymanager.com](https://lanpartymanager.com/fr/) — la section Desktop du site renvoie vers la
version courante. Une fois installée, l'application consulte
`https://lanpartymanager.com/assets/desktop/latest.json` à chaque lancement et n'accepte qu'une mise à
jour dont la signature correspond à la clé publique compilée dedans. Le code source se trouve dans
[`desktopapp/`](../desktopapp/) — voir [`desktopapp/README.md`](../desktopapp/README.md) (en anglais)
pour compiler et lancer depuis les sources :

```powershell
cd desktopapp
npm install
npm run dev
```

---

## Structure du projet

```
Lan-Party-Manager/
├── docker-compose.yml
├── data/                      # BDD SQLite (auto-créée, gitignored)
├── uploads/                   # Avatars, médias, miniatures (auto-créés, gitignored)
│
├── backend/
│   ├── Dockerfile             # python:3.11-slim + libs Pillow + ffmpeg
│   ├── requirements.txt
│   ├── main.py                # App FastAPI, middleware, migrations au démarrage
│   ├── database.py            # Moteur SQLAlchemy, session, mode WAL SQLite
│   ├── models.py              # Modèles ORM
│   ├── schemas.py             # Schémas Pydantic (requêtes/réponses)
│   ├── auth.py                # Helpers JWT, hachage des mots de passe, sentinelle sans mot de passe
│   ├── oauth_discord.py       # Client OAuth2 Discord + helpers d'état signé (SSO)
│   ├── activity.py            # Helpers journal d'activité + audit
│   ├── prorata.py             # Logique de calcul au prorata (par événement)
│   ├── link_preview.py        # Récupère titre/description/image pour un lien partagé dans le chat
│   ├── alembic/               # Migrations de schéma (versionnées)
│   ├── router_auth.py         # /api/auth (connexion pseudo/e-mail, garde d'invitation, SSO Discord, reset mdp)
│   ├── router_users.py        # /api/users
│   ├── router_expenses.py     # /api/expenses (prorata prend ?event_id=)
│   ├── router_prizes.py       # /api/prizes (optionnel, remplace la Trésorerie une fois activé)
│   ├── router_sponsors.py     # /api/sponsors (bannières optionnelles : image/webm + lien)
│   ├── router_tournaments.py  # /api/tournaments (toutes rondes, classements, Panthéon, têtes de série)
│   ├── router_events.py       # /api/events (RSVP avec dates, capacité, codes d'invitation par événement)
│   ├── router_chat.py         # /api/chat (Craving Chat optionnel : messages, réactions, épingle, WebSocket)
│   ├── router_planning.py     # /api/planning (calendrier optionnel : proposer, répondre, verrouiller)
│   ├── router_gear.py         # /api/gear (matériel BYO optionnel : annonces, demandes, casier)
│   ├── router_checklist.py    # /api/checklist (checklist de préparation privée, optionnelle)
│   ├── router_minigames.py    # /api/minigames (optionnel, jetons de partie + classement)
│   ├── minigames_registry.py  # Métrique, plafond et validation par jeu — ajouter un jeu ici
│   ├── router_duels.py        # /api/duels (optionnel, les échecs entre deux membres)
│   ├── duels.py               # Règles des duels : une partie à la fois, délais, python-chess en arbitre
│   ├── router_duel_bot.py     # /api/duels/bot (optionnel, les échecs contre l'ordinateur : l'échelle d'Elo)
│   ├── bot_games.py           # Les parties et l'Elo contre le bot, rejouées avec python-chess (le bot joue dans le navigateur)
│   ├── router_streams.py      # /api/streams (détection de clips, statut Twitch en direct)
│   ├── router_media.py        # /api/media (filtre par événement, réactions, suppression groupée)
│   ├── router_setup.py        # /api/setup (vitrine « Ma configuration » optionnelle + lien public)
│   ├── router_recap.py        # /api/recap (rétrospective d'après-événement optionnelle + lien public)
│   ├── router_kiosk.py        # /api/kiosk (affichage projecteur optionnel, autorisé par jeton)
│   ├── router_announcements.py# /api/announcements (bannière PA admin + relais Discord)
│   ├── router_presence.py     # /api/presence (heartbeat navigateur, qui est en ligne)
│   ├── router_groceries.py    # /api/groceries (optionnel, liste de courses par événement)
│   ├── router_games.py        # /api/games (optionnel : ludothèque, souhaits, import Steam, recherche)
│   ├── router_trophies.py     # /api/trophies (optionnel : trophées, éditions, votes, révélation)
│   ├── router_lol.py          # /api/lol (optionnel, parties LoL capturées par l'application de bureau)
│   ├── router_tracking.py     # /api/tracking (les autres jeux suivis : World of Warships…)
│   ├── router_xp.py           # /api/xp (optionnel, XP et niveaux dérivés à la lecture — xp.py)
│   ├── router_cards.py        # /api/cards (optionnel, cartes et boosters — cards.py)
│   ├── router_quests.py       # /api/quests (optionnel, contrat mensuel — quests.py)
│   ├── router_settings.py     # /api/settings
│   ├── router_activity.py     # /api/activity
│   ├── router_audit.py        # /api/audit
│   ├── router_backup.py       # /api/backup
│   ├── mailer.py               # Client SMTP — e-mails de réinitialisation de mot de passe
│   └── discord_notify.py       # Webhook Discord — annonces + rappels RSVP
│
├── frontend/
    ├── Dockerfile             # build node:20-alpine → service nginx:alpine
    ├── nginx.conf             # fallback SPA, proxy /api, service direct /uploads
    ├── package.json
    └── src/
        ├── App.tsx            # Routeur, contexte d'auth, Layout partagé
        ├── contexts/          # AuthContext, AppConfigContext
        ├── lib/api.ts         # Client Axios + toutes les fonctions API
        ├── types/index.ts     # Interfaces TypeScript
        ├── i18n/              # Setup i18next + fichiers de langue EN/FR
        ├── hooks/             # useActivityFeed, useCravingChat (WebSocket), usePresenceHeartbeat, useNoindex
        ├── components/
        │   ├── Navbar.tsx     # Nav responsive ; liens filtrés par fonctionnalité ; Réglages + Audit réservés aux admins
        │   ├── Footer.tsx
        │   ├── TournamentBracket.tsx
        │   ├── ProRataTable.tsx
        │   ├── ChecklistSection.tsx  # Widget de checklist de préparation (page détail événement)
        │   ├── CravingChatSection.tsx # Liste de bulles de chat — mentions, réponses, réactions, épingle, recherche (Hub + page dédiée)
        │   ├── MiniGames.tsx        # Sélecteur de jeu + jeu intégré + classement (onglet Arène)
        │   ├── AnnouncementsManager.tsx # Admin : composer/expirer la bannière PA
        │   ├── KioskManager.tsx      # Admin : créer/révoquer le jeton kiosque
        │   ├── MediaReactions.tsx    # Réactions emoji (partagé entre Média et Ma configuration)
        │   └── ui/            # QRModal, Lightbox, DiscordButton, LanguageToggle, …
        └── pages/
            ├── Login.tsx          # Pseudo/e-mail + mot de passe, saisie rapide d'invitation, SSO Discord
            ├── Register.tsx       # Validation du code d'invitation, contexte d'événement, dates RSVP, SSO Discord
            ├── ForgotPassword.tsx # Demander un lien de réinitialisation par e-mail
            ├── ResetPassword.tsx  # Définir un nouveau mot de passe depuis un jeton de réinitialisation
            ├── DiscordComplete.tsx # Atterrissage OAuth2 — lit le JWT depuis le fragment d'URL, puis redirige
            ├── Dashboard.tsx      # Roster de l'équipe, fil d'activité, panthéon, Craving Chat intégré
            ├── CravingChatPage.tsx # Page de chat plein écran dédiée, accessible depuis l'icône de la Navbar
            ├── Profile.tsx        # Avatar, t-shirt, rôles, liaison Discord, Ma configuration, événements à venir
            ├── PlayerProfile.tsx  # Profil d'un coéquipier dans l'app (configuration, sponsors, stats)
            ├── Events.tsx         # RSVP avec dates, affichage de la capacité, codes d'invitation admin
            ├── EventDetailPage.tsx # Matériel, Checklist, Planification, Sponsors pour un événement
            ├── Planning.tsx       # Calendrier de la LAN : sélectionner un créneau pour le verrouiller ou le proposer, répondre
            ├── Finances.tsx       # Dépenses + export CSV au prorata
            ├── Prizes.tsx         # Tableau des lots par événement (photo + description)
            ├── Tournaments.tsx    # Classements toutes rondes + interface de têtes de série
            ├── Streams.tsx        # Intégrations clips + chaînes, badge en direct, bascule chat
            ├── Media.tsx          # Filtre par événement, réactions, suppression groupée, miniatures vidéo
            ├── RecapPage.tsx      # Page de temps forts d'après-événement (+ SharedRecapPage, par jeton)
            ├── SharedSetupPage.tsx # Vue publique de « Ma configuration » via lien de partage
            ├── Kiosk.tsx          # Affichage projecteur en lecture seule, autorisé par jeton
            ├── Settings.tsx       # Admin : Twitch + SSO Discord, SMTP, devise, bascules de fonctionnalités, sauvegarde
            └── AuditLog.tsx       # Admin : journal d'audit
│
└── desktopapp/                # Client Windows dans la zone de notification (Tauri) — voir « Application de bureau » ci-dessus
    ├── ui/                     # la coquille embarquée — écran URL serveur, panneau de réglages
    └── src-tauri/              # Rust : fenêtre/zone de notification, sondage d'activité, SSO Discord, mise à jour auto
```

---

## Localisation

Toute l'interface est disponible en **français et en anglais**, commutable depuis la barre de
navigation (et depuis les pages Connexion/Inscription pour les invités). Le choix de langue est
conservé dans `localStorage`. Les traductions se trouvent dans `frontend/src/i18n/locales/{en,fr}.json`,
et l'intégration continue impose une parité totale des clés entre les deux via `scripts/check_i18n_parity.py`.

---

## Licence

Distribué sous **licence publique générale GNU Affero v3.0 (AGPL-3.0)** — voir [LICENSE](../LICENSE).
(Les versions jusqu'à la 1.3.2 étaient en GPL-2.0 ; le passage en AGPL-3.0 commence avec la 1.3.3.)
