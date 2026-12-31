export type SettingsTab = 'general' | 'features' | 'lan' | 'integrations' | 'system'

export const SETTINGS_TABS: readonly SettingsTab[] = [
  'general',
  'features',
  'lan',
  'integrations',
  'system',
]

export const DOCKER_HUB_BACKEND = 'https://hub.docker.com/r/crosswax/lanpartymanager-backend'
export const DOCKER_HUB_FRONTEND = 'https://hub.docker.com/r/crosswax/lanpartymanager-frontend'

export const COMPOSE_SNIPPET = `services:
  backend:
    image: crosswax/lanpartymanager-backend:latest
    # No ports: — the frontend's Nginx reaches it over the Docker network.
    volumes:
      - ./data:/app/data
      - ./uploads:/app/uploads
    environment:
      # Empty: a random key is generated on first start, kept in ./data/secret_key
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
    restart: unless-stopped`

export type FeaturePresetId = 'firstLan' | 'essential' | 'friends' | 'all'

export const FEATURE_PRESETS: Record<FeaturePresetId, Record<string, 'true' | 'false'>> = {
  firstLan: {
    treasury_enabled: 'true',
    prizes_enabled: 'false',
    sponsors_enabled: 'false',
    planning_enabled: 'true',
    gear_enabled: 'true',
    groceries_enabled: 'true',
    meals_enabled: 'true',
    floorplan_enabled: 'true',
    checklist_enabled: 'true',
    servers_enabled: 'false',
    games_enabled: 'false',
    minigames_enabled: 'false',
    duels_enabled: 'false',
    streams_enabled: 'false',
    lol_stats_enabled: 'false',
    gametime_enabled: 'false',
    craving_chat_enabled: 'true',
    craving_chat_welcome_enabled: 'false',
    warmups_enabled: 'false',
    achievements_enabled: 'false',
    bingo_enabled: 'false',
    carpool_enabled: 'false',
    weekly_challenge_enabled: 'false',
    weekly_digest_enabled: 'false',
    trophies_enabled: 'true',
    recap_enabled: 'true',
    setup_enabled: 'false',
    xp_enabled: 'false',
    quests_enabled: 'false',
    cards_enabled: 'false',
    cards_trading_enabled: 'false',
    cards_recycling_enabled: 'false',
    avatar_frames_enabled: 'false',
    predictions_enabled: 'false',
    push_enabled: 'false',
    kiosk_enabled: 'true',
    public_signature_enabled: 'true',
    soundboard_enabled: 'false',
    merch_enabled: 'false',
    merch_size_enabled: 'false',
  },
  essential: {
    treasury_enabled: 'true',
    prizes_enabled: 'false',
    sponsors_enabled: 'false',
    planning_enabled: 'true',
    gear_enabled: 'false',
    groceries_enabled: 'true',
    meals_enabled: 'false',
    floorplan_enabled: 'false',
    checklist_enabled: 'true',
    servers_enabled: 'false',
    games_enabled: 'false',
    minigames_enabled: 'false',
    duels_enabled: 'false',
    streams_enabled: 'false',
    lol_stats_enabled: 'false',
    gametime_enabled: 'false',
    craving_chat_enabled: 'true',
    craving_chat_welcome_enabled: 'false',
    warmups_enabled: 'false',
    achievements_enabled: 'false',
    bingo_enabled: 'false',
    carpool_enabled: 'false',
    weekly_challenge_enabled: 'false',
    weekly_digest_enabled: 'false',
    trophies_enabled: 'false',
    recap_enabled: 'false',
    setup_enabled: 'false',
    xp_enabled: 'false',
    quests_enabled: 'false',
    cards_enabled: 'false',
    cards_trading_enabled: 'false',
    cards_recycling_enabled: 'false',
    avatar_frames_enabled: 'false',
    predictions_enabled: 'false',
    push_enabled: 'false',
    soundboard_enabled: 'false',
    merch_enabled: 'false',
    merch_size_enabled: 'false',
  },
  friends: {
    treasury_enabled: 'true',
    prizes_enabled: 'false',
    sponsors_enabled: 'false',
    planning_enabled: 'true',
    gear_enabled: 'true',
    groceries_enabled: 'true',
    meals_enabled: 'true',
    floorplan_enabled: 'true',
    checklist_enabled: 'true',
    servers_enabled: 'true',
    games_enabled: 'true',
    minigames_enabled: 'true',
    duels_enabled: 'true',
    streams_enabled: 'true',
    lol_stats_enabled: 'false',
    gametime_enabled: 'false',
    craving_chat_enabled: 'true',
    craving_chat_welcome_enabled: 'false',
    warmups_enabled: 'true',
    achievements_enabled: 'false',
    bingo_enabled: 'true',
    carpool_enabled: 'true',
    weekly_challenge_enabled: 'false',
    weekly_digest_enabled: 'false',
    trophies_enabled: 'true',
    recap_enabled: 'true',
    setup_enabled: 'true',
    xp_enabled: 'false',
    quests_enabled: 'false',
    cards_enabled: 'false',
    cards_trading_enabled: 'false',
    cards_recycling_enabled: 'false',
    avatar_frames_enabled: 'false',
    predictions_enabled: 'false',
    push_enabled: 'true',
    soundboard_enabled: 'false',
    merch_enabled: 'false',
    merch_size_enabled: 'true',
  },
  all: {
    treasury_enabled: 'true',
    prizes_enabled: 'true',
    sponsors_enabled: 'true',
    planning_enabled: 'true',
    gear_enabled: 'true',
    groceries_enabled: 'true',
    meals_enabled: 'true',
    floorplan_enabled: 'true',
    checklist_enabled: 'true',
    servers_enabled: 'true',
    games_enabled: 'true',
    minigames_enabled: 'true',
    duels_enabled: 'true',
    streams_enabled: 'true',
    lol_stats_enabled: 'true',
    gametime_enabled: 'true',
    craving_chat_enabled: 'true',
    craving_chat_welcome_enabled: 'true',
    warmups_enabled: 'true',
    achievements_enabled: 'true',
    bingo_enabled: 'true',
    carpool_enabled: 'true',
    weekly_challenge_enabled: 'true',
    weekly_digest_enabled: 'true',
    trophies_enabled: 'true',
    recap_enabled: 'true',
    setup_enabled: 'true',
    xp_enabled: 'true',
    quests_enabled: 'true',
    cards_enabled: 'true',
    cards_trading_enabled: 'true',
    cards_recycling_enabled: 'true',
    avatar_frames_enabled: 'true',
    predictions_enabled: 'true',
    push_enabled: 'true',
    soundboard_enabled: 'true',
    merch_enabled: 'true',
    merch_size_enabled: 'true',
  },
}
