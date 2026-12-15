import { describe, it, expect } from 'vitest'
import {
  ROOM_SCALE_PRESETS,
  computeErgonomics,
  computeSeats,
  defaultMarkerMetrics,
  generatePresetLayout,
  isWallMountedKind,
  snapAngle15,
  snapWallMarker,
  tvDimensionsFromInches,
} from './floorplanGeometry'
import { FloorplanMarkerKind, FloorplanTable } from '../types'

describe('floorplanGeometry', () => {
  it('computes deterministic seat numbers across all 4 sides (F, B, L, R)', () => {
    const tables: FloorplanTable[] = [
      {
        id: 't1',
        label: 'Îlot A',
        x: 4,
        z: 3,
        length_m: 2.4,
        depth_m: 1.2,
        rotation_deg: 0,
        seats_front: 2,
        seats_back: 2,
        seats_left: 1,
        seats_right: 1,
      },
    ]
    const seats = computeSeats(tables)
    expect(seats).toHaveLength(6)
    expect(seats.map((s) => s.seatKey)).toEqual([
      't1:F1',
      't1:F2',
      't1:B1',
      't1:B2',
      't1:L1',
      't1:R1',
    ])
    expect(seats.map((s) => s.seatNumber)).toEqual([1, 2, 3, 4, 5, 6])
    expect(seats[0].chairZ).toBeGreaterThan(3.6)
    expect(seats[2].chairZ).toBeLessThan(2.4)
    expect(seats[4].chairX).toBeLessThan(2.8)
    expect(seats[5].chairX).toBeGreaterThan(5.2)
  })

  it('snaps angles to 15° steps and snaps doors/windows to the nearest wall', () => {
    expect(snapAngle15(23)).toBe(30)
    expect(snapAngle15(-14)).toBe(345)
    expect(snapAngle15(358)).toBe(0)

    const north = snapWallMarker(4.0, 0.3, 8.0, 6.0, 0.18)
    expect(north.snapped).toBe(true)
    expect(north.rotation_deg).toBe(0)
    expect(north.z).toBeCloseTo(0.09, 2)

    const east = snapWallMarker(7.7, 3.0, 8.0, 6.0, 0.18)
    expect(east.snapped).toBe(true)
    expect(east.rotation_deg).toBe(270)
    expect(east.x).toBeCloseTo(7.91, 2)
  })

  it('detects tight seats, out-of-bounds, and overlapping tables', () => {
    const tables: FloorplanTable[] = [
      { id: 't1', label: 'Tight', x: 2, z: 2, length_m: 1.8, depth_m: 0.8, rotation_deg: 0, seats_front: 3, seats_back: 0 },
      { id: 't2', label: 'Overlap', x: 2.2, z: 2.1, length_m: 1.8, depth_m: 0.8, rotation_deg: 0, seats_front: 2, seats_back: 0 },
      { id: 't3', label: 'Outside', x: 7.8, z: 3, length_m: 2.0, depth_m: 0.8, rotation_deg: 0, seats_front: 2, seats_back: 0 },
    ]
    const erg = computeErgonomics(8.0, 6.0, tables)
    expect(erg.totalSeats).toBe(7)
    expect(erg.tightTableIds).toEqual(['t1'])
    expect(erg.overlappingTableIds).toEqual(['t1', 't2'])
    expect(erg.outOfBoundsTableIds).toEqual(['t3'])
  })

  it('generates clean starter presets inside room bounds', () => {
    for (const preset of ['islands', 'u_shape', 'rows'] as const) {
      const layout = generatePresetLayout(preset, 8.5, 6.0, 3, 2.4, 0.8, 0.8)
      expect(layout).toHaveLength(3)
      const erg = computeErgonomics(8.5, 6.0, layout)
      expect(erg.totalSeats).toBeGreaterThanOrEqual(6)
      expect(erg.outOfBoundsTableIds).toEqual([])
    }
  })

  it('computes 16:9 TV dimensions from diagonal inches and covers all 14 marker kinds + 400m² preset', () => {
    const tv65 = tvDimensionsFromInches(65)
    expect(tv65.width_m).toBeCloseTo(1.44, 2)
    expect(tv65.height_m).toBeCloseTo(0.81, 2)

    expect(isWallMountedKind('door')).toBe(true)
    expect(isWallMountedKind('window')).toBe(true)
    expect(isWallMountedKind('double_window')).toBe(true)
    expect(isWallMountedKind('stage')).toBe(false)

    const allKinds: FloorplanMarkerKind[] = [
      'door', 'window', 'double_window', 'switch', 'rack', 'projector', 'tv',
      'power', 'fridge', 'pillar', 'wall', 'chair', 'coffee_table', 'stage',
    ]
    for (const k of allKinds) {
      const m = defaultMarkerMetrics(k, 5.0)
      expect(m.width_m).toBeGreaterThan(0)
      expect(m.depth_m).toBeGreaterThan(0)
      expect(m.height_m).toBeGreaterThan(0)
    }

    const banquet = ROOM_SCALE_PRESETS.find((p) => p.id === 'banquet400')
    expect(banquet).toBeDefined()
    expect(banquet!.width_m * banquet!.depth_m).toBe(400)
  })
})
