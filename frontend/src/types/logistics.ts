import type { User, UserLiveStatus } from './core'

export interface Expense {
  id: number
  description: string
  amount: number
  category: string
  date: string
  created_by: number
  paid_by?: number | null
  event_id: number | null
  created_at: string
  creator: User
  payer?: User | null
}
export interface ProRataShare {
  user_id: number
  username: string
  avatar_url: string | null
  nights: number
  arrival_date?: string
  departure_date?: string
  percentage: number
  amount: number
  // Deleted account: can only be taken out of the split, not given new dates.
  deleted?: boolean
}

export interface SettlementLine {
  from_user_id: number
  from_username: string
  to_user_id: number
  to_username: string
  to_phone?: string | null  // only present for the debtor (viewer) of this line
  amount: number
  // true = a payment the debtor recorded (amount = what was sent); false =
  // still owed. A paid line no longer counts as debt.
  paid: boolean
  payment_id?: number | null
  // The debtor can't log in any more: the treasurer records their payment.
  from_inactive?: boolean
  // Still-owed line that differs from the frozen plan because of a transfer
  // outside it (Trésorerie 2.0): a debtor sent elsewhere, money to pass on, or
  // an overpayment to give back.
  label?: 'redirected' | 'pass_on' | 'give_back' | null
  // Recorded transfer (paid line): when, the note, who entered it.
  transfer_id?: number | null
  transferred_on?: string | null
  note?: string | null
  recorded_by_user_id?: number | null
  recorded_by_username?: string | null
  on_behalf?: boolean
}

export interface TransferInput {
  from_user_id: number
  to_user_id: number
  amount: number
  transferred_on: string
  note?: string
}

export interface ProRataResult {
  total_expenses: number
  event_id: number | null
  event_title: string | null
  event_start: string | null
  event_end: string | null
  total_nights: number
  total_person_nights: number
  shares: ProRataShare[]
  settlements: SettlementLine[]
  // Frozen plan: lines only move for the people a transfer concerns.
  plan?: { frozen: boolean; frozen_on: string | null }
}
// ── Gear / BYO ("who's bringing what") ─────────────────────────────────────────

export interface GearItem {
  id: number
  event_id: number
  name: string
  category: string | null
  quantity: number
  note: string | null
  is_request: boolean
  pledged_by: number | null
  pledged_username: string | null
  pledged_avatar_url: string | null
  created_by: number
  created_at: string
}

export interface GearEvent {
  event_id: number
  items: GearItem[]
  pledged_count: number
  open_request_count: number
}

export interface GearSuggestion {
  name: string
  category: string | null
  quantity: number
  times_brought: number
  last_event_title: string | null
}

// ── Event checklist (private packing list) ─────────────────────────────────────
// Fixed vocabulary — these names are BOTH the ChecklistItems keys and the i18n
// keys (`checklist.field.<key>`), mirrored from CHECKLIST_FIXED_FIELDS in
// backend/schemas.py. Keep the two in step; the label lives in the translation
// bundle, never in the database.
export const CHECKLIST_FIXED_FIELDS = [
  'computer', 'screen', 'screen_psu', 'keyboard_mouse', 'cables',
  'mousepad', 'headset', 'vanity', 'backpack',
] as const
export type ChecklistFieldKey = typeof CHECKLIST_FIXED_FIELDS[number]

export const MAX_CHECKLIST_CUSTOM_FIELDS = 10

export type ChecklistItems = Record<ChecklistFieldKey, boolean>

export interface ChecklistCustomField {
  id: number
  label: string
  checked: boolean
}

export interface Checklist {
  event_id: number
  items: ChecklistItems
  custom_fields: ChecklistCustomField[]
  started: boolean
  progress_checked: number
  progress_total: number
}

export interface ChecklistSuggestion {
  source_event_id: number
  source_event_title: string
  items: ChecklistItems
  custom_fields: ChecklistCustomField[]
}
// ── Groceries ("courses") ────────────────────────────────────────────────────

export interface GroceryItem {
  id: number
  event_id: number
  category: string | null
  name: string
  quantity: string | null
  assigned_to: number | null
  assigned_username: string | null
  assigned_avatar_url: string | null
  is_bought: boolean
  created_by: number
  created_at: string
}

export interface GroceryEvent {
  event_id: number
  items: GroceryItem[]
  bought_count: number
  total_count: number
}

export interface GroceryImportResult {
  imported: number
  unmatched_usernames: string[]
}
export const EXPENSE_CATEGORIES = [
  'general',
  'food',
  'drinks',
  'equipment',
  'accommodation',
  'transport',
  'games',
  'prizes',
]
// ── Event Meals, Chefs & Culinary Memory (1.7.0) ──────────────────────────────

export type MealSlot = 'breakfast' | 'lunch' | 'dinner' | 'snack'

export interface EventMeal {
  id: number
  event_id: number
  meal_date: string
  slot: MealSlot
  title: string
  description: string | null
  chef_user_id: number | null
  chef_username: string | null
  chef_avatar_url: string | null
  photo_url: string | null
  created_by: number
  created_at: string | null
  attendees_count: number
  likes_count: number
  liked_by_me: boolean
  likers: string[]
}

// ── Interactive 3D Floorplan & Seat Booking (1.7.0 Lot 3) ─────────────────────

export type FloorplanMarkerKind =
  | 'door'
  | 'window'
  | 'double_window'
  | 'switch'
  | 'rack'
  | 'projector'
  | 'tv'
  | 'power'
  | 'fridge'
  | 'pillar'
  | 'wall'
  | 'chair'
  | 'coffee_table'
  | 'stage'

export interface FloorplanTable {
  id: string
  label: string
  x: number
  z: number
  length_m: number
  depth_m: number
  rotation_deg: number
  seats_front: number
  seats_back: number
  seats_left?: number
  seats_right?: number
}

export interface FloorplanMarker {
  id: string
  kind: FloorplanMarkerKind
  label: string
  x: number
  z: number
  width_m: number
  depth_m: number
  height_m?: number | null
  elevation_m?: number | null
  size_inches?: number | null
  rotation_deg: number
}

export type MonitorOrientation = 'horizontal' | 'vertical'

export interface SeatMonitorSpec {
  size_in: number
  orientation: MonitorOrientation
}

export interface SeatMonitorConfig {
  monitors: SeatMonitorSpec[]
}

export interface FloorplanSeatBooking {
  seat_key: string
  seat_number: number
  user_id: number
  username: string
  avatar_url: string | null
  booked_at: string | null
  monitor_config?: SeatMonitorConfig | null
  checked_in_at?: string | null
  live_status?: UserLiveStatus | null
  live_status_note?: string | null
}

export interface FloorplanPrevEvent {
  event_id: number
  title: string
  start_date: string | null
}

export interface FloorplanTemplateSummary {
  id: number
  name: string
  room_width_m: number
  room_depth_m: number
  total_seats: number
  created_at: string | null
}

export interface EventFloorplanData {
  event_id: number
  configured: boolean
  room_width_m: number
  room_depth_m: number
  room_height_m: number
  seat_width_m: number
  tables: FloorplanTable[]
  markers: FloorplanMarker[]
  total_seats: number
  checked_in_count?: number
  seats: FloorplanSeatBooking[]
  previous_events: FloorplanPrevEvent[]
  templates?: FloorplanTemplateSummary[]
  updated_at: string | null
}

export interface EventCarpoolPassenger {
  user_id: number
  username: string
  avatar_url: string | null
  needs_trunk: boolean
}

export interface EventCarpool {
  id: number
  event_id: number
  driver_id: number
  driver_username: string
  driver_avatar: string | null
  origin: string
  departure_time: string
  passenger_seats: number
  trunk_slots: number
  seats_taken: number
  trunk_taken: number
  note: string | null
  is_driver: boolean
  joined: boolean
  passengers: EventCarpoolPassenger[]
}
