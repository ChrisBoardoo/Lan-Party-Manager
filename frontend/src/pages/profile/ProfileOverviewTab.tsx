import type { ChangeEvent, RefObject } from 'react'
import type { UseFormRegister, UseFormSetValue } from 'react-hook-form'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { CalendarDays, Camera, Check, ChevronRight, Phone, RotateCw, Sparkles } from 'lucide-react'
import { CLOTHING_SIZES, type LanEvent, type User } from '../../types'
import { formatDate } from '../../lib/formatDate'
import Button from '../../components/ui/Button'
import Input from '../../components/ui/Input'
import CollapsibleCard from '../../components/ui/CollapsibleCard'
import XpCard from '../../components/xp/XpCard'
import { CollectionLink } from '../../components/cards/CardsEntry'
import AvatarFrameShop from '../../components/cosmetics/AvatarFrameShop'

export interface ProfileFormValues {
  clothing_size: string
  phone: string
  is_meal_prep_volunteer: boolean
}

interface ProfileOverviewTabProps {
  user: User
  upcomingEvents: LanEvent[]
  merchSizeEnabled: boolean
  avatarFramesEnabled: boolean
  fileRef: RefObject<HTMLInputElement>
  avatarPreview: string | null
  avatarLoading: boolean
  avatarError: string
  onAvatarChange: (e: ChangeEvent<HTMLInputElement>) => void
  onAvatarRotate: () => void
  register: UseFormRegister<ProfileFormValues>
  setValue: UseFormSetValue<ProfileFormValues>
  clothingSize: string
  isMealPrep: boolean
  saving: boolean
  saved: boolean
  onSaveClick: () => void
}

/** Tab 1 — Overview: upcoming LANs, XP/collection, avatar & cosmetic frames, merch size, contributions & phone. */
export default function ProfileOverviewTab({
  user,
  upcomingEvents,
  merchSizeEnabled,
  avatarFramesEnabled,
  fileRef,
  avatarPreview,
  avatarLoading,
  avatarError,
  onAvatarChange,
  onAvatarRotate,
  register,
  setValue,
  clothingSize,
  isMealPrep,
  saving,
  saved,
  onSaveClick,
}: ProfileOverviewTabProps) {
  const { t } = useTranslation()

  return (
    <div className="space-y-6">
      <div className="lg:columns-2 gap-6 [&>*]:mb-6 [&>*]:break-inside-avoid [&>*:last-child]:mb-0">
        {/* XP & Collection */}
        <XpCard userId={user.id} isSelf />
        <CollectionLink userId={user.id} isSelf />

        {/* Upcoming events */}
        {upcomingEvents.length > 0 && (
          <div className="border border-border bg-card p-6 space-y-3">
            <p className="font-mono-label text-muted-foreground flex items-center gap-1.5">
              <CalendarDays size={12} strokeWidth={1.5} /> {t('profile.upcomingEvents')}
            </p>
            <div className="space-y-2">
              {upcomingEvents.map((e) => (
                <Link
                  key={e.id}
                  to={`/events/${e.id}`}
                  className="group flex items-center justify-between gap-3 border-t border-border pt-2 first:border-t-0 first:pt-0"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-foreground truncate transition-colors group-hover:text-accent">{e.title}</p>
                    {e.my_arrival_date && e.my_departure_date && (
                      <p className="font-mono-label text-accent text-[10px] mt-0.5">
                        {formatDate(e.my_arrival_date)} → {formatDate(e.my_departure_date)}
                      </p>
                    )}
                  </div>
                  <ChevronRight size={14} strokeWidth={1.5} className="flex-shrink-0 text-muted-foreground transition group-hover:translate-x-0.5 group-hover:text-accent" />
                </Link>
              ))}
            </div>
          </div>
        )}

        {/* Avatar */}
        <div className="border border-border bg-card p-6">
          <p className="font-mono-label text-muted-foreground mb-4">{t('profile.avatar')}</p>
          <div className="w-full max-w-xs aspect-square bg-muted border border-border mb-4 overflow-hidden relative">
            {(avatarPreview ?? user.avatar_url) ? (
              <img
                src={avatarPreview ?? user.avatar_url ?? ''}
                alt={user.username}
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center">
                <span className="text-6xl font-black text-muted-foreground">
                  {user.username?.[0]?.toUpperCase()}
                </span>
              </div>
            )}
            {avatarLoading && (
              <div className="absolute inset-0 bg-background/80 flex items-center justify-center">
                <span className="font-mono-label text-muted-foreground animate-pulse">
                  {t('profile.uploading')}
                </span>
              </div>
            )}
          </div>

          <input
            ref={fileRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif"
            className="hidden"
            onChange={onAvatarChange}
          />
          <div className="flex gap-2 max-w-xs">
            <Button
              variant="outline"
              size="sm"
              className="flex-1 min-w-0"
              onClick={() => fileRef.current?.click()}
              disabled={avatarLoading}
            >
              <Camera size={14} strokeWidth={1.5} className="flex-shrink-0" />
              <span className="truncate">
                {avatarLoading ? t('profile.uploading') : t('profile.changePhoto')}
              </span>
            </Button>
            {user.avatar_url && (
              <Button
                variant="outline"
                size="sm"
                onClick={onAvatarRotate}
                disabled={avatarLoading}
                title={t('profile.rotatePhoto')}
              >
                <RotateCw size={14} strokeWidth={1.5} />
              </Button>
            )}
          </div>
          {avatarError && (
            <p className="font-mono-label text-red-400 text-[10px] mt-2">{avatarError}</p>
          )}
        </div>

        {/* Avatar frames bought with spendable XP */}
        {avatarFramesEnabled && (
          <CollapsibleCard
            storageKey="profile_frames"
            title={t('cosmetics.shopTitle', { defaultValue: 'Avatar frames' })}
            icon={<Sparkles size={12} strokeWidth={1.5} />}
            defaultOpen={false}
          >
            <AvatarFrameShop username={user.username} avatarUrl={user.avatar_url ?? null} />
          </CollapsibleCard>
        )}

        {/* T-Shirt size */}
        {merchSizeEnabled && (
          <div className="border border-border bg-card p-6">
            <div className="border-b border-border pb-3 mb-4">
              <p className="font-mono-label text-accent">{t('profile.merchSizeStep')}</p>
              <p className="text-xs text-muted-foreground mt-1">{t('profile.merchSizeDesc')}</p>
            </div>
            <div className="grid grid-cols-7 gap-1 max-w-xl">
              {CLOTHING_SIZES.map((size) => (
                <button
                  key={size}
                  type="button"
                  onClick={() => setValue('clothing_size', size, { shouldDirty: true })}
                  className={`py-3 text-sm font-bold font-mono transition-all duration-150 border ${
                    clothingSize === size
                      ? 'bg-accent text-accent-foreground border-accent'
                      : 'bg-transparent text-muted-foreground border-border hover:border-foreground hover:text-foreground'
                  }`}
                >
                  {size}
                </button>
              ))}
            </div>
            <input type="hidden" {...register('clothing_size', { required: true })} />
            {!clothingSize && (
              <p className="font-mono-label text-accent mt-2 text-[10px]">{t('profile.selectASize')}</p>
            )}
          </div>
        )}

        {/* Contributions / roles */}
        <div className="border border-border bg-card p-6">
          <div className="border-b border-border pb-3 mb-4">
            <p className="font-mono-label text-accent">{t('profile.contributionsStep')}</p>
            <p className="text-xs text-muted-foreground mt-1">{t('profile.contributionsDesc')}</p>
          </div>
          <div className="space-y-3">
            {[
              {
                key: 'is_meal_prep_volunteer' as const,
                active: isMealPrep,
                label: t('profile.mealPrepLabel'),
                desc: t('profile.mealPrepDesc'),
              },
            ].map(({ key, active, label, desc }) => (
              <button
                key={key}
                type="button"
                onClick={() => setValue(key, !active, { shouldDirty: true })}
                className={`w-full flex items-center justify-between p-4 border text-left transition-all duration-150 ${
                  active
                    ? 'border-accent bg-accent/5'
                    : 'border-border hover:border-border-hover'
                }`}
              >
                <div>
                  <p className={`font-mono-label ${active ? 'text-accent' : 'text-foreground'}`}>
                    {label}
                  </p>
                  <p className="text-xs text-muted-foreground mt-0.5">{desc}</p>
                </div>
                <div
                  className={`w-5 h-5 border flex items-center justify-center flex-shrink-0 transition-colors ${
                    active ? 'border-accent bg-accent' : 'border-border'
                  }`}
                >
                  {active && <Check size={12} strokeWidth={3} className="text-accent-foreground" />}
                </div>
                <input type="hidden" {...register(key)} />
              </button>
            ))}
          </div>
        </div>

        {/* Phone */}
        <div className="border border-border bg-card p-6">
          <div className="border-b border-border pb-3 mb-4">
            <p className="font-mono-label text-accent flex items-center gap-1.5">
              <Phone size={12} strokeWidth={1.5} /> {t('profile.phoneLabel')}
            </p>
            <p className="text-xs text-muted-foreground mt-1">{t('profile.phoneHint')}</p>
          </div>
          <Input
            type="tel"
            autoComplete="tel"
            placeholder="+33 6 12 34 56 78"
            className="max-w-sm"
            {...register('phone')}
          />
        </div>
      </div>

      {/* Save action */}
      <div className="flex items-center gap-4">
        <Button type="button" onClick={onSaveClick} disabled={saving} size="lg">
          {saving ? t('profile.saving') : saved ? (
            <><Check size={14} /> {t('profile.saved')}</>
          ) : (
            t('profile.saveProfile')
          )}
        </Button>
        {saved && (
          <span className="font-mono-label text-green-400">
            {t('profile.profileUpdated')}
          </span>
        )}
      </div>
    </div>
  )
}
