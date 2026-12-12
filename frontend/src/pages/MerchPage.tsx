import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { useAppConfig } from '../contexts/AppConfigContext'
import { useLoad } from '../hooks/useLoad'
import { merchApi } from '../lib/api'
import type { MerchItem } from '../types'
import MerchItemCard from '../components/merch/MerchItemCard'
import LoadError from '../components/ui/LoadError'

// The crew's merch showcase (backend router_merch.py, roadmap piste B):
// reached from the footer and the phone menu, never the navbar. Members order
// on the crew's own shop; LPM shows the items, takes nothing and sells nothing.
// While merch_enabled is off only admins get here (MerchOnly in App.tsx), so
// they can fill the catalogue first.
export default function MerchPage() {
  const { t } = useTranslation()
  const { user } = useAuth()
  const { currency, merchEnabled } = useAppConfig()
  const items = useLoad(() => merchApi.list(), [])
  const [zoom, setZoom] = useState<{ item: MerchItem; photo: number } | null>(null)
  const isAdmin = user?.role === 'admin'

  const replace = (next: MerchItem) =>
    items.setData((list) => (list ?? []).map((i) => (i.id === next.id ? next : i)))

  return (
    <main className="max-w-6xl 2xl:max-w-[1440px] 3xl:max-w-[1600px] mx-auto px-6 py-12">
      <div className="mb-10">
        <div className="font-mono-label text-accent mb-3">{t('merch.tagline')}</div>
        <h1 className="text-5xl lg:text-6xl font-black tracking-tighter text-foreground leading-none">
          {t('merch.heroLine1')}
          <br />
          <span className="text-accent">{t('merch.heroLine2')}</span>
        </h1>
        <p className="text-sm text-muted-foreground mt-4 max-w-2xl">{t('merch.intro')}</p>
      </div>

      {isAdmin && !merchEnabled && (
        <p className="mb-6 border border-accent/50 bg-accent/5 px-4 py-3 text-sm text-foreground">
          {t('merch.offForAdmins')}{' '}
          <Link to="/settings" className="text-accent underline underline-offset-2">
            {t('merch.toSettings')}
          </Link>
        </p>
      )}

      {items.error ? (
        <LoadError message={items.error} onRetry={items.retry} />
      ) : items.loading ? (
        <p className="font-mono-label text-muted-foreground animate-pulse">{t('common.loading')}</p>
      ) : (items.data ?? []).length === 0 ? (
        <p className="text-sm text-muted-foreground">{isAdmin ? t('merch.emptyAdmin') : t('merch.empty')}</p>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4 gap-6">
          {(items.data ?? []).map((item) => (
            <MerchItemCard
              key={item.id}
              item={item}
              currency={currency}
              onChange={replace}
              onZoom={(i, photo) => setZoom({ item: i, photo })}
            />
          ))}
        </div>
      )}

      {zoom && <PhotoViewer item={zoom.item} start={zoom.photo} onClose={() => setZoom(null)} />}
    </main>
  )
}

/** An item's photos, full screen: ←/→ (or the arrows) between them, Escape or
 *  a tap outside the photo to close. */
function PhotoViewer({ item, start, onClose }: { item: MerchItem; start: number; onClose: () => void }) {
  const { t } = useTranslation()
  const [cur, setCur] = useState(start)
  const count = item.photos.length
  const photo = item.photos[Math.min(cur, count - 1)]

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      else if (e.key === 'ArrowLeft') setCur((c) => (c + count - 1) % count)
      else if (e.key === 'ArrowRight') setCur((c) => (c + 1) % count)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [count, onClose])

  if (!photo) return null
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={item.name}
      className="fixed inset-0 z-[60] bg-black/90 flex items-center justify-center p-4"
    >
      {/* The backdrop: a tap beside the photo closes (Escape does too). */}
      <button type="button" tabIndex={-1} aria-hidden="true" className="absolute inset-0 w-full h-full cursor-default" onClick={onClose} />
      <img src={photo.url} alt={item.name} className="relative max-w-full max-h-[85vh] object-contain" />
      <button
        type="button"
        onClick={onClose}
        className="absolute top-4 right-4 p-2 text-white/80 hover:text-white"
        aria-label={t('common.close')}
      >
        <X size={22} />
      </button>
      {count > 1 && (
        <>
          <button
            type="button"
            onClick={() => setCur((c) => (c + count - 1) % count)}
            className="absolute left-2 top-1/2 -translate-y-1/2 p-3 text-white/80 hover:text-white"
            aria-label={t('merch.previousPhoto')}
          >
            <ChevronLeft size={28} />
          </button>
          <button
            type="button"
            onClick={() => setCur((c) => (c + 1) % count)}
            className="absolute right-2 top-1/2 -translate-y-1/2 p-3 text-white/80 hover:text-white"
            aria-label={t('merch.nextPhoto')}
          >
            <ChevronRight size={28} />
          </button>
          <p className="absolute bottom-4 left-1/2 -translate-x-1/2 font-mono-label text-white/80 text-xs">
            {Math.min(cur, count - 1) + 1} / {count}
          </p>
        </>
      )}
    </div>
  )
}
