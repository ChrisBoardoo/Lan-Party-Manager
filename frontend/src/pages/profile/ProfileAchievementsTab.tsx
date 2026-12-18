import type { ReactNode } from 'react'
import { Award, Trophy } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import BadgeList from '../../components/BadgeList'
import TrophyCase, { TrophyEncouragement } from '../../components/trophies/TrophyCase'
import CollapsibleCard from '../../components/ui/CollapsibleCard'
import LoadError from '../../components/ui/LoadError'
import type { BadgeAward, UserTrophy } from '../../types'

interface ProfileAchievementsTabProps {
  achievementsSlot?: ReactNode
  trophiesEnabled: boolean
  trophies: UserTrophy[]
  trophyError: string | null
  trophyLoaded: boolean
  onRetryTrophies: () => void
  badges: BadgeAward[]
}

/** Tab 2 — Achievements showcase (#achievements anchor), TrophyCase, and Event Badges. */
export default function ProfileAchievementsTab({
  achievementsSlot,
  trophiesEnabled,
  trophies,
  trophyError,
  trophyLoaded,
  onRetryTrophies,
  badges,
}: ProfileAchievementsTabProps) {
  const { t } = useTranslation()
  const hasAnything = !!achievementsSlot || trophiesEnabled || badges.length > 0

  return (
    <div id="achievements" className="space-y-6">
      {achievementsSlot}

      {trophiesEnabled && trophyError && (
        <LoadError message={trophyError} onRetry={onRetryTrophies} />
      )}
      {trophiesEnabled && trophyLoaded && (
        <CollapsibleCard
          storageKey="profile_trophies"
          title={t('profile.tabs.trophiesSection')}
          icon={<Trophy size={12} strokeWidth={1.5} />}
          summary={trophies.length > 0 ? String(trophies.length) : undefined}
          defaultOpen
        >
          {trophies.length > 0 ? <TrophyCase trophies={trophies} /> : <TrophyEncouragement />}
        </CollapsibleCard>
      )}

      {badges.length > 0 && (
        <CollapsibleCard
          storageKey="profile_badges"
          title={t('recap.badgesTitle')}
          icon={<Award size={12} strokeWidth={1.5} />}
          summary={String(badges.length)}
          defaultOpen
        >
          <BadgeList badges={badges} />
        </CollapsibleCard>
      )}

      {!hasAnything && (
        <div className="border border-border bg-card p-6 text-center">
          <p className="font-mono-label text-muted-foreground text-xs">
            {t('profile.tabs.showcaseEmpty')}
          </p>
        </div>
      )}
    </div>
  )
}
