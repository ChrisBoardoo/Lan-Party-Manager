import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Sparkles } from 'lucide-react'
import { cosmeticsApi } from '../../lib/api'
import { apiErrorMessage } from '../../lib/apiError'
import { useLoad } from '../../hooks/useLoad'
import { useToast } from '../../contexts/ToastContext'
import { useConfirm } from '../../contexts/ConfirmContext'
import { useCosmetics } from '../../contexts/CosmeticsContext'
import LoadError from '../ui/LoadError'
import { FramedAvatar, StyledName } from '../ui/Framed'
import { NAME_COLOR_KEYS } from '../../lib/nameColors'
import type { CosmeticsShop, FrameKey } from '../../types'

/** My avatar frames (backend cosmetics.py), on my profile: the three frames on
 *  my own avatar, bought once with spendable XP (the level never moves), worn
 *  or taken off; and, once I own one, a colour for my name from the palette
 *  (lib/nameColors.ts), picked apart. */
export default function AvatarFrameShop({ username, avatarUrl }: { username: string; avatarUrl: string | null }) {
  const { t } = useTranslation()
  const { push } = useToast()
  const { confirm } = useConfirm()
  const { refresh } = useCosmetics()
  const shop = useLoad(() => cosmeticsApi.me(), [])
  const [busy, setBusy] = useState(false)

  const run = async (action: () => Promise<CosmeticsShop>, done?: string) => {
    setBusy(true)
    try {
      shop.setData(await action())
      refresh()
      if (done) push(done)
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
    } finally {
      setBusy(false)
    }
  }

  const buy = async (frame: FrameKey, price: number) => {
    const name = t(`cosmetics.frame.${frame}`)
    if (!(await confirm(t('cosmetics.confirmBuy', { name, price })))) return
    void run(() => cosmeticsApi.buy(frame), t('cosmetics.bought', { name }))
  }

  const data = shop.data
  return (
    <div className="border border-border bg-card p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-3 mb-1">
        <p className="font-mono-label text-muted-foreground flex items-center gap-1.5">
          <Sparkles size={12} strokeWidth={1.5} aria-hidden /> {t('cosmetics.title')}
        </p>
        {data?.balance != null && (
          <p className="font-mono-label text-[10px] text-accent">{t('cosmetics.balance', { balance: data.balance })}</p>
        )}
      </div>
      <p className="text-xs text-muted-foreground mb-5">{t('cosmetics.hint')}</p>

      {shop.error ? (
        <LoadError message={shop.error} onRetry={shop.retry} />
      ) : !data ? (
        <p className="font-mono-label text-muted-foreground animate-pulse">{t('common.loading')}</p>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-px bg-border border border-border">
            {data.frames.map((f) => {
              const worn = data.frame === f.key
              const affordable = data.balance != null && data.balance >= f.price
              return (
                <div key={f.key} className="bg-card p-4 flex sm:flex-col items-center gap-4 sm:gap-3 sm:text-center">
                  <FramedAvatar frame={f.key} large>
                    <div className="w-14 h-14 bg-muted border border-border overflow-hidden flex items-center justify-center">
                      {avatarUrl ? (
                        <img src={avatarUrl} alt="" className="w-full h-full object-cover" />
                      ) : (
                        <span className="text-xl font-black text-muted-foreground">{username[0]?.toUpperCase()}</span>
                      )}
                    </div>
                  </FramedAvatar>
                  <div className="flex-1 min-w-0 flex flex-col sm:items-center gap-2">
                    <p className="text-sm font-bold text-foreground">{t(`cosmetics.frame.${f.key}`)}</p>
                    {f.owned ? (
                      <button
                        onClick={() => void run(() => cosmeticsApi.wear(worn ? null : f.key, data.name_color))}
                        disabled={busy}
                        className={`self-start sm:self-auto font-mono-label text-[11px] px-4 py-2 border transition-colors disabled:opacity-40 ${
                          worn
                            ? 'border-border text-muted-foreground hover:text-foreground hover:border-foreground'
                            : 'border-accent text-accent hover:bg-accent hover:text-accent-foreground'
                        }`}
                      >
                        {worn ? t('cosmetics.takeOff') : t('cosmetics.wear')}
                      </button>
                    ) : (
                      <button
                        onClick={() => buy(f.key, f.price)}
                        disabled={busy || !affordable}
                        className="self-start sm:self-auto font-mono-label text-[11px] px-4 py-2 border border-accent text-accent hover:bg-accent hover:text-accent-foreground transition-colors disabled:opacity-40 disabled:pointer-events-none"
                      >
                        {t('cosmetics.buy', { price: f.price })}
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>

          {data.frames.some((f) => f.owned) && (
            // The name colour: any frame owned unlocks the whole palette.
            <div className="mt-5">
              <p className="font-mono-label text-[10px] text-muted-foreground mb-2">{t('cosmetics.nameColor')}</p>
              <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t('cosmetics.nameColor')}>
                {[null, ...NAME_COLOR_KEYS].map((key) => {
                  const on = data.name_color === key
                  const label = key ? t(`cosmetics.color.${key}`) : t('cosmetics.noColor')
                  return (
                    <button
                      key={key ?? 'none'}
                      role="radio"
                      aria-checked={on}
                      aria-label={label}
                      title={label}
                      onClick={() => {
                        if (!on) void run(() => cosmeticsApi.wear(data.frame, key))
                      }}
                      disabled={busy}
                      className={`min-h-[44px] sm:min-h-0 max-w-full px-3 py-2 border text-sm font-bold transition-colors disabled:opacity-40 ${
                        on ? 'border-accent bg-accent/10' : 'border-border hover:border-foreground'
                      }`}
                    >
                      {key ? (
                        <span className="block truncate"><StyledName color={key}>{username}</StyledName></span>
                      ) : (
                        <span className="font-mono-label text-[11px] text-muted-foreground">{t('cosmetics.noColor')}</span>
                      )}
                    </button>
                  )
                })}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}
