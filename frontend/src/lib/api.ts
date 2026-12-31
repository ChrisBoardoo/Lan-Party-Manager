import axios from 'axios'
import { notifyDesktopLogout } from './desktopBridge'
import type {
  User, UserLiveStatus, DeletedUser, Expense, Tournament, Team, Match, GameInput, ProRataResult, LanEvent, EventLiveSummary,
  LiveStream, MediaItem, ActivityLogEntry, AuditLogEntry, AppSetting,
  RoundRobinStanding, HallOfFameEntry, LiveStatus, EventInvite, EventInviteValidation,
  TournamentGame, GameStatsSummary, GameStatsDetail, UserGameStatsLine, UnlinkedTournament,
  Sponsor, Prize, PlanningEvent, ScheduleBlock, Announcement,
  KioskSummary, KioskAdmin, GearEvent, GearItem, GearSuggestion,
  Recap, RecapShare, AnnualWrapped, BadgeAward,
  Setup, SetupComponents, SetupShare, SharedSetup,
  Checklist, ChecklistItems, ChecklistSuggestion,
  MiniGameInfo, MiniGameScore, MiniGameSubmitResult,
  Game, GameMe, GameLibraryEntry, GameLibraryFilters, GameWishlistEntry, GameMatch, GameSessionResult, GameImportResult,
  GroceryEvent, GroceryItem, GroceryImportResult,
  ChatMessage, ChatThread, ChatUnread, PinnedMessage, WifiConfig,
  Trophy, TrophyBallot, BoosterOpening, CardCollection, CardsMe, CosmeticsShop, CosmeticStyle, FrameKey, NameColorKey, RecycleResult, TrophyBulkResult, TrophyEdition, TrophyMode, TrophyStatus, UserTrophy,
  CardListing, CardRarity, CardTrade, CardTrades, TradeSuggestion,
  SouvenirCardInput, SouvenirDeck, SouvenirDeckSummary, SouvenirSuggestions,
  LolCategory, LolMatch, LolStats, GametimeEvent,
  XpSummary, XpCrewEntry, QuestContract, HubBlockState, TransferInput,
  CloudBackupConfig, CloudBackupUpdate,
  TrackedGameInfo, TrackingStats, TrackingMatch, GameAccountInfo, WargamingStatus, WargamingUpdate,
  PushPublicKey, PushSubscriptionInput, GameServer, GameServerInput,
  MerchItem, MerchItemInput,
  Duel, DuelAction, DuelLeaderboardEntry, DuelMember, DuelRecord, DuelsOverview,
  BotEnd, BotFinishResult, BotLeaderboardEntry, BotMe, BotRating, BotStartResult,
  MatchPredictionSummary, TournamentPredictionsOut, EventMeal, MealSlot,
  EventFloorplanData, FloorplanTable, FloorplanMarker, SoundboardStatus,
  WarmUpActiveResponse, WarmUpRsvpStatus, WarmUpSession,
  AchievementSummary,
} from '../types'

const client = axios.create({ baseURL: '/api' })

client.interceptors.request.use((config) => {
  const token = localStorage.getItem('token')
  if (token) config.headers.Authorization = `Bearer ${token}`
  // Bound ordinary JSON requests on flaky venue Wi-Fi so a dropped TCP socket
  // can't hang a page forever, while leaving uploads, downloads and backups uncapped.
  if (
    config.timeout === undefined
    && !(config.data instanceof FormData)
    && config.responseType !== 'blob'
    && !(config.url?.startsWith('/backup'))
  ) {
    config.timeout = 20_000
  }
  return config
})

const PUBLIC_PATHS = ['/login', '/register']

client.interceptors.response.use(
  (r) => r,
  (err) => {
    if (err.response?.status === 401) {
      localStorage.removeItem('token')
      notifyDesktopLogout()
      if (!PUBLIC_PATHS.includes(window.location.pathname)) {
        window.location.href = '/login'
      }
    }
    return Promise.reject(err)
  }
)

// ── Auth ──────────────────────────────────────────────────────────────────────

export const authApi = {
  register: (data: {
    username: string
    email: string
    password: string
    invite_code?: string
    arrival_date?: string
    departure_date?: string
  }) => client.post<User>('/auth/register', data).then((r) => r.data),

  login: (data: { identifier: string; password: string }) =>
    client
      .post<{ access_token: string; token_type: string; user: User }>('/auth/login', data)
      .then((r) => r.data),

  me: () => client.get<User>('/auth/me').then((r) => r.data),

  refresh: () =>
    client
      .post<{ access_token: string; token_type: string; user: User }>('/auth/refresh')
      .then((r) => r.data),

  forgotPassword: (email: string) =>
    client.post<{ detail: string }>('/auth/forgot-password', { email }).then((r) => r.data),

  resetPassword: (token: string, new_password: string) =>
    client.post<{ ok: boolean }>('/auth/reset-password', { token, new_password }).then((r) => r.data),
}

// ── Discord SSO ─────────────────────────────────────────────────────────────
export const discordApi = {
  // Public: is Discord sign-in configured/enabled?
  config: () => client.get<{ enabled: boolean }>('/auth/discord/config').then((r) => r.data),
  // Start login/registration (optional event invite code); returns the URL to redirect the browser to.
  authorize: (code?: string) =>
    client
      .get<{ authorize_url: string }>('/auth/discord/authorize', { params: code ? { code } : {} })
      .then((r) => r.data.authorize_url),
  // Linking Discord gives a new way into the account, so it takes the password
  // first: `linkTicket` trades it for a short-lived ticket, which `link` (or
  // the desktop app, via requestDiscordAuth's invite-code slot) passes on.
  linkTicket: (password: string) =>
    client.post<{ ticket: string }>('/auth/discord/link-ticket', { password }).then((r) => r.data.ticket),
  link: (ticket: string) =>
    client
      .get<{ authorize_url: string }>('/auth/discord/link', { params: { code: ticket } })
      .then((r) => r.data.authorize_url),
  unlink: () => client.delete<{ ok: boolean }>('/auth/discord/link').then((r) => r.data),
}

// Steam is link-only — no `authorize()` here, see md/2.features/Steam_Link.md.
export const steamApi = {
  // Public: is Steam linking configured/enabled?
  config: () => client.get<{ enabled: boolean }>('/auth/steam/config').then((r) => r.data),
  // Start linking Steam to the current (logged-in) account.
  link: () => client.get<{ authorize_url: string }>('/auth/steam/link').then((r) => r.data.authorize_url),
  unlink: () => client.delete<{ ok: boolean }>('/auth/steam/link').then((r) => r.data),
}

// ── Users ─────────────────────────────────────────────────────────────────────

export const usersApi = {
  getAll: () => client.get<User[]>('/users/').then((r) => r.data),

  // The Hub's arrangement, on the account. blocks: null = never customized.
  getHubLayout: () =>
    client.get<{ blocks: HubBlockState[] | null }>('/users/me/hub-layout').then((r) => r.data.blocks),

  saveHubLayout: (blocks: HubBlockState[]) =>
    client.put<{ blocks: HubBlockState[] }>('/users/me/hub-layout', { blocks }).then((r) => r.data.blocks),

  resetHubLayout: () => client.delete('/users/me/hub-layout').then(() => null),

  get: (id: number) => client.get<User>(`/users/${id}`).then((r) => r.data),

  nudgePreview: (id: number, lang: 'fr' | 'en' = 'fr', customNote?: string) =>
    client
      .get<import('../types').NudgePreview>(`/users/${id}/nudge-preview`, {
        params: { lang, ...(customNote?.trim() ? { custom_note: customNote.trim() } : {}) },
      })
      .then((r) => r.data),

  sendNudge: (id: number, data: { lang: 'fr' | 'en'; custom_note?: string; force?: boolean }) =>
    client
      .post<{ sent: boolean; last_nudge_email_at: string; subject: string }>(`/users/${id}/nudge`, data)
      .then((r) => r.data),

  update: (
    id: number,
    data: Partial<{
      username: string
      clothing_size: string
      phone: string
      is_meal_prep_volunteer: boolean
      is_tournament_organizer: boolean
      is_architect: boolean
      riot_id: string | null  // null clears it; 422 malformed, 409 taken
    }>
  ) => client.put<User>(`/users/${id}`, data).then((r) => r.data),

  uploadAvatar: (id: number, file: File) => {
    const form = new FormData()
    form.append('file', file)
    return client
      .post<User>(`/users/${id}/avatar`, form, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })
      .then((r) => r.data)
  },

  updateRole: (id: number, role: string) =>
    client.put<User>(`/users/${id}/role?role=${role}`).then((r) => r.data),

  rotateAvatar: (id: number) =>
    client.post<User>(`/users/${id}/avatar/rotate`).then((r) => r.data),

  deactivate: (id: number) =>
    client.put<User>(`/users/${id}/deactivate`).then((r) => r.data),

  reactivate: (id: number) =>
    client.put<User>(`/users/${id}/reactivate`).then((r) => r.data),

  // Anonymizes rather than removes the row (see backend/router_users.py) —
  // frees the username/email for the same person to register a fresh
  // account, but is otherwise permanent: there is no "undelete."
  deleteAccount: (id: number) => client.delete<User>(`/users/${id}`).then((r) => r.data),

  // Admin-only history of deleted accounts (Settings) — a deleted row never
  // appears in getAll() above, so this is the only way to see who's gone.
  getDeleted: () => client.get<DeletedUser[]>('/users/deleted').then((r) => r.data),

  resetPassword: (id: number) =>
    client.post<{ temp_password: string }>(`/users/${id}/reset-password`).then((r) => r.data),

  // The change revokes every session of the account; `access_token` replaces
  // this one (see AuthContext's adoptToken).
  changePassword: (id: number, data: { current_password: string; new_password: string }) =>
    client
      .post<{ ok: boolean; access_token: string }>(`/users/${id}/change-password`, data)
      .then((r) => r.data),

  // Gated by the recap feature — 404 for a member when it's off is a NORMAL
  // response, so callers must load this in its own effect with its own .catch,
  // never inside a page's critical Promise.all.
  badges: (id: number) => client.get<BadgeAward[]>(`/users/${id}/badges`).then((r) => r.data),

  gameStats: (id: number) => client.get<UserGameStatsLine[]>(`/users/${id}/game-stats`).then((r) => r.data),

  getRivalry: (id: number) =>
    client.get<import('../types').RivalrySummary>(`/users/${id}/rivalry`).then((r) => r.data),

  setDigestOptIn: (enabled: boolean) =>
    client.put<User>('/users/me/digest', { enabled }).then((r) => r.data),
}

// ── Expenses ──────────────────────────────────────────────────────────────────

export const expensesApi = {
  getAll: (eventId?: number) =>
    client
      .get<Expense[]>('/expenses/', { params: eventId ? { event_id: eventId } : {} })
      .then((r) => r.data),

  getProRata: (eventId?: number) =>
    client
      .get<ProRataResult>('/expenses/prorata', { params: eventId ? { event_id: eventId } : {} })
      .then((r) => r.data),

  getUnassignedCount: () =>
    client.get<{ count: number }>('/expenses/unassigned-count').then((r) => r.data.count),

  create: (data: { description: string; amount: number; category: string; date: string; event_id?: number | null; paid_by?: number | null }) =>
    client.post<Expense>('/expenses/', data).then((r) => r.data),

  update: (
    id: number,
    data: { description: string; amount: number; category: string; date: string; event_id?: number | null; paid_by?: number | null }
  ) => client.put<Expense>(`/expenses/${id}`, data).then((r) => r.data),

  delete: (id: number) => client.delete(`/expenses/${id}`).then((r) => r.data),

  // fromUserId: only for a treasurer recording the payment of a member who
  // can't log in any more; omitted, it's the caller's own line.
  markSettlement: (eventId: number, toUserId: number, fromUserId?: number) =>
    client
      .post<{ ok: boolean; paid: boolean }>('/expenses/settlements/mark', {
        event_id: eventId,
        to_user_id: toUserId,
        from_user_id: fromUserId,
      })
      .then((r) => r.data),

  // Treasurer/admin: one or several transfers (a catch-up), any amount, the
  // real date. confirmOutsideSplit: a member isn't in this event's split.
  recordTransfers: (eventId: number, transfers: TransferInput[], confirmOutsideSplit = false) =>
    client
      .post<{ plan_recalculated: boolean }>('/expenses/transfers', {
        event_id: eventId,
        transfers,
        confirm_outside_split: confirmOutsideSplit,
      })
      .then((r) => r.data),

  deleteTransfer: (transferId: number) =>
    client.delete<{ plan_recalculated: boolean }>(`/expenses/transfers/${transferId}`).then((r) => r.data),

  recalculatePlan: (eventId: number) =>
    client.post('/expenses/transfers/recalculate', { event_id: eventId }).then((r) => r.data),

  unmarkSettlement: (eventId: number, toUserId: number, fromUserId?: number) =>
    client
      .delete<{ ok: boolean; paid: boolean }>('/expenses/settlements/mark', {
        data: { event_id: eventId, to_user_id: toUserId, from_user_id: fromUserId },
      })
      .then((r) => r.data),
}

// ── LAN Events ────────────────────────────────────────────────────────────────

export const eventsApi = {
  getAll: () => client.get<LanEvent[]>('/events/').then((r) => r.data),

  get: (id: number) => client.get<LanEvent>(`/events/${id}`).then((r) => r.data),

  getLive: (id: number) => client.get<EventLiveSummary>(`/events/${id}/live`).then((r) => r.data),

  downloadIcs: async (id: number, filename = `lan-${id}.ics`) => {
    const res = await client.get<Blob>(`/events/${id}/calendar.ics`, { responseType: 'blob' })
    const url = URL.createObjectURL(res.data)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  },

  create: (data: {
    title: string
    description?: string
    location?: string
    start_date: string
    end_date: string
    capacity?: number
  }) => client.post<LanEvent>('/events/', data).then((r) => r.data),

  update: (
    id: number,
    data: Partial<{
      title: string
      description: string
      location: string
      start_date: string
      end_date: string
      capacity: number | null
    }>
  ) => client.put<LanEvent>(`/events/${id}`, data).then((r) => r.data),

  delete: (id: number) => client.delete(`/events/${id}`).then((r) => r.data),

  rsvpIn: (id: number, dates: { arrival_date: string; departure_date: string }) =>
    client.post(`/events/${id}/rsvp`, dates).then((r) => r.data),
  rsvpOut: (id: number) => client.delete(`/events/${id}/rsvp`).then((r) => r.data),
  // Treasurer/admin: set a member's attendance (the only way once the LAN started).
  adjustRsvp: (
    id: number,
    userId: number,
    data: { status: 'in' | 'out'; arrival_date?: string; departure_date?: string }
  ) => client.put<{ status: string; changed: boolean }>(`/events/${id}/rsvps/${userId}`, data).then((r) => r.data),

  uploadCover: (id: number, file: File) => {
    const form = new FormData()
    form.append('file', file)
    return client
      .post<LanEvent>(`/events/${id}/cover`, form, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })
      .then((r) => r.data)
  },

  rotateCover: (id: number) =>
    client.post<LanEvent>(`/events/${id}/cover/rotate`).then((r) => r.data),
}

// ── Event Invite Codes ────────────────────────────────────────────────────────

export const eventInvitesApi = {
  get: (eventId: number) =>
    client.get<EventInvite | null>(`/events/${eventId}/invite`).then((r) => r.data),

  create: (eventId: number) =>
    client.post<EventInvite>(`/events/${eventId}/invite`).then((r) => r.data),

  revoke: (eventId: number) =>
    client.delete(`/events/${eventId}/invite`).then((r) => r.data),

  validate: (code: string) =>
    client.get<EventInviteValidation>(`/events/invite/validate/${code}`).then((r) => r.data),
}

// ── Streams ───────────────────────────────────────────────────────────────────

export const streamsApi = {
  getAll: () => client.get<LiveStream[]>('/streams/').then((r) => r.data),

  create: (data: { channel_name: string; title?: string; is_active?: boolean }) =>
    client.post<LiveStream>('/streams/', data).then((r) => r.data),

  update: (id: number, data: { channel_name?: string; title?: string; is_active?: boolean }) =>
    client.put<LiveStream>(`/streams/${id}`, data).then((r) => r.data),

  delete: (id: number) => client.delete(`/streams/${id}`).then((r) => r.data),

  getLiveStatus: () =>
    client.get<Record<string, LiveStatus>>('/streams/live-status').then((r) => r.data),
}

// ── Media ─────────────────────────────────────────────────────────────────────

// The backend serves 50 items unless asked for more, 200 at most: until 1.5.1 a
// gallery past 50 lost its oldest photos without a word. Page by page instead.
const MEDIA_PAGE = 200

export const mediaApi = {
  getAll: async (eventId?: number) => {
    const byId = new Map<number, MediaItem>()
    for (let offset = 0; ; offset += MEDIA_PAGE) {
      const params: Record<string, number> = { limit: MEDIA_PAGE, offset }
      if (eventId != null) params.event_id = eventId
      const page = (await client.get<MediaItem[]>('/media/', { params })).data
      // An upload between two pages shifts the list by one: no item twice.
      for (const item of page) if (!byId.has(item.id)) byId.set(item.id, item)
      if (page.length < MEDIA_PAGE) return Array.from(byId.values())
    }
  },

  getRecent: (limit: number, fileType?: 'image' | 'video') =>
    client
      .get<MediaItem[]>('/media/', { params: { limit, ...(fileType ? { file_type: fileType } : {}) } })
      .then((r) => r.data),

  upload: (
    file: File,
    caption?: string,
    eventId?: number,
    onProgress?: (percent: number) => void,
    flashKiosk?: boolean,
  ) => {
    const form = new FormData()
    form.append('file', file)
    if (caption) form.append('caption', caption)
    if (eventId != null) form.append('event_id', String(eventId))
    if (flashKiosk) form.append('flash_kiosk', 'true')
    return client
      .post<MediaItem>('/media/upload', form, {
        headers: { 'Content-Type': 'multipart/form-data' },
        // Videos can reach 100 MB over LAN Wi-Fi: never abort on the 20 s JSON timeout.
        timeout: 0,
        onUploadProgress: onProgress
          ? (evt) => {
              if (!evt.total) return
              onProgress(Math.min(100, Math.round((evt.loaded / evt.total) * 100)))
            }
          : undefined,
      })
      .then((r) => r.data)
  },

  delete: (id: number) => client.delete(`/media/${id}`).then((r) => r.data),

  bulkDelete: (ids: number[]) =>
    client.post('/media/bulk-delete', { ids }).then((r) => r.data),

  // Toggle: the same emoji again removes your reaction. Returns the updated item.
  react: (id: number, emoji: string) =>
    client.post<MediaItem>(`/media/${id}/react`, { emoji }).then((r) => r.data),

  update: (id: number, data: { caption?: string | null; event_id?: number | null }) =>
    client.patch<MediaItem>(`/media/${id}`, data).then((r) => r.data),

  best: (eventId?: number, limit?: number) => {
    const params = new URLSearchParams()
    if (eventId != null) params.set('event_id', String(eventId))
    if (limit != null) params.set('limit', String(limit))
    const qs = params.toString()
    return client.get<MediaItem[]>(`/media/best${qs ? `?${qs}` : ''}`).then((r) => r.data)
  },
}

// ── Recap ─────────────────────────────────────────────────────────────────────

export const recapApi = {
  get: (eventId: number) => client.get<Recap>(`/recap/${eventId}`).then((r) => r.data),
  getYear: (year: number) => client.get<AnnualWrapped>(`/recap/year/${year}`).then((r) => r.data),

  // The public share view has no user session — it authorizes with the share
  // token via a plain fetch, deliberately bypassing the axios client so a bad
  // token can't wipe an admin's session or bounce them to /login. Header, not a
  // query param, so the token stays out of access logs and browser history.
  getShared: (token: string): Promise<Recap> =>
    fetch('/api/recap/shared', { headers: { 'X-Recap-Token': token } }).then((r) => {
      if (!r.ok) throw new Error(`shared recap ${r.status}`)
      return r.json()
    }),

  getShare: (eventId: number) =>
    client.get<RecapShare>(`/recap/${eventId}/share`).then((r) => r.data),
  mintShare: (eventId: number) =>
    client.post<RecapShare>(`/recap/${eventId}/share`).then((r) => r.data),
  revokeShare: (eventId: number) =>
    client.delete<RecapShare>(`/recap/${eventId}/share`).then((r) => r.data),
}

// ── My Setup ──────────────────────────────────────────────────────────────────

export const setupApi = {
  getMine: () => client.get<Setup>('/setup/me').then((r) => r.data),

  updateMine: (data: {
    components: Partial<SetupComponents>
    custom_fields: { label: string; value: string | null }[]
  }) => client.put<Setup>('/setup/me', data).then((r) => r.data),

  // Another member's setup, in-app. Feature-gated, so a 404 while the feature is
  // off is a NORMAL response — load it in its own effect with its own .catch.
  get: (userId: number) => client.get<Setup>(`/setup/${userId}`).then((r) => r.data),

  // Toggle: the same emoji again removes your reaction. Returns the updated setup.
  react: (userId: number, emoji: string) =>
    client.post<Setup>(`/setup/${userId}/react`, { emoji }).then((r) => r.data),

  uploadPhoto: (file: File) => {
    const form = new FormData()
    form.append('file', file)
    return client
      .post<Setup>('/setup/me/photos', form, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })
      .then((r) => r.data)
  },

  captionPhoto: (photoId: number, caption: string | null) =>
    client.patch<Setup>(`/setup/me/photos/${photoId}`, { caption }).then((r) => r.data),

  deletePhoto: (photoId: number) =>
    client.delete<Setup>(`/setup/me/photos/${photoId}`).then((r) => r.data),

  // Raw fetch, deliberately bypassing the axios client: its 401 interceptor
  // wipes localStorage and hard-redirects to /login. The whole point of My Setup
  // is showing your PC off, so the owner WILL paste their own share link into
  // their own logged-in browser — a stale token there must not log them out of
  // their own app. Header, not a query param: logs, history, Referer.
  getShared: (token: string): Promise<SharedSetup> =>
    fetch('/api/setup/shared', { headers: { 'X-Setup-Token': token } }).then((r) => {
      if (!r.ok) throw new Error(`shared setup ${r.status}`)
      return r.json()
    }),

  getShare: () => client.get<SetupShare>('/setup/me/share').then((r) => r.data),
  mintShare: () => client.post<SetupShare>('/setup/me/share').then((r) => r.data),
  revokeShare: () => client.delete<SetupShare>('/setup/me/share').then((r) => r.data),
}

// ── Tournaments ───────────────────────────────────────────────────────────────

export const tournamentsApi = {
  getAll: (eventId?: number) =>
    client
      .get<Tournament[]>('/tournaments/', { params: eventId ? { event_id: eventId } : {} })
      .then((r) => r.data),

  get: (id: number) => client.get<Tournament>(`/tournaments/${id}`).then((r) => r.data),

  create: (data: {
    game_name: string
    game_id?: number
    bracket_type: string
    event_type: string
    max_team_size: number
    event_id?: number | null
    best_of?: number
    final_best_of?: number | null
    allow_draws?: boolean
    third_place_match?: boolean
    group_count?: 2 | 4 | null
    swiss_rounds?: number | null
    ffa_rounds?: number | null
    allow_bracket_reset?: boolean
  }) => client.post<Tournament>('/tournaments/', data).then((r) => r.data),

  // bracket_type / max_team_size / best_of / final_best_of / allow_draws: only
  // while the tournament is pending (409 after). final_best_of: null clears it
  // (the final is then played like the other matches).
  update: (
    id: number,
    data: {
      game_name?: string
      game_id?: number
      status?: string
      bracket_type?: string
      max_team_size?: number
      best_of?: number
      final_best_of?: number | null
      allow_draws?: boolean
      third_place_match?: boolean
      group_count?: 2 | 4 | null
      swiss_rounds?: number | null
      ffa_rounds?: number | null
      allow_bracket_reset?: boolean
    }
  ) => client.put<Tournament>(`/tournaments/${id}`, data).then((r) => r.data),

  // Catalog for the game picker, best candidates first (played, owned, planned).
  games: (eventId?: number) =>
    client
      .get<TournamentGame[]>('/tournaments/games', { params: eventId ? { event_id: eventId } : {} })
      .then((r) => r.data),

  statsOverview: (eventId?: number) =>
    client
      .get<GameStatsSummary[]>('/tournaments/stats/games', { params: eventId ? { event_id: eventId } : {} })
      .then((r) => r.data),

  statsDetail: (gameId: number, eventId?: number) =>
    client
      .get<GameStatsDetail>(`/tournaments/stats/games/${gameId}`, { params: eventId ? { event_id: eventId } : {} })
      .then((r) => r.data),

  // Admin: legacy tournaments the catalog backfill couldn't match.
  unlinked: () => client.get<UnlinkedTournament[]>('/tournaments/stats/unlinked').then((r) => r.data),

  delete: (id: number) => client.delete(`/tournaments/${id}`).then((r) => r.data),

  addTeam: (
    tid: number,
    data: { team_name: string; color?: string; seed?: number; members: { player_name: string; user_id?: number }[] }
  ) => client.post<Team>(`/tournaments/${tid}/teams`, data).then((r) => r.data),

  updateTeam: (
    tid: number,
    teamId: number,
    data: { team_name: string; color?: string; seed?: number; members: { player_name: string; user_id?: number }[] }
  ) => client.put<Team>(`/tournaments/${tid}/teams/${teamId}`, data).then((r) => r.data),

  // Random team draw: replaces every team of a pending tournament at once.
  replaceTeams: (
    tid: number,
    teams: { team_name: string; color?: string; members: { player_name: string; user_id?: number }[] }[]
  ) => client.put<Team[]>(`/tournaments/${tid}/teams`, { teams }).then((r) => r.data),

  deleteTeam: (tid: number, teamId: number) =>
    client.delete(`/tournaments/${tid}/teams/${teamId}`).then((r) => r.data),

  generateBrackets: (tid: number) =>
    client.post(`/tournaments/${tid}/generate-brackets`).then((r) => r.data),

  // Deletes every match and puts the tournament back to pending, as long as no
  // match has a game or a winner (byes aside): what "Redraw" rides on.
  resetBrackets: (tid: number) =>
    client.post(`/tournaments/${tid}/reset-brackets`).then((r) => r.data),

  // The one way to record a result (organizer or admin): the games in order,
  // who won each. The server derives status, winner and games won; an empty
  // list reopens the match. PUT …/matches/{id} (the old score + winner_id body)
  // is no longer used by the web app.
  setMatchResult: (tid: number, matchId: number, games: GameInput[]) =>
    client.put<Match>(`/tournaments/${tid}/matches/${matchId}/result`, { games }).then((r) => r.data),

  // Self-service: a player of the match declares the games, the organizer
  // confirms (applied like /result) or rejects.
  reportMatch: (tid: number, matchId: number, games: GameInput[]) =>
    client.post<Match>(`/tournaments/${tid}/matches/${matchId}/report`, { games }).then((r) => r.data),

  confirmMatch: (tid: number, matchId: number) =>
    client.post<Match>(`/tournaments/${tid}/matches/${matchId}/confirm`).then((r) => r.data),

  callMatch: (tid: number, matchId: number) =>
    client
      .post<{ ok: boolean; notified: number; notified_ready_at: string }>(
        `/tournaments/${tid}/matches/${matchId}/call`,
      )
      .then((r) => r.data),

  rejectReport: (tid: number, matchId: number) =>
    client.delete<Match>(`/tournaments/${tid}/matches/${matchId}/report`).then((r) => r.data),

  getStandings: (tid: number, groupIndex?: number) =>
    client
      .get<RoundRobinStanding[]>(`/tournaments/${tid}/standings`, {
        params: groupIndex != null ? { group_index: groupIndex } : {},
      })
      .then((r) => r.data),

  saveFfaRound: (
    tid: number,
    roundNumber: number,
    entries: { team_id: number; placement?: number | null; points: number }[],
  ) => client.post<Tournament>(`/tournaments/${tid}/ffa/rounds/${roundNumber}`, { entries }).then((r) => r.data),

  completeFfa: (tid: number) =>
    client.post<Tournament>(`/tournaments/${tid}/ffa/complete`).then((r) => r.data),

  reopenFfa: (tid: number) =>
    client.post<Tournament>(`/tournaments/${tid}/ffa/reopen`).then((r) => r.data),

  getHallOfFame: () =>
    client.get<HallOfFameEntry[]>('/tournaments/hall-of-fame').then((r) => r.data),

  myRivalries: () =>
    client.get<import('../types').MyRivalriesOut>('/tournaments/rivalries/me').then((r) => r.data),
}

// ── Settings ──────────────────────────────────────────────────────────────────

export const settingsApi = {
  getAll: () => client.get<AppSetting[]>('/settings/').then((r) => r.data),

  update: (key: string, value: string | null) =>
    client.put<AppSetting>(`/settings/${key}`, { value }).then((r) => r.data),

  checkForUpdates: (force = false) =>
    client
      .get<import('../types').UpdateCheckResult>('/settings/update-check', {
        params: force ? { force: true } : undefined,
      })
      .then((r) => r.data),

  getDiscordInvite: () =>
    client.get<{ discord_invite_url: string | null }>('/settings/discord-invite').then((r) => r.data),

  getPublicConfig: () =>
    client
      .get<{
        currency: string
        treasury_enabled: boolean
        sponsors_enabled: boolean
        prizes_enabled: boolean
        planning_enabled: boolean
        planning_default_can_propose: boolean
        planning_default_can_vote: boolean
        gear_enabled: boolean
        groceries_enabled: boolean
        recap_enabled: boolean
        setup_enabled: boolean
        streams_enabled: boolean
        checklist_enabled: boolean
        merch_size_enabled: boolean
        minigames_enabled: boolean
        games_enabled: boolean
        craving_chat_enabled: boolean
        trophies_enabled: boolean
        lol_stats_enabled: boolean
        gametime_enabled: boolean
        xp_enabled: boolean
        quests_enabled: boolean
        cards_enabled: boolean
        cards_trading_enabled: boolean
        avatar_frames_enabled?: boolean
        push_enabled: boolean
        servers_enabled: boolean
        merch_enabled: boolean
        merch_has_items: boolean
        duels_enabled: boolean
        tracking_enabled: boolean
        predictions_enabled?: boolean
        meals_enabled?: boolean
        floorplan_enabled?: boolean
        soundboard_enabled?: boolean
        kiosk_enabled?: boolean
        warmups_enabled?: boolean
        achievements_enabled?: boolean
        bingo_enabled?: boolean
        carpool_enabled?: boolean
        weekly_challenge_enabled?: boolean
        weekly_digest_enabled?: boolean
        public_signature_enabled?: boolean
        crew_name?: string | null
        crew_tagline?: string | null
      }>('/settings/public-config')
      .then((r) => r.data),

  // Admins, and members with an "in" RSVP to the current event (404 otherwise).
  // null when no SSID is configured.
  getWifi: () =>
    client
      .get<(WifiConfig & { event_id: number | null }) | null>('/settings/wifi')
      .then((r) => r.data),

  testDiscord: (type: 'announcement' | 'reminder') =>
    client.post<{ ok: boolean }>('/settings/discord-test', { type }).then((r) => r.data),

  testSmtp: (to_address?: string) =>
    client.post<{ ok: boolean; to: string }>('/settings/smtp-test', { to_address: to_address || null }).then((r) => r.data),
}

// ── Sponsors ──────────────────────────────────────────────────────────────────

export const sponsorsApi = {
  getForEvent: (eventId: number) =>
    client.get<Sponsor[]>(`/sponsors/?event_id=${eventId}`).then((r) => r.data),

  getActive: () => client.get<Sponsor[]>('/sponsors/active').then((r) => r.data),

  create: (data: { event_id: number; name: string; link_url?: string | null }) =>
    client.post<Sponsor>('/sponsors/', data).then((r) => r.data),

  uploadBanner: (id: number, file: File) => {
    const form = new FormData()
    form.append('file', file)
    return client
      .post<Sponsor>(`/sponsors/${id}/banner`, form, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })
      .then((r) => r.data)
  },

  update: (id: number, data: { name?: string; link_url?: string | null; sort_order?: number }) =>
    client.put<Sponsor>(`/sponsors/${id}`, data).then((r) => r.data),

  delete: (id: number) => client.delete(`/sponsors/${id}`).then((r) => r.data),
}

// ── XP ────────────────────────────────────────────────────────────────────────

// Gated by the xp feature: a member gets 404 while it's off, so load these in
// their own effect with their own .catch, like the badges.
export const xpApi = {
  crew: () => client.get<XpCrewEntry[]>('/xp/crew').then((r) => r.data),

  user: (id: number) => client.get<XpSummary>(`/xp/users/${id}`).then((r) => r.data),
}

// ── Monthly contract ──────────────────────────────────────────────────────────

export const questsApi = {
  // This month's contract and my progress (the first look of the month draws it).
  current: () => client.get<QuestContract>('/quests/current').then((r) => r.data),
  weeklyChallenge: () =>
    client.get<import('../types').WeeklyChallenge>('/quests/weekly-challenge').then((r) => r.data),
}

// ── Cosmetics (avatar frames) ─────────────────────────────────────────────────

export const cosmeticsApi = {
  me: () => client.get<CosmeticsShop>('/cosmetics/me').then((r) => r.data),
  // Spends spendable XP; the frame is worn at once.
  buy: (frame: FrameKey) => client.post<CosmeticsShop>(`/cosmetics/frames/${frame}/buy`).then((r) => r.data),
  // A name colour needs a frame owned (any of them), not worn.
  wear: (frame: FrameKey | null, nameColor: NameColorKey | null) =>
    client.put<CosmeticsShop>('/cosmetics/wear', { frame, name_color: nameColor }).then((r) => r.data),
  // What every member wears, by user id: only those wearing something.
  crew: () => client.get<Record<string, CosmeticStyle>>('/cosmetics/crew').then((r) => r.data),
}

// ── Cards & boosters ──────────────────────────────────────────────────────────

export const cardsApi = {
  // My unopened boosters (the server grants what I've earned first) and the XP shop.
  me: () => client.get<CardsMe>('/cards/me').then((r) => r.data),

  // No deck: a Players booster of the latest LAN; a deck: a Souvenirs booster of it.
  buy: (deckId?: number | null) =>
    client.post<CardsMe>('/cards/boosters/buy', deckId ? { deck_id: deckId } : undefined).then((r) => r.data),

  // Recycle common duplicates into spendable XP: `count` copies of one type
  // (faceId), or every duplicate (faceId null). One copy of each type stays.
  recycle: (faceId: number | null, count = 1) =>
    client.post<RecycleResult>('/cards/recycle', { face_id: faceId, count }).then((r) => r.data),

  // Reveal a booster's cards; calling it again returns the same cards.
  open: (boosterId: number) => client.post<BoosterOpening>(`/cards/boosters/${boosterId}/open`).then((r) => r.data),

  collection: (userId: number) => client.get<CardCollection>(`/cards/collection/${userId}`).then((r) => r.data),

  // Trades (gated by cards_trading). `give` = my card ids, `take` = theirs.
  trades: () => client.get<CardTrades>('/cards/trades').then((r) => r.data),

  propose: (data: { recipient_id: number; give: number[]; take: number[]; listing_id?: number | null; note?: string | null }) =>
    client.post<CardTrade>('/cards/trades', data).then((r) => r.data),

  answer: (tradeId: number, verb: 'accept' | 'decline' | 'cancel') =>
    client.post<CardTrade>(`/cards/trades/${tradeId}/${verb}`).then((r) => r.data),

  listings: () => client.get<CardListing[]>('/cards/listings').then((r) => r.data),

  createListing: (data: { face_id: number; rarity: CardRarity; note?: string | null }) =>
    client.post<CardListing>('/cards/listings', data).then((r) => r.data),

  closeListing: (listingId: number) => client.delete(`/cards/listings/${listingId}`).then((r) => r.data),

  suggestions: () => client.get<TradeSuggestion[]>('/cards/trade-suggestions').then((r) => r.data),

  // Souvenir decks. Members: the locked decks (purchase picker) and asking the
  // admins to withdraw a card.
  decks: () => client.get<SouvenirDeckSummary[]>('/cards/decks').then((r) => r.data),

  askWithdrawal: (faceId: number, reason: string | null) =>
    client.post(`/cards/souvenirs/${faceId}/withdrawal-request`, { reason }).then((r) => r.data),

  // Admins: the deck's editor. Every write answers with the whole deck.
  // A LAN without a deck yet answers 404: null here.
  deck: (eventId: number) =>
    client.get<SouvenirDeck>(`/cards/decks/${eventId}`).then((r) => r.data).catch((e) => {
      if (axios.isAxiosError(e) && e.response?.status === 404) return null
      throw e
    }),

  deckSuggestions: (eventId: number) =>
    client.get<SouvenirSuggestions>(`/cards/decks/${eventId}/suggestions`).then((r) => r.data),

  createDeck: (eventId: number) => client.post<SouvenirDeck>(`/cards/decks/${eventId}`).then((r) => r.data),

  addSouvenir: (eventId: number, data: SouvenirCardInput) =>
    client.post<SouvenirDeck>(`/cards/decks/${eventId}/cards`, data).then((r) => r.data),

  addPhotos: (eventId: number, mediaIds: number[]) =>
    client.post<SouvenirDeck>(`/cards/decks/${eventId}/cards/bulk`, { media_ids: mediaIds }).then((r) => r.data),

  updateSouvenir: (faceId: number, data: SouvenirCardInput) =>
    client.patch<SouvenirDeck>(`/cards/souvenirs/${faceId}`, data).then((r) => r.data),

  deleteSouvenir: (faceId: number) => client.delete<SouvenirDeck>(`/cards/souvenirs/${faceId}`).then((r) => r.data),

  lockDeck: (eventId: number) => client.post<SouvenirDeck>(`/cards/decks/${eventId}/lock`).then((r) => r.data),

  withdrawSouvenir: (faceId: number) =>
    client.post<SouvenirDeck>(`/cards/souvenirs/${faceId}/withdraw`).then((r) => r.data),

  dismissRequest: (requestId: number) =>
    client.post(`/cards/withdrawal-requests/${requestId}/dismiss`).then((r) => r.data),
}

// ── Trophies ──────────────────────────────────────────────────────────────────

export const trophiesApi = {
  // Cabinet (admin)
  list: () => client.get<Trophy[]>('/trophies/').then((r) => r.data),

  create: (data: { name: string; emoji?: string | null; description?: string | null }) =>
    client.post<Trophy>('/trophies/', data).then((r) => r.data),

  update: (id: number, data: { name?: string; emoji?: string | null; description?: string | null; archived?: boolean }) =>
    client.put<Trophy>(`/trophies/${id}`, data).then((r) => r.data),

  remove: (id: number) => client.delete(`/trophies/${id}`).then((r) => r.data),

  uploadImage: (id: number, file: File) => {
    const form = new FormData()
    form.append('file', file)
    return client
      .post<Trophy>(`/trophies/${id}/image`, form, { headers: { 'Content-Type': 'multipart/form-data' } })
      .then((r) => r.data)
  },

  removeImage: (id: number) => client.delete<Trophy>(`/trophies/${id}/image`).then((r) => r.data),

  // Editions (an event's trophies)
  editions: (eventId: number) =>
    client.get<TrophyEdition[]>(`/trophies/events/${eventId}`).then((r) => r.data),

  addEdition: (eventId: number, data: { trophy_id: number; mode: TrophyMode }) =>
    client.post<TrophyEdition>(`/trophies/events/${eventId}`, data).then((r) => r.data),

  updateEdition: (id: number, data: { status?: Exclude<TrophyStatus, 'revealed'>; mode?: TrophyMode }) =>
    client.patch<TrophyEdition>(`/trophies/editions/${id}`, data).then((r) => r.data),

  deleteEdition: (id: number) => client.delete(`/trophies/editions/${id}`).then((r) => r.data),

  setWinners: (id: number, winners: { user_id: number; citation?: string | null }[]) =>
    client.put<TrophyEdition>(`/trophies/editions/${id}/winners`, { winners }).then((r) => r.data),

  // Trophy night (admin): the same step on every edition of the event at once.
  openVotes: (eventId: number, data: { notify: boolean; post_to_discord: boolean }) =>
    client.post<TrophyBulkResult>(`/trophies/events/${eventId}/open-votes`, data).then((r) => r.data),

  closeVotes: (eventId: number) =>
    client.post<TrophyBulkResult>(`/trophies/events/${eventId}/close-votes`).then((r) => r.data),

  nudge: (eventId: number) =>
    client.post<TrophyBulkResult>(`/trophies/events/${eventId}/nudge`).then((r) => r.data),

  // My open trophy votes, or null — polled by the vote modal.
  ballot: () => client.get<TrophyBallot | null>('/trophies/ballot').then((r) => r.data),

  vote: (id: number, nomineeId: number) =>
    client.post<TrophyEdition>(`/trophies/editions/${id}/vote`, { nominee_id: nomineeId }).then((r) => r.data),

  reveal: (id: number, postToDiscord: boolean) =>
    client.post<TrophyEdition>(`/trophies/editions/${id}/reveal`, { post_to_discord: postToDiscord }).then((r) => r.data),

  // A member's showcase
  forUser: (userId: number) => client.get<UserTrophy[]>(`/trophies/users/${userId}`).then((r) => r.data),
}

// ── Prizes ────────────────────────────────────────────────────────────────────

export const prizesApi = {
  getForEvent: (eventId: number) =>
    client.get<Prize[]>(`/prizes/?event_id=${eventId}`).then((r) => r.data),

  create: (data: { event_id: number; title: string; description?: string | null }) =>
    client.post<Prize>('/prizes/', data).then((r) => r.data),

  uploadPhoto: (id: number, file: File) => {
    const form = new FormData()
    form.append('file', file)
    return client
      .post<Prize>(`/prizes/${id}/photo`, form, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })
      .then((r) => r.data)
  },

  update: (id: number, data: { title?: string; description?: string | null; sort_order?: number }) =>
    client.put<Prize>(`/prizes/${id}`, data).then((r) => r.data),

  delete: (id: number) => client.delete(`/prizes/${id}`).then((r) => r.data),
}

// ── Planning ("Calendar View") ──────────────────────────────────────────────

export const planningApi = {
  getEvent: (eventId: number) =>
    client.get<PlanningEvent>(`/planning/events/${eventId}`).then((r) => r.data),

  // A slot selected on the calendar, proposed to the crew or locked at once.
  // Times are naive local ISO (lib/planningTime.ts), never toISOString().
  createBlock: (eventId: number, data: { game: string; color?: string | null; start: string; end: string; lock?: boolean }) =>
    client.post<ScheduleBlock>(`/planning/events/${eventId}/blocks`, data).then((r) => r.data),

  // Move, resize, rename or recolor the current slot; a field left out is
  // kept, `color: null` goes back to the colour derived from the game.
  updateBlock: (blockId: number, data: { game?: string; color?: string | null; start?: string; end?: string }) =>
    client.patch<ScheduleBlock>(`/planning/blocks/${blockId}`, data).then((r) => r.data),

  deleteBlock: (blockId: number) =>
    client.delete(`/planning/blocks/${blockId}`).then((r) => r.data),

  // On the proposed slot unless told otherwise.
  lockBlock: (blockId: number, data: { start?: string; end?: string; color?: string | null } = {}) =>
    client.post<ScheduleBlock>(`/planning/blocks/${blockId}/lock`, data).then((r) => r.data),

  unlockBlock: (blockId: number) =>
    client.post<ScheduleBlock>(`/planning/blocks/${blockId}/unlock`).then((r) => r.data),

  // "I'm in" (true), "can't make it" (false), or take the answer back (null).
  setResponse: (blockId: number, available: boolean | null) =>
    client.put<ScheduleBlock>(`/planning/blocks/${blockId}/response`, { available }).then((r) => r.data),
}

// ── Presence ──────────────────────────────────────────────────────────────────

export const presenceApi = {
  ping: (clientKind: 'desktop' | 'web' = 'web') =>
    client.post<{ ok: boolean }>('/presence/ping', { client: clientKind }).then((r) => r.data),
  setStatus: (status: UserLiveStatus | null, note?: string | null, durationMinutes = 120) =>
    client
      .put<{ live_status: UserLiveStatus | null; live_status_note: string | null; live_status_until: string | null }>(
        '/presence/status',
        { status, note: note ?? null, duration_minutes: durationMinutes },
      )
      .then((r) => r.data),
}

// ── Announcements / PA ────────────────────────────────────────────────────────

export const announcementsApi = {
  getActive: () => client.get<Announcement[]>('/announcements/').then((r) => r.data),

  create: (data: { message: string; level?: 'info' | 'alert'; expires_at?: string; post_to_discord?: boolean }) =>
    client.post<Announcement>('/announcements/', data).then((r) => r.data),

  delete: (id: number) => client.delete(`/announcements/${id}`).then((r) => r.data),
}

// ── Kiosk / Big Screen ──────────────────────────────────────────────────────

export const kioskApi = {
  // The projector display has no user session — it authorizes with the kiosk
  // token as a query param via a plain fetch, deliberately bypassing the axios
  // client so a bad token can't wipe an admin's session or redirect to /login.
  getSummary: (token: string): Promise<KioskSummary> =>
    // Send the token as a header, not a query param, so it doesn't get written
    // into server access logs / browser history on every poll.
    fetch('/api/kiosk/summary', { headers: { 'X-Kiosk-Token': token } }).then((r) => {
      if (!r.ok) throw new Error(`kiosk summary ${r.status}`)
      return r.json()
    }),

  // Admin-only token management (uses the authenticated client).
  getAdmin: () => client.get<KioskAdmin>('/kiosk/admin').then((r) => r.data),
  mintToken: () => client.post<KioskAdmin>('/kiosk/admin/token').then((r) => r.data),
  revokeToken: () => client.delete<KioskAdmin>('/kiosk/admin/token').then((r) => r.data),
}

// ── Gear / BYO ("who's bringing what") ────────────────────────────────────────

export const gearApi = {
  getForEvent: (eventId: number) =>
    client.get<GearEvent>(`/gear/events/${eventId}`).then((r) => r.data),

  pledge: (eventId: number, data: { name: string; category?: string | null; quantity?: number; note?: string | null }) =>
    client.post<GearItem>(`/gear/events/${eventId}/items`, data).then((r) => r.data),

  request: (eventId: number, data: { name: string; category?: string | null; quantity?: number; note?: string | null }) =>
    client.post<GearItem>(`/gear/events/${eventId}/requests`, data).then((r) => r.data),

  carryover: (eventId: number, items: { name: string; category?: string | null; quantity?: number }[]) =>
    client.post<GearEvent>(`/gear/events/${eventId}/carryover`, { items }).then((r) => r.data),

  suggestions: () => client.get<GearSuggestion[]>('/gear/suggestions').then((r) => r.data),

  claim: (itemId: number) => client.post<GearItem>(`/gear/items/${itemId}/claim`).then((r) => r.data),
  unclaim: (itemId: number) => client.post<GearItem>(`/gear/items/${itemId}/unclaim`).then((r) => r.data),
  update: (itemId: number, data: { name?: string; category?: string | null; quantity?: number; note?: string | null }) =>
    client.put<GearItem>(`/gear/items/${itemId}`, data).then((r) => r.data),
  delete: (itemId: number) => client.delete(`/gear/items/${itemId}`).then((r) => r.data),
}

// ── Groceries / courses ────────────────────────────────────────────────────────

export const groceriesApi = {
  getForEvent: (eventId: number) =>
    client.get<GroceryEvent>(`/groceries/events/${eventId}`).then((r) => r.data),

  add: (eventId: number, data: { category?: string | null; name: string; quantity?: string | null; assigned_to?: number | null }) =>
    client.post<GroceryItem>(`/groceries/events/${eventId}/items`, data).then((r) => r.data),

  update: (itemId: number, data: { category?: string | null; name?: string; quantity?: string | null; assigned_to?: number | null; is_bought?: boolean }) =>
    client.put<GroceryItem>(`/groceries/items/${itemId}`, data).then((r) => r.data),

  delete: (itemId: number) => client.delete(`/groceries/items/${itemId}`).then((r) => r.data),

  import: (eventId: number, items: { category?: string | null; name: string; quantity?: string | null; assigned_username?: string | null; is_bought?: boolean }[]) =>
    client.post<GroceryImportResult>(`/groceries/events/${eventId}/import`, { items }).then((r) => r.data),
}

export const gamesApi = {
  catalog: () => client.get<Game[]>('/games/catalog').then((r) => r.data),
  getMe: () => client.get<GameMe>('/games/me').then((r) => r.data),

  addToLibrary: (data: { name: string; max_players_override?: number | null }) =>
    client.post<GameLibraryEntry>('/games/me/library', data).then((r) => r.data),
  updateLibraryEntry: (gameId: number, data: { max_players_override: number | null }) =>
    client.put<GameLibraryEntry>(`/games/me/library/${gameId}`, data).then((r) => r.data),
  removeFromLibrary: (gameId: number) =>
    client.delete(`/games/me/library/${gameId}`).then((r) => r.data),
  setFavorite: (gameId: number, isFavorite: boolean) =>
    client.put<GameLibraryEntry>(`/games/me/library/${gameId}/favorite`, { is_favorite: isFavorite })
      .then((r) => r.data),
  saveFilters: (filters: GameLibraryFilters) =>
    client.put<GameLibraryFilters>('/games/me/filters', filters).then((r) => r.data),

  addToWishlist: (data: { name: string }) =>
    client.post<GameWishlistEntry>('/games/me/wishlist', data).then((r) => r.data),
  removeFromWishlist: (gameId: number) =>
    client.delete(`/games/me/wishlist/${gameId}`).then((r) => r.data),

  matches: () => client.get<GameMatch[]>('/games/matches').then((r) => r.data),
  session: (userIds: number[], minPlayers?: number) =>
    client.post<GameSessionResult>('/games/session', { user_ids: userIds, min_players: minPlayers ?? null })
      .then((r) => r.data),

  importSteam: () => client.post<GameImportResult>('/games/me/import-steam').then((r) => r.data),
}

// ── League of Legends LAN stats (games captured by the desktop app) ───────────

export const lolApi = {
  stats: (eventId?: number, category?: LolCategory) =>
    client
      .get<LolStats>('/lol/stats', {
        params: { ...(eventId ? { event_id: eventId } : {}), ...(category ? { category } : {}) },
      })
      .then((r) => r.data),
  matches: (eventId?: number) =>
    client.get<LolMatch[]>('/lol/matches', { params: eventId ? { event_id: eventId } : {} }).then((r) => r.data),
  // Admin only.
  deleteMatch: (matchId: number) => client.delete(`/lol/matches/${matchId}`).then((r) => r.data),
}

// ── Game time (detected by the desktop app, backend/router_gametime.py) ──────

export const gametimeApi = {
  event: (eventId: number) => client.get<GametimeEvent>(`/gametime/events/${eventId}`).then((r) => r.data),
}

// ── Checklist (private per-event packing list) ─────────────────────────────────

export const checklistApi = {
  getForEvent: (eventId: number) =>
    client.get<Checklist>(`/checklist/events/${eventId}`).then((r) => r.data),

  save: (eventId: number, data: { items: Partial<ChecklistItems>; custom_fields: { label: string; checked?: boolean }[] }) =>
    client.put<Checklist>(`/checklist/events/${eventId}`, data).then((r) => r.data),

  suggestions: () => client.get<ChecklistSuggestion | null>('/checklist/suggestions').then((r) => r.data),

  carryover: (eventId: number) =>
    client.post<Checklist>(`/checklist/events/${eventId}/carryover`).then((r) => r.data),
}

// ── Craving Chat (per-event pre-LAN hype chat) ───────────────────────────────

export const chatApi = {
  // The continuous thread (backend router_chat.py, 1.6.0): the latest page, or
  // the one before `beforeId` when scrolling up; with the LANs (separators),
  // the members (@-mentions) and whether it can be written to yet.
  getThread: (beforeId?: number | null) =>
    client.get<ChatThread>('/chat/messages', { params: beforeId ? { before_id: beforeId } : undefined }).then((r) => r.data),

  // Lot 3: `pollOptions` makes the message a poll, `content` being its question.
  postMessage: (
    content: string,
    replyToId?: number | null,
    pollOptions?: string[],
    pollDurationMinutes?: number | null,
  ) =>
    client
      .post<ChatMessage>('/chat/messages', {
        content,
        reply_to_id: replyToId ?? null,
        ...(pollOptions ? { poll_options: pollOptions } : {}),
        ...(pollOptions && pollDurationMinutes != null ? { poll_duration_minutes: pollDurationMinutes } : {}),
      })
      .then((r) => r.data),

  // Lot 3: a photo or a GIF with its caption (maybe empty).
  postImage: (file: File, caption: string, replyToId?: number | null) => {
    const form = new FormData()
    form.append('file', file)
    form.append('content', caption)
    if (replyToId != null) form.append('reply_to_id', String(replyToId))
    return client
      .post<ChatMessage>('/chat/messages/image', form, { headers: { 'Content-Type': 'multipart/form-data' } })
      .then((r) => r.data)
  },

  // Lot 3: another choice moves the vote, the same one takes it back.
  vote: (messageId: number, optionId: number) =>
    client.post<ChatMessage>(`/chat/messages/${messageId}/vote`, { option_id: optionId }).then((r) => r.data),

  editMessage: (messageId: number, content: string) =>
    client.patch<ChatMessage>(`/chat/messages/${messageId}`, { content }).then((r) => r.data),

  react: (messageId: number, emoji: string) =>
    client.post<ChatMessage>(`/chat/messages/${messageId}/react`, { emoji }).then((r) => r.data),

  deleteMessage: (messageId: number) => client.delete(`/chat/messages/${messageId}`).then((r) => r.data),

  getPinned: () => client.get<PinnedMessage | null>('/chat/pinned').then((r) => r.data),

  pin: (messageId: number) => client.post<PinnedMessage>(`/chat/pin/${messageId}`).then((r) => r.data),

  unpin: () => client.delete('/chat/pin').then((r) => r.data),

  // Lot 2: the unread badge, reading up to a message, every-message notifications.
  getUnread: () => client.get<ChatUnread>('/chat/unread').then((r) => r.data),
  markRead: (messageId: number) => client.post<ChatUnread>('/chat/read', { message_id: messageId }).then((r) => r.data),
  setNotify: (enabled: boolean) => client.put<ChatUnread>('/chat/notify', { enabled }).then((r) => r.data),
}

// ── Mini-games ────────────────────────────────────────────────────────────────

export const miniGamesApi = {
  /** The server-side registry. The game picker renders from this, so shipping a new
   *  game needs no frontend catalogue edit — only its i18n name. */
  listGames: () => client.get<MiniGameInfo[]>('/minigames/games').then((r) => r.data),

  /** Opens a scored run. The token ties the eventual score to a known start time. */
  startRun: (game: string) =>
    client.post<{ token: string; game: string }>('/minigames/runs', { game }).then((r) => r.data),

  submitRun: (token: string, score: number, details: Record<string, number>) =>
    client
      .post<MiniGameSubmitResult>(`/minigames/runs/${token}/submit`, { score, details })
      .then((r) => r.data),

  leaderboard: (game: string, limit = 20) =>
    client
      .get<MiniGameScore[]>(`/minigames/leaderboard?game=${encodeURIComponent(game)}&limit=${limit}`)
      .then((r) => r.data),

  myBest: (game: string) =>
    client
      .get<MiniGameScore | null>(`/minigames/me/best?game=${encodeURIComponent(game)}`)
      .then((r) => r.data),

  deleteScore: (id: number) => client.delete(`/minigames/scores/${id}`).then((r) => r.data),
}

// ── Activity ──────────────────────────────────────────────────────────────────

export const activityApi = {
  getAll: (limit = 30) =>
    client.get<ActivityLogEntry[]>(`/activity/?limit=${limit}`).then((r) => r.data),

  react: (id: number, emoji: string) =>
    client.post<ActivityLogEntry>(`/activity/${id}/react`, { emoji }).then((r) => r.data),
}

// ── Audit ─────────────────────────────────────────────────────────────────────

export const auditApi = {
  getAll: (limit = 100) =>
    client.get<AuditLogEntry[]>(`/audit/?limit=${limit}`).then((r) => r.data),
}

// ── Backup ────────────────────────────────────────────────────────────────────

export const backupApi = {
  /** Download the full backup, reporting progress. The server streams the
   *  archive while it builds it and sends its rough size up front
   *  (X-Backup-Estimate). fetch, not a link: the token goes in a header, never
   *  in a URL (CLAUDE.md). */
  download: async ({
    signal,
    onStart,
    onProgress,
  }: {
    signal?: AbortSignal
    onStart?: (estimate: number) => void
    onProgress?: (received: number) => void
  } = {}) => {
    const token = localStorage.getItem('token')
    const res = await fetch('/api/backup/export', { headers: { Authorization: `Bearer ${token}` }, signal })
    if (!res.ok || !res.body) throw new Error(`Backup failed: HTTP ${res.status}`)
    onStart?.(Number(res.headers.get('X-Backup-Estimate')) || 0)
    const reader = res.body.getReader()
    // Typed as BlobPart: TS's DOM lib types a stream chunk as Uint8Array<ArrayBufferLike>.
    const parts: BlobPart[] = []
    let received = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      parts.push(value as BlobPart)
      received += value.length
      onProgress?.(received)
    }
    const name =
      /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ??
      `lanparty_backup_${new Date().toISOString().slice(0, 10)}.tar.gz`
    return { blob: new Blob(parts, { type: 'application/gzip' }), name, size: received }
  },

  /** Hand a downloaded backup to the browser's "save file". */
  save: (blob: Blob, name: string) => {
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = name
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000)
  },

  /** Restore a backup. The archive is the raw request body, not a form: the
   *  server checks the admin token before reading it, then streams it to disk
   *  (router_backup.import_backup) — whatever its size. */
  restore: (file: File, { signal, onProgress }: { signal?: AbortSignal; onProgress?: (sent: number) => void } = {}) =>
    client
      .post<{ ok: boolean; restarting: boolean }>('/backup/import', file, {
        headers: { 'Content-Type': 'application/gzip' },
        signal,
        onUploadProgress: (e) => onProgress?.(e.loaded),
      })
      .then((r) => r.data),

  storage: () =>
    client
      .get<{ disk_total: number; disk_used: number; disk_free: number; uploads_size: number }>('/backup/storage')
      .then((r) => r.data),
}

/** The encrypted off-site copy (backend/cloud_backup.py). The remote and the
 *  password go in through `save` and never come back. */
export const cloudBackupApi = {
  get: () => client.get<CloudBackupConfig>('/backup/cloud').then((r) => r.data),
  save: (data: CloudBackupUpdate) => client.put<CloudBackupConfig>('/backup/cloud', data).then((r) => r.data),
  disconnect: () => client.delete<CloudBackupConfig>('/backup/cloud').then((r) => r.data),
  test: () => client.post<{ ok: boolean; error: string | null }>('/backup/cloud/test').then((r) => r.data),
  run: () => client.post<{ started: boolean }>('/backup/cloud/run').then((r) => r.data),
}

/** Tracked games beyond LoL (backend/router_tracking.py). Captures come from
 *  the desktop app; the web app reads and manages. */
export const trackingApi = {
  games: () => client.get<TrackedGameInfo[]>('/tracking/games').then((r) => r.data),
  stats: (game: string, params: { eventId?: number; category?: string } = {}) =>
    client
      .get<TrackingStats>(`/tracking/${game}/stats`, {
        params: { event_id: params.eventId, category: params.category },
      })
      .then((r) => r.data),
  /** Newest first, a page at a time (the server caps `limit` at 100). */
  matches: (game: string, params: { eventId?: number; limit?: number; offset?: number } = {}) =>
    client
      .get<TrackingMatch[]>(`/tracking/${game}/matches`, {
        params: { event_id: params.eventId, limit: params.limit, offset: params.offset },
      })
      .then((r) => r.data),
  deleteMatch: (matchId: number) => client.delete(`/tracking/matches/${matchId}`).then((r) => r.data),
  updatePlayerResult: (
    game: string,
    matchId: number,
    userId: number,
    payload: { result: 'win' | 'loss' | 'draw' | null; stats: Record<string, number> },
  ) =>
    client
      .patch<TrackingMatch>(`/tracking/${game}/matches/${matchId}/players/${userId}`, payload)
      .then((r) => r.data),
  accounts: () => client.get<GameAccountInfo[]>('/tracking/accounts').then((r) => r.data),
  setAccount: (game: string, name: string, region?: string | null) =>
    client.put<GameAccountInfo>(`/tracking/accounts/${game}`, { name, region: region ?? null }).then((r) => r.data),
  removeAccount: (game: string) => client.delete(`/tracking/accounts/${game}`).then((r) => r.data),
  /** World of Warships' ship names (admin): the Wargaming key is write-only,
   *  `wargaming` only says whether one is set. A 400 on `saveWargaming`
   *  carries Wargaming's error code as its detail. */
  wargaming: () => client.get<WargamingStatus>('/tracking/wargaming').then((r) => r.data),
  saveWargaming: (data: WargamingUpdate) =>
    client.put<WargamingStatus>('/tracking/wargaming', data).then((r) => r.data),
}

/** Web Push for this device (backend/router_push.py; the browser side is
 *  lib/push.ts). Everything but publicKey 404s while push_enabled is off.
 *  A subscription is identified by its endpoint, the push service's URL. */
export const pushApi = {
  publicKey: () => client.get<PushPublicKey>('/push/public-key').then((r) => r.data),
  /** Also re-attaches an endpoint the server already knows to this account. */
  subscribe: (data: PushSubscriptionInput) => client.post('/push/subscriptions', data).then((r) => r.data),
  setAnnouncements: (endpoint: string, announcements: boolean) =>
    client.patch('/push/subscriptions', { endpoint, announcements }).then((r) => r.data),
  /** `token` for a logout, which has already dropped it from localStorage by
   *  the time this goes out (the request interceptor would send none). */
  unsubscribe: (endpoint: string, token?: string) =>
    client
      .delete('/push/subscriptions', {
        data: { endpoint },
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      })
      .then((r) => r.data),
  /** A test notification to every device of the current account: how many
   *  devices the server has for it, and whether the send was queued. */
  test: () => client.post<{ devices: number; queued: boolean }>('/push/test').then((r) => r.data),
}

/** The crew's game servers (backend/router_servers.py). Members read a LAN's
 *  list (404 while servers_enabled is off); the rest is admin-only. */
export const serversApi = {
  /** The permanent servers, plus `eventId`'s. */
  forEvent: (eventId: number) => client.get<GameServer[]>(`/servers/?event_id=${eventId}`).then((r) => r.data),
  all: () => client.get<GameServer[]>('/servers/all').then((r) => r.data),
  create: (data: GameServerInput) => client.post<GameServer>('/servers/', data).then((r) => r.data),
  update: (id: number, data: GameServerInput) => client.put<GameServer>(`/servers/${id}`, data).then((r) => r.data),
  remove: (id: number) => client.delete(`/servers/${id}`).then((r) => r.data),
}

// ── Merch ─────────────────────────────────────────────────────────────────────

/** The crew's merch showcase (backend router_merch.py): members read it (404
 *  while merch_enabled is off; admins always pass), admins write it. */
export const merchApi = {
  list: () => client.get<MerchItem[]>('/merch/').then((r) => r.data),
  create: (data: MerchItemInput) => client.post<MerchItem>('/merch/', data).then((r) => r.data),
  update: (id: number, data: MerchItemInput) => client.put<MerchItem>(`/merch/${id}`, data).then((r) => r.data),
  remove: (id: number) => client.delete(`/merch/${id}`).then((r) => r.data),
  addPhoto: (id: number, file: File) => {
    const form = new FormData()
    form.append('file', file)
    return client
      .post<MerchItem>(`/merch/${id}/photos`, form, { headers: { 'Content-Type': 'multipart/form-data' } })
      .then((r) => r.data)
  },
  removePhoto: (id: number, photoId: number) =>
    client.delete<MerchItem>(`/merch/${id}/photos/${photoId}`).then((r) => r.data),
  /** "I own one" — idempotent on the server. */
  own: (id: number) => client.put<MerchItem>(`/merch/${id}/owned`, {}).then((r) => r.data),
  disown: (id: number) => client.delete<MerchItem>(`/merch/${id}/owned`).then((r) => r.data),
}

// Duels: chess between two members (backend router_duels.py).
export const duelsApi = {
  overview: () => client.get<DuelsOverview>('/duels/').then((r) => r.data),
  members: () => client.get<DuelMember[]>('/duels/members').then((r) => r.data),
  history: (params?: { user_id?: number; limit?: number; offset?: number }) =>
    client.get<Duel[]>('/duels/history', { params }).then((r) => r.data),
  leaderboard: (limit = 10) =>
    client.get<DuelLeaderboardEntry[]>('/duels/leaderboard', { params: { limit } }).then((r) => r.data),
  record: (userId: number) =>
    client.get<DuelRecord & { versus_me: DuelRecord | null; bot: BotRating | null }>(`/duels/record/${userId}`).then((r) => r.data),
  challenge: (opponentId: number, moveDays: number) =>
    client.post<Duel>('/duels/challenges', { opponent_id: opponentId, move_days: moveDays }).then((r) => r.data),
  get: (id: number) => client.get<Duel>(`/duels/${id}`).then((r) => r.data),
  /** The game if it changed since `rev`, null if it didn't (the server answers 204). */
  poll: (id: number, rev: number) =>
    client.get<Duel>(`/duels/${id}`, { params: { rev } }).then((r) => (r.status === 204 ? null : r.data)),
  /** `ply`: the half-move count on screen, so a stale board is refused. */
  move: (id: number, uci: string, ply: number) =>
    client.post<Duel>(`/duels/${id}/moves`, { uci, ply }).then((r) => r.data),
  act: (id: number, action: DuelAction) => client.post<Duel>(`/duels/${id}/${action}`).then((r) => r.data),
  /** A line in the game's chat (players only); answers with the whole game. */
  say: (id: number, content: string) =>
    client.post<Duel>(`/duels/${id}/messages`, { content }).then((r) => r.data),
  /** Take a line back (its author, or an admin). */
  unsay: (id: number, messageId: number) =>
    client.delete<Duel>(`/duels/${id}/messages/${messageId}`).then((r) => r.data),
}

/** Chess against the computer: the bot plays in the browser (lib/chessBot),
 *  the server keeps the games and the Elo. */
export const botApi = {
  me: () => client.get<BotMe>('/duels/bot/me').then((r) => r.data),
  leaderboard: (limit = 10) =>
    client.get<BotLeaderboardEntry[]>('/duels/bot/leaderboard', { params: { limit } }).then((r) => r.data),
  /** A game still open is counted lost first (`abandoned`). */
  start: (botElo: number) => client.post<BotStartResult>('/duels/bot/start', { bot_elo: botElo }).then((r) => r.data),
  /** Every move from the start (UCI); the server replays them. */
  finish: (id: number, moves: string[], end: BotEnd) =>
    client.post<BotFinishResult>(`/duels/bot/${id}/finish`, { moves, end }).then((r) => r.data),
}

// ── Tournament XP Predictions (1.7.0) ─────────────────────────────────────────

export const predictionsApi = {
  forTournament: (tournamentId: number) =>
    client.get<TournamentPredictionsOut>(`/predictions/tournament/${tournamentId}`).then((r) => r.data),
  place: (matchId: number, data: { predicted_team_id: number; wager_xp: number }) =>
    client
      .post<{ prediction: MatchPredictionSummary; xp_balance: number }>(`/predictions/match/${matchId}`, data)
      .then((r) => r.data),
  cancel: (matchId: number) =>
    client
      .delete<{ prediction: MatchPredictionSummary; xp_balance: number }>(`/predictions/match/${matchId}`)
      .then((r) => r.data),
}

// ── Event Meals, Chefs & Culinary Memory (1.7.0) ──────────────────────────────

export const mealsApi = {
  forEvent: (eventId: number) =>
    client.get<EventMeal[]>(`/meals/event/${eventId}`).then((r) => r.data),
  create: (
    eventId: number,
    data: { meal_date: string; slot: MealSlot; title: string; description?: string | null; chef_user_id?: number | null },
  ) => client.post<EventMeal>(`/meals/event/${eventId}`, data).then((r) => r.data),
  update: (
    mealId: number,
    data: { meal_date?: string; slot?: MealSlot; title?: string; description?: string | null; chef_user_id?: number | null },
  ) => client.put<EventMeal>(`/meals/${mealId}`, data).then((r) => r.data),
  delete: (mealId: number) => client.delete(`/meals/${mealId}`).then((r) => r.data),
  uploadPhoto: (mealId: number, file: File) => {
    const form = new FormData()
    form.append('file', file)
    return client
      .post<EventMeal>(`/meals/${mealId}/photo`, form, { headers: { 'Content-Type': 'multipart/form-data' } })
      .then((r) => r.data)
  },
  deletePhoto: (mealId: number) => client.delete<EventMeal>(`/meals/${mealId}/photo`).then((r) => r.data),
  toggleLike: (mealId: number) => client.post<EventMeal>(`/meals/${mealId}/like`).then((r) => r.data),
  pushToGroceries: (mealId: number, items: { name: string; quantity?: string | null }[]) =>
    client.post<{ created: number }>(`/meals/${mealId}/to-groceries`, { items }).then((r) => r.data),
}

// ── Interactive 3D Floorplan & Seat Booking (1.7.0 Lot 3) ─────────────────────

export const floorplanApi = {
  forEvent: (eventId: number) =>
    client.get<EventFloorplanData>(`/floorplan/event/${eventId}`).then((r) => r.data),
  save: (
    eventId: number,
    data: {
      room_width_m: number
      room_depth_m: number
      room_height_m: number
      seat_width_m: number
      tables: FloorplanTable[]
      markers: FloorplanMarker[]
    },
  ) => client.put<EventFloorplanData>(`/floorplan/event/${eventId}`, data).then((r) => r.data),
  copyFrom: (eventId: number, sourceEventId: number) =>
    client.post<EventFloorplanData>(`/floorplan/event/${eventId}/copy-from/${sourceEventId}`).then((r) => r.data),
  bookSeat: (eventId: number, seatKey: string, monitorConfig?: import('../types').SeatMonitorConfig | null) =>
    client
      .post<EventFloorplanData>(
        `/floorplan/event/${eventId}/seats/${encodeURIComponent(seatKey)}`,
        monitorConfig ? { monitor_config: monitorConfig } : undefined,
      )
      .then((r) => r.data),
  updateMyMonitors: (eventId: number, monitorConfig: import('../types').SeatMonitorConfig) =>
    client
      .patch<EventFloorplanData>(`/floorplan/event/${eventId}/seats/me/monitors`, monitorConfig)
      .then((r) => r.data),
  checkin: (eventId: number) =>
    client.post<EventFloorplanData>(`/floorplan/event/${eventId}/checkin`).then((r) => r.data),
  listTemplates: () =>
    client.get<import('../types').FloorplanTemplateSummary[]>('/floorplan/templates').then((r) => r.data),
  saveTemplate: (name: string, eventId: number) =>
    client
      .post<import('../types').FloorplanTemplateSummary>('/floorplan/templates', { name, event_id: eventId })
      .then((r) => r.data),
  deleteTemplate: (templateId: number) =>
    client.delete(`/floorplan/templates/${templateId}`).then((r) => r.data),
  applyTemplate: (eventId: number, templateId: number) =>
    client
      .post<EventFloorplanData>(`/floorplan/event/${eventId}/apply-template/${templateId}`)
      .then((r) => r.data),
  releaseMySeat: (eventId: number) =>
    client.delete<EventFloorplanData>(`/floorplan/event/${eventId}/seats/me`).then((r) => r.data),
  assignSeat: (eventId: number, seatKey: string, userId: number | null) =>
    client
      .put<EventFloorplanData>(`/floorplan/event/${eventId}/seats/${encodeURIComponent(seatKey)}/assign`, { user_id: userId })
      .then((r) => r.data),
}

export const carpoolApi = {
  forEvent: (eventId: number) =>
    client.get<import('../types').EventCarpool[]>(`/carpool/event/${eventId}`).then((r) => r.data),
  create: (
    eventId: number,
    data: { origin: string; departure_time: string; passenger_seats: number; trunk_slots: number; note?: string },
  ) => client.post<import('../types').EventCarpool[]>(`/carpool/event/${eventId}`, data).then((r) => r.data),
  remove: (carpoolId: number) =>
    client.delete<import('../types').EventCarpool[]>(`/carpool/${carpoolId}`).then((r) => r.data),
  join: (carpoolId: number, needsTrunk: boolean) =>
    client
      .post<import('../types').EventCarpool[]>(`/carpool/${carpoolId}/join`, { needs_trunk: needsTrunk })
      .then((r) => r.data),
  leave: (carpoolId: number) =>
    client.delete<import('../types').EventCarpool[]>(`/carpool/${carpoolId}/join`).then((r) => r.data),
}

// ── Kiosk Soundboard (1.7.0 Lot 4.1) ──────────────────────────────────────────

export const soundboardApi = {
  status: () => client.get<SoundboardStatus>('/soundboard/status').then((r) => r.data),
  play: (soundId: string) =>
    client.post<SoundboardStatus>(`/soundboard/play/${encodeURIComponent(soundId)}`).then((r) => r.data),
}

// ── WAN Warmups (1.8.0-rc1 Jalon 1) ───────────────────────────────────────────

export const warmupsApi = {
  active: () => client.get<WarmUpActiveResponse>('/warmups/active').then((r) => r.data),
  create: (data: {
    game_name: string
    note?: string | null
    starts_at: string
    max_players?: number | null
    notify_crew?: boolean
  }) => client.post<WarmUpSession>('/warmups/', data).then((r) => r.data),
  rsvp: (id: number, status: WarmUpRsvpStatus) =>
    client.put<WarmUpSession>(`/warmups/${id}/rsvp`, { status }).then((r) => r.data),
  cancel: (id: number) => client.post<WarmUpSession>(`/warmups/${id}/cancel`).then((r) => r.data),
  postRecap: (id: number) => client.post<WarmUpSession>(`/warmups/${id}/recap`).then((r) => r.data),
  downloadIcs: async (id: number) => {
    const res = await client.get<Blob>(`/warmups/${id}/calendar.ics`, { responseType: 'blob' })
    const url = URL.createObjectURL(res.data)
    const a = document.createElement('a')
    a.href = url
    a.download = `wan-warmup-${id}.ics`
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  },
}

// ── 100 Achievements (« Succès », 1.8.0-rc1 Jalon 5) ─────────────────────────

export const achievementsApi = {
  me: () => client.get<AchievementSummary>('/achievements/me').then((r) => r.data),
  forUser: (userId: number) => client.get<AchievementSummary>(`/achievements/user/${userId}`).then((r) => r.data),
  recordClientEvent: (event: 'lan_wrapped_poster' | 'secret_easter_egg') =>
    client.post<{ unlocked: boolean }>('/achievements/client-event', { event }).then((r) => r.data),
}

// ── Collaborative LAN Bingo (1.8.0-rc2 Jalon 4) ───────────────────────────────

export const bingoApi = {
  getPresets: (lang: 'fr' | 'en' = 'fr') =>
    client.get<import('../types').BingoPreset[]>('/bingo/presets', { params: { lang } }).then((r) => r.data),
  getEvent: (eventId: number) =>
    client.get<import('../types').EventBingoGrid>(`/bingo/event/${eventId}`).then((r) => r.data),
  generate: (eventId: number, data: { grid_size?: 3 | 4; lang?: 'fr' | 'en'; custom_labels?: string[] }) =>
    client.post<import('../types').EventBingoGrid>(`/bingo/event/${eventId}/generate`, data).then((r) => r.data),
  updateCells: (eventId: number, cells: { position: number; label: string }[]) =>
    client.put<import('../types').EventBingoGrid>(`/bingo/event/${eventId}/cells`, { cells }).then((r) => r.data),
  claimCell: (cellId: number, file?: File | null, note?: string, shareToGallery = false) => {
    const form = new FormData()
    if (file) form.append('file', file)
    if (note?.trim()) form.append('note', note.trim())
    if (shareToGallery) form.append('share_to_gallery', 'true')
    return client
      .post<import('../types').EventBingoGrid>(`/bingo/cells/${cellId}/claim`, form, {
        headers: { 'Content-Type': 'multipart/form-data' },
        timeout: 0,
      })
      .then((r) => r.data)
  },
  voteCell: (cellId: number, force = false) =>
    client.post<import('../types').EventBingoGrid>(`/bingo/cells/${cellId}/vote`, { force }).then((r) => r.data),
  rejectCell: (cellId: number, reason?: string) =>
    client.post<import('../types').EventBingoGrid>(`/bingo/cells/${cellId}/reject`, { reason }).then((r) => r.data),
}
