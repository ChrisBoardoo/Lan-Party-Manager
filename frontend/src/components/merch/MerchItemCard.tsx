import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, ExternalLink as ExternalLinkIcon, Maximize2, RotateCcw, Shirt, Star } from 'lucide-react'
import { useToast } from '../../contexts/ToastContext'
import { merchApi } from '../../lib/api'
import { apiErrorMessage } from '../../lib/apiError'
import { formatPrice } from '../../lib/merch'
import type { MerchItem } from '../../types'
import ExternalLink from '../ui/ExternalLink'

const OWNERS_SHOWN = 8

// One item of the merch showcase (pages/MerchPage.tsx). Two photos or more:
// the first is the front, a tap turns it over to the back. "Order on …" opens
// the crew's shop in a new tab; "I have one" is the member's own declaration
// (backend router_merch.py), the only thing LPM keeps about them here.
export default function MerchItemCard({
  item,
  currency,
  onChange,
  onZoom,
}: {
  item: MerchItem
  currency: string
  onChange: (item: MerchItem) => void
  onZoom: (item: MerchItem, photo: number) => void
}) {
  const { t } = useTranslation()
  const { push } = useToast()
  const [flipped, setFlipped] = useState(false)
  const [busy, setBusy] = useState(false)
  const [front, back] = item.photos
  const shown = item.owners.slice(0, OWNERS_SHOWN)

  const toggleOwned = async () => {
    setBusy(true)
    try {
      onChange(await (item.owned ? merchApi.disown(item.id) : merchApi.own(item.id)))
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <article className={`flex flex-col min-w-0 bg-card border ${item.featured ? 'border-accent' : 'border-border'}`}>
      <div className="relative bg-muted">
        {front && back ? (
          <button
            type="button"
            className="lpm-merch-flip block w-full"
            data-flipped={flipped ? 'true' : 'false'}
            onClick={() => setFlipped((f) => !f)}
            aria-label={flipped ? t('merch.showFront') : t('merch.showBack')}
            title={flipped ? t('merch.showFront') : t('merch.showBack')}
          >
            <div className="lpm-merch-flip__inner">
              <img src={front.url} alt={t('merch.frontOf', { name: item.name })} loading="lazy" className="lpm-merch-flip__face w-full aspect-[4/5] object-cover" />
              <img src={back.url} alt={t('merch.backOf', { name: item.name })} loading="lazy" className="lpm-merch-flip__face lpm-merch-flip__face--back w-full aspect-[4/5] object-cover" />
            </div>
          </button>
        ) : front ? (
          <img src={front.url} alt={item.name} loading="lazy" className="w-full aspect-[4/5] object-cover" />
        ) : (
          <div className="w-full aspect-[4/5] flex items-center justify-center text-muted-foreground">
            <Shirt size={48} strokeWidth={1} aria-hidden="true" />
          </div>
        )}

        {item.featured && (
          <span className="absolute top-2 left-2 flex items-center gap-1 bg-accent text-accent-foreground px-2 py-1 font-mono-label text-[10px] pointer-events-none">
            <Star size={10} fill="currentColor" aria-hidden="true" /> {t('merch.featured')}
          </span>
        )}
        {front && (
          <button
            type="button"
            onClick={() => onZoom(item, flipped && back ? 1 : 0)}
            className="absolute top-2 right-2 p-2 bg-background/80 text-foreground hover:text-accent transition-colors"
            aria-label={t('merch.zoom')}
            title={t('merch.zoom')}
          >
            <Maximize2 size={14} />
          </button>
        )}
        {front && back && (
          <span className="absolute bottom-2 right-2 flex items-center gap-1 bg-background/80 text-foreground px-2 py-1 font-mono-label text-[10px] pointer-events-none">
            <RotateCcw size={10} aria-hidden="true" /> {flipped ? t('merch.back') : t('merch.front')}
          </span>
        )}
      </div>

      <div className="flex flex-col gap-3 p-4 flex-1">
        <div className="min-w-0">
          <h3 className="text-lg font-black tracking-tight text-foreground break-words">{item.name}</h3>
          {item.price_cents !== null && (
            <p className="font-mono-label text-accent text-xs mt-1">
              {t('merch.from', { price: formatPrice(item.price_cents, currency) })}
            </p>
          )}
        </div>
        {item.description && (
          <p className="text-sm text-muted-foreground whitespace-pre-line break-words">{item.description}</p>
        )}

        {item.owners.length > 0 && (
          <div className="flex items-center gap-2 min-w-0">
            <div className="flex -space-x-1 shrink-0">
              {shown.map((o) =>
                o.avatar_url ? (
                  <img key={o.id} src={o.avatar_url} alt="" title={o.username} className="w-6 h-6 object-cover border border-background" />
                ) : (
                  <span key={o.id} title={o.username} className="w-6 h-6 bg-muted border border-background flex items-center justify-center text-[10px] font-bold text-muted-foreground">
                    {o.username[0]?.toUpperCase()}
                  </span>
                ),
              )}
            </div>
            <p className="text-xs text-muted-foreground min-w-0">{t('merch.owners', { count: item.owners.length })}</p>
          </div>
        )}

        <div className="mt-auto flex flex-col gap-2">
          <ExternalLink
            href={item.link_url}
            className="flex items-center justify-center gap-2 bg-accent text-accent-foreground px-4 py-2.5 font-mono-label text-xs hover:opacity-90 transition-opacity min-w-0"
          >
            <span className="truncate">{t('merch.order', { host: item.link_host })}</span>
            <ExternalLinkIcon size={13} className="shrink-0" aria-hidden="true" />
          </ExternalLink>
          <button
            type="button"
            onClick={toggleOwned}
            disabled={busy}
            aria-pressed={item.owned}
            title={item.owned ? t('merch.ownedUndo') : undefined}
            className={`flex items-center justify-center gap-2 border px-4 py-2 font-mono-label text-xs transition-colors disabled:opacity-50 ${
              item.owned ? 'border-accent text-accent' : 'border-border text-muted-foreground hover:text-foreground hover:border-foreground'
            }`}
          >
            {item.owned && <Check size={13} aria-hidden="true" />}
            {t('merch.iHaveOne')}
          </button>
        </div>
      </div>
    </article>
  )
}
