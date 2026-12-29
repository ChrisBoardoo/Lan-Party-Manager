import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Box, Map as MapIcon, Plus, RotateCw, Trash2, Save, Copy, SlidersHorizontal,
  AlertTriangle, CheckCircle2, UserCheck, X, Sparkles, Magnet, Maximize2, Minimize2,
  ChevronDown, PanelRightClose, PanelRightOpen, Monitor, BookmarkPlus, Download, Upload, FolderOpen,
} from 'lucide-react'
import type * as THREE from 'three'
import {
  EventAttendee,
  EventFloorplanData,
  FloorplanMarker,
  FloorplanMarkerKind,
  FloorplanSeatBooking,
  FloorplanTable,
  LanEvent,
  MonitorOrientation,
  SeatMonitorConfig,
} from '../../types'
import { floorplanApi } from '../../lib/api'
import {
  ComputedSeat,
  FloorplanPreset,
  ROOM_SCALE_PRESETS,
  RoomScalePreset,
  computeErgonomics,
  computeSeats,
  defaultMarkerMetrics,
  generatePresetLayout,
  isWallMountedKind,
  monitorSetupWidthM,
  resolveMarkerElevation,
  round1,
  round2,
  snapWallMarker,
  tvDimensionsFromInches,
} from '../../lib/floorplanGeometry'
import { useAuth } from '../../contexts/AuthContext'
import { useToast } from '../../contexts/ToastContext'
import { useConfirm } from '../../contexts/ConfirmContext'
import { apiErrorMessage } from '../../lib/apiError'
import {
  exportBlueprintSvg,
  exportFloorplanJson,
  exportThreeGlb,
  parseFloorplanJson,
} from '../../lib/floorplanExport'
import { useBodyScrollLock } from '../../hooks/useBodyScrollLock'
import Button from '../ui/Button'
import Floorplan2DBlueprint from './Floorplan2DBlueprint'
import NumericField from './NumericField'

// Pure Three.js 3D viewer loaded strictly on demand (0 KB on initial app bundle).
const Floorplan3DCanvas = lazy(() => import('./Floorplan3DCanvas'))

type AddCatalogEntry =
  | { id: 'table'; kind: 'table' }
  | { id: FloorplanMarkerKind; kind: 'marker'; markerKind: FloorplanMarkerKind }

const ADD_CATALOG_GROUPS: {
  groupKey: 'furniture' | 'tech' | 'architecture'
  items: AddCatalogEntry[]
}[] = [
  {
    groupKey: 'furniture',
    items: [
      { id: 'table', kind: 'table' },
      { id: 'chair', kind: 'marker', markerKind: 'chair' },
      { id: 'coffee_table', kind: 'marker', markerKind: 'coffee_table' },
      { id: 'stage', kind: 'marker', markerKind: 'stage' },
    ],
  },
  {
    groupKey: 'tech',
    items: [
      { id: 'projector', kind: 'marker', markerKind: 'projector' },
      { id: 'tv', kind: 'marker', markerKind: 'tv' },
      { id: 'rack', kind: 'marker', markerKind: 'rack' },
      { id: 'switch', kind: 'marker', markerKind: 'switch' },
      { id: 'power', kind: 'marker', markerKind: 'power' },
      { id: 'fridge', kind: 'marker', markerKind: 'fridge' },
    ],
  },
  {
    groupKey: 'architecture',
    items: [
      { id: 'door', kind: 'marker', markerKind: 'door' },
      { id: 'window', kind: 'marker', markerKind: 'window' },
      { id: 'double_window', kind: 'marker', markerKind: 'double_window' },
      { id: 'pillar', kind: 'marker', markerKind: 'pillar' },
      { id: 'wall', kind: 'marker', markerKind: 'wall' },
    ],
  },
]

const TV_INCH_PRESETS = [55, 65, 75, 85] as const
const STAGE_HEIGHT_PRESETS = [0.4, 0.6, 0.8, 1.0] as const
const MONITOR_SIZE_PRESETS = [22, 24, 27, 32, 34, 42, 49, 55] as const
const MONITOR_STORAGE_KEY = 'lpm:my-monitor-config'

function readSavedMonitorConfig(): SeatMonitorConfig {
  try {
    const raw = localStorage.getItem(MONITOR_STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as SeatMonitorConfig
      if (Array.isArray(parsed?.monitors) && parsed.monitors.length >= 1) {
        return {
          monitors: parsed.monitors.slice(0, 2).map((m) => ({
            size_in: Math.max(15, Math.min(65, Number(m.size_in) || 27)),
            orientation: m.orientation === 'vertical' ? 'vertical' : 'horizontal',
          })),
        }
      }
    }
  } catch { /* ignore */ }
  return { monitors: [{ size_in: 27, orientation: 'horizontal' }] }
}

interface EventFloorplanSectionProps {
  event: LanEvent
  attendees: EventAttendee[]
  embedded?: boolean
  onFloorplanChange?: (data: EventFloorplanData) => void
}

export default function EventFloorplanSection({
  event,
  attendees,
  embedded = false,
  onFloorplanChange,
}: EventFloorplanSectionProps) {
  const { t } = useTranslation()
  const { user } = useAuth()
  const { push } = useToast()
  const { confirm } = useConfirm()
  const canEdit = user?.role === 'admin' || !!user?.is_architect

  const [data, setData] = useState<EventFloorplanData | null>(null)
  const [loading, setLoading] = useState(true)
  const [viewMode, setViewMode] = useState<'3d' | '2d'>(() =>
    typeof window !== 'undefined' && window.innerWidth < 640 ? '2d' : '3d',
  )
  const [editMode, setEditMode] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)
  const [fsPanelOpen, setFsPanelOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true,
  )
  const [addMenuOpen, setAddMenuOpen] = useState(false)
  const addMenuRef = useRef<HTMLDivElement>(null)

  useBodyScrollLock(fullscreen)

  // Editable draft state (synced from server on load/save)
  const [roomWidth, setRoomWidth] = useState(8.0)
  const [roomDepth, setRoomDepth] = useState(6.0)
  const [roomHeight, setRoomHeight] = useState(2.8)
  const [seatWidth, setSeatWidth] = useState(0.85)
  const [tables, setTables] = useState<FloorplanTable[]>([])
  const [markers, setMarkers] = useState<FloorplanMarker[]>([])
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)

  // Generator controls
  const [genTableCount, setGenTableCount] = useState(3)
  const [genTableLen, setGenTableLen] = useState(2.4)
  const [genTableDepth, setGenTableDepth] = useState(1.2)

  // Selection states
  const [selectedTableId, setSelectedTableId] = useState<string | null>(null)
  const [selectedMarkerId, setSelectedMarkerId] = useState<string | null>(null)
  const [selectedSeat, setSelectedSeat] = useState<ComputedSeat | null>(null)
  const [bookingBusy, setBookingBusy] = useState(false)
  const [assignUserId, setAssignUserId] = useState<string>('')
  const [monitorConfig, setMonitorConfig] = useState<SeatMonitorConfig>(() => readSavedMonitorConfig())
  const [monitorPanelOpen, setMonitorPanelOpen] = useState(false)
  const [templateName, setTemplateName] = useState('')
  const [savingTemplate, setSavingTemplate] = useState(false)
  const [showTemplateInput, setShowTemplateInput] = useState(false)
  const [showTemplateManager, setShowTemplateManager] = useState(false)
  const [deletingTemplateId, setDeletingTemplateId] = useState<number | null>(null)
  const [showExportMenu, setShowExportMenu] = useState(false)
  const [exportingGlb, setExportingGlb] = useState(false)
  const exportRootRef = useRef<THREE.Object3D | null>(null)
  const exportSvgRef = useRef<SVGSVGElement | null>(null)
  const jsonImportRef = useRef<HTMLInputElement>(null)

  const syncFromServer = useCallback(
    (fp: EventFloorplanData) => {
      setData(fp)
      setRoomWidth(fp.room_width_m)
      setRoomDepth(fp.room_depth_m)
      setRoomHeight(fp.room_height_m)
      setSeatWidth(fp.seat_width_m)
      setTables(fp.tables)
      setMarkers(fp.markers)
      setDirty(false)
      const mine = fp.seats.find((s) => s.user_id === user?.id)
      if (mine?.monitor_config?.monitors?.length) {
        setMonitorConfig(mine.monitor_config)
      }
      onFloorplanChange?.(fp)
    },
    [onFloorplanChange, user?.id],
  )

  useEffect(() => {
    setLoading(true)
    floorplanApi
      .forEvent(event.id)
      .then(syncFromServer)
      .catch(() => setData(null))
      .finally(() => setLoading(false))
  }, [event.id, syncFromServer])

  // Close Add dropdown on outside click or Escape; also allow Escape to exit fullscreen.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (addMenuOpen) setAddMenuOpen(false)
        else if (fullscreen) setFullscreen(false)
      }
    }
    const onDown = (e: MouseEvent) => {
      if (addMenuOpen && addMenuRef.current && !addMenuRef.current.contains(e.target as Node)) {
        setAddMenuOpen(false)
      }
    }
    window.addEventListener('keydown', onKey)
    document.addEventListener('mousedown', onDown)
    return () => {
      window.removeEventListener('keydown', onKey)
      document.removeEventListener('mousedown', onDown)
    }
  }, [addMenuOpen, fullscreen])

  const seats = useMemo(() => computeSeats(tables), [tables])
  const ergonomics = useMemo(
    () => computeErgonomics(roomWidth, roomDepth, tables),
    [roomWidth, roomDepth, tables],
  )
  const bookingsByKey = useMemo(() => {
    const map = new Map<string, FloorplanSeatBooking>()
    for (const s of data?.seats ?? []) map.set(s.seat_key, s)
    return map
  }, [data?.seats])

  const myBooking = useMemo(
    () => (user ? (data?.seats ?? []).find((s) => s.user_id === user.id) ?? null : null),
    [data?.seats, user],
  )

  const selectedTable = tables.find((tbl) => tbl.id === selectedTableId) ?? null
  const selectedMarker = markers.find((mk) => mk.id === selectedMarkerId) ?? null

  const handleSave = async () => {
    if (saving) return
    setSaving(true)
    try {
      const updated = await floorplanApi.save(event.id, {
        room_width_m: roomWidth,
        room_depth_m: roomDepth,
        room_height_m: roomHeight,
        seat_width_m: seatWidth,
        tables,
        markers,
      })
      syncFromServer(updated)
      push(t('floorplan.savedToast'), 'success')
    } catch (err) {
      push(apiErrorMessage(err, t), 'error')
    } finally {
      setSaving(false)
    }
  }

  const handleCopyFrom = async (sourceEventId: number) => {
    if (!sourceEventId || saving) return
    setSaving(true)
    try {
      const updated = await floorplanApi.copyFrom(event.id, sourceEventId)
      syncFromServer(updated)
      push(t('floorplan.copiedToast'), 'success')
    } catch (err) {
      push(apiErrorMessage(err, t), 'error')
    } finally {
      setSaving(false)
    }
  }

  const applyScalePreset = (preset: RoomScalePreset) => {
    setRoomWidth(preset.width_m)
    setRoomDepth(preset.depth_m)
    setRoomHeight(preset.height_m)
    setGenTableCount(preset.tables)
    setGenTableLen(preset.tableLength)
    setGenTableDepth(preset.tableDepth)
    const next = generatePresetLayout(
      preset.id === 'banquet400' ? 'rows' : 'islands',
      preset.width_m,
      preset.depth_m,
      preset.tables,
      preset.tableLength,
      preset.tableDepth,
      seatWidth,
    )
    setTables(next)
    setSelectedTableId(next[0]?.id ?? null)
    setSelectedMarkerId(null)
    setDirty(true)
  }

  const applyPreset = (preset: FloorplanPreset) => {
    const next = generatePresetLayout(
      preset,
      roomWidth,
      roomDepth,
      genTableCount,
      genTableLen,
      genTableDepth,
      seatWidth,
    )
    setTables(next)
    setSelectedTableId(next[0]?.id ?? null)
    setSelectedMarkerId(null)
    setDirty(true)
  }

  const addTable = () => {
    if (tables.length >= 100) return
    const idx = tables.length + 1
    let id = `t${idx}`
    let n = idx
    while (tables.some((x) => x.id === id)) {
      n++
      id = `t${n}`
    }
    const next: FloorplanTable = {
      id,
      label: `Table ${n}`,
      x: round1(roomWidth / 2),
      z: round1(roomDepth / 2),
      length_m: genTableLen,
      depth_m: genTableDepth,
      rotation_deg: 0,
      seats_front: Math.max(1, Math.floor(genTableLen / Math.max(0.55, seatWidth))),
      seats_back: genTableDepth >= 1.1 ? Math.max(1, Math.floor(genTableLen / Math.max(0.55, seatWidth))) : 0,
      seats_left: 0,
      seats_right: 0,
    }
    setTables((prev) => [...prev, next])
    setSelectedTableId(next.id)
    setSelectedMarkerId(null)
    setDirty(true)
  }

  const updateTable = useCallback((id: string, patch: Partial<FloorplanTable>) => {
    setTables((prev) => prev.map((tbl) => (tbl.id === id ? { ...tbl, ...patch } : tbl)))
    setDirty(true)
  }, [])

  const removeTable = (id: string) => {
    setTables((prev) => prev.filter((tbl) => tbl.id !== id))
    if (selectedTableId === id) setSelectedTableId(null)
    setDirty(true)
  }

  const addMarker = (kind: FloorplanMarkerKind) => {
    if (markers.length >= 100) return
    let n = markers.length + 1
    let id = `m${n}`
    while (markers.some((x) => x.id === id)) {
      n++
      id = `m${n}`
    }
    const def = defaultMarkerMetrics(kind, roomHeight)
    const wallMounted = isWallMountedKind(kind)
    const initX = round1(Math.min(roomWidth - 0.8, 1.2 + (markers.length % 5) * 1.4))
    const initZ = wallMounted
      ? round2(def.depth_m / 2)
      : kind === 'stage'
        ? round1(Math.min(roomDepth - def.depth_m / 2, def.depth_m / 2 + 0.3))
        : round1(roomDepth / 2)
    const wallPos = wallMounted
      ? snapWallMarker(initX, initZ, roomWidth, roomDepth, def.depth_m)
      : { x: kind === 'stage' ? round1(roomWidth / 2) : initX, z: initZ, rotation_deg: 0 }

    const next: FloorplanMarker = {
      id,
      kind,
      label: t(`floorplan.marker.${kind}`),
      x: wallPos.x,
      z: wallPos.z,
      width_m: def.width_m,
      depth_m: def.depth_m,
      height_m: def.height_m,
      elevation_m: def.elevation_m,
      size_inches: def.size_inches ?? null,
      rotation_deg: wallPos.rotation_deg,
    }
    setMarkers((prev) => [...prev, next])
    setSelectedMarkerId(next.id)
    setSelectedTableId(null)
    setDirty(true)
  }

  const updateMarker = useCallback((id: string, patch: Partial<FloorplanMarker>) => {
    setMarkers((prev) => prev.map((mk) => (mk.id === id ? { ...mk, ...patch } : mk)))
    setDirty(true)
  }, [])

  const removeMarker = (id: string) => {
    setMarkers((prev) => prev.filter((mk) => mk.id !== id))
    if (selectedMarkerId === id) setSelectedMarkerId(null)
    setDirty(true)
  }

  const handleSeatClick = useCallback(
    (seat: ComputedSeat) => {
      setSelectedSeat(seat)
      const cur = bookingsByKey.get(seat.seatKey)
      setAssignUserId(cur ? String(cur.user_id) : '')
    },
    [bookingsByKey],
  )

  const updateMonitorDraft = (next: SeatMonitorConfig) => {
    setMonitorConfig(next)
    try { localStorage.setItem(MONITOR_STORAGE_KEY, JSON.stringify(next)) } catch { /* ignore */ }
  }

  const handleBookSeat = async (seat: ComputedSeat) => {
    if (bookingBusy || dirty) return
    setBookingBusy(true)
    try {
      const updated = await floorplanApi.bookSeat(event.id, seat.seatKey, monitorConfig)
      setData(updated)
      onFloorplanChange?.(updated)
      push(t('floorplan.bookedToast', { num: seat.seatNumber }), 'success')
    } catch (err) {
      push(apiErrorMessage(err, t), 'error')
    } finally {
      setBookingBusy(false)
    }
  }

  const handleSaveMonitors = async () => {
    if (bookingBusy) return
    setBookingBusy(true)
    try {
      const updated = await floorplanApi.updateMyMonitors(event.id, monitorConfig)
      setData(updated)
      onFloorplanChange?.(updated)
      push(t('floorplan.monitorsSavedToast'), 'success')
    } catch (err) {
      push(apiErrorMessage(err, t), 'error')
    } finally {
      setBookingBusy(false)
    }
  }

  const handleCheckin = async () => {
    if (bookingBusy) return
    setBookingBusy(true)
    try {
      const updated = await floorplanApi.checkin(event.id)
      setData(updated)
      onFloorplanChange?.(updated)
      push(t('floorplan.checkedInToast'), 'success')
    } catch (err) {
      push(apiErrorMessage(err, t), 'error')
    } finally {
      setBookingBusy(false)
    }
  }

  const handleSaveTemplate = async () => {
    const clean = templateName.trim()
    if (!clean || savingTemplate) return
    setSavingTemplate(true)
    try {
      // Auto-save unsaved edits so the saved template always reflects the current room.
      if (dirty || !data?.configured) {
        const saved = await floorplanApi.save(event.id, {
          room_width_m: roomWidth,
          room_depth_m: roomDepth,
          room_height_m: roomHeight,
          seat_width_m: seatWidth,
          tables,
          markers,
        })
        syncFromServer(saved)
      }
      await floorplanApi.saveTemplate(clean, event.id)
      const fresh = await floorplanApi.forEvent(event.id)
      syncFromServer(fresh)
      setTemplateName('')
      setShowTemplateInput(false)
      push(t('floorplan.templateSavedToast', { name: clean }), 'success')
    } catch (err) {
      push(apiErrorMessage(err, t), 'error')
    } finally {
      setSavingTemplate(false)
    }
  }

  const handleDeleteTemplate = async (templateId: number, name: string) => {
    if (deletingTemplateId !== null) return
    const ok = await confirm({
      title: t('floorplan.deleteTemplateTitle'),
      message: t('floorplan.deleteTemplateConfirm', { name }),
      confirmLabel: t('common.delete'),
      cancelLabel: t('common.cancel'),
      destructive: true,
    })
    if (!ok) return
    setDeletingTemplateId(templateId)
    try {
      await floorplanApi.deleteTemplate(templateId)
      const fresh = await floorplanApi.forEvent(event.id)
      syncFromServer(fresh)
      push(t('floorplan.templateDeletedToast', { name }), 'info')
    } catch (err) {
      push(apiErrorMessage(err, t), 'error')
    } finally {
      setDeletingTemplateId(null)
    }
  }

  const handleExportJson = () => {
    const filename = exportFloorplanJson(
      {
        room_width_m: roomWidth,
        room_depth_m: roomDepth,
        room_height_m: roomHeight,
        seat_width_m: seatWidth,
        tables,
        markers,
      },
      event.title,
    )
    setShowExportMenu(false)
    push(t('floorplan.exportedToast', { filename }), 'success')
  }

  const handleExportSvg = () => {
    if (!exportSvgRef.current) {
      setViewMode('2d')
      push(t('floorplan.switchTo2dForSvg'), 'info')
      setShowExportMenu(false)
      return
    }
    const filename = exportBlueprintSvg(exportSvgRef.current, event.title)
    setShowExportMenu(false)
    push(t('floorplan.exportedToast', { filename }), 'success')
  }

  const handleExportGlb = async () => {
    if (!exportRootRef.current) {
      setViewMode('3d')
      push(t('floorplan.switchTo3dForGlb'), 'info')
      setShowExportMenu(false)
      return
    }
    setExportingGlb(true)
    try {
      const filename = await exportThreeGlb(exportRootRef.current, event.title)
      setShowExportMenu(false)
      push(t('floorplan.exportedToast', { filename }), 'success')
    } catch (err) {
      push(err instanceof Error ? err.message : t('floorplan.exportError'), 'error')
    } finally {
      setExportingGlb(false)
    }
  }

  const handleImportJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      const text = await file.text()
      const parsed = parseFloorplanJson(text)
      setRoomWidth(parsed.room_width_m)
      setRoomDepth(parsed.room_depth_m)
      setRoomHeight(parsed.room_height_m)
      setSeatWidth(parsed.seat_width_m)
      setTables(parsed.tables)
      setMarkers(parsed.markers)
      setSelectedTableId(null)
      setSelectedMarkerId(null)
      setDirty(true)
      push(t('floorplan.importedJsonToast', { tables: parsed.tables.length, markers: parsed.markers.length }), 'success')
    } catch {
      push(t('floorplan.importJsonError'), 'error')
    }
  }

  const handleApplyTemplate = async (templateId: number) => {
    if (saving) return
    setSaving(true)
    try {
      const updated = await floorplanApi.applyTemplate(event.id, templateId)
      syncFromServer(updated)
      push(t('floorplan.templateAppliedToast'), 'success')
    } catch (err) {
      push(apiErrorMessage(err, t), 'error')
    } finally {
      setSaving(false)
    }
  }

  const handleReleaseMine = async () => {
    if (bookingBusy) return
    setBookingBusy(true)
    try {
      const updated = await floorplanApi.releaseMySeat(event.id)
      setData(updated)
      onFloorplanChange?.(updated)
      setSelectedSeat(null)
      push(t('floorplan.releasedToast'), 'info')
    } catch (err) {
      push(apiErrorMessage(err, t), 'error')
    } finally {
      setBookingBusy(false)
    }
  }

  const handleAdminAssign = async (seat: ComputedSeat, targetUserId: number | null) => {
    if (bookingBusy || dirty) return
    setBookingBusy(true)
    try {
      const updated = await floorplanApi.assignSeat(event.id, seat.seatKey, targetUserId)
      setData(updated)
      onFloorplanChange?.(updated)
      push(t('floorplan.assignedToast'), 'success')
    } catch (err) {
      push(apiErrorMessage(err, t), 'error')
    } finally {
      setBookingBusy(false)
    }
  }

  // Detect seats whose configured monitors exceed the physical width available on their table slot
  const screenOverflowSeat = useMemo(() => {
    const tblMap = new Map(tables.map((tbl) => [tbl.id, tbl]))
    for (const s of data?.seats ?? []) {
      if (!s.monitor_config?.monitors?.length) continue
      const [tid, slot] = s.seat_key.split(':')
      const tbl = tblMap.get(tid)
      if (!tbl || !slot) continue
      const side = slot[0]
      const count =
        side === 'F'
          ? Math.max(1, tbl.seats_front)
          : side === 'B'
            ? Math.max(1, tbl.seats_back)
            : side === 'L'
              ? Math.max(1, tbl.seats_left ?? 0)
              : Math.max(1, tbl.seats_right ?? 0)
      const availM = (side === 'F' || side === 'B' ? tbl.length_m : tbl.depth_m) / count
      const needM = monitorSetupWidthM(s.monitor_config.monitors)
      if (needM > availM - 0.04) {
        return {
          seatNumber: s.seat_number,
          needCm: Math.round(needM * 100),
          availCm: Math.round(availM * 100),
        }
      }
    }
    return null
  }, [data?.seats, tables])

  if (loading) {
    return (
      <div id="event-floorplan" className={`${embedded ? '' : 'border border-border bg-card p-6 mt-6'} scroll-mt-28`}>
        <div className="h-64 bg-muted animate-pulse" />
      </div>
    )
  }

  const hasWarnings =
    ergonomics.tightTableIds.length > 0 ||
    ergonomics.outOfBoundsTableIds.length > 0 ||
    ergonomics.overlappingTableIds.length > 0

  const selectedBooking = selectedSeat ? bookingsByKey.get(selectedSeat.seatKey) ?? null : null
  const isSelectedMine = !!selectedBooking && selectedBooking.user_id === user?.id
  const selectedMarkerMetrics = selectedMarker
    ? resolveMarkerElevation(selectedMarker, roomHeight)
    : null
  const areaM2 = Math.round(roomWidth * roomDepth)

  const inputCls = 'block w-full min-h-[34px] mt-1 px-2 bg-input border border-border text-xs font-mono text-foreground focus:border-accent outline-none'
  const roomInputCls = 'w-full min-h-[38px] px-2.5 bg-input border border-border text-sm font-mono text-foreground focus:border-accent outline-none'

  // Categorized "+ Add" menu: bottom-sheet on phones (< sm, never clipped), dropdown on desktop
  const renderAddDropdown = () => (
    <div ref={addMenuRef} className="relative">
      <Button
        size="sm"
        variant={addMenuOpen ? 'primary' : 'outline'}
        onClick={() => setAddMenuOpen((v) => !v)}
      >
        <Plus size={12} /> {t('floorplan.addItemBtn')} <ChevronDown size={11} />
      </Button>
      {addMenuOpen && (
        <>
          <button
            type="button"
            tabIndex={-1}
            aria-label={t('common.close')}
            onClick={() => setAddMenuOpen(false)}
            className="sm:hidden fixed inset-0 z-[80] bg-background/75 backdrop-blur-[2px]"
          />
          <div className="fixed inset-x-0 bottom-0 z-[85] max-h-[78dvh] overflow-y-auto pb-[calc(1rem+env(safe-area-inset-bottom))] sm:pb-3 sm:max-h-none sm:overflow-visible sm:fixed-none sm:absolute sm:inset-auto sm:left-0 sm:top-full sm:mt-1.5 sm:w-[22rem] bg-card border-t sm:border border-accent/60 shadow-[0_8px_32px_rgba(0,0,0,0.65)] p-4 sm:p-3 space-y-3 lpm-sheet-up sm:animate-none">
            <div className="sm:hidden flex items-center justify-between pb-2 border-b border-border">
              <span className="font-mono-label text-[11px] text-accent">{t('floorplan.addItemBtn')}</span>
              <button
                type="button"
                onClick={() => setAddMenuOpen(false)}
                aria-label={t('common.close')}
                className="min-w-[36px] min-h-[36px] -m-1.5 flex items-center justify-center text-muted-foreground active:text-foreground"
              >
                <X size={18} />
              </button>
            </div>
            {ADD_CATALOG_GROUPS.map((grp) => (
              <div key={grp.groupKey} className="space-y-1.5">
                <p className="font-mono-label text-[10px] text-accent">
                  {t(`floorplan.addGroup.${grp.groupKey}`)}
                </p>
                <div className="grid grid-cols-2 gap-1.5">
                  {grp.items.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        if (item.kind === 'table') addTable()
                        else addMarker(item.markerKind)
                        setAddMenuOpen(false)
                      }}
                      className="min-h-[38px] sm:min-h-[32px] px-2.5 sm:px-2 py-1.5 sm:py-1 border border-border bg-background hover:border-accent active:border-accent hover:text-foreground text-left text-xs sm:text-[11px] font-mono text-muted-foreground transition-colors truncate"
                    >
                      + {item.kind === 'table' ? t('floorplan.addTable') : t(`floorplan.marker.${item.markerKind}`)}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  )

  // Shared Studio controls panel (renders above canvas normally, or in a collapsible right sidebar in Fullscreen)
  const renderStudioPanel = () => (
    <div className="border border-accent/40 bg-background/90 p-3.5 sm:p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-border">
        <span className="font-mono-label text-[10px] text-accent flex items-center gap-1.5">
          <Sparkles size={12} /> {t('floorplan.studioTitle')} · {areaM2} m²
        </span>
        <div className="flex flex-wrap items-center gap-2">
          {renderAddDropdown()}
          {data && data.previous_events.length > 0 && (
            <select
              defaultValue=""
              onChange={(e) => {
                if (e.target.value) handleCopyFrom(Number(e.target.value))
                e.target.value = ''
              }}
              className="min-h-[34px] px-2.5 py-1 bg-input border border-border text-xs text-foreground font-mono"
            >
              <option value="">{t('floorplan.copyPrevious')}</option>
              {data.previous_events.map((pe) => (
                <option key={pe.event_id} value={String(pe.event_id)}>
                  {pe.title}
                </option>
              ))}
            </select>
          )}
          {data?.templates && data.templates.length > 0 && (
            <Button
              size="sm"
              variant={showTemplateManager ? 'primary' : 'outline'}
              onClick={() => setShowTemplateManager((v) => !v)}
            >
              <FolderOpen size={12} /> {t('floorplan.manageTemplates', { count: data.templates.length })}
            </Button>
          )}
          {(data?.configured || tables.length > 0) && !showTemplateInput && (
            <Button size="sm" variant="outline" onClick={() => setShowTemplateInput(true)}>
              <BookmarkPlus size={12} /> {t('floorplan.saveAsTemplate')}
            </Button>
          )}
          <input
            ref={jsonImportRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={(e) => { void handleImportJson(e) }}
          />
          <Button size="sm" variant="outline" onClick={() => jsonImportRef.current?.click()}>
            <Upload size={12} /> {t('floorplan.importJson')}
          </Button>
          <Button size="sm" onClick={handleSave} disabled={saving}>
            <Save size={12} />
            {saving
              ? t('common.saving')
              : dirty
                ? t('floorplan.saveUnsaved')
                : t('floorplan.saveLayout')}
          </Button>
        </div>
      </div>

      {showTemplateManager && data?.templates && data.templates.length > 0 && (
        <div className="border border-border bg-card p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <p className="font-mono-label text-[10px] text-accent">
              {t('floorplan.templatesListTitle')}
            </p>
            <button
              type="button"
              onClick={() => setShowTemplateManager(false)}
              className="text-muted-foreground hover:text-foreground"
              aria-label={t('common.close')}
            >
              <X size={13} />
            </button>
          </div>
          <div className="divide-y divide-border border border-border bg-background/60">
            {data.templates.map((tpl) => (
              <div key={tpl.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-foreground truncate">{tpl.name}</p>
                  <p className="font-mono text-[10px] text-muted-foreground">
                    {tpl.room_width_m}×{tpl.room_depth_m}m · {t('floorplan.templateSeatsCount', { count: tpl.total_seats })}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={saving}
                    onClick={() => {
                      void handleApplyTemplate(tpl.id)
                      setShowTemplateManager(false)
                    }}
                  >
                    {t('floorplan.applyTemplateBtn')}
                  </Button>
                  <button
                    type="button"
                    disabled={deletingTemplateId === tpl.id}
                    onClick={() => { void handleDeleteTemplate(tpl.id, tpl.name) }}
                    aria-label={t('common.delete')}
                    className="p-1.5 border border-border text-muted-foreground hover:text-destructive hover:border-destructive transition-colors disabled:opacity-50"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {showTemplateInput && (
        <div className="flex flex-wrap items-center gap-2 p-2.5 border border-accent/40 bg-card">
          <input
            type="text"
            maxLength={80}
            value={templateName}
            onChange={(e) => setTemplateName(e.target.value)}
            placeholder={t('floorplan.templateNamePlaceholder')}
            className="flex-1 min-w-[180px] min-h-[34px] px-2.5 bg-input border border-border text-xs text-foreground focus:border-accent outline-none"
          />
          <Button size="sm" onClick={() => { void handleSaveTemplate() }} disabled={savingTemplate || !templateName.trim()}>
            {savingTemplate ? t('common.saving') : t('common.save')}
          </Button>
          <Button size="sm" variant="outline" onClick={() => setShowTemplateInput(false)}>
            {t('common.cancel')}
          </Button>
        </div>
      )}

      {/* Room dimensions + 1-click Scale Presets (Salon / 10x10m / 400m²) */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-mono-label text-[10px] text-muted-foreground mr-1">
            {t('floorplan.scalePresetsLabel')}
          </span>
          {ROOM_SCALE_PRESETS.map((sp) => (
            <button
              key={sp.id}
              type="button"
              onClick={() => applyScalePreset(sp)}
              className="min-h-[28px] px-2 py-0.5 border border-border bg-card hover:border-accent text-[10px] font-mono-label text-muted-foreground hover:text-foreground transition-colors"
            >
              {t(`floorplan.scalePreset.${sp.id}`)}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div>
            <label className="block font-mono-label text-[10px] text-muted-foreground mb-1">
              {t('floorplan.roomWidth')}
            </label>
            <NumericField
              value={roomWidth}
              min={2}
              max={50}
              step={0.5}
              onCommit={(v) => { setRoomWidth(v); setDirty(true) }}
              className={roomInputCls}
            />
          </div>
          <div>
            <label className="block font-mono-label text-[10px] text-muted-foreground mb-1">
              {t('floorplan.roomDepth')}
            </label>
            <NumericField
              value={roomDepth}
              min={2}
              max={50}
              step={0.5}
              onCommit={(v) => { setRoomDepth(v); setDirty(true) }}
              className={roomInputCls}
            />
          </div>
          <div>
            <label className="block font-mono-label text-[10px] text-muted-foreground mb-1">
              {t('floorplan.roomHeight')}
            </label>
            <NumericField
              value={roomHeight}
              min={2}
              max={12}
              step={0.2}
              onCommit={(v) => { setRoomHeight(v); setDirty(true) }}
              className={roomInputCls}
            />
          </div>
          <div>
            <label className="block font-mono-label text-[10px] text-muted-foreground mb-1">
              {t('floorplan.seatWidth')}
            </label>
            <NumericField
              value={seatWidth}
              min={0.5}
              max={1.8}
              step={0.05}
              onCommit={(v) => { setSeatWidth(v); setDirty(true) }}
              className={roomInputCls}
            />
          </div>
        </div>
      </div>

      {/* Quick auto-layout generator */}
      <div className="border-t border-border pt-3 space-y-2">
        <p className="font-mono-label text-[10px] text-muted-foreground">{t('floorplan.quickGenTitle')}</p>
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-[10px] font-mono-label text-muted-foreground w-20">
            {t('floorplan.tableCount')}
            <NumericField
              value={genTableCount}
              min={1}
              max={60}
              step={1}
              integer
              onCommit={setGenTableCount}
              className={inputCls}
            />
          </label>
          <label className="text-[10px] font-mono-label text-muted-foreground w-24">
            {t('floorplan.tableLength')}
            <NumericField
              value={genTableLen}
              min={0.8}
              max={12}
              step={0.2}
              onCommit={setGenTableLen}
              className={inputCls}
            />
          </label>
          <label className="text-[10px] font-mono-label text-muted-foreground w-24">
            {t('floorplan.tableDepth')}
            <NumericField
              value={genTableDepth}
              min={0.5}
              max={3}
              step={0.1}
              onCommit={setGenTableDepth}
              className={inputCls}
            />
          </label>
          <Button size="sm" variant="outline" onClick={() => applyPreset('islands')}>
            {t('floorplan.presetIslands')}
          </Button>
          <Button size="sm" variant="outline" onClick={() => applyPreset('u_shape')}>
            {t('floorplan.presetU')}
          </Button>
          <Button size="sm" variant="outline" onClick={() => applyPreset('rows')}>
            {t('floorplan.presetRows')}
          </Button>
        </div>
      </div>

      {/* Selected Table Inspector (4 sides + 15°/90° rotation + NumericField) */}
      {selectedTable && (
        <div className="border border-accent/50 bg-card p-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono-label text-[10px] text-accent">
              {t('floorplan.selectedTable')} · {selectedTable.label} ({selectedTable.rotation_deg}°)
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => updateTable(selectedTable.id, { rotation_deg: (selectedTable.rotation_deg + 345) % 360 })}
                className="min-h-[30px] px-2 border border-border text-[10px] font-mono-label text-foreground hover:border-accent"
              >
                -15°
              </button>
              <button
                type="button"
                onClick={() => updateTable(selectedTable.id, { rotation_deg: (selectedTable.rotation_deg + 15) % 360 })}
                className="min-h-[30px] px-2 border border-border text-[10px] font-mono-label text-foreground hover:border-accent"
              >
                +15°
              </button>
              <button
                type="button"
                onClick={() => updateTable(selectedTable.id, { rotation_deg: (selectedTable.rotation_deg + 90) % 360 })}
                className="min-h-[30px] px-2 border border-border text-[10px] font-mono-label text-foreground hover:border-accent inline-flex items-center gap-1"
              >
                <RotateCw size={11} /> 90°
              </button>
              <button
                type="button"
                onClick={() => {
                  if (tables.length >= 100) return
                  const copyId = `t${Date.now().toString(36).slice(-4)}`
                  const copy: FloorplanTable = {
                    ...selectedTable,
                    id: copyId,
                    label: `${selectedTable.label} (2)`,
                    x: round1(Math.min(roomWidth - 0.5, selectedTable.x + 0.5)),
                    z: round1(Math.min(roomDepth - 0.5, selectedTable.z + 0.5)),
                  }
                  setTables((prev) => [...prev, copy])
                  setSelectedTableId(copyId)
                  setDirty(true)
                }}
                className="min-h-[30px] px-2 border border-border text-[10px] font-mono-label text-foreground hover:border-accent inline-flex items-center gap-1"
              >
                <Copy size={11} />
              </button>
              <button
                type="button"
                onClick={() => removeTable(selectedTable.id)}
                className="min-h-[30px] px-2 border border-border text-muted-foreground hover:text-red-400 hover:border-red-400/50"
              >
                <Trash2 size={11} />
              </button>
            </div>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-7 gap-2">
            <label className="text-[10px] font-mono-label text-muted-foreground col-span-2 sm:col-span-1">
              {t('floorplan.labelField')}
              <input
                type="text"
                maxLength={40}
                value={selectedTable.label}
                onChange={(e) => updateTable(selectedTable.id, { label: e.target.value })}
                className="block w-full min-h-[34px] mt-1 px-2 bg-input border border-border text-xs text-foreground focus:border-accent outline-none"
              />
            </label>
            <label className="text-[10px] font-mono-label text-muted-foreground">
              {t('floorplan.tableLength')}
              <NumericField
                value={selectedTable.length_m}
                min={0.6}
                max={12}
                step={0.1}
                onCommit={(v) => updateTable(selectedTable.id, { length_m: v })}
                className={inputCls}
              />
            </label>
            <label className="text-[10px] font-mono-label text-muted-foreground">
              {t('floorplan.tableDepth')}
              <NumericField
                value={selectedTable.depth_m}
                min={0.5}
                max={3}
                step={0.1}
                onCommit={(v) => updateTable(selectedTable.id, { depth_m: v })}
                className={inputCls}
              />
            </label>
            <label className="text-[10px] font-mono-label text-muted-foreground">
              {t('floorplan.seatsFront')}
              <NumericField
                value={selectedTable.seats_front}
                min={0}
                max={20}
                step={1}
                integer
                onCommit={(v) => updateTable(selectedTable.id, { seats_front: v })}
                className={inputCls}
              />
            </label>
            <label className="text-[10px] font-mono-label text-muted-foreground">
              {t('floorplan.seatsBack')}
              <NumericField
                value={selectedTable.seats_back}
                min={0}
                max={20}
                step={1}
                integer
                onCommit={(v) => updateTable(selectedTable.id, { seats_back: v })}
                className={inputCls}
              />
            </label>
            <label className="text-[10px] font-mono-label text-muted-foreground">
              {t('floorplan.seatsLeft')}
              <NumericField
                value={selectedTable.seats_left ?? 0}
                min={0}
                max={6}
                step={1}
                integer
                onCommit={(v) => updateTable(selectedTable.id, { seats_left: v })}
                className={inputCls}
              />
            </label>
            <label className="text-[10px] font-mono-label text-muted-foreground">
              {t('floorplan.seatsRight')}
              <NumericField
                value={selectedTable.seats_right ?? 0}
                min={0}
                max={6}
                step={1}
                integer
                onCommit={(v) => updateTable(selectedTable.id, { seats_right: v })}
                className={inputCls}
              />
            </label>
          </div>
        </div>
      )}

      {/* Selected Marker Inspector (Width, Depth, Height, Elevation, TV Inches, Stage Presets, VP Presets, Wall Snap) */}
      {selectedMarker && selectedMarkerMetrics && (
        <div className="border border-sky-500/50 bg-card p-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono-label text-[10px] text-sky-400">
              {t(`floorplan.marker.${selectedMarker.kind}`)} · {selectedMarker.rotation_deg}°
              {selectedMarker.kind === 'tv' && selectedMarker.size_inches ? ` · ${selectedMarker.size_inches}"` : ''}
            </span>
            <div className="flex flex-wrap items-center gap-1">
              {selectedMarker.kind === 'projector' && (
                <>
                  <button
                    type="button"
                    onClick={() => updateMarker(selectedMarker.id, { elevation_m: 0.76 })}
                    className="min-h-[30px] px-2 border border-purple-500/50 text-[10px] font-mono-label text-purple-300 hover:border-purple-400"
                  >
                    {t('floorplan.vpTable')}
                  </button>
                  <button
                    type="button"
                    onClick={() => updateMarker(selectedMarker.id, { elevation_m: 1.4 })}
                    className="min-h-[30px] px-2 border border-purple-500/50 text-[10px] font-mono-label text-purple-300 hover:border-purple-400"
                  >
                    {t('floorplan.vpTripod')}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      updateMarker(selectedMarker.id, {
                        elevation_m: round2(Math.max(1.8, roomHeight - 0.25)),
                      })
                    }
                    className="min-h-[30px] px-2 border border-purple-500/50 text-[10px] font-mono-label text-purple-300 hover:border-purple-400"
                  >
                    {t('floorplan.vpCeiling')}
                  </button>
                </>
              )}
              {selectedMarker.kind === 'tv' && (
                <>
                  {TV_INCH_PRESETS.map((inches) => (
                    <button
                      key={inches}
                      type="button"
                      onClick={() => {
                        const dim = tvDimensionsFromInches(inches)
                        updateMarker(selectedMarker.id, {
                          size_inches: inches,
                          width_m: dim.width_m,
                          height_m: dim.height_m,
                        })
                      }}
                      className={`min-h-[30px] px-2 border text-[10px] font-mono ${
                        selectedMarker.size_inches === inches
                          ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200'
                          : 'border-border text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      {inches}&quot;
                    </button>
                  ))}
                </>
              )}
              {selectedMarker.kind === 'stage' && (
                <>
                  {STAGE_HEIGHT_PRESETS.map((h) => (
                    <button
                      key={h}
                      type="button"
                      onClick={() => updateMarker(selectedMarker.id, { height_m: h })}
                      className={`min-h-[30px] px-2 border text-[10px] font-mono ${
                        Math.abs(selectedMarkerMetrics.height_m - h) < 0.05
                          ? 'border-accent bg-accent/15 text-accent'
                          : 'border-border text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      H {h.toFixed(1)}m
                    </button>
                  ))}
                </>
              )}
              {isWallMountedKind(selectedMarker.kind) && (
                <button
                  type="button"
                  onClick={() => {
                    const sn = snapWallMarker(
                      selectedMarker.x,
                      selectedMarker.z,
                      roomWidth,
                      roomDepth,
                      selectedMarker.depth_m,
                      50,
                    )
                    updateMarker(selectedMarker.id, {
                      x: sn.x,
                      z: sn.z,
                      rotation_deg: sn.rotation_deg,
                    })
                  }}
                  className="min-h-[30px] px-2 border border-sky-500/50 text-[10px] font-mono-label text-sky-300 hover:border-sky-400 inline-flex items-center gap-1"
                >
                  <Magnet size={11} /> {t('floorplan.snapWall')}
                </button>
              )}
              <button
                type="button"
                onClick={() => updateMarker(selectedMarker.id, { rotation_deg: (selectedMarker.rotation_deg + 345) % 360 })}
                className="min-h-[30px] px-2 border border-border text-[10px] font-mono-label text-foreground hover:border-accent"
              >
                -15°
              </button>
              <button
                type="button"
                onClick={() => updateMarker(selectedMarker.id, { rotation_deg: (selectedMarker.rotation_deg + 15) % 360 })}
                className="min-h-[30px] px-2 border border-border text-[10px] font-mono-label text-foreground hover:border-accent"
              >
                +15°
              </button>
              <button
                type="button"
                onClick={() => updateMarker(selectedMarker.id, { rotation_deg: (selectedMarker.rotation_deg + 90) % 360 })}
                className="min-h-[30px] px-2 border border-border text-[10px] font-mono-label text-foreground hover:border-accent inline-flex items-center gap-1"
              >
                <RotateCw size={11} /> 90°
              </button>
              <button
                type="button"
                onClick={() => removeMarker(selectedMarker.id)}
                className="min-h-[30px] px-2 border border-border text-muted-foreground hover:text-red-400 hover:border-red-400/50"
              >
                <Trash2 size={11} />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-6 gap-2">
            <label className="text-[10px] font-mono-label text-muted-foreground col-span-2 sm:col-span-1">
              {t('floorplan.labelField')}
              <input
                type="text"
                maxLength={40}
                value={selectedMarker.label}
                onChange={(e) => updateMarker(selectedMarker.id, { label: e.target.value })}
                className="block w-full min-h-[34px] mt-1 px-2 bg-input border border-border text-xs text-foreground focus:border-accent outline-none"
              />
            </label>
            {selectedMarker.kind === 'tv' && (
              <label className="text-[10px] font-mono-label text-cyan-300">
                {t('floorplan.tvInches')}
                <NumericField
                  value={selectedMarker.size_inches ?? 65}
                  min={20}
                  max={150}
                  step={5}
                  integer
                  onCommit={(inches) => {
                    const dim = tvDimensionsFromInches(inches)
                    updateMarker(selectedMarker.id, {
                      size_inches: inches,
                      width_m: dim.width_m,
                      height_m: dim.height_m,
                    })
                  }}
                  className={inputCls}
                />
              </label>
            )}
            <label className="text-[10px] font-mono-label text-muted-foreground">
              {t('floorplan.markerWidth')}
              <NumericField
                value={selectedMarker.width_m}
                min={0.2}
                max={25}
                step={0.1}
                onCommit={(v) => updateMarker(selectedMarker.id, { width_m: v })}
                className={inputCls}
              />
            </label>
            <label className="text-[10px] font-mono-label text-muted-foreground">
              {t('floorplan.markerDepth')}
              <NumericField
                value={selectedMarker.depth_m}
                min={0.05}
                max={15}
                step={0.05}
                onCommit={(v) => updateMarker(selectedMarker.id, { depth_m: v })}
                className={inputCls}
              />
            </label>
            <label className="text-[10px] font-mono-label text-muted-foreground">
              {t('floorplan.markerHeight')}
              <NumericField
                value={selectedMarkerMetrics.height_m}
                min={0.1}
                max={roomHeight}
                step={0.1}
                onCommit={(v) => updateMarker(selectedMarker.id, { height_m: v })}
                className={inputCls}
              />
            </label>
            <label className="text-[10px] font-mono-label text-muted-foreground">
              {t('floorplan.markerElevation')}
              <NumericField
                value={selectedMarkerMetrics.elevation_m}
                min={0}
                max={round2(Math.max(0, roomHeight - 0.1))}
                step={0.1}
                onCommit={(v) => updateMarker(selectedMarker.id, { elevation_m: v })}
                className={inputCls}
              />
            </label>
          </div>
        </div>
      )}
    </div>
  )

  const renderCanvas = (isFs: boolean) => {
    if (tables.length === 0 && markers.length === 0) {
      return (
        <div className={`border border-dashed border-border p-10 text-center space-y-3 ${isFs ? 'flex-1 flex flex-col items-center justify-center' : ''}`}>
          <Box size={28} strokeWidth={1.2} className="text-muted-foreground mx-auto" />
          <p className="font-mono-label text-xs text-muted-foreground">
            {canEdit ? t('floorplan.emptyAdmin') : t('floorplan.emptyMember')}
          </p>
          {canEdit && !editMode && (
            <Button size="sm" onClick={() => setEditMode(true)}>
              <SlidersHorizontal size={12} /> {t('floorplan.startConfigure')}
            </Button>
          )}
        </div>
      )
    }

    if (viewMode === '3d') {
      return (
        <Suspense
          fallback={
            <div className={`${isFs ? 'h-full' : 'h-[400px] sm:h-[520px]'} border border-border bg-[#07070A] flex items-center justify-center`}>
              <span className="font-mono-label text-xs text-muted-foreground animate-pulse">
                {t('floorplan.loading3d')}
              </span>
            </div>
          }
        >
          <Floorplan3DCanvas
            roomWidthM={roomWidth}
            roomDepthM={roomDepth}
            roomHeightM={roomHeight}
            tables={tables}
            markers={markers}
            seats={seats}
            bookingsByKey={bookingsByKey}
            currentUserId={user?.id}
            editMode={editMode}
            fullscreen={isFs}
            selectedTableId={selectedTableId}
            selectedMarkerId={selectedMarkerId}
            selectedSeatKey={selectedSeat?.seatKey ?? null}
            onSelectTable={setSelectedTableId}
            onSelectMarker={setSelectedMarkerId}
            onUpdateTable={updateTable}
            onUpdateMarker={updateMarker}
            onSeatClick={handleSeatClick}
            onWebglFallback={() => setViewMode('2d')}
            exportRootRef={exportRootRef}
          />
        </Suspense>
      )
    }

    return (
      <Floorplan2DBlueprint
        roomWidthM={roomWidth}
        roomDepthM={roomDepth}
        roomHeightM={roomHeight}
        tables={tables}
        markers={markers}
        seats={seats}
        bookingsByKey={bookingsByKey}
        ergonomics={ergonomics}
        currentUserId={user?.id}
        editMode={editMode}
        fullscreen={isFs}
        selectedTableId={selectedTableId}
        selectedMarkerId={selectedMarkerId}
        selectedSeatKey={selectedSeat?.seatKey ?? null}
        onSelectTable={setSelectedTableId}
        onSelectMarker={setSelectedMarkerId}
        onSeatClick={handleSeatClick}
        onUpdateTable={updateTable}
        onUpdateMarker={updateMarker}
        exportSvgRef={exportSvgRef}
      />
    )
  }

  const renderSeatActionStrip = () =>
    selectedSeat && (
      <div className="border border-accent/60 bg-background/95 p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <p className="font-mono-label text-xs text-foreground">
            {t('floorplan.seatHeader', {
              num: selectedSeat.seatNumber,
              table: selectedSeat.tableLabel,
            })}
          </p>
          <p className="text-xs text-muted-foreground">
            {selectedBooking
              ? isSelectedMine
                ? t('floorplan.seatIsYours')
                : t('floorplan.seatTakenBy', { name: selectedBooking.username })
              : t('floorplan.seatAvailable')}
          </p>
          {dirty && (
            <p className="font-mono-label text-[10px] text-amber-400">{t('floorplan.saveBeforeBook')}</p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!selectedBooking && (
            <Button size="sm" disabled={bookingBusy || dirty} onClick={() => handleBookSeat(selectedSeat)}>
              <UserCheck size={12} /> {myBooking ? t('floorplan.moveHere') : t('floorplan.bookSeat')}
            </Button>
          )}
          {isSelectedMine && (
            <Button size="sm" variant="outline" disabled={bookingBusy} onClick={handleReleaseMine}>
              {t('floorplan.releaseSeat')}
            </Button>
          )}

          {canEdit && (
            <div className="flex items-center gap-1.5 border-l border-border pl-2">
              <select
                value={assignUserId}
                onChange={(e) => setAssignUserId(e.target.value)}
                className="min-h-[34px] px-2 bg-input border border-border text-xs text-foreground"
              >
                <option value="">{t('floorplan.unassignedOption')}</option>
                {attendees.map((a) => (
                  <option key={a.user_id} value={String(a.user_id)}>
                    {a.username}
                  </option>
                ))}
              </select>
              <Button
                size="sm"
                variant="outline"
                disabled={bookingBusy || dirty}
                onClick={() => handleAdminAssign(selectedSeat, assignUserId ? Number(assignUserId) : null)}
              >
                {t('floorplan.assignBtn')}
              </Button>
            </div>
          )}

          <button
            type="button"
            onClick={() => setSelectedSeat(null)}
            aria-label={t('common.close')}
            className="p-1.5 border border-border text-muted-foreground hover:text-foreground"
          >
            <X size={14} />
          </button>
        </div>
      </div>
    )

  const renderToolbarButtons = (isFs: boolean) => (
    <div className="flex flex-wrap items-center gap-2">
      {/* 3D / 2D view switcher */}
      <div className="inline-flex border border-border">
        <button
          type="button"
          onClick={() => setViewMode('3d')}
          className={`min-h-[34px] px-3 py-1 font-mono-label text-[10px] inline-flex items-center gap-1.5 transition-colors ${
            viewMode === '3d'
              ? 'bg-accent text-accent-foreground'
              : 'bg-background text-muted-foreground hover:text-foreground'
          }`}
        >
          <Box size={12} /> 3D
        </button>
        <button
          type="button"
          onClick={() => setViewMode('2d')}
          className={`min-h-[34px] px-3 py-1 font-mono-label text-[10px] inline-flex items-center gap-1.5 transition-colors ${
            viewMode === '2d'
              ? 'bg-accent text-accent-foreground'
              : 'bg-background text-muted-foreground hover:text-foreground'
          }`}
        >
          <MapIcon size={12} /> 2D
        </button>
      </div>

      {canEdit && (
        <Button
          size="sm"
          variant={editMode ? 'primary' : 'outline'}
          onClick={() => setEditMode((v) => !v)}
        >
          <SlidersHorizontal size={12} />
          {editMode ? t('floorplan.closeEditor') : t('floorplan.editLayout')}
        </Button>
      )}

      {isFs && canEdit && editMode && (
        <Button
          size="sm"
          variant="outline"
          onClick={() => setFsPanelOpen((v) => !v)}
          title={t('floorplan.toggleInspector')}
        >
          {fsPanelOpen ? <PanelRightClose size={13} /> : <PanelRightOpen size={13} />}
        </Button>
      )}

      {(data?.configured || tables.length > 0) && (
        <div className="relative">
          <Button
            size="sm"
            variant="outline"
            onClick={() => setShowExportMenu((v) => !v)}
            title={t('floorplan.exportMenu')}
          >
            <Download size={12} />
            <span className="hidden sm:inline">{t('floorplan.exportMenu')}</span>
            <ChevronDown size={11} />
          </Button>
          {showExportMenu && (
            <div className="absolute right-0 mt-1.5 w-52 bg-card border border-border shadow-lg z-40 py-1">
              <button
                type="button"
                onClick={handleExportJson}
                className="w-full px-3 py-2 text-left text-xs font-mono text-foreground hover:bg-muted/60 hover:text-accent transition-colors flex items-center justify-between"
              >
                <span>{t('floorplan.exportJson')}</span>
                <span className="text-[10px] text-muted-foreground">.json</span>
              </button>
              <button
                type="button"
                disabled={exportingGlb}
                onClick={() => { void handleExportGlb() }}
                className="w-full px-3 py-2 text-left text-xs font-mono text-foreground hover:bg-muted/60 hover:text-accent transition-colors flex items-center justify-between disabled:opacity-50"
              >
                <span>{exportingGlb ? t('common.loading') : t('floorplan.exportGlb')}</span>
                <span className="text-[10px] text-muted-foreground">.glb</span>
              </button>
              <button
                type="button"
                onClick={handleExportSvg}
                className="w-full px-3 py-2 text-left text-xs font-mono text-foreground hover:bg-muted/60 hover:text-accent transition-colors flex items-center justify-between"
              >
                <span>{t('floorplan.exportSvg')}</span>
                <span className="text-[10px] text-muted-foreground">.svg</span>
              </button>
            </div>
          )}
        </div>
      )}

      <Button
        size="sm"
        variant="outline"
        onClick={() => setFullscreen((v) => !v)}
        title={isFs ? t('floorplan.exitFullscreen') : t('floorplan.enterFullscreen')}
      >
        {isFs ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
        <span className="hidden sm:inline">
          {isFs ? t('floorplan.exitFullscreen') : t('floorplan.enterFullscreen')}
        </span>
      </Button>
    </div>
  )

  return (
    <>
      <section
        id="event-floorplan"
        className={`${embedded ? 'pt-1' : 'border border-border bg-card p-4 sm:p-6 mt-6'} scroll-mt-28 space-y-4`}
      >
        {/* Header bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="font-mono-label text-accent flex items-center gap-1.5">
              <Box size={12} strokeWidth={1.6} /> {t('floorplan.blockTitle')}
              {user?.is_architect && user.role !== 'admin' && (
                <span className="ml-1 px-1.5 py-0.5 text-[9px] border border-accent/50 bg-accent/10 text-accent">
                  📐 {t('dashboard.architect')}
                </span>
              )}
            </p>
            <p className="text-xs text-muted-foreground mt-0.5">
              {data?.configured || tables.length > 0
                ? t('floorplan.statsLine', {
                    width: roomWidth.toFixed(1),
                    depth: roomDepth.toFixed(1),
                    booked: data?.seats.length ?? 0,
                    total: ergonomics.totalSeats,
                    cm: ergonomics.avgCmPerSeat ?? 0,
                  })
                : t('floorplan.notConfiguredHint')}
            </p>
          </div>
          {renderToolbarButtons(false)}
        </div>

        {/* My current seat ribbon + ergonomics status */}
        {(tables.length > 0 || myBooking) && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border border-border bg-background/60">
            <div className="flex flex-wrap items-center gap-3 text-xs">
              {myBooking ? (
                <span className="inline-flex items-center gap-1.5 font-mono-label text-emerald-400">
                  <UserCheck size={13} />
                  {t('floorplan.mySeatLabel', { num: myBooking.seat_number })}
                </span>
              ) : (
                <span className="font-mono-label text-[10px] text-muted-foreground">
                  {t('floorplan.pickSeatHint')}
                </span>
              )}
              {myBooking && (
                <>
                  {myBooking.checked_in_at ? (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 border border-emerald-500/60 bg-emerald-500/15 font-mono-label text-[10px] text-emerald-300">
                      <CheckCircle2 size={11} /> {t('floorplan.checkedInBadge')}
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={bookingBusy}
                      onClick={() => { void handleCheckin() }}
                      className="inline-flex items-center gap-1 px-2 py-0.5 border border-emerald-500/60 bg-emerald-500/10 hover:bg-emerald-500 hover:text-background font-mono-label text-[10px] text-emerald-300 transition-colors"
                    >
                      <CheckCircle2 size={11} /> {t('floorplan.checkinBtn')}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setMonitorPanelOpen((v) => !v)}
                    className={`inline-flex items-center gap-1 px-2 py-0.5 border font-mono-label text-[10px] transition-colors ${
                      monitorPanelOpen
                        ? 'border-accent bg-accent text-accent-foreground'
                        : 'border-border bg-card text-muted-foreground hover:border-accent hover:text-foreground'
                    }`}
                  >
                    <Monitor size={11} />
                    {t('floorplan.myMonitorsBtn', { count: monitorConfig.monitors.length })}
                  </button>
                  <button
                    type="button"
                    disabled={bookingBusy}
                    onClick={handleReleaseMine}
                    className="font-mono-label text-[10px] text-muted-foreground hover:text-red-400 underline underline-offset-2"
                  >
                    {t('floorplan.releaseSeat')}
                  </button>
                </>
              )}
              {(data?.checked_in_count ?? 0) > 0 && (
                <span className="font-mono-label text-[10px] text-emerald-400">
                  · {t('floorplan.checkedInCount', { count: data?.checked_in_count ?? 0, total: data?.seats.length ?? 0 })}
                </span>
              )}
            </div>

            {hasWarnings || screenOverflowSeat ? (
              <span className="inline-flex items-center gap-1 font-mono-label text-[10px] text-amber-400">
                <AlertTriangle size={12} />
                {screenOverflowSeat
                  ? t('floorplan.warnScreenOverflow', screenOverflowSeat)
                  : ergonomics.outOfBoundsTableIds.length > 0
                    ? t('floorplan.warnOutOfBounds')
                    : ergonomics.overlappingTableIds.length > 0
                      ? t('floorplan.warnOverlap')
                      : t('floorplan.warnTight')}
              </span>
            ) : ergonomics.totalSeats > 0 ? (
              <span className="inline-flex items-center gap-1 font-mono-label text-[10px] text-emerald-400">
                <CheckCircle2 size={12} /> {t('floorplan.ergoOk')}
              </span>
            ) : null}
          </div>
        )}

        {/* Per-seat 3D Monitor Setup Picker (1–2 monitors, inches & H/V orientation) */}
        {monitorPanelOpen && myBooking && (
          <div className="border border-accent/50 bg-background/85 p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-mono-label text-[10px] text-accent flex items-center gap-1.5">
                <Monitor size={12} /> {t('floorplan.monitorConfigTitle')}
              </p>
              <div className="inline-flex border border-border">
                {([1, 2] as const).map((cnt) => (
                  <button
                    key={cnt}
                    type="button"
                    onClick={() => {
                      const next =
                        cnt === 1
                          ? { monitors: [monitorConfig.monitors[0] ?? { size_in: 27, orientation: 'horizontal' }] }
                          : {
                              monitors: [
                                monitorConfig.monitors[0] ?? { size_in: 27, orientation: 'horizontal' },
                                monitorConfig.monitors[1] ?? { size_in: 24, orientation: 'vertical' },
                              ],
                            }
                      updateMonitorDraft(next)
                    }}
                    className={`px-2.5 py-1 font-mono-label text-[10px] transition-colors ${
                      monitorConfig.monitors.length === cnt
                        ? 'bg-accent text-accent-foreground'
                        : 'bg-card text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {t('floorplan.monitorCountOption', { count: cnt })}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {monitorConfig.monitors.map((mon, idx) => (
                <div key={idx} className="border border-border bg-card p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono-label text-[10px] text-foreground">
                      {t('floorplan.monitorSlot', { index: idx + 1 })}
                    </span>
                    <div className="inline-flex border border-border">
                      {(['horizontal', 'vertical'] as MonitorOrientation[]).map((orient) => (
                        <button
                          key={orient}
                          type="button"
                          onClick={() => {
                            const list = monitorConfig.monitors.map((m, i) =>
                              i === idx ? { ...m, orientation: orient } : m,
                            )
                            updateMonitorDraft({ monitors: list })
                          }}
                          className={`px-2 py-0.5 font-mono-label text-[9px] transition-colors ${
                            mon.orientation === orient
                              ? 'bg-accent/20 text-accent'
                              : 'text-muted-foreground hover:text-foreground'
                          }`}
                        >
                          {t(`floorplan.orient.${orient}`)}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {MONITOR_SIZE_PRESETS.map((sz) => (
                      <button
                        key={sz}
                        type="button"
                        onClick={() => {
                          const list = monitorConfig.monitors.map((m, i) =>
                            i === idx ? { ...m, size_in: sz } : m,
                          )
                          updateMonitorDraft({ monitors: list })
                        }}
                        className={`px-2 py-0.5 border font-mono text-[10px] transition-colors ${
                          mon.size_in === sz
                            ? 'border-accent bg-accent text-accent-foreground'
                            : 'border-border bg-background text-muted-foreground hover:text-foreground'
                        }`}
                      >
                        {sz}&quot;
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            <div className="flex items-center justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setMonitorPanelOpen(false)}>
                {t('common.close')}
              </Button>
              <Button size="sm" disabled={bookingBusy} onClick={() => { void handleSaveMonitors() }}>
                <Save size={12} /> {t('floorplan.applyMonitorsBtn')}
              </Button>
            </div>
          </div>
        )}

        {/* Admin / Architect Studio */}
        {!fullscreen && canEdit && editMode && renderStudioPanel()}

        {/* Main 3D / 2D Canvas */}
        {!fullscreen && renderCanvas(false)}

        {/* Selected Seat Action Strip */}
        {!fullscreen && renderSeatActionStrip()}

        {/* Legend */}
        {tables.length > 0 && (
          <div className="flex flex-wrap items-center gap-4 text-[10px] font-mono-label text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 inline-block border border-sky-400 bg-[#14141A]" /> {t('floorplan.legendFree')}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 inline-block bg-accent" /> {t('floorplan.legendOccupied')}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 inline-block bg-emerald-500" /> {t('floorplan.legendMine')}
            </span>
          </div>
        )}
      </section>

      {/* Immersive Fullscreen Floorplan Mode (Admin/Architect Studio & Crew 3D/2D Walkaround) */}
      {fullscreen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t('floorplan.blockTitle')}
          className="fixed inset-0 z-[70] bg-background flex flex-col overflow-hidden pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-border bg-card flex-shrink-0">
            <div className="min-w-0">
              <p className="font-mono-label text-xs text-accent flex items-center gap-1.5 truncate">
                <Box size={13} /> {event.title} · {t('floorplan.blockTitle')}
              </p>
              <p className="text-[11px] font-mono text-muted-foreground truncate">
                {roomWidth.toFixed(1)} m × {roomDepth.toFixed(1)} m ({areaM2} m²) · {data?.seats.length ?? 0}/{ergonomics.totalSeats}
                {myBooking ? ` · ${t('floorplan.mySeatLabel', { num: myBooking.seat_number })}` : ''}
              </p>
            </div>
            {renderToolbarButtons(true)}
          </div>

          <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
            <div className="flex-1 min-h-0 min-w-0 flex flex-col p-2.5 gap-2.5">
              <div className="flex-1 min-h-0">{renderCanvas(true)}</div>
              {renderSeatActionStrip()}
            </div>

            {canEdit && editMode && fsPanelOpen && (
              <aside className="w-full lg:w-[420px] xl:w-[460px] max-h-[42vh] lg:max-h-none border-t lg:border-t-0 lg:border-l border-border bg-card overflow-y-auto p-3 flex-shrink-0">
                {renderStudioPanel()}
              </aside>
            )}
          </div>
        </div>
      )}
    </>
  )
}
