import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ImagePlus, Pencil, Plus, Shirt, Star, Trash2, X } from 'lucide-react'
import { useAppConfig } from '../../contexts/AppConfigContext'
import { useToast } from '../../contexts/ToastContext'
import { useConfirm } from '../../contexts/ConfirmContext'
import { useLoad } from '../../hooks/useLoad'
import { merchApi } from '../../lib/api'
import { apiErrorMessage } from '../../lib/apiError'
import { formatPrice, parsePrice, priceInput } from '../../lib/merch'
import type { MerchItem, MerchItemInput } from '../../types'
import Button from '../ui/Button'
import LoadError from '../ui/LoadError'

const INPUT =
  'w-full bg-muted border border-border px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:border-accent outline-none'

// The server's caps (router_merch.py).
const MAX_ITEMS = 50
const MAX_PHOTOS = 4

interface Draft {
  name: string
  description: string
  price: string
  link: string
  order: string
  featured: boolean
}

const EMPTY: Draft = { name: '', description: '', price: '', link: '', order: '0', featured: false }

function toDraft(i: MerchItem): Draft {
  return {
    name: i.name,
    description: i.description ?? '',
    price: priceInput(i.price_cents),
    link: i.link_url,
    order: String(i.sort_order),
    featured: i.featured,
  }
}

// Settings › Merch (backend router_merch.py): the showcase's items, each with
// its photos (front, back, two more), an indicative price and the link to the
// crew's shop. The server checks every field (https only, no credentials in the
// link) and its message comes back in a toast. A new item stays open in the
// form so its photos can follow right away.
export default function MerchAdminCard() {
  const { t } = useTranslation()
  const { push } = useToast()
  const { confirm } = useConfirm()
  const { currency, refreshConfig } = useAppConfig()
  const items = useLoad(() => merchApi.list(), [])
  const [draft, setDraft] = useState<Draft>(EMPTY)
  const [editingId, setEditingId] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  const list = items.data ?? []
  const editing = list.find((i) => i.id === editingId) ?? null
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => ({ ...d, [key]: value }))
  const reset = () => {
    setDraft(EMPTY)
    setEditingId(null)
  }
  // Keep the list in step without refetching it.
  const put = (next: MerchItem) =>
    items.setData((l) => {
      const rest = (l ?? []).filter((i) => i.id !== next.id)
      return [...rest, next].sort(
        (a, b) => Number(b.featured) - Number(a.featured) || a.sort_order - b.sort_order || a.id - b.id,
      )
    })

  const save = async () => {
    const price = parsePrice(draft.price)
    if (price === undefined) {
      push(t('merch.admin.priceInvalid'), 'error')
      return
    }
    const input: MerchItemInput = {
      name: draft.name.trim(),
      description: draft.description.trim() || null,
      price_cents: price,
      link_url: draft.link.trim(),
      sort_order: Number(draft.order) || 0,
      featured: draft.featured,
    }
    setBusy(true)
    try {
      if (editingId === null) {
        const created = await merchApi.create(input)
        put(created)
        setEditingId(created.id) // open for its photos
        setDraft(toDraft(created))
        push(t('merch.admin.added'), 'success')
        refreshConfig() // the footer's link waits for a first item
      } else {
        put(await merchApi.update(editingId, input))
        reset()
      }
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
    } finally {
      setBusy(false)
    }
  }

  const remove = async (item: MerchItem) => {
    if (!(await confirm({ message: t('merch.admin.deleteConfirm', { name: item.name }), destructive: true }))) return
    try {
      await merchApi.remove(item.id)
      if (editingId === item.id) reset()
      items.setData((l) => (l ?? []).filter((i) => i.id !== item.id))
      refreshConfig()
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
    }
  }

  const addPhoto = async (file: File | undefined) => {
    if (!file || !editing) return
    setBusy(true)
    try {
      put(await merchApi.addPhoto(editing.id, file))
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
    } finally {
      setBusy(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const removePhoto = async (photoId: number) => {
    if (!editing) return
    try {
      put(await merchApi.removePhoto(editing.id, photoId))
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
    }
  }

  const canSave = draft.name.trim() && draft.link.trim() && !busy
  const full = editingId === null && list.length >= MAX_ITEMS

  return (
    <div className="border border-border bg-card">
      {items.error ? (
        <div className="p-4">
          <LoadError message={items.error} onRetry={items.retry} />
        </div>
      ) : list.length === 0 ? (
        <p className="p-4 text-sm text-muted-foreground border-b border-border">
          {items.loading ? t('common.loading') : t('merch.admin.empty')}
        </p>
      ) : (
        <ul>
          {list.map((i) => (
            <li key={i.id} className="px-4 py-3 border-b border-border flex items-center gap-3">
              {i.photos[0] ? (
                <img src={i.photos[0].url} alt="" className="w-10 h-12 object-cover border border-border shrink-0" />
              ) : (
                <span className="w-10 h-12 bg-muted border border-border flex items-center justify-center text-muted-foreground shrink-0">
                  <Shirt size={16} aria-hidden="true" />
                </span>
              )}
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-foreground break-words">
                  {i.featured && <Star size={12} className="inline text-accent mr-1 -mt-0.5" fill="currentColor" aria-label={t('merch.featured')} />}
                  {i.name}
                </p>
                <p className="font-mono text-xs text-muted-foreground break-words">
                  {i.price_cents !== null && `${t('merch.from', { price: formatPrice(i.price_cents, currency) })} · `}
                  <span className="break-all">{i.link_host}</span>
                  {` · ${t('merch.admin.photoCount', { count: i.photos.length, max: MAX_PHOTOS })}`}
                  {` · ${t('merch.admin.orderShort', { order: i.sort_order })}`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setDraft(toDraft(i))
                  setEditingId(i.id)
                }}
                className="text-muted-foreground hover:text-foreground transition-colors shrink-0 p-1"
                aria-label={t('merch.admin.edit')}
                title={t('merch.admin.edit')}
              >
                <Pencil size={14} />
              </button>
              <button
                type="button"
                onClick={() => remove(i)}
                className="text-muted-foreground hover:text-red-400 transition-colors shrink-0 p-1"
                aria-label={t('merch.admin.delete')}
                title={t('merch.admin.delete')}
              >
                <Trash2 size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}

      <form
        className="p-4 grid grid-cols-1 sm:grid-cols-6 gap-3"
        onSubmit={(e) => {
          e.preventDefault()
          if (canSave && !full) save()
        }}
      >
        <p className="sm:col-span-6 font-mono-label text-foreground">
          {editing ? t('merch.admin.editTitle', { name: editing.name }) : t('merch.admin.addTitle')}
        </p>
        <label htmlFor="merch-name" className="sm:col-span-4 min-w-0">
          <span className="block font-mono-label text-muted-foreground text-[10px] mb-1">{t('merch.admin.name')}</span>
          <input
            id="merch-name"
            aria-label={t('merch.admin.name')}
            className={INPUT}
            value={draft.name}
            maxLength={80}
            onChange={(e) => set('name', e.target.value)}
            placeholder={t('merch.admin.namePlaceholder')}
          />
        </label>
        <label htmlFor="merch-price" className="sm:col-span-2 min-w-0">
          <span className="block font-mono-label text-muted-foreground text-[10px] mb-1">
            {t('merch.admin.price', { currency })}
          </span>
          <input
            id="merch-price"
            aria-label={t('merch.admin.price', { currency })}
            className={`${INPUT} font-mono`}
            inputMode="decimal"
            value={draft.price}
            onChange={(e) => set('price', e.target.value)}
            placeholder="25"
          />
        </label>
        <label htmlFor="merch-link" className="sm:col-span-6 min-w-0">
          <span className="block font-mono-label text-muted-foreground text-[10px] mb-1">{t('merch.admin.link')}</span>
          <input
            id="merch-link"
            aria-label={t('merch.admin.link')}
            className={`${INPUT} font-mono`}
            type="url"
            inputMode="url"
            value={draft.link}
            maxLength={500}
            onChange={(e) => set('link', e.target.value)}
            placeholder="https://shop.spreadshirt.fr/…"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
          />
        </label>
        <label htmlFor="merch-description" className="sm:col-span-6 min-w-0">
          <span className="block font-mono-label text-muted-foreground text-[10px] mb-1">{t('merch.admin.description')}</span>
          <textarea
            id="merch-description"
            aria-label={t('merch.admin.description')}
            className={`${INPUT} min-h-[72px]`}
            value={draft.description}
            maxLength={500}
            onChange={(e) => set('description', e.target.value)}
          />
        </label>
        <label htmlFor="merch-order" className="sm:col-span-2 min-w-0">
          <span className="block font-mono-label text-muted-foreground text-[10px] mb-1">{t('merch.admin.order')}</span>
          <input
            id="merch-order"
            aria-label={t('merch.admin.order')}
            className={`${INPUT} font-mono`}
            type="number"
            min={0}
            max={1000}
            value={draft.order}
            onChange={(e) => set('order', e.target.value)}
          />
        </label>
        <label htmlFor="merch-featured" className="sm:col-span-4 flex items-start gap-2 text-sm text-foreground cursor-pointer sm:mt-5">
          <input
            id="merch-featured"
            aria-label={t('merch.admin.featured')}
            type="checkbox"
            className="mt-1 w-4 h-4 border border-border bg-input accent-accent"
            checked={draft.featured}
            onChange={(e) => set('featured', e.target.checked)}
          />
          <span>
            {t('merch.admin.featured')}
            <span className="block text-xs text-muted-foreground">{t('merch.admin.featuredHint')}</span>
          </span>
        </label>

        {editing && (
          <div className="sm:col-span-6 min-w-0">
            <span className="block font-mono-label text-muted-foreground text-[10px] mb-1">
              {t('merch.admin.photos', { count: editing.photos.length, max: MAX_PHOTOS })}
            </span>
            <div className="flex flex-wrap gap-2">
              {editing.photos.map((p, n) => (
                <div key={p.id} className="relative">
                  <img src={p.url} alt="" className="w-20 h-24 object-cover border border-border" />
                  <span className="absolute bottom-0 left-0 bg-background/80 px-1 font-mono-label text-[9px] text-foreground">
                    {n === 0 ? t('merch.front') : n === 1 ? t('merch.back') : n + 1}
                  </span>
                  <button
                    type="button"
                    onClick={() => removePhoto(p.id)}
                    className="absolute top-0 right-0 p-1 bg-background/80 text-muted-foreground hover:text-red-400"
                    aria-label={t('merch.admin.deletePhoto')}
                    title={t('merch.admin.deletePhoto')}
                  >
                    <X size={12} />
                  </button>
                </div>
              ))}
              {editing.photos.length < MAX_PHOTOS && (
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  disabled={busy}
                  className="w-20 h-24 border border-dashed border-border flex flex-col items-center justify-center gap-1 text-muted-foreground hover:text-accent hover:border-accent transition-colors disabled:opacity-50"
                >
                  <ImagePlus size={18} aria-hidden="true" />
                  <span className="font-mono-label text-[9px]">{t('merch.admin.addPhoto')}</span>
                </button>
              )}
            </div>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              className="hidden"
              aria-label={t('merch.admin.addPhoto')}
              onChange={(e) => addPhoto(e.target.files?.[0])}
            />
            <p className="text-xs text-muted-foreground mt-2">{t('merch.admin.photosHint')}</p>
          </div>
        )}

        <p className="sm:col-span-6 text-xs text-muted-foreground">{t('merch.admin.linkHint')}</p>
        {full && <p className="sm:col-span-6 text-xs text-accent">{t('merch.admin.full', { max: MAX_ITEMS })}</p>}
        <div className="sm:col-span-6 flex flex-wrap gap-2">
          <Button type="submit" size="sm" disabled={!canSave || full}>
            <Plus size={13} /> {editingId === null ? t('merch.admin.add') : t('merch.admin.save')}
          </Button>
          {editingId !== null && (
            <Button type="button" size="sm" variant="ghost" onClick={reset}>
              <X size={13} /> {t('common.close')}
            </Button>
          )}
          {list.length > 0 && (
            <Link to="/merch" className="inline-flex items-center px-4 py-2 font-mono-label text-xs text-muted-foreground hover:text-accent">
              {t('merch.admin.openShowcase')}
            </Link>
          )}
        </div>
      </form>
    </div>
  )
}
