import type * as THREE from 'three'
import type { FloorplanMarker, FloorplanMarkerKind, FloorplanTable } from '../types'

export const FLOORPLAN_JSON_SCHEMA = 'lpm.floorplan.v1' as const

export interface FloorplanLayoutPayload {
  room_width_m: number
  room_depth_m: number
  room_height_m: number
  seat_width_m: number
  tables: FloorplanTable[]
  markers: FloorplanMarker[]
}

export interface FloorplanJsonDocument extends FloorplanLayoutPayload {
  schema: typeof FLOORPLAN_JSON_SCHEMA
  exported_at: string
  event_title?: string
}

const VALID_MARKER_KINDS = new Set<FloorplanMarkerKind>([
  'door',
  'window',
  'double_window',
  'switch',
  'rack',
  'projector',
  'tv',
  'power',
  'fridge',
  'pillar',
  'wall',
  'chair',
  'coffee_table',
  'stage',
])

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,24}$/

function clamp(v: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(v)) return fallback
  return Math.max(min, Math.min(max, v))
}

function sanitizeId(raw: unknown, fallback: string): string {
  if (typeof raw === 'string' && SAFE_ID_RE.test(raw.trim())) return raw.trim()
  return fallback
}

export function slugifyFloorplanName(title: string): string {
  return (
    title
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'lan-floorplan'
  )
}

export function serializeFloorplanJson(
  layout: FloorplanLayoutPayload,
  eventTitle?: string,
): string {
  const doc: FloorplanJsonDocument = {
    schema: FLOORPLAN_JSON_SCHEMA,
    exported_at: new Date().toISOString(),
    ...(eventTitle ? { event_title: eventTitle } : {}),
    room_width_m: layout.room_width_m,
    room_depth_m: layout.room_depth_m,
    room_height_m: layout.room_height_m,
    seat_width_m: layout.seat_width_m,
    tables: layout.tables,
    markers: layout.markers,
  }
  return JSON.stringify(doc, null, 2) + '\n'
}

/** Validate and normalize an imported `.lpm-floorplan.json` string so it matches
 *  backend Pydantic bounds (`router_floorplan.py`) before entering the Studio draft. */
export function parseFloorplanJson(rawText: string): FloorplanLayoutPayload {
  let parsed: unknown
  try {
    parsed = JSON.parse(rawText)
  } catch {
    throw new Error('Invalid JSON file')
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Floorplan JSON must be an object')
  }
  const obj = parsed as Record<string, unknown>
  if (!Array.isArray(obj.tables)) {
    throw new Error('Missing "tables" array in floorplan JSON')
  }

  const room_width_m = clamp(Number(obj.room_width_m), 2, 50, 8)
  const room_depth_m = clamp(Number(obj.room_depth_m), 2, 50, 6)
  const room_height_m = clamp(Number(obj.room_height_m), 2, 12, 2.8)
  const seat_width_m = clamp(Number(obj.seat_width_m), 0.6, 2.0, 0.85)

  const usedTableIds = new Set<string>()
  const tables: FloorplanTable[] = obj.tables.slice(0, 80).map((item, idx) => {
    const t = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>
    let id = sanitizeId(t.id, `t${idx + 1}`)
    while (usedTableIds.has(id)) id = `t${idx + 1}_${usedTableIds.size}`
    usedTableIds.add(id)
    const label =
      typeof t.label === 'string' && t.label.trim() ? t.label.trim().slice(0, 40) : `Table ${idx + 1}`
    const rot = ((Math.round(Number(t.rotation_deg) || 0) % 360) + 360) % 360
    return {
      id,
      label,
      x: clamp(Number(t.x), 0, 50, room_width_m / 2),
      z: clamp(Number(t.z), 0, 50, room_depth_m / 2),
      length_m: clamp(Number(t.length_m), 0.6, 12, 2.0),
      depth_m: clamp(Number(t.depth_m), 0.5, 3, 1.0),
      rotation_deg: rot,
      seats_front: Math.round(clamp(Number(t.seats_front ?? 2), 0, 20, 2)),
      seats_back: Math.round(clamp(Number(t.seats_back ?? 0), 0, 20, 0)),
      seats_left: Math.round(clamp(Number(t.seats_left ?? 0), 0, 6, 0)),
      seats_right: Math.round(clamp(Number(t.seats_right ?? 0), 0, 6, 0)),
    }
  })

  const rawMarkers = Array.isArray(obj.markers) ? obj.markers : []
  const usedMarkerIds = new Set<string>()
  const markers: FloorplanMarker[] = rawMarkers
    .slice(0, 120)
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .filter((m) => typeof m.kind === 'string' && VALID_MARKER_KINDS.has(m.kind as FloorplanMarkerKind))
    .map((m, idx) => {
      let id = sanitizeId(m.id, `m${idx + 1}`)
      while (usedMarkerIds.has(id)) id = `m${idx + 1}_${usedMarkerIds.size}`
      usedMarkerIds.add(id)
      const rot = ((Math.round(Number(m.rotation_deg) || 0) % 360) + 360) % 360
      return {
        id,
        kind: m.kind as FloorplanMarkerKind,
        label: typeof m.label === 'string' ? m.label.trim().slice(0, 40) : '',
        x: clamp(Number(m.x), 0, 50, 1),
        z: clamp(Number(m.z), 0, 50, 1),
        width_m: clamp(Number(m.width_m), 0.2, 25, 0.9),
        depth_m: clamp(Number(m.depth_m), 0.05, 15, 0.3),
        height_m: m.height_m != null ? clamp(Number(m.height_m), 0.1, 12, 1.0) : null,
        elevation_m: m.elevation_m != null ? clamp(Number(m.elevation_m), 0, 12, 0) : null,
        size_inches: m.size_inches != null ? Math.round(clamp(Number(m.size_inches), 20, 150, 55)) : null,
        rotation_deg: rot,
      }
    })

  return {
    room_width_m,
    room_depth_m,
    room_height_m,
    seat_width_m,
    tables,
    markers,
  }
}

export function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function exportFloorplanJson(layout: FloorplanLayoutPayload, eventTitle: string): string {
  const filename = `${slugifyFloorplanName(eventTitle)}-floorplan.lpm.json`
  const blob = new Blob([serializeFloorplanJson(layout, eventTitle)], { type: 'application/json' })
  triggerDownload(blob, filename)
  return filename
}

export function exportBlueprintSvg(svgEl: SVGSVGElement, eventTitle: string): string {
  const clone = svgEl.cloneNode(true) as SVGSVGElement
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
  clone.setAttribute('width', '1600')
  const vb = (clone.getAttribute('viewBox') || '0 0 10 8').split(/\s+/).map(Number)
  if (vb.length === 4 && vb[2] > 0 && vb[3] > 0) {
    clone.setAttribute('height', String(Math.round((1600 * vb[3]) / vb[2])))
    const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
    bg.setAttribute('x', String(vb[0]))
    bg.setAttribute('y', String(vb[1]))
    bg.setAttribute('width', String(vb[2]))
    bg.setAttribute('height', String(vb[3]))
    bg.setAttribute('fill', '#070709')
    clone.insertBefore(bg, clone.firstChild)
  }
  const xml = '<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(clone)
  const filename = `${slugifyFloorplanName(eventTitle)}-blueprint.svg`
  triggerDownload(new Blob([xml], { type: 'image/svg+xml;charset=utf-8' }), filename)
  return filename
}

export async function exportThreeGlb(root: THREE.Object3D, eventTitle: string): Promise<string> {
  const { GLTFExporter } = await import('three/examples/jsm/exporters/GLTFExporter.js')
  const exporter = new GLTFExporter()
  const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
    exporter.parse(
      root,
      (res) => {
        if (res instanceof ArrayBuffer) resolve(res)
        else reject(new Error('Expected binary GLB output'))
      },
      (err) => reject(err instanceof Error ? err : new Error(String(err))),
      { binary: true },
    )
  })
  const filename = `${slugifyFloorplanName(eventTitle)}-3d.glb`
  triggerDownload(new Blob([buffer], { type: 'model/gltf-binary' }), filename)
  return filename
}
