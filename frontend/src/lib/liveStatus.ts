import type { UserLiveStatus } from '../types'

export const LIVE_STATUS_OPTIONS: {
  id: UserLiveStatus
  emoji: string
  dotColor: string
  pillClass: string
  labelKey: string
}[] = [
  {
    id: 'available',
    emoji: '🟢',
    dotColor: '#34D399',
    pillClass: 'border-emerald-500/60 bg-emerald-500/10 text-emerald-300',
    labelKey: 'presence.status.available',
  },
  {
    id: 'gaming',
    emoji: '🎮',
    dotColor: '#38BDF8',
    pillClass: 'border-sky-500/60 bg-sky-500/10 text-sky-300',
    labelKey: 'presence.status.gaming',
  },
  {
    id: 'eating',
    emoji: '🍕',
    dotColor: '#FBBF24',
    pillClass: 'border-amber-500/60 bg-amber-500/10 text-amber-300',
    labelKey: 'presence.status.eating',
  },
  {
    id: 'napping',
    emoji: '💤',
    dotColor: '#71717A',
    pillClass: 'border-zinc-500/60 bg-zinc-500/15 text-zinc-300',
    labelKey: 'presence.status.napping',
  },
]

export const LIVE_STATUS_BY_ID = Object.fromEntries(
  LIVE_STATUS_OPTIONS.map((opt) => [opt.id, opt]),
) as Record<UserLiveStatus, (typeof LIVE_STATUS_OPTIONS)[number]>
