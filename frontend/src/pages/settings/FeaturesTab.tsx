import { Fragment } from 'react'
import { useTranslation } from 'react-i18next'
import { trackingApi } from '../../lib/api'
import { useLoad } from '../../hooks/useLoad'
import LoadError from '../../components/ui/LoadError'
import WargamingApiKey from '../../components/WargamingApiKey'
import type { AppSetting } from '../../types'
import { FeatureToggleRow } from './SettingsControls'
import type { FeaturePresetId } from './featurePresets'

function TrackedGameToggles({
  settings,
  onToggle,
}: {
  settings: AppSetting[]
  onToggle: (key: string, value: string) => Promise<void>
}) {
  const { t } = useTranslation()
  const games = useLoad(() => trackingApi.games(), [])
  if (games.error) {
    return (
      <div className="px-4 py-4 border-b border-border last:border-0">
        <LoadError message={games.error} onRetry={games.retry} />
      </div>
    )
  }
  return (
    <>
      {(games.data ?? []).map((g) => {
        const key = `tracking_${g.key}_enabled`
        return (
          <Fragment key={key}>
            <FeatureToggleRow
              settingKey={key}
              label={t('settings.trackingToggleLabel', { game: g.name })}
              description={t('settings.trackingToggleDesc', {
                game: g.name,
                identity: t(g.identity === 'steam' ? 'settings.trackingIdentitySteam' : 'settings.trackingIdentityAccount'),
              })}
              value={settings.find((s) => s.key === key)?.value ?? null}
              onToggle={onToggle}
              defaultOff
            />
            {g.key === 'wows' && (
              <div className="px-4 py-4 sm:pl-8 border-b border-border last:border-0 bg-muted/20">
                <WargamingApiKey />
              </div>
            )}
          </Fragment>
        )
      })}
    </>
  )
}

export default function FeaturesTab({
  settings,
  loading,
  planningEnabled,
  applyingPreset,
  onApplyPreset,
  onSave,
}: {
  settings: AppSetting[]
  loading: boolean
  planningEnabled: boolean
  applyingPreset: string | null
  onApplyPreset: (presetId: FeaturePresetId) => Promise<void>
  onSave: (key: string, value: string) => Promise<void>
}) {
  const { t } = useTranslation()
  const val = (key: string) => settings.find((s) => s.key === key)?.value ?? null

  return (
    <section className="mb-10">
      <div className="flex items-center gap-3 mb-4">
        <h2 className="text-xl font-black tracking-tight text-foreground">{t('settings.featuresSectionTitle')}</h2>
        <span className="font-mono-label text-accent text-xs">{t('settings.adminOnlyTag')}</span>
      </div>
      <p className="text-sm text-muted-foreground mb-6">
        {t('settings.featuresSectionDesc')}
      </p>

      {/* 1-click presets */}
      <div className="mb-6">
        <p className="font-mono-label text-[10px] text-muted-foreground mb-2.5">{t('settings.presets.title')}</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {(['firstLan', 'essential', 'friends', 'all'] as const).map((presetId) => (
            <button
              key={presetId}
              type="button"
              disabled={loading || applyingPreset !== null}
              onClick={() => void onApplyPreset(presetId)}
              className={`border bg-card p-4 text-left hover:border-accent transition-colors disabled:opacity-50 ${
                presetId === 'firstLan' ? 'border-accent/60' : 'border-border'
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-1">
                <p className="font-mono-label text-xs text-accent">
                  {applyingPreset === presetId ? t('common.saving') : t(`settings.presets.${presetId}`)}
                </p>
                {presetId === 'firstLan' && (
                  <span className="font-mono-label text-[9px] px-1.5 py-0.5 bg-accent/15 border border-accent/40 text-accent shrink-0">
                    {t('settings.presets.recommended')}
                  </span>
                )}
              </div>
              <p className="text-xs text-muted-foreground leading-relaxed">
                {t(`settings.presets.${presetId}Desc`)}
              </p>
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="border border-border bg-card p-8 text-center">
          <p className="font-mono-label text-muted-foreground animate-pulse">{t('common.loading')}</p>
        </div>
      ) : (
        <div className="space-y-6">
          {/* Family 1: LAN & Logistics */}
          <div className="border border-border bg-card">
            <div className="px-6 py-3 border-b border-border bg-muted/40">
              <p className="font-mono-label text-[10px] text-accent">{t('settings.featureGroups.logistics')}</p>
            </div>
            <FeatureToggleRow settingKey="treasury_enabled" label={t('settings.treasuryToggleLabel')} description={t('settings.treasuryToggleDesc')} value={val('treasury_enabled')} onToggle={onSave} />
            <FeatureToggleRow settingKey="prizes_enabled" label={t('settings.prizesToggleLabel')} description={t('settings.prizesToggleDesc')} value={val('prizes_enabled')} onToggle={onSave} defaultOff />
            <FeatureToggleRow settingKey="sponsors_enabled" label={t('settings.sponsorsToggleLabel')} description={t('settings.sponsorsToggleDesc')} value={val('sponsors_enabled')} onToggle={onSave} />
            <FeatureToggleRow settingKey="planning_enabled" label={t('settings.planningToggleLabel')} description={t('settings.planningToggleDesc')} value={val('planning_enabled')} onToggle={onSave} defaultOff />
            {planningEnabled && (
              <>
                <FeatureToggleRow settingKey="planning_default_can_propose" label={t('settings.planningProposeToggleLabel')} description={t('settings.planningProposeToggleDesc')} value={val('planning_default_can_propose')} onToggle={onSave} />
                <FeatureToggleRow settingKey="planning_default_can_vote" label={t('settings.planningVoteToggleLabel')} description={t('settings.planningVoteToggleDesc')} value={val('planning_default_can_vote')} onToggle={onSave} />
              </>
            )}
            <FeatureToggleRow settingKey="gear_enabled" label={t('settings.gearToggleLabel')} description={t('settings.gearToggleDesc')} value={val('gear_enabled')} onToggle={onSave} defaultOff />
            <FeatureToggleRow settingKey="groceries_enabled" label={t('settings.groceriesToggleLabel')} description={t('settings.groceriesToggleDesc')} value={val('groceries_enabled')} onToggle={onSave} defaultOff />
            <FeatureToggleRow settingKey="meals_enabled" label={t('settings.mealsToggleLabel')} description={t('settings.mealsToggleDesc')} value={val('meals_enabled')} onToggle={onSave} defaultOff />
            <FeatureToggleRow settingKey="floorplan_enabled" label={t('settings.floorplanToggleLabel')} description={t('settings.floorplanToggleDesc')} value={val('floorplan_enabled')} onToggle={onSave} defaultOff />
            <FeatureToggleRow settingKey="checklist_enabled" label={t('settings.checklistToggleLabel')} description={t('settings.checklistToggleDesc')} value={val('checklist_enabled')} onToggle={onSave} defaultOff />
            <FeatureToggleRow settingKey="servers_enabled" label={t('settings.serversToggleLabel')} description={t('settings.serversToggleDesc')} value={val('servers_enabled')} onToggle={onSave} defaultOff />
          </div>

          {/* Family 2: Games & Competition */}
          <div className="border border-border bg-card">
            <div className="px-6 py-3 border-b border-border bg-muted/40">
              <p className="font-mono-label text-[10px] text-accent">{t('settings.featureGroups.games')}</p>
            </div>
            <FeatureToggleRow settingKey="games_enabled" label={t('settings.gamesToggleLabel')} description={t('settings.gamesToggleDesc')} value={val('games_enabled')} onToggle={onSave} defaultOff />
            <FeatureToggleRow settingKey="minigames_enabled" label={t('settings.minigamesToggleLabel')} description={t('settings.minigamesToggleDesc')} value={val('minigames_enabled')} onToggle={onSave} defaultOff />
            <FeatureToggleRow settingKey="duels_enabled" label={t('settings.duelsToggleLabel')} description={t('settings.duelsToggleDesc')} value={val('duels_enabled')} onToggle={onSave} defaultOff />
            <FeatureToggleRow settingKey="streams_enabled" label={t('settings.streamsToggleLabel')} description={t('settings.streamsToggleDesc')} value={val('streams_enabled')} onToggle={onSave} />
            <FeatureToggleRow settingKey="lol_stats_enabled" label={t('settings.lolStatsToggleLabel')} description={t('settings.lolStatsToggleDesc')} value={val('lol_stats_enabled')} onToggle={onSave} defaultOff />
            <FeatureToggleRow settingKey="gametime_enabled" label={t('settings.gametimeToggleLabel')} description={t('settings.gametimeToggleDesc')} value={val('gametime_enabled')} onToggle={onSave} defaultOff />
            <TrackedGameToggles settings={settings} onToggle={onSave} />
          </div>

          {/* Family 3: Crew & Gamification */}
          <div className="border border-border bg-card">
            <div className="px-6 py-3 border-b border-border bg-muted/40">
              <p className="font-mono-label text-[10px] text-accent">{t('settings.featureGroups.crew')}</p>
            </div>
            <FeatureToggleRow settingKey="craving_chat_enabled" label={t('settings.cravingChatToggleLabel')} description={t('settings.cravingChatToggleDesc')} value={val('craving_chat_enabled')} onToggle={onSave} />
            {val('craving_chat_enabled') !== 'false' && (
              <div className="sm:pl-4 bg-muted/15 border-b border-border last:border-0">
                <FeatureToggleRow settingKey="craving_chat_welcome_enabled" label={t('settings.cravingChatWelcomeToggleLabel')} description={t('settings.cravingChatWelcomeToggleDesc')} value={val('craving_chat_welcome_enabled')} onToggle={onSave} defaultOff />
              </div>
            )}
            <FeatureToggleRow settingKey="warmups_enabled" label={t('settings.warmupsToggleLabel')} description={t('settings.warmupsToggleDesc')} value={val('warmups_enabled')} onToggle={onSave} defaultOff />
            <FeatureToggleRow settingKey="bingo_enabled" label={t('settings.bingoToggleLabel')} description={t('settings.bingoToggleDesc')} value={val('bingo_enabled')} onToggle={onSave} defaultOff />
            <FeatureToggleRow settingKey="carpool_enabled" label={t('settings.carpoolToggleLabel')} description={t('settings.carpoolToggleDesc')} value={val('carpool_enabled')} onToggle={onSave} defaultOff />
            <FeatureToggleRow settingKey="achievements_enabled" label={t('settings.achievementsToggleLabel')} description={t('settings.achievementsToggleDesc')} value={val('achievements_enabled')} onToggle={onSave} defaultOff />
            <FeatureToggleRow settingKey="trophies_enabled" label={t('settings.trophiesToggleLabel')} description={t('settings.trophiesToggleDesc')} value={val('trophies_enabled')} onToggle={onSave} defaultOff />
            <FeatureToggleRow settingKey="recap_enabled" label={t('settings.recapToggleLabel')} description={t('settings.recapToggleDesc')} value={val('recap_enabled')} onToggle={onSave} defaultOff />
            <FeatureToggleRow settingKey="setup_enabled" label={t('settings.setupToggleLabel')} description={t('settings.setupToggleDesc')} value={val('setup_enabled')} onToggle={onSave} defaultOff />
            <FeatureToggleRow settingKey="xp_enabled" label={t('settings.xpToggleLabel')} description={t('settings.xpToggleDesc')} value={val('xp_enabled')} onToggle={onSave} defaultOff />
            <FeatureToggleRow settingKey="quests_enabled" label={t('settings.questsToggleLabel')} description={t('settings.questsToggleDesc')} value={val('quests_enabled')} onToggle={onSave} defaultOff />
            <FeatureToggleRow settingKey="weekly_challenge_enabled" label={t('settings.weeklyChallengeToggleLabel')} description={t('settings.weeklyChallengeToggleDesc')} value={val('weekly_challenge_enabled')} onToggle={onSave} defaultOff />
            <FeatureToggleRow settingKey="cards_enabled" label={t('settings.cardsToggleLabel')} description={t('settings.cardsToggleDesc')} value={val('cards_enabled')} onToggle={onSave} defaultOff />
            <FeatureToggleRow settingKey="cards_trading_enabled" label={t('settings.cardsTradingToggleLabel')} description={t('settings.cardsTradingToggleDesc')} value={val('cards_trading_enabled')} onToggle={onSave} defaultOff />
            <FeatureToggleRow settingKey="cards_recycling_enabled" label={t('settings.cardsRecyclingToggleLabel')} description={t('settings.cardsRecyclingToggleDesc')} value={val('cards_recycling_enabled')} onToggle={onSave} defaultOff />
            <FeatureToggleRow settingKey="avatar_frames_enabled" label={t('settings.avatarFramesToggleLabel')} description={t('settings.avatarFramesToggleDesc')} value={val('avatar_frames_enabled')} onToggle={onSave} defaultOff />
            <FeatureToggleRow settingKey="predictions_enabled" label={t('settings.predictionsToggleLabel')} description={t('settings.predictionsToggleDesc')} value={val('predictions_enabled')} onToggle={onSave} defaultOff />
          </div>

          {/* Family 4: Notifications & Merch */}
          <div className="border border-border bg-card">
            <div className="px-6 py-3 border-b border-border bg-muted/40">
              <p className="font-mono-label text-[10px] text-accent">{t('settings.featureGroups.extras')}</p>
            </div>
            <FeatureToggleRow settingKey="push_enabled" label={t('settings.pushToggleLabel')} description={t('settings.pushToggleDesc')} value={val('push_enabled')} onToggle={onSave} defaultOff />
            <FeatureToggleRow settingKey="weekly_digest_enabled" label={t('settings.weeklyDigestToggleLabel')} description={t('settings.weeklyDigestToggleDesc')} value={val('weekly_digest_enabled')} onToggle={onSave} defaultOff />
            <FeatureToggleRow settingKey="soundboard_enabled" label={t('settings.soundboardToggleLabel')} description={t('settings.soundboardToggleDesc')} value={val('soundboard_enabled')} onToggle={onSave} defaultOff />
            <FeatureToggleRow settingKey="merch_enabled" label={t('settings.merchToggleLabel')} description={t('settings.merchToggleDesc')} value={val('merch_enabled')} onToggle={onSave} defaultOff />
            <FeatureToggleRow settingKey="merch_size_enabled" label={t('settings.merchSizeToggleLabel')} description={t('settings.merchSizeToggleDesc')} value={val('merch_size_enabled')} onToggle={onSave} />
          </div>
        </div>
      )}
    </section>
  )
}
