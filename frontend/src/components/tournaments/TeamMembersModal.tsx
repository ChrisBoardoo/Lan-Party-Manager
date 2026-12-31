import { useEffect, useId, useMemo } from 'react'
import { Link, useInRouterContext } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ChevronRight, Users, X } from 'lucide-react'
import type { Team, User } from '../../types'
import { useBodyScrollLock } from '../../hooks/useBodyScrollLock'
import { sortTeamMembers } from '../../lib/hallOfFame'
import { FramedAvatar, StyledName } from '../ui/Framed'

export interface TeamMembersModalProps {
  team: Team
  subtitle?: string | null
  usersById?: ReadonlyMap<number, Pick<User, 'id' | 'username' | 'avatar_url'>>
  onClose: () => void
}

/**
 * Mobile-first bottom-sheet / desktop modal listing a tournament team's crew
 * members sorted alphabetically, with avatars and direct links to profiles.
 */
export default function TeamMembersModal({
  team,
  subtitle,
  usersById,
  onClose,
}: TeamMembersModalProps) {
  const { t } = useTranslation()
  const titleId = useId()
  const inRouter = useInRouterContext()

  useBodyScrollLock(true)

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  const members = useMemo(() => sortTeamMembers(team.members, usersById), [team.members, usersById])
  const accentColor = team.color || '#FF3D00'

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4"
    >
      <button
        type="button"
        tabIndex={-1}
        aria-hidden="true"
        onClick={onClose}
        className="absolute inset-0 bg-black/80 cursor-default"
      />
      <div className="relative z-10 bg-card border-t sm:border border-border w-full sm:max-w-md max-h-[85dvh] flex flex-col overflow-hidden shadow-2xl">
        {/* Team color accent bar */}
        <div className="h-1 w-full flex-shrink-0" style={{ backgroundColor: accentColor }} aria-hidden="true" />

        {/* Sticky header */}
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-border flex-shrink-0">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2.5 min-w-0">
              <span
                className="w-3 h-3 flex-shrink-0 border border-white/15"
                style={{ backgroundColor: accentColor }}
                aria-hidden="true"
              />
              <h2 id={titleId} className="text-lg sm:text-xl font-black tracking-tight text-foreground truncate">
                {team.team_name}
              </h2>
              {team.seed != null && (
                <span className="font-mono-label text-[10px] text-muted-foreground flex-shrink-0">
                  #{team.seed}
                </span>
              )}
            </div>
            <div className="flex items-center flex-wrap gap-x-2 gap-y-0.5 mt-1">
              <span className="font-mono-label text-[10px] text-accent inline-flex items-center gap-1">
                <Users size={11} strokeWidth={1.75} aria-hidden="true" />
                {t('tournaments.rosterModal.membersCount', { count: members.length })}
              </span>
              {subtitle && (
                <span className="font-mono-label text-[10px] text-muted-foreground">
                  · {subtitle}
                </span>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="min-w-[44px] min-h-[44px] -mr-2 -mt-2 flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors flex-shrink-0"
          >
            <X size={18} strokeWidth={1.75} />
          </button>
        </div>

        {/* Scrollable member list */}
        <div className="flex-1 overflow-y-auto overscroll-contain divide-y divide-border pb-[max(0.5rem,env(safe-area-inset-bottom))]">
          {members.length === 0 ? (
            <div className="px-5 py-10 text-center">
              <Users size={22} strokeWidth={1.25} className="text-muted-foreground mx-auto mb-2" />
              <p className="font-mono-label text-xs text-muted-foreground">
                {t('tournaments.rosterModal.empty')}
              </p>
            </div>
          ) : (
            members.map((member) => {
              const inner = (
                <>
                  {member.userId != null ? (
                    <FramedAvatar userId={member.userId} keepSpace>
                      <div className="w-9 h-9 bg-muted border border-border overflow-hidden flex-shrink-0 flex items-center justify-center">
                        {member.avatarUrl ? (
                          <img src={member.avatarUrl} alt={member.displayName} className="w-full h-full object-cover" />
                        ) : (
                          <span className="text-xs font-black text-muted-foreground">
                            {member.displayName.charAt(0).toUpperCase()}
                          </span>
                        )}
                      </div>
                    </FramedAvatar>
                  ) : (
                    <div className="w-9 h-9 bg-muted border border-border overflow-hidden flex-shrink-0 flex items-center justify-center">
                      <span className="text-xs font-black text-muted-foreground">
                        {member.displayName.charAt(0).toUpperCase()}
                      </span>
                    </div>
                  )}

                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-bold text-foreground truncate group-hover:text-accent transition-colors">
                      <StyledName userId={member.userId}>{member.displayName}</StyledName>
                    </p>
                    {member.isGuest && (
                      <p className="font-mono-label text-[10px] text-muted-foreground">
                        {t('tournaments.rosterModal.guestBadge')}
                      </p>
                    )}
                  </div>

                  {member.userId != null && (
                    <ChevronRight
                      size={15}
                      strokeWidth={1.75}
                      className="text-muted-foreground group-hover:text-accent transition-colors flex-shrink-0"
                      aria-hidden="true"
                    />
                  )}
                </>
              )

              if (member.userId != null) {
                const href = `/players/${member.userId}`
                return inRouter ? (
                  <Link
                    key={member.id}
                    to={href}
                    onClick={onClose}
                    aria-label={t('tournaments.rosterModal.viewProfile', { name: member.displayName })}
                    className="group flex items-center gap-3 px-5 py-3 min-h-[56px] hover:bg-muted/40 active:bg-muted/60 transition-colors"
                  >
                    {inner}
                  </Link>
                ) : (
                  <a
                    key={member.id}
                    href={href}
                    onClick={onClose}
                    aria-label={t('tournaments.rosterModal.viewProfile', { name: member.displayName })}
                    className="group flex items-center gap-3 px-5 py-3 min-h-[56px] hover:bg-muted/40 active:bg-muted/60 transition-colors"
                  >
                    {inner}
                  </a>
                )
              }

              return (
                <div key={member.id} className="flex items-center gap-3 px-5 py-3 min-h-[56px]">
                  {inner}
                </div>
              )
            })
          )}
        </div>
      </div>
    </div>
  )
}
