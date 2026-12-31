import type { MediaItem } from './social'
import type { RecapTrophy } from './tournaments'

// ── Recap ─────────────────────────────────────────────────────────────────────

export interface BadgeAward {
  // A code, not a label — the strings live in i18n under badges.<code>.label/.desc
  code: string
  user_id: number
  username: string
  avatar_url: string | null
  value: number | null
}

// Crew XP — derived on read server-side (backend/xp.py). Codes, not labels:
// sources are i18n `xp.source.<code>`, titles `xp.title.<title>`.
export interface XpLine {
  code: string
  count: number
  xp: number
}

export interface XpSummary {
  user_id: number
  total: number
  level: number
  level_floor: number
  next_level_at: number
  title: string
  breakdown: XpLine[]
}

/** One objective of the month's contract; `code` is an i18n key
 *  (`quests.objective.<code>`), `progress` is capped at `target`. */
export interface QuestObjective {
  code: string
  target: number
  progress: number
  done: boolean
  /** rsvp_next: the LAN to answer. */
  event_title?: string | null
  /** minigame: the score a run needs to count, per game ("1:00"). */
  min_runs?: { game: string; score: string }[]
}

export interface QuestContract {
  /** "YYYY-MM" */
  month: string
  ends_on: string
  /** Today included. */
  days_left: number
  required: number
  xp: number
  done: boolean
  objectives: QuestObjective[]
}

// Hub "Customize" mode (lib/hubLayout.ts, /api/users/me/hub-layout).
export type HubBlockId =
  | 'contract' | 'stats' | 'roster' | 'chat' | 'activity'
  | 'xp' | 'minigames' | 'duels' | 'hallOfFame' | 'recentMedia' | 'shortcuts'
export type HubZone = 'full' | 'main' | 'side'
export interface HubBlockState {
  id: HubBlockId
  zone: HubZone
  hidden: boolean
}

export interface XpCrewEntry {
  user_id: number
  username: string
  avatar_url: string | null
  total: number
  level: number
  title: string
}

export interface RecapChampionMember {
  id: number
  player_name: string
  user_id: number | null
  avatar_url: string | null
}

export interface RecapChampion {
  team_name: string
  color: string | null
  members: string[]
  member_details?: RecapChampionMember[]
}

export interface RecapTournament {
  tournament_id: number
  game_name: string
  bracket_type: string
  match_count: number
  champion: RecapChampion | null
}

export interface RecapMoney {
  total_expenses: number
  currency: string
  per_person_avg: number
  settled_lines: number
  total_lines: number
}

export interface Recap {
  event: {
    id: number
    title: string
    start_date: string
    end_date: string
    cover_image_url: string | null
    nights: number
  }
  attendance: {
    attendee_count: number
    total_person_nights: number
    longest_stay: number
    first_arrival: string | null
    last_departure: string | null
  }
  tournaments: RecapTournament[]
  mvp: { user_id: number; username: string; avatar_url: string | null; wins: number } | null
  media: {
    total: number
    photo_count: number
    video_count: number
    top: MediaItem[]
  }
  // null when treasury is off — and ALWAYS null on a public share link.
  money: RecapMoney | null
  badges: BadgeAward[]
  /** Revealed trophies of this edition (empty when the feature is off). */
  trophies: RecapTrophy[]
  /** Attendees who said they have an item of the crew's merch (empty when off). */
  merch_owners?: { user_id: number; username: string; avatar_url: string | null }[]
  /** LAN Wrapped v2: Craving Chat highlights (authenticated recap only). */
  chat_awards?: {
    total_messages: number
    top_chatter: { user_id: number; username: string; avatar_url: string | null; count: number } | null
    most_reacted_content: string | null
    most_reacted_author: string | null
    most_reacted_count: number
  } | null
  /** LAN Wrapped v2: Meals & Top Chef highlights. */
  culinary?: {
    meals_count: number
    total_likes: number
    top_chef: { user_id: number; username: string; avatar_url: string | null; count: number } | null
    top_dish_title: string | null
    top_dish_photo_url: string | null
  } | null
  bingo?: {
    grid_size: number
    validated_count: number
    total_cells: number
    lines_completed: number
    top_claimer: { user_id: number; username: string; avatar_url: string | null; count: number } | null
  } | null
  generated_at: string
  shared: boolean
  show_signature?: boolean
  crew_name?: string | null
  crew_tagline?: string | null
}
export interface RecapShare {
  event_id: number
  token: string | null
}

export interface AnnualWrappedEventBrief {
  id: number
  title: string
  start_date: string
  end_date: string
  nights: number
}

export interface AnnualWrappedTopPlayer {
  user_id: number
  username: string
  avatar_url: string | null
  count: number
}

export interface AnnualWrapped {
  year: number
  available_years: number[]
  crew_name?: string | null
  crew_tagline?: string | null
  show_signature?: boolean
  member_count: number
  lan_count: number
  total_lan_nights: number
  total_person_nights: number
  events: AnnualWrappedEventBrief[]
  tournaments_count: number
  matches_completed: number
  photos_count: number
  videos_count: number
  chat_messages_count: number
  cards_pulled_count: number
  trophies_revealed_count: number
  top_winner: AnnualWrappedTopPlayer | null
  top_chatter: AnnualWrappedTopPlayer | null
  top_photographer: AnnualWrappedTopPlayer | null
  highlight_media: MediaItem[]
  generated_at: string
}
// ── Cards & boosters (backend/cards.py) ──────────────────────────────────────

export type CardRarity = 'common' | 'epic'
export type BoosterSource = 'attendance' | 'trophy' | 'xp_level' | 'purchase' | 'souvenir' | 'daily'

export type SouvenirFrame = 'white' | 'blue' | 'black' | 'red' | 'green' | 'gold' | 'artifact'
export type SouvenirFoil = 'none' | 'holo' | 'gold' | 'rainbow'
export type SouvenirFilter = 'none' | 'vintage' | 'noir' | 'vivid' | 'warm' | 'cold'

/** A Souvenir card's look (backend schemas.SouvenirDesign, lib/souvenirDesign.ts):
 *  named values, #rrggbb text colours (null = the frame's own ink), short texts. */
export interface SouvenirDesign {
  frame: SouvenirFrame
  foil: SouvenirFoil
  filter: SouvenirFilter
  zoom: number
  type_line?: string | null
  flavor?: string | null
  stat?: string | null
  title_color?: string | null
  type_color?: string | null
  flavor_color?: string | null
  stat_color?: string | null
}

/** The trophy a Souvenir card was made from, while its edition is revealed. */
export interface SouvenirTrophy {
  name: string
  emoji: string | null
  winners: string[]
}

/** What a card shows. `kind` "member" (or absent): a member as printed on a
 *  card of one edition (LAN) — `image_url` is null when they had no photo, or
 *  their account was deleted (`departed`). `kind` "souvenir": a card of the
 *  LAN's Souvenir deck — no member; `number` / `edition_size` are its place in
 *  the deck, `image_url` is null once it's withdrawn. */
export interface CardFace {
  kind?: 'member' | 'souvenir'
  user_id: number | null
  username: string | null
  image_url: string | null
  xp_level: number | null
  event_id: number
  event_title: string
  year: number | null
  number: number | null
  edition_size: number
  trophies: string[]
  departed: boolean
  // Souvenirs only.
  caption?: string | null
  emoji?: string | null
  focus_x?: number | null
  focus_y?: number | null
  withdrawn?: boolean
  trophy?: SouvenirTrophy | null
  design?: Partial<SouvenirDesign> | null
}

export interface CardItem {
  id: number
  /** With `rarity`, the card's type: identical duplicates share it. */
  face_id: number
  rarity: CardRarity
  kind: 'pulled' | 'signature'
  slot: number
  source_type: BoosterSource | 'signature'
  /** Opened, or received by a trade. */
  obtained_at: string | null
  /** Set when it came by a trade. */
  acquired_at?: string | null
  /** Who it was traded from (collection only). */
  acquired_from?: string | null
  face: CardFace
}

/** A booster before it's opened: never its content. */
export interface Booster {
  id: number
  source_type: BoosterSource
  /** Players (the crew's faces) or the LAN's Souvenir deck. */
  kind?: 'members' | 'souvenirs'
  event_id: number
  event_title: string
  size: number
  epic_rate: number
  granted_at: string | null
  opened_at: string | null
}

export interface CardsMe {
  boosters: Booster[]
  xp_balance: number | null
  booster_price: number
  purchases_per_week: number
  /** Purchases left this rolling week; null when XP is off. */
  purchases_left: number | null
  /** When the next purchase frees up, once the weekly limit is reached. */
  next_purchase_at: string | null
  /** Trade offers waiting for my answer; null when trading is off. */
  trades_pending?: number | null
  /** Today's daily booster (backend cards.daily_status); null when it has nothing to draw from
   *  (no locked Souvenir deck, and no LAN with someone else in it). */
  daily?: DailyBooster | null
  /** Recycling duplicates (backend cards.recycle_status); null when it's off. */
  recycle?: RecycleStatus | null
}

/** Spendable XP per recycled common duplicate, how many pay per calendar month, how many still pay this one. */
export interface RecycleStatus {
  xp_per_card: number
  per_month: number
  paid_left: number
}

/** Avatar frames (backend cosmetics.py): the Souvenir foils. */
export type FrameKey =
  | 'holo'
  | 'orange_holo'
  | 'cyan_holo'
  | 'green_holo'
  | 'red_holo'
  | 'gold'
  | 'nova_2027'
  | 'rainbow'
  | 'damascus'
  | 'chroma_tron'
/** A name colour, unlocked by owning a frame (cosmetics.NAME_COLORS, lib/nameColors.ts). */
export type NameColorKey = 'gold' | 'coral' | 'rose' | 'lilac' | 'sky' | 'cyan' | 'mint' | 'lime'

/** GET /cosmetics/me: spendable balance (null when XP is off), the frames, what I wear. */
export interface CosmeticsShop {
  balance: number | null
  frames: { key: FrameKey; price: number; owned: boolean }[]
  frame: FrameKey | null
  name_color: NameColorKey | null
}

/** What a member wears (GET /cosmetics/crew, by user id). */
export interface CosmeticStyle {
  frame: FrameKey | null
  name_color: NameColorKey | null
}

export interface RecycleResult {
  recycled: number
  /** Spendable XP it brought: 0 once this month's paid recycles are used. */
  xp: number
  me: CardsMe
}

/** "earned": granted today; "waiting": nothing done with the crew yet today;
 *  "complete": every locked deck and the latest LAN's Players collected, Epics included.
 *  A daily booster is Souvenirs or Players (`kind`), drawn where the member misses the most. */
export interface DailyBooster {
  status: 'earned' | 'waiting' | 'complete'
  size: number
}

export interface BoosterOpening {
  booster: Booster
  cards: CardItem[] // slot order: an Epic is always last
  new_member_ids: number[]
  /** Souvenir cards the owner had no copy of before this booster. */
  new_face_ids?: number[]
}

export interface CollectionMember {
  user_id: number
  username: string
  image_url: string | null
  departed: boolean
  count: number
  epic_count: number
  cards: CardItem[]
}

/** One card type in a collection, for trading: copies held, how many can be
 *  given (all but one, never the signature), listed in the market or not, and
 *  the card ids an offer can use. */
export interface CardTypeInfo {
  face_id: number
  rarity: CardRarity
  count: number
  tradable: number
  listed: boolean
  card_ids: number[]
}

/** One number of a Souvenir deck in an album. Not held: the number alone (and
 *  whether it was withdrawn) — an album never gives the deck away. */
export interface AlbumSlot {
  number: number | null
  withdrawn: boolean
  count: number
  epic_count: number
  cards: CardItem[]
}

/** A member's album of one locked Souvenir deck. */
export interface CardAlbum {
  deck_id: number
  event_id: number
  event_title: string
  year: number | null
  size: number
  /** Numbers held. */
  collected: number
  slots: AlbumSlot[]
}

export interface CardCollection {
  owner_id: number
  members: CollectionMember[]
  collected: number
  crew_size: number
  /** Players and Souvenirs. */
  total_cards: number
  epic_cards: number
  types?: CardTypeInfo[]
  decks?: CardAlbum[]
}

// ── Souvenir decks (backend/souvenirs.py) ────────────────────────────────────

/** A locked deck, for the purchase picker. */
export interface SouvenirDeckSummary {
  id: number
  event_id: number
  event_title: string
  year: number | null
  size: number
  locked_at: string | null
}

/** A card in the deck's editor: what members will see, plus its sources and a
 *  preview (the photo, or the winner's avatar, until the lock copies it). */
export interface SouvenirEditorCard extends CardFace {
  face_id: number
  media_id: number | null
  event_trophy_id: number | null
  preview_url: string | null
  /** The grid's light image: a draft photo card's gallery thumbnail, else null. */
  thumbnail_url: string | null
}

/** A member's pending request to withdraw a card. */
export interface SouvenirRequest {
  id: number
  face_id: number
  event_id: number
  number: number | null
  caption: string | null
  requester: TradeMember
  reason: string | null
  created_at: string | null
}

/** A deck in its editor (admins only, draft or locked). */
export interface SouvenirDeck {
  id: number
  event_id: number
  event_title: string
  status: 'draft' | 'locked'
  locked_at: string | null
  min_cards: number
  max_cards: number
  cards: SouvenirEditorCard[]
  requests: SouvenirRequest[]
}

export interface SouvenirPhoto {
  media_id: number
  url: string
  thumbnail_url: string | null
  caption: string | null
  uploader: string | null
  reactions: number
  in_deck: boolean
}

export interface SouvenirTrophySuggestion {
  event_trophy_id: number
  name: string
  emoji: string | null
  winners: TradeMember[]
  in_deck: boolean
}

/** What a card can be made from: the LAN's photos (most reacted first) and its
 *  revealed trophies. */
export interface SouvenirSuggestions {
  photos: SouvenirPhoto[]
  trophies: SouvenirTrophySuggestion[]
}

/** A new card (a photo, a trophy, or both) or a card's change. Look fields
 *  (caption, emote, framing, design) always; position and photo in a draft only. */
export interface SouvenirCardInput {
  media_id?: number | null
  event_trophy_id?: number | null
  caption?: string | null
  emoji?: string | null
  focus_x?: number | null
  focus_y?: number | null
  position?: number
  design?: SouvenirDesign | null
}

// ── Card trades (backend/card_trades.py) ─────────────────────────────────────

export interface TradeMember {
  id: number
  username: string
  avatar_url: string | null
}

export type TradeStatus = 'pending' | 'accepted' | 'declined' | 'cancelled' | 'expired'

/** An offer. `give` is the proposer's side, `take` the recipient's. */
export interface CardTrade {
  id: number
  status: TradeStatus
  /** Cancelled only: withdrawn by its author, or a card moved since. */
  closed_reason: 'proposer' | 'unavailable' | null
  note: string | null
  created_at: string | null
  decided_at: string | null
  expires_at: string
  listing_id: number | null
  proposer: TradeMember
  recipient: TradeMember
  give: CardItem[]
  take: CardItem[]
}

export interface CardTrades {
  received: CardTrade[]
  sent: CardTrade[]
  history: CardTrade[]
}

/** A duplicate up for trade; `card` is the copy an offer asks for. */
export interface CardListing {
  id: number
  owner: TradeMember
  card: CardItem
  note: string | null
  created_at: string | null
  mine: boolean
  /** How many of this type the viewer holds (0 = missing). */
  viewer_count: number
}

export interface TradeSuggestion {
  member: TradeMember
  they_give: CardItem[]
  i_give: CardItem[]
}

/** Settings → Backup → cloud copy (backend/router_cloud_backup.py). The rclone
 *  remote and the encryption password are write-only: never in here. */
