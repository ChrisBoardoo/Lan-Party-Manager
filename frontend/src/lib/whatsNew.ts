// "What's new" (roadmap 10.7): a short screen at the first visit after a
// milestone version, then again only for what's new since (an rc, a patch, a
// feature an admin turns on later): a device remembers the items it was shown. The text is written in md/17.version_patchnote/
// (one FR and one EN file per milestone, local-only) and copied here at the rc:
// md/ is neither in git nor in the image. Only what's switched on shows — each
// crew runs its own mix of features.
import type { useAppConfig } from '../contexts/AppConfigContext'
import { APP_VERSION, milestoneOf } from './milestone'

type AppConfig = ReturnType<typeof useAppConfig>

export interface WhatsNewItem {
  /** Picks the icon (components/WhatsNewModal.tsx). */
  key: string
  /** Shown only when this is true on the instance; always shown without it. */
  when?: (config: AppConfig) => boolean
  fr: { title: string; text: string }
  en: { title: string; text: string }
}

export const WHATS_NEW: Record<string, WhatsNewItem[]> = {
  '1.6': [
    {
      key: 'tracking',
      when: (c) => c.trackingEnabled,
      fr: {
        title: 'Suivi des jeux',
        text: "Un nouvel onglet dans Jeux : les parties jouées ensemble, en commençant par World of Warships, envoyées par l'app desktop. Saisis ton pseudo de jeu dans l'onglet pour y apparaître.",
      },
      en: {
        title: 'Game tracking',
        text: 'A new tab in Games: the games you play together, starting with World of Warships, sent by the desktop app. Enter your in-game name in the tab to show up.',
      },
    },
    {
      key: 'tournaments',
      fr: {
        title: 'Tournois en BO3 et BO5',
        text: "Les matchs se jouent en plusieurs manches, notées une par une, la finale peut avoir son propre format, et un tournoi rapide se lance sans préparation.",
      },
      en: {
        title: 'Best-of-3 and best-of-5 tournaments',
        text: 'Matches are played over several games, scored one by one, the final can have its own format, and a quick tournament starts with no setup.',
      },
    },
    {
      key: 'planning',
      when: (c) => c.planningEnabled,
      fr: {
        title: 'Le planning, façon agenda',
        text: "La semaine de la LAN comme dans un agenda. Sur chaque créneau proposé, réponds « Je joue » ou « Pas dispo ».",
      },
      en: {
        title: 'Planning, calendar style',
        text: "The LAN week laid out like a calendar. On each proposed slot, answer “I'm in” or “Can't make it”.",
      },
    },
    {
      key: 'souvenirs',
      when: (c) => c.cardsEnabled,
      fr: {
        title: 'Cartes Souvenirs',
        text: "Des cartes faites avec les photos de la LAN, composées par l'admin, à gagner dans les boosters. Et chaque jour, ta première action avec la crew (un message, une réaction, un vote) t'offre un booster de 2 cartes, tiré là où il t'en manque le plus : Souvenirs ou Joueurs.",
      },
      en: {
        title: 'Souvenir cards',
        text: "Cards made from the LAN's photos, put together by the admin, to win in boosters. And every day, your first action with the crew (a message, a reaction, a vote) gets you a 2-card booster, drawn where you're missing the most: Souvenirs or Players.",
      },
    },
    {
      key: 'duels',
      when: (c) => c.duelsEnabled,
      fr: {
        title: 'Les échecs entre membres',
        text: "Dans les mini-jeux, défie un membre de la crew aux échecs. Un coup à la fois : une demi-heure si vous êtes là tous les deux, plusieurs jours sinon. Une victoire rapporte de l'XP, et un classement fait le compte.",
      },
      en: {
        title: 'Chess between members',
        text: "In the mini-games, challenge a member of the crew at chess. One move at a time: half an hour when you're both here, days when you're not. A win is worth XP, and a leaderboard keeps the score.",
      },
    },
    {
      key: 'trophies',
      when: (c) => c.trophiesEnabled,
      fr: {
        title: 'Tes trophées en vitrine',
        text: 'Les trophées gagnés en LAN sont mis en avant sur la fiche de chaque joueur.',
      },
      en: {
        title: 'Your trophies on show',
        text: "Trophies won at a LAN are featured on each player's page.",
      },
    },
    {
      key: 'push',
      when: (c) => c.pushEnabled,
      fr: {
        title: 'Les notifications sur ton téléphone',
        text: "Ajoute LPM à l'écran d'accueil, puis active les notifications dans Profil : tu es prévenu même LPM fermé.",
      },
      en: {
        title: 'Notifications on your phone',
        text: "Add LPM to your home screen, then switch notifications on in Profile: you're told even with LPM closed.",
      },
    },
    {
      key: 'servers',
      when: (c) => c.serversEnabled,
      fr: {
        title: 'Les serveurs de la crew',
        text: "La page de la LAN donne l'adresse des serveurs de jeu, leur mot de passe, et un bouton « Rejoindre » pour les jeux Steam.",
      },
      en: {
        title: "The crew's servers",
        text: "The LAN's page gives the game servers' addresses, their passwords, and a “Join” button for Steam games.",
      },
    },
    {
      key: 'merch',
      when: (c) => c.merchEnabled && c.merchHasItems,
      fr: {
        title: 'Le merch de la crew',
        text: "Les articles de la crew, depuis le pied de page. Dis « J'en ai un » pour apparaître sous l'article.",
      },
      en: {
        title: "The crew's merch",
        text: "The crew's items, from the footer. Say “I have one” to show up under the item.",
      },
    },
    {
      key: 'chat',
      when: (c) => c.cravingChatEnabled,
      fr: {
        title: 'Le Craving Chat, toute l\'année',
        text: "Un seul fil pour toute la crew, ouvert toute l'année. Photos, GIF et sondages rapides, réponse d'un glissement au téléphone, et un compteur de messages non lus sur l'icône Chat.",
      },
      en: {
        title: 'The Craving Chat, all year round',
        text: 'One thread for the whole crew, open all year. Photos, GIFs and quick polls, swipe to reply on a phone, and an unread count on the Chat icon.',
      },
    },
    {
      key: 'frames',
      when: (c) => c.avatarFramesEnabled,
      fr: {
        title: "Cadres d'avatar",
        text: "Avec ton XP à dépenser, offre-toi un cadre holo, or ou arc-en-ciel dont les couleurs tournent autour de ton avatar, et choisis une couleur pour ton pseudo. Ça se passe sur ton profil.",
      },
      en: {
        title: 'Avatar frames',
        text: 'With your spendable XP, treat yourself to a holo, gold or rainbow frame whose colours turn round your avatar, and pick a colour for your name. Head to your profile.',
      },
    },
    {
      // rc4 (CrossWax, 2026-11-27): a device that closed the rc3 screen sees this one alone.
      key: 'draw',
      when: (c) => c.gamesEnabled,
      fr: {
        title: 'Le prochain jeu, tiré au sort',
        text: "En haut de Jeux › On joue à quoi ?. Coche qui joue, ou les joueurs de la LAN d'un seul geste, puis laisse le hasard choisir parmi vos jeux, même ceux où il ne manque qu'un joueur. Pas convaincu ? « Pas celui-là », et ça relance.",
      },
      en: {
        title: 'The next game, drawn at random',
        text: 'At the top of Games › What do we play?. Tick who’s playing, or the LAN’s players in one tap, then let chance pick among your games, even those only one of you lacks. Not convinced? “Not this one”, and it rolls again.',
      },
    },
    {
      // rc8 (lot E.6, 2026-12-04): a device that saw the rc7 screen sees this one alone.
      key: 'chessBot',
      when: (c) => c.duelsEnabled,
      fr: {
        title: "Les échecs contre l'ordinateur",
        text: "Dans les Duels, joue contre l'ordinateur sur une échelle de bots de 400 à 1600 : tu gagnes, tu montes ; tu perds, tu descends. Seul ton Elo bouge, et la crew le voit dans le classement et sur ta fiche.",
      },
      en: {
        title: 'Chess against the computer',
        text: 'In Duels, play the computer on a ladder of bots from 400 to 1600: win and you climb, lose and you step down. Only your Elo moves, and the crew sees it in the leaderboard and on your page.',
      },
    },
  ],
  '1.7': [
    {
      key: 'floorplan',
      when: (c) => c.floorplanEnabled,
      fr: {
        title: 'Plan de salle 3D & réservation de poste',
        text: 'Visualise la salle en 2D ou en 3D plein écran, choisis ton siège à côté de ton duo et retrouve ton numéro de poste directement sur la page de la LAN.',
      },
      en: {
        title: '3D venue floorplan & seat booking',
        text: 'Explore the room in 2D or fullscreen 3D, pick your seat next to your duo, and see your station number right on the LAN page.',
      },
    },
    {
      key: 'predictions',
      when: (c) => c.predictionsEnabled,
      fr: {
        title: 'Pronostics en XP sur les tournois',
        text: "Avant le début d'un match, mise 10 à 50 XP sur ton favori. Les cotes défilent en direct sur le kiosque et le pot est redistribué automatiquement au score final.",
      },
      en: {
        title: 'Tournament XP predictions',
        text: 'Before a match begins, bet 10 to 50 XP on your favorite. Live odds show up on the kiosk and the pot is paid out automatically on final score.',
      },
    },
    {
      key: 'meals',
      when: (c) => c.mealsEnabled,
      fr: {
        title: 'Menus, Chefs & remerciements',
        text: "Consulte les repas prévus sur le week-end, porte-toi volontaire en cuisine, partage la photo du plat et remercie les chefs d'un clic.",
      },
      en: {
        title: 'Meals, Chefs & appreciation',
        text: 'See the weekend meal schedule, volunteer to cook, share a photo of the dish, and thank the chefs in one click.',
      },
    },
    {
      key: 'soundboard',
      when: (c) => c.soundboardEnabled,
      fr: {
        title: 'Soundboard Kiosque',
        text: 'Déclenche les jingles de la crew en direct sur le vidéoprojecteur depuis ton téléphone pendant la LAN.',
      },
      en: {
        title: 'Kiosk Soundboard',
        text: "Trigger the crew's jingles live on the projector straight from your phone during the LAN.",
      },
    },
    {
      key: 'wrapped',
      when: (c) => c.recapEnabled,
      fr: {
        title: 'LAN Wrapped & Mission Control',
        text: "Revivez chaque édition avec une story animée téléchargeable en poster PNG, et retrouvez la page LAN repensée en 4 onglets fluides sur mobile comme sur desktop.",
      },
      en: {
        title: 'LAN Wrapped & Mission Control',
        text: 'Relive each LAN with an animated story recap you can download as a PNG poster, alongside a redesigned 4-tab LAN page built for mobile and desktop.',
      },
    },
  ],
  '1.8': [
    {
      key: 'warmups',
      when: (c) => c.warmupsEnabled,
      fr: {
        title: 'WAN Warmup',
        text: "Lance une session de jeu express entre deux LANs depuis le Hub ou le Craving Chat, collecte les « J'y serai / En retard / Absent » en 1 tap et reçois un rappel push 15 min avant le lancement.",
      },
      en: {
        title: 'WAN Warmup',
        text: 'Spin up an express gaming session between LANs from the Hub or Craving Chat, collect 1-tap RSVPs, and get a push reminder 15 minutes before kickoff.',
      },
    },
    {
      key: 'achievements',
      when: (c) => c.achievementsEnabled,
      fr: {
        title: '100 Succès & Streaks quotidiens',
        text: "Débloque 100 succès automatiques (dont 10 secrets cachés), construis ta série de connexion 🔥 et reçois les notifications dans l'app, en PWA mobile et sur l'app Desktop.",
      },
      en: {
        title: '100 Achievements & Daily Streaks',
        text: 'Unlock 100 automatic milestones (including 10 hidden secrets), grow your daily connection streak 🔥, and get alerts in-app, on mobile PWA, and on Desktop.',
      },
    },
    {
      key: 'profileTabs',
      fr: {
        title: 'Profil & fiches joueurs repensés',
        text: 'Retrouve ton profil en 4 onglets fluides (Aperçu, Succès & Trophées, Jeux & Setup, Compte & Appareil) pensés pour le web comme pour le mobile.',
      },
      en: {
        title: 'Redesigned Profiles & Player Cards',
        text: 'Browse your profile across 4 clean tabs (Overview, Achievements & Trophies, Games & Setup, Account & Device) built for mobile and desktop.',
      },
    },
    {
      key: 'liveLan',
      fr: {
        title: 'Mode LIVE LAN & Statut 1 tap',
        text: "Pendant la LAN, le Hub passe en direct : planning à l'instant T, ton poste 3D et ton statut dispo / en jeu / miam / sieste en 1 tap.",
      },
      en: {
        title: 'LIVE LAN Mode & 1-Tap Status',
        text: 'While a LAN is live, the Hub switches to mission control: current schedule, your 3D seat, and 1-tap Available / In Game / Eating / Napping status.',
      },
    },
    {
      key: 'flashMatchPush',
      when: (c) => c.kioskEnabled || c.pushEnabled,
      fr: {
        title: 'Flash LAN Kiosque & Alerte Match',
        text: "Envoie une photo plein écran instantanée sur le Kiosque, et reçois une alerte Push avec les numéros de sièges 3D dès que ton match est prêt.",
      },
      en: {
        title: 'Flash LAN Kiosk & Match Alerts',
        text: 'Beam an instant full-screen photo onto the Kiosk, and get Push alerts with 3D seat numbers as soon as your match is ready.',
      },
    },
    {
      key: 'bingoLan',
      when: (c) => c.bingoEnabled,
      fr: {
        title: 'Bingo LAN collaboratif',
        text: "Grille 3×3 ou 4×4 partagée de moments cultes avec preuve photo, validation à 2 votes entre joueurs, +25 XP/case et +50 XP/ligne.",
      },
      en: {
        title: 'Collaborative LAN Bingo',
        text: 'Shared 3×3 or 4×4 LAN moments board with photo proof, 2-peer validation, +25 XP per square and +50 XP per completed line.',
      },
    },
    {
      key: 'tournamentFormats',
      fr: {
        title: 'Tous les formats de tournois',
        text: 'Double élimination (WB/LB/Reset), Poules → Playoffs, Système Suisse, Grand Prix FFA à points et petite finale 3e place.',
      },
      en: {
        title: 'All Tournament Formats',
        text: 'Double elimination (WB/LB/Reset), Groups → Playoffs, Swiss system (Buchholz), FFA Grand Prix points and 3rd-place bronze match.',
      },
    },
    {
      key: 'arenaGamesOverhaul',
      fr: {
        title: 'Arène & Jeux unifiés + HUD Joueur',
        text: 'Nouveau HUD Joueur sur le Hub (niveau, cadre avatar & 2 succès à portée de clic), Arène centrée sur les tournois et le Palmarès, et espace Jeux unifié (Finder, Suivi LoL/CS2/WoWS, Temps de jeu).',
      },
      en: {
        title: 'Unified Arena & Games + Player HUD',
        text: 'New Player HUD on the Hub (level bar, avatar frame & 2 within-reach achievements), streamlined Arena for tournaments & Hall of Fame, and unified Games hub (Finder, LoL/CS2/WoWS tracking, Playtime).',
      },
    },
    {
      key: 'cs2Gsi',
      when: (c) => c.trackingEnabled,
      fr: {
        title: 'Suivi CS2 (Valve GSI) & World of Warships Niv. 2',
        text: 'LPM Desktop capture tes fins de matchs Counter-Strike 2 (KDA, kills, MVP, score), et World of Warships enrichit désormais Victoire/Défaite, Dégâts et Navires coulés (auto API Wargaming + saisie 1 clic).',
      },
      en: {
        title: 'CS2 Tracking (Valve GSI) & World of Warships Level 2',
        text: 'LPM Desktop captures finished Counter-Strike 2 matches (KDA, kills, MVPs, score), and World of Warships now tracks Win/Loss, Damage & Kills (auto Wargaming API delta + 1-click entry).',
      },
    },
    {
      key: 'damascusFrame',
      when: (c) => c.avatarFramesEnabled,
      fr: {
        title: 'Cadre avatar prestige Damas',
        text: 'Un nouveau cadre forgé acier Damas irisé (400 XP) est disponible dans la boutique cosmétique de ton profil.',
      },
      en: {
        title: 'Damascus Prestige Avatar Frame',
        text: 'A new forged iridescent Damascus steel frame (400 XP) is now available in your profile cosmetics shop.',
      },
    },
  ],
  '1.9': [
    {
      key: 'floorplanV2',
      when: (c) => c.floorplanEnabled,
      fr: {
        title: 'Plan 3D v2 : Écrans sur-mesure, UC Esports & Check-in',
        text: 'Configure 1 ou 2 écrans (jusqu’à 55" LG OLED, horizontal ou vertical) sur ton siège, profite du rangement UC façon LAN esports derrière les écrans, de modèles de salle réutilisables et du check-in Jour J « Je suis installé ! ».',
      },
      en: {
        title: '3D Floorplan v2: Custom Monitors, Esports Rigs & Check-in',
        text: 'Configure 1 or 2 monitors (up to 55" LG OLED, landscape or portrait) on your seat, with esports-style PC placement behind monitors, reusable room templates, and Day-D “I’m set up!” check-in.',
      },
    },
    {
      key: 'hubPulse',
      fr: {
        title: 'Hub vivant, Ctrl+K & Menu Arcade',
        text: 'Nouveau message d’accueil animé sur le Hub (100 phrases FR/EN), HUD XP « Console Save » 24 LED, slideshow Médias, palette de commandes rapide Ctrl+K et accès direct Arcade.',
      },
      en: {
        title: 'Live Hub, Ctrl+K Palette & Arcade Menu',
        text: 'New animated Hub greeting (100 FR/EN lines), 24-LED “Console Save” XP HUD, Media slideshow, Ctrl+K quick command palette, and streamlined Arcade menu.',
      },
    },
    {
      key: 'rivalries',
      fr: {
        title: 'Rivalités Head-to-Head & Badge Némésis',
        text: 'Découvre ton face-à-face (Tournois, Duels Échecs et Matchs suivis) sur chaque profil joueur, ainsi que ta Némésis et ton Souffre-douleur dans l’onglet Palmarès de l’Arène.',
      },
      en: {
        title: 'Head-to-Head Rivalries & Nemesis Badge',
        text: 'Track your direct H2H record (Tournaments, Chess Duels and Tracked Games) on every player profile, plus your Nemesis and Favorite Prey in the Arena Hall of Fame.',
      },
    },
    {
      key: 'carpool',
      when: (c) => c.carpoolEnabled,
      fr: {
        title: 'Covoiturage & Coffres PC',
        text: 'Organise les trajets vers la LAN dans l’onglet Logistique en comptant séparément les places passagers et la place de coffre pour les tours PC.',
      },
      en: {
        title: 'LAN Carpool & PC Trunk Sharing',
        text: 'Coordinate rides to the LAN inside the Logistics tab with dedicated passenger seat and PC trunk slot counters.',
      },
    },
    {
      key: 'weeklyChallenge',
      when: (c) => c.weeklyChallengeEnabled,
      fr: {
        title: 'Défi Hebdo du crew & Timeline Hype',
        text: 'Un objectif communautaire rotatif chaque semaine sur le Hub adapté aux modules actifs, complété par une Timeline Hype J-30 → J-1 avant chaque LAN.',
      },
      en: {
        title: 'Weekly Crew Challenge & Hype Timeline',
        text: 'A rotating weekly community goal on the Hub tailored to active features, paired with a D-30 → D-1 countdown roadmap before each LAN.',
      },
    },
    {
      key: 'chromaTron',
      when: (c) => c.avatarFramesEnabled,
      fr: {
        title: 'Cadre avatar Chroma Tron Legacy',
        text: 'Un nouveau cadre animé néon cyan/orange Chroma Tron Legacy (500 XP) rejoint la boutique cosmétique de ton profil.',
      },
      en: {
        title: 'Chroma Tron Legacy Avatar Frame',
        text: 'A new animated cyan/orange neon Chroma Tron Legacy frame (500 XP) is now available in your profile cosmetics shop.',
      },
    },
    {
      key: 'sundayDigest',
      when: (c) => c.weeklyDigestEnabled,
      fr: {
        title: 'Digest hebdo du dimanche soir',
        text: 'Active l’option dans Mon Profil → Compte pour recevoir chaque dimanche à 19h un récapitulatif concis de la semaine du crew par email.',
      },
      en: {
        title: 'Sunday Evening Weekly Digest',
        text: 'Opt in from My Profile → Account to receive a concise weekly email recap of crew activity every Sunday at 19:00.',
      },
    },
    {
      key: 'cravingChatInstant',
      when: (c) => c.cravingChatEnabled,
      fr: {
        title: 'Craving Chat instantané',
        text: 'Envoi de messages, photos et sondages sans à-coup sur web et mobile, synchronisation temps réel quasi instantanée et accueil automatique des nouveaux membres (en option).',
      },
      en: {
        title: 'Instant Craving Chat',
        text: 'Smooth, jitter-free message, photo, and poll publishing on web and mobile, near-instant WebSocket updates, and optional auto-welcome messages for newcomers.',
      },
    },
    {
      key: 'floorplanArchive',
      when: (c) => c.floorplanEnabled,
      fr: {
        title: 'Plan 3D réutilisable & export JSON',
        text: 'Duplique la salle d’une ancienne LAN en un clic ou exporte/importe ton plan 3D au format JSON portable pour la prochaine édition.',
      },
      en: {
        title: 'Reusable 3D Floorplan & JSON Export',
        text: 'Clone a past LAN room layout in one click or export/import your 3D floorplan as portable JSON for the next event.',
      },
    },
    {
      key: 'teamRosterModal',
      fr: {
        title: 'Hall of Fame ex-æquo, équipes cliquables & Copier Discord',
        text: 'Tous les coéquipiers champions partagent désormais le #1 or. Clique sur n’importe quelle équipe (Arène, Récap, Page LAN) pour voir son effectif, ou copie le podium formaté pour Discord en un clic.',
      },
      en: {
        title: 'Co-Champion Ties, Clickable Rosters & Copy for Discord',
        text: 'Co-champion teammates now share gold #1 in the Hall of Fame. Click any team anywhere (Arena, Recap, LAN page) to inspect its roster, or copy tournament standings formatted for Discord in one click.',
      },
    },
    {
      key: 'kioskMultiDay',
      when: (c) => c.kioskEnabled,
      fr: {
        title: 'Kiosque multi-jours & plein écran 1 clic',
        text: 'La scène Programmé affiche désormais le jour de la LAN (J1, J2…), la date et le badge « En cours », avec un bouton Plein écran directement dans l’en-tête.',
      },
      en: {
        title: 'Multi-Day Kiosk Schedule & 1-Click Fullscreen',
        text: 'The Up Next scene now displays the LAN day badge (D1, D2…), date, and live indicator, plus a 1-click Fullscreen button in the header.',
      },
    },
    {
      key: 'annualWrapped',
      fr: {
        title: 'Crew Wrapped annuel & poster PNG',
        text: 'Retrouve le bilan complet de l’année de la crew directement depuis le Hub, avec téléchargement d’un poster PNG 1080×1350 et résumé prêt à coller sur Discord.',
      },
      en: {
        title: 'Annual Crew Wrapped & PNG Poster',
        text: 'Explore the crew’s full year in review right from the Hub, complete with a downloadable 1080×1350 PNG poster and one-click Discord summary.',
      },
    },
    {
      key: 'nova2027Frame',
      when: (c) => c.avatarFramesEnabled,
      fr: {
        title: '5 nouveaux cadres animés (Nova 2027 + collection Holo)',
        text: 'Pour fêter 2027, découvre le cadre Nova 2027 (270 XP) et les 4 nouveaux cadres Orange, Cyan, Green et Red Holo (220 XP) dans la boutique de ton profil.',
      },
      en: {
        title: '5 New Animated Frames (Nova 2027 + Holo Collection)',
        text: 'Ring in 2027 with the Nova 2027 frame (270 XP) plus 4 new Orange, Cyan, Green, and Red Holo frames (220 XP) in your profile cosmetics shop.',
      },
    },
  ],
}

// Until 1.6.0-rc1 a device kept only the milestone whose screen it closed
// ("1.6"); since rc2 it keeps the keys of the items it was shown, per
// milestone: { "1.6": ["tracking", …] }.
const SEEN_KEY = 'lpm_whats_new_seen'
const SEEN_ITEMS_KEY = 'lpm_whats_new_seen_items'
// What a device that closed a screen under the old rule was shown at the most:
// for the 1.6, the items of the first 1.6.0-rc1 (2026-11-14). Duels
// (2026-11-24), the chat and the avatar frames (rc2) came after.
const SHOWN_BEFORE_ITEM_KEYS: Record<string, string[]> = {
  '1.6': ['tracking', 'tournaments', 'planning', 'souvenirs', 'trophies', 'push', 'servers', 'merch'],
}

/** The items seen, per milestone. Garbage counts as nothing seen (the screen
 *  shows once more, then writes a clean value); a blocked storage throws. */
function readSeen(): Record<string, string[]> {
  const raw = localStorage.getItem(SEEN_ITEMS_KEY)
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : {}
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const seen: Record<string, string[]> = {}
    for (const [milestone, keys] of Object.entries(parsed)) {
      if (Array.isArray(keys)) seen[milestone] = keys.filter((k): k is string => typeof k === 'string')
    }
    return seen
  } catch {
    return {}
  }
}

function seenKeys(milestone: string): Set<string> {
  const keys = new Set(readSeen()[milestone] ?? [])
  if (localStorage.getItem(SEEN_KEY) === milestone) {
    for (const key of SHOWN_BEFORE_ITEM_KEYS[milestone] ?? []) keys.add(key)
  }
  return keys
}

/** This version's items, those switched on here. */
export function whatsNewItems(config: AppConfig, version: string = APP_VERSION): WhatsNewItem[] {
  return (WHATS_NEW[milestoneOf(version)] ?? []).filter((item) => !item.when || item.when(config))
}

/** Whether this version has a "What's new" at all (the About window's link). */
export function hasWhatsNew(version: string = APP_VERSION): boolean {
  return (WHATS_NEW[milestoneOf(version)] ?? []).length > 0
}

/** This version's items switched on here that this device hasn't been shown
 *  yet: what App.tsx opens the screen with. Storage that throws (private
 *  window, blocked) counts as all seen: better nothing than the same screen at
 *  every visit. */
export function unseenWhatsNewItems(config: AppConfig, version: string = APP_VERSION): WhatsNewItem[] {
  const items = whatsNewItems(config, version)
  if (items.length === 0) return []
  try {
    const seen = seenKeys(milestoneOf(version))
    return items.filter((item) => !seen.has(item.key))
  } catch {
    return []
  }
}

export function shouldShowWhatsNew(config: AppConfig, version: string = APP_VERSION): boolean {
  return unseenWhatsNewItems(config, version).length > 0
}

/** Remember the items a screen showed (a few keys per milestone). */
export function markWhatsNewSeen(items: WhatsNewItem[], version: string = APP_VERSION): void {
  try {
    const milestone = milestoneOf(version)
    const seen = readSeen()
    seen[milestone] = [...new Set([...(seen[milestone] ?? []), ...items.map((item) => item.key)])]
    localStorage.setItem(SEEN_ITEMS_KEY, JSON.stringify(seen))
  } catch {
    // Nothing to keep: the screen will show again, which is harmless.
  }
}
