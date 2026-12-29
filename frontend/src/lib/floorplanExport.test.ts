import { describe, expect, it } from 'vitest'
import {
  FLOORPLAN_JSON_SCHEMA,
  parseFloorplanJson,
  serializeFloorplanJson,
  slugifyFloorplanName,
} from './floorplanExport'

describe('floorplanExport', () => {
  it('round-trips a valid floorplan layout cleanly', () => {
    const payload = {
      room_width_m: 10.5,
      room_depth_m: 7.2,
      room_height_m: 3.0,
      seat_width_m: 0.9,
      tables: [
        {
          id: 't1',
          label: 'Alpha Row',
          x: 5.0,
          z: 3.5,
          length_m: 3.6,
          depth_m: 1.2,
          rotation_deg: 90,
          seats_front: 4,
          seats_back: 4,
          seats_left: 0,
          seats_right: 0,
        },
      ],
      markers: [
        {
          id: 'm1',
          kind: 'switch' as const,
          label: '24p Gigabit',
          x: 1.0,
          z: 1.0,
          width_m: 0.5,
          depth_m: 0.3,
          height_m: null,
          elevation_m: null,
          size_inches: null,
          rotation_deg: 0,
        },
      ],
    }

    const raw = serializeFloorplanJson(payload, "C'est La LAN #2")
    const doc = JSON.parse(raw)
    expect(doc.schema).toBe(FLOORPLAN_JSON_SCHEMA)
    expect(doc.event_title).toBe("C'est La LAN #2")

    const restored = parseFloorplanJson(raw)
    expect(restored).toEqual(payload)
  })

  it('clamps out-of-range values, deduplicates IDs, and drops unknown marker kinds', () => {
    const restored = parseFloorplanJson(
      JSON.stringify({
        room_width_m: 999,
        room_depth_m: -5,
        room_height_m: 40,
        seat_width_m: 0.1,
        tables: [
          { id: 'bad id!', label: '  ', x: -2, z: 80, length_m: 0.1, depth_m: 9, rotation_deg: -90, seats_front: 50 },
          { id: 't1', label: 'Second', x: 3, z: 3, length_m: 2, depth_m: 1, rotation_deg: 450, seats_front: 2 },
        ],
        markers: [
          { id: 'm1', kind: 'unknown_thing', x: 1, z: 1, width_m: 1, depth_m: 1, rotation_deg: 0 },
          { id: 'm1', kind: 'projector', label: 'VP', x: 2, z: 2, width_m: 0.4, depth_m: 0.3, rotation_deg: 180 },
        ],
      }),
    )

    expect(restored.room_width_m).toBe(50)
    expect(restored.room_depth_m).toBe(2)
    expect(restored.room_height_m).toBe(12)
    expect(restored.seat_width_m).toBe(0.6)
    expect(restored.tables).toHaveLength(2)
    expect(restored.tables[0].id).toBe('t1')
    expect(restored.tables[1].id).not.toBe('t1')
    expect(restored.tables[0].rotation_deg).toBe(270)
    expect(restored.tables[1].rotation_deg).toBe(90)
    expect(restored.tables[0].seats_front).toBe(20)
    expect(restored.markers).toHaveLength(1)
    expect(restored.markers[0].kind).toBe('projector')
  })

  it('throws cleanly on malformed JSON or missing tables', () => {
    expect(() => parseFloorplanJson('not json')).toThrow()
    expect(() => parseFloorplanJson('{}')).toThrow()
  })

  it('slugifies accented event titles for filenames', () => {
    expect(slugifyFloorplanName("LAN d'Été — Salle Nord #1")).toBe('lan-d-ete-salle-nord-1')
  })
})
