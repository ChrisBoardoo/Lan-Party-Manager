import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Dices, Smile, Sparkles, X } from 'lucide-react'
import { cardsApi } from '../../lib/api'
import { apiErrorMessage } from '../../lib/apiError'
import {
  DEFAULT_DESIGN, EMOJIS, FILTERS, FOILS, FRAMES, INK_SWATCHES, TEXT_LIMITS, ZOOM_MAX, ZOOM_MIN,
  clip, designPayload, insertAt, isHexColor, randomLook, textLength, withDefaults,
} from '../../lib/souvenirDesign'
import { useToast } from '../../contexts/ToastContext'
import { useConfirm } from '../../contexts/ConfirmContext'
import { useBodyScrollLock } from '../../hooks/useBodyScrollLock'
import type { CardItem, SouvenirDeck, SouvenirDesign, SouvenirEditorCard, SouvenirPhoto } from '../../types'
import Button from '../ui/Button'
import SouvenirCard, { type SouvenirZone } from './SouvenirCard'

// The "mini Canva" of one Souvenir card (CrossWax, 2026-10-30): the card in
// big, live, and the tools beside it. On the card itself: drag the photo to
// frame it, scroll to zoom, tap a text to edit it. Beside it: the frame's
// colour, a foil, a photo filter, the texts with their colours and emoji —
// each choice shown as a little card of its own, so the admin picks a look,
// not a word. 🎲 deals another frame, foil and filter. Saved in one PATCH; a
// locked deck's card keeps its list and its number, only its look changes.

type Tab = 'frame' | 'effects' | 'texts' | 'photo'
type TextKey = 'caption' | 'emoji' | 'type_line' | 'flavor' | 'stat'

const ZONE_FIELD: Partial<Record<SouvenirZone, TextKey>> = {
  title: 'caption',
  cost: 'emoji',
  type: 'type_line',
  text: 'flavor',
  stat: 'stat',
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v))

export default function SouvenirStudio({
  card,
  photos,
  onClose,
  onSaved,
}: {
  card: SouvenirEditorCard
  /** A draft's free photos of the LAN (this card's own included): another photo
   *  can be picked. Left out once the deck is locked. */
  photos?: SouvenirPhoto[]
  onClose: () => void
  onSaved: (deck: SouvenirDeck) => void
}) {
  const { t } = useTranslation()
  const { push } = useToast()
  const { confirm } = useConfirm()
  const initial = useRef({
    caption: card.caption ?? '',
    emoji: card.emoji ?? '',
    focus: { x: card.focus_x ?? 0.5, y: card.focus_y ?? 0.5 },
    design: withDefaults(card.design),
  })
  const [caption, setCaption] = useState(initial.current.caption)
  const [emoji, setEmoji] = useState(initial.current.emoji)
  const [focus, setFocus] = useState(initial.current.focus)
  const [design, setDesign] = useState<SouvenirDesign>(initial.current.design)
  const [mediaId, setMediaId] = useState(card.media_id)
  const [tab, setTab] = useState<Tab>('frame')
  const [field, setField] = useState<TextKey | null>(null)
  const [epic, setEpic] = useState(false)
  const [saving, setSaving] = useState(false)
  const inputs = useRef<Partial<Record<TextKey, HTMLInputElement | HTMLTextAreaElement | null>>>({})
  const drag = useRef<{ x: number; y: number; fx: number; fy: number; w: number; h: number; moved: boolean } | null>(null)

  const dirty =
    mediaId !== card.media_id ||
    caption !== initial.current.caption ||
    emoji !== initial.current.emoji ||
    focus.x !== initial.current.focus.x ||
    focus.y !== initial.current.focus.y ||
    JSON.stringify(designPayload(design)) !== JSON.stringify(designPayload(initial.current.design))

  const close = async () => {
    if (dirty && !(await confirm(t('souvenirDeck.studio.discard')))) return
    onClose()
  }

  // The page behind stays still; Escape leaves.
  useBodyScrollLock()
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // A text picked on the card: its field, focused.
  useEffect(() => {
    if (!field) return
    const el = inputs.current[field]
    el?.focus()
    el?.scrollIntoView?.({ block: 'nearest' })
  }, [field, tab])

  const set = <K extends keyof SouvenirDesign>(key: K, value: SouvenirDesign[K]) => setDesign((d) => ({ ...d, [key]: value }))

  const face = { ...card, caption: caption.trim() || null, emoji: emoji.trim() || null, focus_x: focus.x, focus_y: focus.y }
  const preview = (look: SouvenirDesign, rarity: CardItem['rarity'] = epic ? 'epic' : 'common'): CardItem => ({
    id: 0,
    face_id: card.face_id,
    rarity,
    kind: 'pulled',
    slot: 0,
    source_type: 'souvenir',
    obtained_at: null,
    face: { ...face, design: look },
  })
  // The photo picked here, else what the card shows now (a trophy's card back
  // on its winner's avatar shows it once saved: the server knows it).
  const image =
    mediaId === card.media_id
      ? card.image_url ?? card.preview_url
      : photos?.find((p) => p.media_id === mediaId)?.url ?? null

  // ── On the card: drag the photo to frame it, tap a text to edit it ──────────
  const zoneOf = (target: EventTarget | null) =>
    (target instanceof Element ? target.closest<HTMLElement>('[data-zone]')?.dataset.zone : undefined) as SouvenirZone | undefined

  const down = (e: React.PointerEvent<HTMLDivElement>) => {
    if (zoneOf(e.target) !== 'art' || !image) return
    const art = (e.target as Element).closest('[data-zone="art"]')!.getBoundingClientRect()
    drag.current = { x: e.clientX, y: e.clientY, fx: focus.x, fy: focus.y, w: art.width, h: art.height, moved: false }
    e.currentTarget.setPointerCapture?.(e.pointerId)
  }
  const dragMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d) return
    const dx = e.clientX - d.x
    const dy = e.clientY - d.y
    if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true
    // The photo follows the finger: its focus point goes the other way.
    setFocus({ x: clamp01(d.fx - dx / (d.w * design.zoom)), y: clamp01(d.fy - dy / (d.h * design.zoom)) })
  }
  const up = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    drag.current = null
    if (d?.moved) return
    const zone = zoneOf(e.target)
    if (zone === 'art') {
      setTab('photo')
      setField(null)
    } else if (zone && ZONE_FIELD[zone]) {
      setTab('texts')
      setField(ZONE_FIELD[zone]!)
    }
  }
  const wheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (zoneOf(e.target) !== 'art') return
    const z = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, design.zoom - Math.sign(e.deltaY) * 0.1))
    set('zoom', Math.round(z * 100) / 100)
  }

  const save = async () => {
    setSaving(true)
    try {
      const deck = await cardsApi.updateSouvenir(card.face_id, {
        ...(mediaId !== card.media_id ? { media_id: mediaId } : {}),
        caption: caption.trim() || null,
        emoji: emoji.trim() || null,
        focus_x: Math.round(focus.x * 1000) / 1000,
        focus_y: Math.round(focus.y * 1000) / 1000,
        design: designPayload(design),
      })
      push(t('souvenirDeck.studio.saved'))
      onSaved(deck)
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
    } finally {
      setSaving(false)
    }
  }

  const tabs: { key: Tab; label: string }[] = [
    { key: 'frame', label: t('souvenirDeck.studio.tabs.frame') },
    { key: 'effects', label: t('souvenirDeck.studio.tabs.effects') },
    { key: 'texts', label: t('souvenirDeck.studio.tabs.texts') },
    { key: 'photo', label: t('souvenirDeck.studio.tabs.photo') },
  ]

  return (
    <div className="fixed inset-0 z-[60] bg-background flex flex-col" role="dialog" aria-modal="true" aria-label={t('souvenirDeck.studio.title', { n: card.number ?? '' })}>
      <header className="flex items-center justify-between gap-3 px-4 sm:px-6 py-3 border-b border-border">
        <div className="min-w-0">
          <p className="font-mono-label text-[10px] text-accent">{t('souvenirDeck.studio.tag')}</p>
          <p className="font-bold text-foreground truncate">{t('souvenirDeck.studio.title', { n: card.number ?? '' })}</p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setDesign((d) => randomLook(d))}
            title={t('souvenirDeck.studio.surprise')}
            aria-label={t('souvenirDeck.studio.surprise')}
          >
            <Dices size={14} /> <span className="hidden sm:inline">{t('souvenirDeck.studio.surprise')}</span>
          </Button>
          <Button size="sm" onClick={save} disabled={saving || !dirty}>
            {saving ? t('common.saving') : t('common.save')}
          </Button>
          <button onClick={close} className="text-muted-foreground hover:text-foreground p-1.5" aria-label={t('common.close')}>
            <X size={18} />
          </button>
        </div>
      </header>

      <div className="flex-1 min-h-0 flex flex-col lg:flex-row">
        {/* The card, live. */}
        <div className="lpm-studio flex-none lg:flex-1 flex flex-col items-center justify-center gap-3 px-4 py-4 sm:py-6 bg-[radial-gradient(circle_at_50%_40%,#1f1f1f,#0a0a0a_70%)]">
          <div
            className="w-[min(46vw,210px)] sm:w-[260px] lg:w-[min(30vw,400px)] [touch-action:none]"
            data-zone-selected={tab === 'photo' ? 'art' : field ? Object.keys(ZONE_FIELD).find((z) => ZONE_FIELD[z as SouvenirZone] === field) : undefined}
            onPointerDown={down}
            onPointerMove={dragMove}
            onPointerUp={up}
            onWheel={wheel}
          >
            <SouvenirCard card={preview(design)} imageUrl={image} interactive={false} />
          </div>
          <p className="font-mono-label text-[10px] text-muted-foreground text-center max-w-xs">{t('souvenirDeck.studio.hint')}</p>
          <label className="flex items-center gap-2 font-mono-label text-[10px] text-muted-foreground cursor-pointer">
            <input
              type="checkbox"
              checked={epic}
              onChange={(e) => setEpic(e.target.checked)}
              aria-label={t('souvenirDeck.studio.previewEpic')}
              className="accent-[#FF3D00]"
            />
            <Sparkles size={12} /> {t('souvenirDeck.studio.previewEpic')}
          </label>
        </div>

        {/* The tools. */}
        <div className="flex-1 lg:flex-none lg:w-[440px] xl:w-[520px] min-h-0 flex flex-col border-t lg:border-t-0 lg:border-l border-border">
          <div className="grid grid-cols-4 gap-px bg-border border-b border-border" role="tablist">
            {tabs.map((tb) => (
              <button
                key={tb.key}
                role="tab"
                aria-selected={tab === tb.key}
                onClick={() => setTab(tb.key)}
                className={`min-w-0 font-mono uppercase text-[10px] sm:text-[11px] tracking-wide px-1 py-3 transition-colors ${
                  tab === tb.key ? 'bg-accent text-accent-foreground' : 'bg-card text-muted-foreground hover:text-foreground'
                }`}
              >
                {tb.label}
              </button>
            ))}
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6 space-y-8">
            {tab === 'frame' && (
              <Section title={t('souvenirDeck.studio.frame')}>
                <div className="grid grid-cols-4 sm:grid-cols-7 lg:grid-cols-4 xl:grid-cols-4 gap-3">
                  {FRAMES.map((f) => (
                    <Choice key={f} active={design.frame === f} label={t(`souvenirDeck.frames.${f}`)} onPick={() => set('frame', f)}>
                      <SouvenirCard card={preview({ ...design, foil: 'none', frame: f }, 'common')} imageUrl={image} interactive={false} />
                    </Choice>
                  ))}
                </div>
              </Section>
            )}

            {tab === 'effects' && (
              <>
                <Section title={t('souvenirDeck.studio.foil')} hint={t('souvenirDeck.studio.foilHint')}>
                  <div className="grid grid-cols-4 gap-3">
                    {FOILS.map((f) => (
                      <Choice key={f} active={design.foil === f} label={t(`souvenirDeck.foils.${f}`)} onPick={() => set('foil', f)}>
                        <SouvenirCard card={preview({ ...design, foil: f }, 'common')} imageUrl={image} interactive={false} />
                      </Choice>
                    ))}
                  </div>
                </Section>
                <Section title={t('souvenirDeck.studio.filter')}>
                  <div className="grid grid-cols-3 sm:grid-cols-6 lg:grid-cols-3 gap-3">
                    {FILTERS.map((f) => (
                      <Choice key={f} active={design.filter === f} label={t(`souvenirDeck.filters.${f}`)} onPick={() => set('filter', f)}>
                        <div className="lpm-filter-thumb grid place-items-center" data-filter={f}>
                          {image ? (
                            <img
                              src={image}
                              alt=""
                              draggable={false}
                              style={{ objectPosition: `${focus.x * 100}% ${focus.y * 100}%` }}
                            />
                          ) : (
                            <span className="text-3xl">{emoji || '✦'}</span>
                          )}
                        </div>
                      </Choice>
                    ))}
                  </div>
                </Section>
              </>
            )}

            {tab === 'texts' && (
              <>
                <TextField
                  label={t('souvenirDeck.studio.fields.caption')}
                  placeholder={card.trophy?.name ?? t('cards.souvenir.untitled')}
                  value={caption}
                  max={TEXT_LIMITS.caption}
                  onChange={setCaption}
                  inputRef={(el) => { inputs.current.caption = el }}
                  color={design.title_color}
                  onColor={(c) => set('title_color', c)}
                />
                <TextField
                  label={t('souvenirDeck.studio.fields.emoji')}
                  hint={t('souvenirDeck.studio.fields.emojiHint')}
                  value={emoji}
                  max={TEXT_LIMITS.emoji}
                  onChange={setEmoji}
                  inputRef={(el) => { inputs.current.emoji = el }}
                />
                <TextField
                  label={t('souvenirDeck.studio.fields.type_line')}
                  placeholder={t('cards.souvenir.typeLine', { event: card.event_title })}
                  value={design.type_line ?? ''}
                  max={TEXT_LIMITS.type_line}
                  onChange={(v) => set('type_line', v)}
                  inputRef={(el) => { inputs.current.type_line = el }}
                  color={design.type_color}
                  onColor={(c) => set('type_color', c)}
                />
                <TextField
                  label={t('souvenirDeck.studio.fields.flavor')}
                  placeholder={t('souvenirDeck.studio.fields.flavorPlaceholder')}
                  value={design.flavor ?? ''}
                  max={TEXT_LIMITS.flavor}
                  multiline
                  onChange={(v) => set('flavor', v)}
                  inputRef={(el) => { inputs.current.flavor = el }}
                  color={design.flavor_color}
                  onColor={(c) => set('flavor_color', c)}
                />
                <TextField
                  label={t('souvenirDeck.studio.fields.stat')}
                  placeholder="4/2"
                  value={design.stat ?? ''}
                  max={TEXT_LIMITS.stat}
                  onChange={(v) => set('stat', v)}
                  inputRef={(el) => { inputs.current.stat = el }}
                  color={design.stat_color}
                  onColor={(c) => set('stat_color', c)}
                />
              </>
            )}

            {tab === 'photo' && (
              <Section title={t('souvenirDeck.studio.photo')} hint={t(image ? 'souvenirDeck.studio.photoHint' : 'souvenirDeck.studio.noPhoto')}>
                <label className="flex items-center gap-3">
                  <span className="font-mono-label text-[10px] text-muted-foreground w-14">{t('souvenirDeck.studio.zoom')}</span>
                  <input
                    type="range"
                    min={ZOOM_MIN}
                    max={ZOOM_MAX}
                    step={0.05}
                    value={design.zoom}
                    onChange={(e) => set('zoom', Number(e.target.value))}
                    aria-label={t('souvenirDeck.studio.zoom')}
                    className="flex-1 accent-[#FF3D00]"
                    disabled={!image}
                  />
                  <span className="font-mono-label text-[10px] text-foreground w-10 text-right tabular-nums">×{design.zoom.toFixed(2)}</span>
                </label>
                <div className="flex flex-wrap gap-2 mt-4">
                  <Button size="sm" variant="outline" disabled={!image} onClick={() => { setFocus({ x: 0.5, y: 0.5 }); set('zoom', 1) }}>
                    {t('souvenirDeck.studio.recenter')}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setDesign((d) => ({ ...DEFAULT_DESIGN, type_line: d.type_line, flavor: d.flavor, stat: d.stat }))}
                  >
                    {t('souvenirDeck.studio.resetLook')}
                  </Button>
                </div>
              </Section>
            )}

            {tab === 'photo' && photos && (photos.length > 0 || card.event_trophy_id != null) && (
              <Section title={t('souvenirDeck.studio.choosePhoto')}>
                <div className="grid grid-cols-4 sm:grid-cols-6 lg:grid-cols-4 gap-2">
                  {card.event_trophy_id != null && (
                    <button
                      type="button"
                      onClick={() => setMediaId(null)}
                      aria-pressed={mediaId == null}
                      className={`aspect-square border grid place-items-center text-center p-1 font-mono-label text-[9px] ${
                        mediaId == null ? 'border-accent text-accent bg-accent/10' : 'border-border text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      {t('souvenirDeck.studio.winnerAvatar')}
                    </button>
                  )}
                  {photos.map((p) => (
                    <button
                      key={p.media_id}
                      type="button"
                      onClick={() => setMediaId(p.media_id)}
                      aria-pressed={mediaId === p.media_id}
                      aria-label={p.caption ?? t('souvenirDeck.addPhoto')}
                      className={`aspect-square overflow-hidden border-2 ${mediaId === p.media_id ? 'border-accent' : 'border-transparent hover:border-border'}`}
                    >
                      <img src={p.thumbnail_url ?? p.url} alt="" loading="lazy" decoding="async" className="w-full h-full object-cover" />
                    </button>
                  ))}
                </div>
              </Section>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section>
      <p className="font-mono-label text-accent mb-1">{title}</p>
      {hint && <p className="text-xs text-muted-foreground mb-3">{hint}</p>}
      <div className={hint ? '' : 'mt-3'}>{children}</div>
    </section>
  )
}

/** One look to pick, shown as itself. */
function Choice({ active, label, onPick, children }: { active: boolean; label: string; onPick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onPick}
      aria-pressed={active}
      className={`group flex flex-col items-center gap-1.5 p-1.5 border transition-colors ${
        active ? 'border-accent bg-accent/10' : 'border-transparent hover:border-border'
      }`}
    >
      <div className="w-full pointer-events-none">{children}</div>
      <span className={`font-mono-label text-[9px] ${active ? 'text-accent' : 'text-muted-foreground group-hover:text-foreground'}`}>{label}</span>
    </button>
  )
}

/** A text of the card: its field, its emoji palette, its colour. */
function TextField({
  label,
  hint,
  placeholder,
  value,
  max,
  multiline = false,
  onChange,
  inputRef,
  color,
  onColor,
}: {
  label: string
  hint?: string
  placeholder?: string
  value: string
  max: number
  multiline?: boolean
  onChange: (value: string) => void
  inputRef: (el: HTMLInputElement | HTMLTextAreaElement | null) => void
  color?: string | null
  onColor?: (color: string | null) => void
}) {
  const { t } = useTranslation()
  const [palette, setPalette] = useState(false)
  const own = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null)
  const id = `sv-${label.replace(/\W+/g, '-').toLowerCase()}`

  const insert = (symbol: string) => {
    const el = own.current
    const next = insertAt(value, symbol, el?.selectionStart, el?.selectionEnd, max)
    if (!next) return
    onChange(next.text)
    requestAnimationFrame(() => {
      el?.focus()
      el?.setSelectionRange(next.caret, next.caret)
    })
  }

  const field = {
    id,
    value,
    placeholder,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => onChange(clip(e.target.value, max)),
    className:
      'w-full bg-background border border-border px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:border-accent',
  }
  const bind = (el: HTMLInputElement | HTMLTextAreaElement | null) => {
    own.current = el
    inputRef(el)
  }

  return (
    <div>
      <div className="flex items-baseline justify-between gap-3 mb-1.5">
        <label htmlFor={id} className="font-mono-label text-[10px] text-foreground">{label}</label>
        <span className="font-mono-label text-[9px] text-muted-foreground tabular-nums">{textLength(value)}/{max}</span>
      </div>
      {hint && <p className="text-xs text-muted-foreground mb-1.5">{hint}</p>}
      <div className="flex gap-2 items-start">
        {multiline ? <textarea ref={bind} rows={3} {...field} className={`${field.className} resize-none`} /> : <input ref={bind} {...field} />}
        <button
          type="button"
          onClick={() => setPalette((p) => !p)}
          aria-expanded={palette}
          aria-label={t('souvenirDeck.studio.addEmoji')}
          title={t('souvenirDeck.studio.addEmoji')}
          className={`shrink-0 p-2 border transition-colors ${palette ? 'border-accent text-accent' : 'border-border text-muted-foreground hover:text-foreground'}`}
        >
          <Smile size={16} />
        </button>
      </div>
      {palette && (
        <div className="mt-2 grid grid-cols-8 sm:grid-cols-11 lg:grid-cols-8 gap-1 border border-border bg-card p-2">
          {EMOJIS.map((e) => (
            <button key={e} type="button" onClick={() => insert(e)} className="text-lg leading-none p-1 hover:bg-muted" aria-label={e}>
              {e}
            </button>
          ))}
        </div>
      )}
      {onColor && <InkPicker value={color ?? null} onChange={onColor} />}
    </div>
  )
}

/** A text's colour: the frame's own ink, a swatch, or any colour. */
function InkPicker({ value, onChange }: { value: string | null; onChange: (color: string | null) => void }) {
  const { t } = useTranslation()
  const swatch = 'w-6 h-6 rounded-full border transition-transform hover:scale-110'
  return (
    <div className="flex flex-wrap items-center gap-1.5 mt-2" role="group" aria-label={t('souvenirDeck.studio.color')}>
      <button
        type="button"
        onClick={() => onChange(null)}
        aria-pressed={value == null}
        className={`font-mono-label text-[9px] px-2 h-6 border ${value == null ? 'border-accent text-accent' : 'border-border text-muted-foreground hover:text-foreground'}`}
      >
        {t('souvenirDeck.studio.colorAuto')}
      </button>
      {INK_SWATCHES.map((c) => (
        <button
          key={c}
          type="button"
          onClick={() => onChange(c)}
          aria-pressed={value === c}
          aria-label={c}
          title={c}
          className={`${swatch} ${value === c ? 'border-accent ring-2 ring-accent/60' : 'border-border'}`}
          style={{ background: c }}
        />
      ))}
      <label className={`${swatch} relative overflow-hidden cursor-pointer border-border`} title={t('souvenirDeck.studio.colorCustom')}>
        <span className="absolute inset-0 bg-[conic-gradient(#ff3d00,#ffd700,#27ae60,#2e86de,#8e44ad,#ff3d00)]" aria-hidden="true" />
        <input
          type="color"
          value={isHexColor(value) ? value : '#ffffff'}
          onChange={(e) => onChange(e.target.value)}
          className="absolute inset-0 opacity-0 cursor-pointer"
          aria-label={t('souvenirDeck.studio.colorCustom')}
        />
      </label>
      {value && !INK_SWATCHES.includes(value) && (
        <span className="font-mono-label text-[9px] text-muted-foreground">{value}</span>
      )}
    </div>
  )
}
