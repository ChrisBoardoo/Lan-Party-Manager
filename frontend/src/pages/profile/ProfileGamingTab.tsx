import { useTranslation } from 'react-i18next'
import { Link2, Unlink } from 'lucide-react'
import Button from '../../components/ui/Button'
import Input from '../../components/ui/Input'
import RiotIdCard from '../../components/RiotIdCard'
import GameAccountsCard from '../../components/GameAccountsCard'
import MySetupCard from '../../components/MySetupCard'
import GamesLibraryCard from '../../components/GamesLibraryCard'
import type { User } from '../../types'

interface ProfileGamingTabProps {
  user: User
  setupEnabled: boolean
  gamesEnabled: boolean
  lolStatsEnabled: boolean
  discordEnabled: boolean
  discordBusy: boolean
  discordNotice: string
  discordPw: string
  discordPwError: string
  onDiscordPwChange: (v: string) => void
  onLinkDiscord: () => void
  onUnlinkDiscord: () => void
  steamEnabled: boolean
  steamBusy: boolean
  steamNotice: string
  onLinkSteam: () => void
  onUnlinkSteam: () => void
}

/** Tab 3 — Games & Setup: linked accounts (Discord, Steam, Riot ID, tracked games), My Setup & Game library. */
export default function ProfileGamingTab({
  user,
  setupEnabled,
  gamesEnabled,
  lolStatsEnabled,
  discordEnabled,
  discordBusy,
  discordNotice,
  discordPw,
  discordPwError,
  onDiscordPwChange,
  onLinkDiscord,
  onUnlinkDiscord,
  steamEnabled,
  steamBusy,
  steamNotice,
  onLinkSteam,
  onUnlinkSteam,
}: ProfileGamingTabProps) {
  const { t } = useTranslation()

  return (
    <div className="space-y-6">
      {(discordEnabled || steamEnabled || gamesEnabled || lolStatsEnabled) && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
          {discordEnabled && (
            <div className="border border-border bg-card p-6 space-y-3">
              <p className="font-mono-label text-muted-foreground flex items-center gap-1.5">
                <Link2 size={12} strokeWidth={1.5} /> {t('profile.discordTitle')}
              </p>

              {discordNotice === 'linked' && (
                <p className="font-mono-label text-green-400 text-[10px]">{t('profile.discordLinked')}</p>
              )}
              {discordNotice === 'already_linked' && (
                <p className="font-mono-label text-red-400 text-[10px]">{t('profile.discordAlreadyLinked')}</p>
              )}
              {(discordNotice === 'error' || discordNotice === 'unlink_failed') && (
                <p className="font-mono-label text-red-400 text-[10px]">{t('discord.signInFailed')}</p>
              )}

              {user.discord_username ? (
                <>
                  <p className="text-sm text-foreground">
                    {t('profile.discordLinkedAs')}{' '}
                    <span className="font-semibold">{user.discord_username}</span>
                  </p>
                  <Button
                    variant="outline"
                    size="sm"
                    className="max-w-xs"
                    onClick={onUnlinkDiscord}
                    disabled={discordBusy || user.has_password === false}
                  >
                    <Unlink size={14} strokeWidth={1.5} /> {t('profile.discordUnlink')}
                  </Button>
                  {user.has_password === false && (
                    <p className="text-[10px] text-muted-foreground leading-relaxed">
                      {t('profile.discordUnlinkBlocked')}
                    </p>
                  )}
                </>
              ) : (
                <>
                  <p className="text-xs text-muted-foreground">{t('profile.discordLinkHint')}</p>
                  <div className="max-w-xs">
                    <Input
                      label={t('profile.discordLinkPasswordLabel')}
                      type="password"
                      autoComplete="current-password"
                      value={discordPw}
                      onChange={(e) => onDiscordPwChange(e.target.value)}
                      error={discordPwError || undefined}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={onLinkDiscord}
                    disabled={discordBusy || !discordPw}
                    className="w-full max-w-xs h-10 flex items-center justify-center gap-2 bg-[#5865F2] text-white font-mono-label hover:bg-[#4752c4] transition-colors disabled:opacity-50"
                  >
                    {discordBusy ? t('discord.redirecting') : t('profile.discordLink')}
                  </button>
                </>
              )}
            </div>
          )}

          {steamEnabled && (
            <div className="border border-border bg-card p-6 space-y-3">
              <p className="font-mono-label text-muted-foreground flex items-center gap-1.5">
                <Link2 size={12} strokeWidth={1.5} /> {t('profile.steamTitle')}
              </p>

              {steamNotice === 'linked' && (
                <p className="font-mono-label text-green-400 text-[10px]">{t('profile.steamLinked')}</p>
              )}
              {steamNotice === 'already_linked' && (
                <p className="font-mono-label text-red-400 text-[10px]">{t('profile.steamAlreadyLinked')}</p>
              )}
              {(steamNotice === 'error' || steamNotice === 'unlink_failed') && (
                <p className="font-mono-label text-red-400 text-[10px]">{t('profile.steamSignInFailed')}</p>
              )}

              {user.steam_username ? (
                <>
                  <p className="text-sm text-foreground">
                    {t('profile.steamLinkedAs')}{' '}
                    <span className="font-semibold">{user.steam_username}</span>
                  </p>
                  <Button variant="outline" size="sm" className="max-w-xs" onClick={onUnlinkSteam} disabled={steamBusy}>
                    <Unlink size={14} strokeWidth={1.5} /> {t('profile.steamUnlink')}
                  </Button>
                </>
              ) : (
                <>
                  <p className="text-xs text-muted-foreground">{t('profile.steamLinkHint')}</p>
                  <button
                    type="button"
                    onClick={onLinkSteam}
                    disabled={steamBusy}
                    className="w-full max-w-xs h-10 flex items-center justify-center gap-2 bg-[#171a21] text-white font-mono-label hover:bg-[#2a3f5a] transition-colors disabled:opacity-50"
                  >
                    {steamBusy ? t('discord.redirecting') : t('profile.steamLink')}
                  </button>
                </>
              )}
            </div>
          )}

          {(gamesEnabled || lolStatsEnabled) && <RiotIdCard />}
          <GameAccountsCard />
        </div>
      )}

      {(setupEnabled || gamesEnabled) && (
        <div
          className={`space-y-6 4xl:space-y-0 4xl:grid 4xl:gap-6 4xl:items-start 4xl:[&>*]:mt-0 ${
            setupEnabled && gamesEnabled ? '4xl:grid-cols-2' : ''
          }`}
        >
          {setupEnabled && <MySetupCard />}
          {gamesEnabled && <GamesLibraryCard />}
        </div>
      )}
    </div>
  )
}
