import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  UtensilsCrossed, Plus, ChefHat, Users, Heart, Camera, Trash2, Pencil,
  ShoppingCart, X, Check,
} from 'lucide-react'
import { EventAttendee, EventMeal, LanEvent, MealSlot } from '../types'
import { mealsApi } from '../lib/api'
import { useAuth } from '../contexts/AuthContext'
import { useAppConfig } from '../contexts/AppConfigContext'
import { useToast } from '../contexts/ToastContext'
import { apiErrorMessage } from '../lib/apiError'
import { formatDate } from '../lib/formatDate'
import Button from './ui/Button'
import CollapsibleCard from './ui/CollapsibleCard'

const SLOTS: MealSlot[] = ['breakfast', 'lunch', 'dinner', 'snack']

interface EventMealsSectionProps {
  event: LanEvent
  attendees: EventAttendee[]
  onGroceriesPushed?: () => void
}

export default function EventMealsSection({
  event,
  attendees,
  onGroceriesPushed,
}: EventMealsSectionProps) {
  const { t } = useTranslation()
  const { user } = useAuth()
  const { groceriesEnabled } = useAppConfig()
  const { push } = useToast()

  const [meals, setMeals] = useState<EventMeal[]>([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [editingId, setEditingId] = useState<number | null>(null)
  const [mealDate, setMealDate] = useState(event.start_date)
  const [slot, setSlot] = useState<MealSlot>('dinner')
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [chefUserId, setChefUserId] = useState<string>('')
  const [saving, setSaving] = useState(false)

  const [uploadingMealId, setUploadingMealId] = useState<number | null>(null)
  const [likingMealId, setLikingMealId] = useState<number | null>(null)
  const [photoPreview, setPhotoPreview] = useState<{ url: string; title: string } | null>(null)
  const [groceryMealId, setGroceryMealId] = useState<number | null>(null)
  const [groceryDraft, setGroceryDraft] = useState('')
  const [pushingGroceries, setPushingGroceries] = useState(false)
  const photoInputRef = useRef<HTMLInputElement>(null)
  const photoTargetMealRef = useRef<number | null>(null)

  const load = async () => {
    try {
      const data = await mealsApi.forEvent(event.id)
      setMeals(data)
    } catch {
      setMeals([])
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    setLoading(true)
    load()
  }, [event.id])

  const groupedByDate = useMemo(() => {
    const map = new Map<string, EventMeal[]>()
    for (const m of meals) {
      const list = map.get(m.meal_date) ?? []
      list.push(m)
      map.set(m.meal_date, list)
    }
    return Array.from(map.entries()).sort(([a], [b]) => a.localeCompare(b))
  }, [meals])

  const openCreate = () => {
    setEditingId(null)
    setMealDate(event.start_date)
    setSlot('dinner')
    setTitle('')
    setDescription('')
    setChefUserId(user ? String(user.id) : '')
    setShowForm(true)
  }

  const openEdit = (meal: EventMeal) => {
    setEditingId(meal.id)
    setMealDate(meal.meal_date)
    setSlot(meal.slot)
    setTitle(meal.title)
    setDescription(meal.description ?? '')
    setChefUserId(meal.chef_user_id != null ? String(meal.chef_user_id) : '')
    setShowForm(true)
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!title.trim() || saving) return
    setSaving(true)
    try {
      const payload = {
        meal_date: mealDate,
        slot,
        title: title.trim(),
        description: description.trim() || null,
        chef_user_id: chefUserId ? Number(chefUserId) : null,
      }
      if (editingId != null) {
        const updated = await mealsApi.update(editingId, payload)
        setMeals((prev) => prev.map((m) => (m.id === updated.id ? updated : m)))
      } else {
        const created = await mealsApi.create(event.id, payload)
        setMeals((prev) => [...prev, created])
      }
      setShowForm(false)
      setEditingId(null)
    } catch (err) {
      push(apiErrorMessage(err, t), 'error')
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (meal: EventMeal) => {
    try {
      await mealsApi.delete(meal.id)
      setMeals((prev) => prev.filter((m) => m.id !== meal.id))
    } catch (err) {
      push(apiErrorMessage(err, t), 'error')
    }
  }

  const handleVolunteerChef = async (meal: EventMeal) => {
    if (!user) return
    try {
      const updated = await mealsApi.update(meal.id, { chef_user_id: user.id })
      setMeals((prev) => prev.map((m) => (m.id === updated.id ? updated : m)))
      push(t('meals.volunteeredToast'), 'success')
    } catch (err) {
      push(apiErrorMessage(err, t), 'error')
    }
  }

  const handleToggleLike = async (meal: EventMeal) => {
    if (likingMealId === meal.id) return
    setLikingMealId(meal.id)
    try {
      const updated = await mealsApi.toggleLike(meal.id)
      setMeals((prev) => prev.map((m) => (m.id === updated.id ? updated : m)))
    } catch (err) {
      push(apiErrorMessage(err, t), 'error')
    } finally {
      setLikingMealId(null)
    }
  }

  const triggerPhotoPicker = (mealId: number) => {
    photoTargetMealRef.current = mealId
    photoInputRef.current?.click()
  }

  const handlePhotoSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    const targetId = photoTargetMealRef.current
    e.target.value = ''
    if (!file || !targetId) return
    setUploadingMealId(targetId)
    try {
      const updated = await mealsApi.uploadPhoto(targetId, file)
      setMeals((prev) => prev.map((m) => (m.id === updated.id ? updated : m)))
      push(t('meals.photoUploadedToast'), 'success')
    } catch (err) {
      push(apiErrorMessage(err, t), 'error')
    } finally {
      setUploadingMealId(null)
    }
  }

  const handleDeletePhoto = async (meal: EventMeal) => {
    try {
      const updated = await mealsApi.deletePhoto(meal.id)
      setMeals((prev) => prev.map((m) => (m.id === updated.id ? updated : m)))
    } catch (err) {
      push(apiErrorMessage(err, t), 'error')
    }
  }

  const handlePushGroceries = async (meal: EventMeal) => {
    const lines = groceryDraft
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
    if (lines.length === 0 || pushingGroceries) return
    const items = lines.slice(0, 20).map((line) => {
      const [namePart, qtyPart] = line.split('|').map((s) => s.trim())
      return { name: namePart, quantity: qtyPart || null }
    })
    setPushingGroceries(true)
    try {
      const res = await mealsApi.pushToGroceries(meal.id, items)
      setGroceryMealId(null)
      setGroceryDraft('')
      push(t('meals.pushedToGroceriesToast', { count: res.created }), 'success')
      onGroceriesPushed?.()
    } catch (err) {
      push(apiErrorMessage(err, t), 'error')
    } finally {
      setPushingGroceries(false)
    }
  }

  const canEditMeal = (meal: EventMeal) =>
    !!user && (user.role === 'admin' || meal.created_by === user.id || meal.chef_user_id === user.id)

  return (
    <CollapsibleCard
      id="event-meals"
      storageKey={`event_${event.id}_meals`}
      defaultOpen
      icon={<UtensilsCrossed size={12} strokeWidth={1.5} />}
      title={t('meals.blockTitle')}
      summary={meals.length > 0 ? String(meals.length) : undefined}
      actions={
        <Button size="sm" variant="outline" onClick={openCreate}>
          <Plus size={12} /> {t('meals.addMeal')}
        </Button>
      }
      className="scroll-mt-28"
    >
      <div className="pt-3">

      <input
        ref={photoInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handlePhotoSelected}
      />

      {/* Add / Edit form */}
      {showForm && (
        <form onSubmit={handleSave} className="border border-border bg-background/70 p-4 mb-5 space-y-3">
          <div className="flex items-center justify-between">
            <span className="font-mono-label text-[10px] text-accent">
              {editingId != null ? t('meals.editTitle') : t('meals.newTitle')}
            </span>
            <button
              type="button"
              onClick={() => { setShowForm(false); setEditingId(null) }}
              className="text-muted-foreground hover:text-foreground p-1"
              aria-label={t('common.cancel')}
            >
              <X size={14} />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-mono-label text-[10px] text-muted-foreground mb-1">
                {t('meals.fieldDate')}
              </label>
              <input
                type="date"
                required
                min={event.start_date}
                max={event.end_date}
                value={mealDate}
                onChange={(e) => setMealDate(e.target.value)}
                className="w-full min-h-[40px] px-3 py-2 bg-input border border-border text-sm text-foreground font-mono focus:outline-none focus:border-accent"
              />
            </div>

            <div>
              <label className="block font-mono-label text-[10px] text-muted-foreground mb-1">
                {t('meals.fieldChef')}
              </label>
              <select
                value={chefUserId}
                onChange={(e) => setChefUserId(e.target.value)}
                className="w-full min-h-[40px] px-3 py-2 bg-input border border-border text-sm text-foreground focus:outline-none focus:border-accent"
              >
                <option value="">{t('meals.noChefOption')}</option>
                {attendees.map((a) => (
                  <option key={a.user_id} value={String(a.user_id)}>
                    {a.username}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block font-mono-label text-[10px] text-muted-foreground mb-1">
              {t('meals.fieldSlot')}
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
              {SLOTS.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setSlot(s)}
                  className={`min-h-[36px] px-2.5 py-1.5 font-mono-label text-[10px] border transition-colors ${
                    slot === s
                      ? 'border-accent bg-accent/15 text-accent'
                      : 'border-border bg-card text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {t(`meals.slot.${s}`)}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block font-mono-label text-[10px] text-muted-foreground mb-1">
              {t('meals.fieldTitle')}
            </label>
            <input
              type="text"
              required
              maxLength={140}
              placeholder={t('meals.titlePlaceholder')}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full min-h-[40px] px-3 py-2 bg-input border border-border text-sm text-foreground focus:outline-none focus:border-accent"
            />
          </div>

          <div>
            <label className="block font-mono-label text-[10px] text-muted-foreground mb-1">
              {t('meals.fieldDesc')}
            </label>
            <textarea
              rows={2}
              maxLength={600}
              placeholder={t('meals.descPlaceholder')}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full px-3 py-2 bg-input border border-border text-sm text-foreground focus:outline-none focus:border-accent resize-y"
            />
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            <Button type="button" size="sm" variant="outline" onClick={() => { setShowForm(false); setEditingId(null) }}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" size="sm" disabled={saving || !title.trim()}>
              <Check size={12} /> {saving ? t('common.saving') : t('common.save')}
            </Button>
          </div>
        </form>
      )}

      {loading ? (
        <div className="h-20 bg-muted animate-pulse" />
      ) : meals.length === 0 ? (
        <p className="font-mono-label text-muted-foreground text-xs">{t('meals.empty')}</p>
      ) : (
        <div className="space-y-5">
          {groupedByDate.map(([day, dayMeals]) => {
            const headcount = dayMeals[0]?.attendees_count ?? 0
            return (
              <div key={day} className="space-y-2.5">
                <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-border">
                  <span className="font-mono-label text-xs text-foreground">{formatDate(day)}</span>
                  <span className="inline-flex items-center gap-1 font-mono-label text-[10px] px-2 py-0.5 border border-border bg-muted/60 text-muted-foreground">
                    <Users size={11} />
                    {t('meals.headcount', { count: headcount })}
                  </span>
                </div>

                {dayMeals.map((meal) => {
                  const isChef = !!user && meal.chef_user_id === user.id
                  const editable = canEditMeal(meal)
                  return (
                    <div key={meal.id} className="border border-border bg-background/50 p-3.5 space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2 mb-1">
                            <span className="font-mono-label text-[10px] px-1.5 py-0.5 bg-accent/15 text-accent border border-accent/30">
                              {t(`meals.slot.${meal.slot}`)}
                            </span>
                            {meal.chef_username ? (
                              <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                                <ChefHat size={12} className="text-amber-400 shrink-0" />
                                <span className="w-5 h-5 bg-muted border border-border overflow-hidden inline-flex items-center justify-center shrink-0">
                                  {meal.chef_avatar_url ? (
                                    <img
                                      src={meal.chef_avatar_url}
                                      alt={meal.chef_username}
                                      className="w-full h-full object-cover"
                                    />
                                  ) : (
                                    <span className="text-[9px] font-black text-muted-foreground">
                                      {meal.chef_username[0]?.toUpperCase()}
                                    </span>
                                  )}
                                </span>
                                <span className="font-mono text-[11px] text-foreground">{meal.chef_username}</span>
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleVolunteerChef(meal)}
                                className="inline-flex items-center gap-1 font-mono-label text-[10px] text-amber-400 hover:text-amber-300 border border-amber-400/30 px-2 py-0.5 transition-colors"
                              >
                                <ChefHat size={11} /> {t('meals.volunteerChef')}
                              </button>
                            )}
                          </div>
                          <h3 className="text-sm font-bold text-foreground break-words">{meal.title}</h3>
                          {meal.description && (
                            <p className="text-xs text-muted-foreground mt-1 leading-relaxed whitespace-pre-wrap">
                              {meal.description}
                            </p>
                          )}
                        </div>

                        {editable && (
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => openEdit(meal)}
                              aria-label={t('common.edit')}
                              className="p-1.5 min-h-[32px] min-w-[32px] flex items-center justify-center border border-border text-muted-foreground hover:text-foreground transition-colors"
                            >
                              <Pencil size={12} />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDelete(meal)}
                              aria-label={t('common.delete')}
                              className="p-1.5 min-h-[32px] min-w-[32px] flex items-center justify-center border border-border text-muted-foreground hover:text-red-400 hover:border-red-400/50 transition-colors"
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        )}
                      </div>

                      {/* Dish photo (Culinary memory) */}
                      {meal.photo_url && (
                        <div className="relative border border-border hover:border-accent hover:shadow-[0_0_12px_rgba(255,61,0,0.22)] overflow-hidden bg-muted transition-[border-color,box-shadow] duration-200">
                          <button
                            type="button"
                            onClick={() => setPhotoPreview({ url: meal.photo_url!, title: meal.title })}
                            className="block w-full aspect-[16/9] overflow-hidden"
                          >
                            <img
                              src={meal.photo_url}
                              alt={meal.title}
                              loading="lazy"
                              decoding="async"
                              className="w-full h-full object-cover"
                            />
                          </button>
                          {editable && (
                            <button
                              type="button"
                              onClick={() => handleDeletePhoto(meal)}
                              aria-label={t('meals.removePhoto')}
                              className="absolute top-2 right-2 p-1.5 bg-background/85 border border-border text-muted-foreground hover:text-red-400 transition-colors"
                            >
                              <Trash2 size={12} />
                            </button>
                          )}
                        </div>
                      )}

                      {/* Action bar: Thanks chef + Photo + Push to Groceries */}
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <button
                          type="button"
                          disabled={isChef || likingMealId === meal.id}
                          onClick={() => handleToggleLike(meal)}
                          title={meal.likers.length > 0 ? meal.likers.join(', ') : undefined}
                          className={`min-h-[34px] px-2.5 py-1 border font-mono-label text-[10px] inline-flex items-center gap-1.5 transition-colors ${
                            meal.liked_by_me
                              ? 'border-accent bg-accent/15 text-accent'
                              : isChef
                                ? 'border-border/60 text-muted-foreground/60 cursor-default'
                                : 'border-border bg-card text-muted-foreground hover:text-foreground hover:border-accent/60'
                          }`}
                        >
                          <Heart size={12} className={meal.liked_by_me ? 'fill-accent text-accent' : ''} />
                          <span>{t('meals.thanksChef')}</span>
                          {meal.likes_count > 0 && (
                            <span className="font-mono font-bold tabular-nums">{meal.likes_count}</span>
                          )}
                        </button>

                        <button
                          type="button"
                          disabled={uploadingMealId === meal.id}
                          onClick={() => triggerPhotoPicker(meal.id)}
                          className="min-h-[34px] px-2.5 py-1 border border-border bg-card text-muted-foreground hover:text-foreground hover:border-border-hover font-mono-label text-[10px] inline-flex items-center gap-1.5 transition-colors"
                        >
                          <Camera size={12} />
                          {uploadingMealId === meal.id
                            ? t('eventDetail.uploading')
                            : meal.photo_url
                              ? t('meals.replacePhoto')
                              : t('meals.addPhoto')}
                        </button>

                        {groceriesEnabled && (
                          <button
                            type="button"
                            onClick={() => {
                              setGroceryMealId(groceryMealId === meal.id ? null : meal.id)
                              setGroceryDraft('')
                            }}
                            className="min-h-[34px] px-2.5 py-1 border border-border bg-card text-muted-foreground hover:text-foreground hover:border-border-hover font-mono-label text-[10px] inline-flex items-center gap-1.5 transition-colors"
                          >
                            <ShoppingCart size={12} />
                            {t('meals.toGroceries')}
                          </button>
                        )}
                      </div>

                      {meal.likers.length > 0 && (
                        <p className="text-[10px] font-mono-label text-muted-foreground">
                          {t('meals.thankedBy', { names: meal.likers.join(', ') })}
                        </p>
                      )}

                      {/* Quick push ingredients to groceries */}
                      {groceryMealId === meal.id && (
                        <div className="border-t border-border pt-2.5 space-y-2">
                          <p className="font-mono-label text-[10px] text-muted-foreground">
                            {t('meals.groceriesHint')}
                          </p>
                          <textarea
                            rows={3}
                            value={groceryDraft}
                            onChange={(e) => setGroceryDraft(e.target.value)}
                            placeholder={t('meals.groceriesPlaceholder')}
                            className="w-full px-3 py-2 bg-input border border-border text-xs text-foreground font-mono focus:outline-none focus:border-accent"
                          />
                          <div className="flex items-center justify-end gap-2">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => { setGroceryMealId(null); setGroceryDraft('') }}
                            >
                              {t('common.cancel')}
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              disabled={pushingGroceries || !groceryDraft.trim()}
                              onClick={() => handlePushGroceries(meal)}
                            >
                              <ShoppingCart size={12} /> {t('meals.pushGroceriesBtn')}
                            </Button>
                          </div>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )
          })}
        </div>
      )}

      {/* Simple full-screen dish photo preview */}
      {photoPreview && (
        <div
          className="fixed inset-0 z-50 bg-black/90 flex flex-col items-center justify-center p-4"
          onClick={() => setPhotoPreview(null)}
        >
          <div className="max-w-4xl w-full flex items-center justify-between mb-3" onClick={(e) => e.stopPropagation()}>
            <span className="font-mono-label text-xs text-white truncate">{photoPreview.title}</span>
            <button
              type="button"
              onClick={() => setPhotoPreview(null)}
              className="p-2 border border-white/20 text-white hover:border-accent"
              aria-label={t('common.close')}
            >
              <X size={16} />
            </button>
          </div>
          <img
            src={photoPreview.url}
            alt={photoPreview.title}
            className="max-h-[82dvh] max-w-full object-contain border border-border"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
      </div>
    </CollapsibleCard>
  )
}
