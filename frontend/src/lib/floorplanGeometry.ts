import { FloorplanMarker, FloorplanMarkerKind, FloorplanTable } from '../types'

export type SeatSide = 'F' | 'B' | 'L' | 'R'

export interface ComputedSeat {
  seatKey: string
  seatNumber: number
  tableId: string
  tableLabel: string
  side: SeatSide
  slotIndex: number
  /** World X coordinate of the chair/player pad (meters from left wall). */
  chairX: number
  /** World Z coordinate of the chair/player pad (meters from top/north wall). */
  chairZ: number
  /** World X coordinate of the monitor/setup on the table surface. */
  deskX: number
  /** World Z coordinate of the monitor/setup on the table surface. */
  deskZ: number
  /** Rotation in radians so the monitor faces the player sitting at chairX/chairZ. */
  facingRad: number
}

export interface FloorplanErgonomics {
  totalSeats: number
  avgCmPerSeat: number | null
  tightTableIds: string[]
  outOfBoundsTableIds: string[]
  overlappingTableIds: string[]
}

export type FloorplanPreset = 'islands' | 'u_shape' | 'rows'

const DEG2RAD = Math.PI / 180

export function round1(v: number): number {
  return Math.round(v * 10) / 10
}

export function round2(v: number): number {
  return Math.round(v * 100) / 100
}

/** Snap an arbitrary angle (degrees) to the nearest 15° step in [0, 345]. */
export function snapAngle15(deg: number): number {
  const norm = ((deg % 360) + 360) % 360
  return (Math.round(norm / 15) * 15) % 360
}

/** Compute real 16:9 TV screen width & height (in meters) from diagonal inches. */
export function tvDimensionsFromInches(inches: number): { width_m: number; height_m: number } {
  const clamped = Math.max(20, Math.min(150, Math.round(inches)))
  const diagM = clamped * 0.0254
  const hyp = Math.hypot(16, 9)
  return {
    width_m: round2((diagM * 16) / hyp),
    height_m: round2((diagM * 9) / hyp),
  }
}

export function isWallMountedKind(kind: FloorplanMarkerKind): boolean {
  return kind === 'door' || kind === 'window' || kind === 'double_window'
}

export interface RoomScalePreset {
  id: 'living' | 'hall' | 'banquet400'
  width_m: number
  depth_m: number
  height_m: number
  tables: number
  tableLength: number
  tableDepth: number
  seatsFront: number
  seatsBack: number
}

export const ROOM_SCALE_PRESETS: readonly RoomScalePreset[] = [
  { id: 'living', width_m: 8, depth_m: 6, height_m: 2.8, tables: 3, tableLength: 2.0, tableDepth: 1.0, seatsFront: 2, seatsBack: 2 },
  { id: 'hall', width_m: 10, depth_m: 10, height_m: 3.2, tables: 6, tableLength: 2.0, tableDepth: 1.0, seatsFront: 2, seatsBack: 2 },
  { id: 'banquet400', width_m: 25, depth_m: 16, height_m: 5.0, tables: 18, tableLength: 2.2, tableDepth: 1.0, seatsFront: 2, seatsBack: 2 },
]

/** Sensible architectural defaults for each marker kind (real meters). */
export function defaultMarkerMetrics(
  kind: FloorplanMarkerKind,
  roomHeightM = 2.8,
  sizeInches?: number | null,
): { width_m: number; depth_m: number; height_m: number; elevation_m: number; size_inches?: number } {
  switch (kind) {
    case 'window':
      return { width_m: 1.4, depth_m: 0.18, height_m: 1.25, elevation_m: 0.95 }
    case 'double_window':
      return { width_m: 2.8, depth_m: 0.18, height_m: 2.15, elevation_m: 0 }
    case 'door':
      return { width_m: 0.95, depth_m: 0.16, height_m: 2.05, elevation_m: 0 }
    case 'projector':
      return { width_m: 0.42, depth_m: 0.36, height_m: 0.18, elevation_m: 0.76 }
    case 'tv': {
      const inches = sizeInches && sizeInches >= 20 ? sizeInches : 65
      const dim = tvDimensionsFromInches(inches)
      return { width_m: dim.width_m, depth_m: 0.12, height_m: dim.height_m, elevation_m: 1.0, size_inches: inches }
    }
    case 'switch':
      return { width_m: 0.48, depth_m: 0.3, height_m: 0.16, elevation_m: 0.76 }
    case 'rack':
      return { width_m: 0.6, depth_m: 0.8, height_m: Math.min(roomHeightM - 0.1, 1.9), elevation_m: 0 }
    case 'power':
      return { width_m: 0.45, depth_m: 0.18, height_m: 0.08, elevation_m: 0 }
    case 'fridge':
      return { width_m: 0.65, depth_m: 0.65, height_m: 1.65, elevation_m: 0 }
    case 'chair':
      return { width_m: 0.55, depth_m: 0.55, height_m: 0.9, elevation_m: 0 }
    case 'coffee_table':
      return { width_m: 1.1, depth_m: 0.6, height_m: 0.45, elevation_m: 0 }
    case 'stage':
      return { width_m: 6.0, depth_m: 3.0, height_m: 0.6, elevation_m: 0 }
    case 'wall':
      return { width_m: 3.5, depth_m: 0.18, height_m: Math.min(roomHeightM, 2.8), elevation_m: 0 }
    case 'pillar':
      return { width_m: 0.4, depth_m: 0.4, height_m: Math.min(roomHeightM, 2.8), elevation_m: 0 }
  }
}

/** Resolve elevation & height on a marker (handles legacy layouts saved before v2). */
export function resolveMarkerElevation(m: FloorplanMarker, roomHeightM: number): {
  height_m: number
  elevation_m: number
} {
  const def = defaultMarkerMetrics(m.kind, roomHeightM, m.size_inches)
  const height_m = m.height_m != null && m.height_m > 0 ? m.height_m : def.height_m
  const elevation_m = m.elevation_m != null && m.elevation_m >= 0 ? m.elevation_m : def.elevation_m
  return {
    height_m: Math.min(height_m, roomHeightM),
    elevation_m: Math.min(elevation_m, Math.max(0, roomHeightM - 0.1)),
  }
}

/** Snap doors & windows neatly onto the closest room wall when within threshold. */
export function snapWallMarker(
  x: number,
  z: number,
  roomWidthM: number,
  roomDepthM: number,
  depthM: number,
  thresholdM = 0.85,
): { x: number; z: number; rotation_deg: number; snapped: boolean } {
  const half = Math.max(0.08, depthM / 2)
  const dNorth = z
  const dSouth = roomDepthM - z
  const dWest = x
  const dEast = roomWidthM - x
  const minD = Math.min(dNorth, dSouth, dWest, dEast)
  if (minD > thresholdM) {
    return { x: round1(x), z: round1(z), rotation_deg: 0, snapped: false }
  }
  if (minD === dNorth) {
    return { x: round1(Math.max(0.4, Math.min(roomWidthM - 0.4, x))), z: round2(half), rotation_deg: 0, snapped: true }
  }
  if (minD === dSouth) {
    return { x: round1(Math.max(0.4, Math.min(roomWidthM - 0.4, x))), z: round2(roomDepthM - half), rotation_deg: 180, snapped: true }
  }
  if (minD === dWest) {
    return { x: round2(half), z: round1(Math.max(0.4, Math.min(roomDepthM - 0.4, z))), rotation_deg: 90, snapped: true }
  }
  return { x: round2(roomWidthM - half), z: round1(Math.max(0.4, Math.min(roomDepthM - 0.4, z))), rotation_deg: 270, snapped: true }
}

/** Rotate local offset (lx, lz) by rotationDeg clockwise in top-down (X right, Z down) coordinates. */
export function localToWorld(
  cx: number,
  cz: number,
  lx: number,
  lz: number,
  rotationDeg: number,
): { x: number; z: number } {
  const rad = rotationDeg * DEG2RAD
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  return {
    x: cx + lx * cos - lz * sin,
    z: cz + lx * sin + lz * cos,
  }
}

/** Axis-aligned bounding box of a rotated table in meters. */
export function tableBounds(t: FloorplanTable): { minX: number; maxX: number; minZ: number; maxZ: number } {
  const hw = t.length_m / 2
  const hd = t.depth_m / 2
  const corners = [
    localToWorld(t.x, t.z, -hw, -hd, t.rotation_deg),
    localToWorld(t.x, t.z, hw, -hd, t.rotation_deg),
    localToWorld(t.x, t.z, hw, hd, t.rotation_deg),
    localToWorld(t.x, t.z, -hw, hd, t.rotation_deg),
  ]
  return {
    minX: Math.min(...corners.map((c) => c.x)),
    maxX: Math.max(...corners.map((c) => c.x)),
    minZ: Math.min(...corners.map((c) => c.z)),
    maxZ: Math.max(...corners.map((c) => c.z)),
  }
}

/** Real physical 16:9 width & height (meters) of a monitor from diagonal inches. */
export function monitorDimsMeters(sizeIn: number, orientation: 'horizontal' | 'vertical' = 'horizontal'): { w: number; h: number } {
  const clamped = Math.max(15, Math.min(65, sizeIn))
  const diagM = clamped * 0.0254
  const w16 = diagM * (16 / Math.sqrt(337))
  const h9 = diagM * (9 / Math.sqrt(337))
  return orientation === 'vertical' ? { w: h9, h: w16 } : { w: w16, h: h9 }
}

/** Total physical width (meters) of a seat's configured monitors (1–2 screens + 2.5 cm gap). */
export function monitorSetupWidthM(
  monitors?: { size_in: number; orientation: 'horizontal' | 'vertical' }[] | null,
): number {
  const list = monitors && monitors.length > 0 ? monitors.slice(0, 2) : [{ size_in: 27, orientation: 'horizontal' as const }]
  const sum = list.reduce((acc, m) => acc + monitorDimsMeters(m.size_in, m.orientation).w, 0)
  return sum + (list.length > 1 ? 0.025 : 0)
}

/** Deterministic seat coordinates & numbering matching backend router_floorplan.seat_catalog(). */
export function computeSeats(tables: FloorplanTable[]): ComputedSeat[] {
  const out: ComputedSeat[] = []
  let num = 1
  const chairOffset = 0.42

  for (const t of tables) {
    const hw = t.length_m / 2
    const hd = t.depth_m / 2
    const deskInsetZ = Math.min(0.24, t.depth_m * 0.28)
    const deskInsetX = Math.min(0.24, t.length_m * 0.25)
    const rotRad = t.rotation_deg * DEG2RAD
    const seatsLeft = t.seats_left ?? 0
    const seatsRight = t.seats_right ?? 0

    // Reserve 45 cm corner clearance when perpendicular end-cap seats exist so
    // side monitors/PC towers never intersect end-cap setups at 90°.
    const cornerPadLeft = seatsLeft > 0 ? Math.min(0.45, t.length_m * 0.22) : 0
    const cornerPadRight = seatsRight > 0 ? Math.min(0.45, t.length_m * 0.22) : 0
    const usableLen = Math.max(0.4, t.length_m - cornerPadLeft - cornerPadRight)
    const startX = -hw + cornerPadLeft

    // Front side (+Z in local table space, player faces -Z)
    if (t.seats_front > 0) {
      const step = usableLen / t.seats_front
      for (let i = 0; i < t.seats_front; i++) {
        const lx = startX + step * (i + 0.5)
        const chair = localToWorld(t.x, t.z, lx, hd + chairOffset, t.rotation_deg)
        const desk = localToWorld(t.x, t.z, lx, hd - deskInsetZ, t.rotation_deg)
        out.push({
          seatKey: `${t.id}:F${i + 1}`,
          seatNumber: num++,
          tableId: t.id,
          tableLabel: t.label,
          side: 'F',
          slotIndex: i + 1,
          chairX: chair.x,
          chairZ: chair.z,
          deskX: desk.x,
          deskZ: desk.z,
          facingRad: rotRad,
        })
      }
    }

    // Back side (-Z in local table space, player faces +Z)
    if (t.seats_back > 0) {
      const step = usableLen / t.seats_back
      for (let i = 0; i < t.seats_back; i++) {
        const lx = startX + step * (i + 0.5)
        const chair = localToWorld(t.x, t.z, lx, -(hd + chairOffset), t.rotation_deg)
        const desk = localToWorld(t.x, t.z, lx, -(hd - deskInsetZ), t.rotation_deg)
        out.push({
          seatKey: `${t.id}:B${i + 1}`,
          seatNumber: num++,
          tableId: t.id,
          tableLabel: t.label,
          side: 'B',
          slotIndex: i + 1,
          chairX: chair.x,
          chairZ: chair.z,
          deskX: desk.x,
          deskZ: desk.z,
          facingRad: rotRad + Math.PI,
        })
      }
    }

    // Left end (-X in local table space, player faces +X)
    if (seatsLeft > 0) {
      const step = t.depth_m / seatsLeft
      for (let i = 0; i < seatsLeft; i++) {
        const lz = -hd + step * (i + 0.5)
        const chair = localToWorld(t.x, t.z, -(hw + chairOffset), lz, t.rotation_deg)
        const desk = localToWorld(t.x, t.z, -(hw - deskInsetX), lz, t.rotation_deg)
        out.push({
          seatKey: `${t.id}:L${i + 1}`,
          seatNumber: num++,
          tableId: t.id,
          tableLabel: t.label,
          side: 'L',
          slotIndex: i + 1,
          chairX: chair.x,
          chairZ: chair.z,
          deskX: desk.x,
          deskZ: desk.z,
          facingRad: rotRad + Math.PI / 2,
        })
      }
    }

    // Right end (+X in local table space, player faces -X)
    if (seatsRight > 0) {
      const step = t.depth_m / seatsRight
      for (let i = 0; i < seatsRight; i++) {
        const lz = -hd + step * (i + 0.5)
        const chair = localToWorld(t.x, t.z, hw + chairOffset, lz, t.rotation_deg)
        const desk = localToWorld(t.x, t.z, hw - deskInsetX, lz, t.rotation_deg)
        out.push({
          seatKey: `${t.id}:R${i + 1}`,
          seatNumber: num++,
          tableId: t.id,
          tableLabel: t.label,
          side: 'R',
          slotIndex: i + 1,
          chairX: chair.x,
          chairZ: chair.z,
          deskX: desk.x,
          deskZ: desk.z,
          facingRad: rotRad - Math.PI / 2,
        })
      }
    }
  }
  return out
}

/** Real-world ergonomics check: cm per player, room bounds & table overlap. */
export function computeErgonomics(
  roomWidthM: number,
  roomDepthM: number,
  tables: FloorplanTable[],
): FloorplanErgonomics {
  const tightTableIds: string[] = []
  const outOfBoundsTableIds: string[] = []
  const overlappingSet = new Set<string>()

  let totalSeats = 0
  let weightedCm = 0

  const boxes = tables.map((t) => ({ id: t.id, box: tableBounds(t) }))

  for (const t of tables) {
    const seatsL = t.seats_left ?? 0
    const seatsR = t.seats_right ?? 0
    const seatsOnLong = t.seats_front + t.seats_back
    const seatsOnEnds = seatsL + seatsR
    const seatsOnTable = seatsOnLong + seatsOnEnds
    totalSeats += seatsOnTable

    let tight = false
    const maxLong = Math.max(t.seats_front, t.seats_back)
    if (maxLong > 0) {
      const cmLong = (t.length_m * 100) / maxLong
      weightedCm += cmLong * seatsOnLong
      if (cmLong < 75) tight = true
    }
    const maxEnd = Math.max(seatsL, seatsR)
    if (maxEnd > 0) {
      const cmEnd = (t.depth_m * 100) / maxEnd
      weightedCm += cmEnd * seatsOnEnds
      if (cmEnd < 75) tight = true
    }
    if (tight) tightTableIds.push(t.id)

    const b = tableBounds(t)
    const eps = 0.02
    if (b.minX < -eps || b.minZ < -eps || b.maxX > roomWidthM + eps || b.maxZ > roomDepthM + eps) {
      outOfBoundsTableIds.push(t.id)
    }
  }

  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i].box
      const b = boxes[j].box
      const sep = 0.02
      if (a.minX < b.maxX - sep && a.maxX > b.minX + sep && a.minZ < b.maxZ - sep && a.maxZ > b.minZ + sep) {
        overlappingSet.add(boxes[i].id)
        overlappingSet.add(boxes[j].id)
      }
    }
  }

  return {
    totalSeats,
    avgCmPerSeat: totalSeats > 0 ? Math.round(weightedCm / totalSeats) : null,
    tightTableIds,
    outOfBoundsTableIds,
    overlappingTableIds: Array.from(overlappingSet),
  }
}

/** Auto-generate a clean starter table layout inside the room's exact dimensions. */
export function generatePresetLayout(
  preset: FloorplanPreset,
  roomWidthM: number,
  roomDepthM: number,
  tableCount: number,
  tableLengthM: number,
  tableDepthM: number,
  seatWidthM: number,
): FloorplanTable[] {
  const count = Math.max(1, Math.min(20, Math.round(tableCount)))
  const len = Math.max(0.8, Math.min(roomWidthM - 0.6, round2(tableLengthM)))
  const dep = Math.max(0.6, Math.min(3.0, round2(tableDepthM)))
  const seatsPerSide = Math.max(1, Math.floor(len / Math.max(0.55, seatWidthM)))

  const tables: FloorplanTable[] = []

  if (preset === 'islands') {
    const cols = count <= 2 ? count : Math.ceil(Math.sqrt(count))
    const rows = Math.ceil(count / cols)
    const stepX = roomWidthM / (cols + 1)
    const stepZ = roomDepthM / (rows + 1)
    for (let i = 0; i < count; i++) {
      const col = i % cols
      const row = Math.floor(i / cols)
      tables.push({
        id: `t${i + 1}`,
        label: `Table ${i + 1}`,
        x: round1(stepX * (col + 1)),
        z: round1(stepZ * (row + 1)),
        length_m: len,
        depth_m: Math.max(dep, 1.1),
        rotation_deg: 0,
        seats_front: seatsPerSide,
        seats_back: seatsPerSide,
        seats_left: 0,
        seats_right: 0,
      })
    }
    return tables
  }

  if (preset === 'u_shape') {
    const margin = Math.max(0.45, dep / 2 + 0.15)
    const topLen = Math.min(len, Math.max(1.2, roomWidthM - 2 * dep - 1.0))
    const sideLen = Math.min(len, Math.max(1.2, roomDepthM - dep - 1.4))
    const topSeats = Math.max(1, Math.floor(topLen / Math.max(0.55, seatWidthM)))
    const sideSeats = Math.max(1, Math.floor(sideLen / Math.max(0.55, seatWidthM)))

    tables.push({
      id: 't1',
      label: 'Table 1',
      x: round1(roomWidthM / 2),
      z: round1(margin),
      length_m: round2(topLen),
      depth_m: dep,
      rotation_deg: 0,
      seats_front: topSeats,
      seats_back: 0,
      seats_left: 0,
      seats_right: 0,
    })
    if (count >= 2) {
      tables.push({
        id: 't2',
        label: 'Table 2',
        x: round1(margin),
        z: round1(roomDepthM * 0.56),
        length_m: round2(sideLen),
        depth_m: dep,
        rotation_deg: 270,
        seats_front: sideSeats,
        seats_back: 0,
        seats_left: 0,
        seats_right: 0,
      })
    }
    if (count >= 3) {
      tables.push({
        id: 't3',
        label: 'Table 3',
        x: round1(roomWidthM - margin),
        z: round1(roomDepthM * 0.56),
        length_m: round2(sideLen),
        depth_m: dep,
        rotation_deg: 90,
        seats_front: sideSeats,
        seats_back: 0,
        seats_left: 0,
        seats_right: 0,
      })
    }
    for (let i = 3; i < count; i++) {
      tables.push({
        id: `t${i + 1}`,
        label: `Table ${i + 1}`,
        x: round1(roomWidthM / 2),
        z: round1(Math.min(roomDepthM - margin, roomDepthM * 0.55 + (i - 3) * 1.4)),
        length_m: round2(Math.min(len, roomWidthM * 0.45)),
        depth_m: dep,
        rotation_deg: 0,
        seats_front: Math.max(1, Math.floor(Math.min(len, roomWidthM * 0.45) / Math.max(0.55, seatWidthM))),
        seats_back: 0,
        seats_left: 0,
        seats_right: 0,
      })
    }
    return tables
  }

  // Parallel rows
  const stepZ = roomDepthM / (count + 1)
  for (let i = 0; i < count; i++) {
    tables.push({
      id: `t${i + 1}`,
      label: `Table ${i + 1}`,
      x: round1(roomWidthM / 2),
      z: round1(stepZ * (i + 1)),
      length_m: len,
      depth_m: dep,
      rotation_deg: 0,
      seats_front: seatsPerSide,
      seats_back: 0,
      seats_left: 0,
      seats_right: 0,
    })
  }
  return tables
}
