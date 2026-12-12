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
