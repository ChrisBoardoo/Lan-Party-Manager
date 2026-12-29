import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ZoomIn, ZoomOut, RotateCcw } from 'lucide-react'
import {
  FloorplanMarker,
  FloorplanMarkerKind,
  FloorplanSeatBooking,
  FloorplanTable,
} from '../../types'
import { LIVE_STATUS_BY_ID } from '../../lib/liveStatus'
import {
  ComputedSeat,
  FloorplanErgonomics,
  isWallMountedKind,
  resolveMarkerElevation,
  round1,
  snapAngle15,
  snapWallMarker,
} from '../../lib/floorplanGeometry'

interface Floorplan2DBlueprintProps {
  roomWidthM: number
  roomDepthM: number
  roomHeightM: number
  tables: FloorplanTable[]
  markers: FloorplanMarker[]
  seats: ComputedSeat[]
  bookingsByKey: Map<string, FloorplanSeatBooking>
  ergonomics: FloorplanErgonomics
  currentUserId?: number
  editMode: boolean
  fullscreen?: boolean
  selectedTableId: string | null
  selectedMarkerId: string | null
  selectedSeatKey: string | null
  onSelectTable: (id: string | null) => void
  onSelectMarker: (id: string | null) => void
  onSeatClick: (seat: ComputedSeat) => void
  onUpdateTable: (id: string, patch: Partial<FloorplanTable>) => void
  onUpdateMarker: (id: string, patch: Partial<FloorplanMarker>) => void
  /** Optional ref populated with the rendered SVG root for blueprint .svg export. */
  exportSvgRef?: React.MutableRefObject<SVGSVGElement | null>
}

const MARKER_STYLE: Record<FloorplanMarkerKind, { color: string; short: string }> = {
  door: { color: '#10B981', short: 'DOOR' },
  window: { color: '#38BDF8', short: 'WIN' },
  double_window: { color: '#0EA5E9', short: 'BAY' },
  switch: { color: '#3B82F6', short: 'NET' },
  rack: { color: '#6366F1', short: 'RACK' },
  projector: { color: '#A855F7', short: 'VP' },
  tv: { color: '#22D3EE', short: 'TV' },
  power: { color: '#F59E0B', short: 'PWR' },
  fridge: { color: '#06B6D4', short: 'COOL' },
  chair: { color: '#94A3B8', short: 'CHR' },
  coffee_table: { color: '#FB923C', short: 'LOW' },
  stage: { color: '#FF3D00', short: 'STAGE' },
  wall: { color: '#A1A1AA', short: 'WALL' },
  pillar: { color: '#71717A', short: 'COL' },
}

type DragState =
  | { mode: 'move'; kind: 'table' | 'marker'; id: string; offsetX: number; offsetZ: number }
  | { mode: 'rotate'; kind: 'table' | 'marker'; id: string; cx: number; cz: number }
  | { mode: 'pan'; startClientX: number; startClientY: number; startPanX: number; startPanZ: number }

export default function Floorplan2DBlueprint({
  roomWidthM,
  roomDepthM,
  roomHeightM,
  tables,
  markers,
  seats,
  bookingsByKey,
  ergonomics,
  currentUserId,
  editMode,
  fullscreen = false,
  selectedTableId,
  selectedMarkerId,
  selectedSeatKey,
  onSelectTable,
  onSelectMarker,
  onSeatClick,
  onUpdateTable,
  onUpdateMarker,
  exportSvgRef,
}: Floorplan2DBlueprintProps) {
  const { t } = useTranslation()
  const svgRef = useRef<SVGSVGElement>(null)
  useEffect(() => {
    if (!exportSvgRef) return
    exportSvgRef.current = svgRef.current
    return () => {
      exportSvgRef.current = null
    }
  }, [exportSvgRef])
  const [drag, setDrag] = useState<DragState | null>(null)
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState<{ x: number; z: number }>({ x: 0, z: 0 })

  const pad = Math.max(0.85, Math.min(1.6, Math.max(roomWidthM, roomDepthM) * 0.05))
  const baseVbW = roomWidthM + pad * 2
  const baseVbH = roomDepthM + pad * 2
  const vbW = baseVbW / zoom
  const vbH = baseVbH / zoom
  const vbX = -pad + (baseVbW - vbW) / 2 + pan.x
  const vbZ = -pad + (baseVbH - vbH) / 2 + pan.z

  const gridStep = Math.max(roomWidthM, roomDepthM) > 18 ? 2 : 1
  const gridLinesX = useMemo(() => {
    const out: number[] = []
    for (let x = 0; x <= roomWidthM + 0.001; x += gridStep) out.push(round1(x))
    return out
  }, [roomWidthM, gridStep])

  const gridLinesZ = useMemo(() => {
    const out: number[] = []
    for (let z = 0; z <= roomDepthM + 0.001; z += gridStep) out.push(round1(z))
    return out
  }, [roomDepthM, gridStep])

  const clientToMeters = (clientX: number, clientY: number) => {
    const svg = svgRef.current
    if (!svg) return { x: 0, z: 0 }
    const rect = svg.getBoundingClientRect()
    // Respect preserveAspectRatio="xMidYMid meet" + active zoom/pan viewBox
    const scale = Math.min(rect.width / vbW, rect.height / vbH)
    const renderedW = vbW * scale
    const renderedH = vbH * scale
    const offsetLeft = rect.left + (rect.width - renderedW) / 2
    const offsetTop = rect.top + (rect.height - renderedH) / 2
    return {
      x: vbX + (clientX - offsetLeft) / scale,
      z: vbZ + (clientY - offsetTop) / scale,
    }
  }

  const clampZoom = (z: number) => Math.max(0.75, Math.min(5, Math.round(z * 100) / 100))

  const handleWheel = (e: React.WheelEvent<SVGSVGElement>) => {
    if (!e.ctrlKey && !fullscreen && Math.max(roomWidthM, roomDepthM) <= 12 && zoom === 1) {
      return
    }
    e.preventDefault()
    const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18
    setZoom((prev) => {
      const next = clampZoom(prev * factor)
      if (next <= 1) setPan({ x: 0, z: 0 })
      return next
    })
  }

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!drag) return
    if (drag.mode === 'pan') {
      e.preventDefault()
      const svg = svgRef.current
      if (!svg) return
      const rect = svg.getBoundingClientRect()
      const scale = Math.min(rect.width / vbW, rect.height / vbH)
      const dxM = (e.clientX - drag.startClientX) / scale
      const dzM = (e.clientY - drag.startClientY) / scale
      setPan({ x: drag.startPanX - dxM, z: drag.startPanZ - dzM })
      return
    }
    if (!editMode) return
    e.preventDefault()
    const pt = clientToMeters(e.clientX, e.clientY)

    if (drag.mode === 'rotate') {
      // Handle sits at local (0, -offset) => north (-Z), so angle from -Z clockwise:
      const rawDeg = (Math.atan2(pt.x - drag.cx, -(pt.z - drag.cz)) * 180) / Math.PI
      const snapped = snapAngle15(rawDeg)
      if (drag.kind === 'table') {
        onUpdateTable(drag.id, { rotation_deg: snapped })
      } else {
        onUpdateMarker(drag.id, { rotation_deg: snapped })
      }
      return
    }

    const rawX = Math.max(0.1, Math.min(roomWidthM - 0.1, pt.x - drag.offsetX))
    const rawZ = Math.max(0.1, Math.min(roomDepthM - 0.1, pt.z - drag.offsetZ))

    if (drag.kind === 'table') {
      onUpdateTable(drag.id, { x: round1(rawX), z: round1(rawZ) })
    } else {
      const mk = markers.find((m) => m.id === drag.id)
      if (mk && isWallMountedKind(mk.kind)) {
        const snapped = snapWallMarker(rawX, rawZ, roomWidthM, roomDepthM, mk.depth_m)
        if (snapped.snapped) {
          onUpdateMarker(drag.id, {
            x: snapped.x,
            z: snapped.z,
            rotation_deg: snapped.rotation_deg,
          })
          return
        }
      }
      onUpdateMarker(drag.id, { x: round1(rawX), z: round1(rawZ) })
    }
  }

  const handlePointerUp = () => {
    if (drag) setDrag(null)
  }

  const warnSet = useMemo(
    () =>
      new Set([
        ...ergonomics.tightTableIds,
        ...ergonomics.outOfBoundsTableIds,
        ...ergonomics.overlappingTableIds,
      ]),
    [ergonomics],
  )

  const renderSeatButton = (
    cx: number,
    cy: number,
    symbol: '+' | '−',
    disabled: boolean,
    onClick: () => void,
  ) => (
    <g
      transform={`translate(${cx}, ${cy})`}
      className={disabled ? 'opacity-30 pointer-events-none' : 'cursor-pointer'}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation()
        if (!disabled) onClick()
      }}
    >
      <circle
        cx={0}
        cy={0}
        r={0.17}
        fill="#0B0B0F"
        stroke={symbol === '+' ? '#FF3D00' : '#71717A'}
        strokeWidth={0.03}
      />
      <text
        x={0}
        y={0.06}
        textAnchor="middle"
        fill={symbol === '+' ? '#FF3D00' : '#E4E4E7'}
        fontSize={0.22}
        fontWeight={800}
        fontFamily="JetBrains Mono, monospace"
      >
        {symbol}
      </text>
    </g>
  )

  return (
    <div className={`relative w-full ${fullscreen ? 'h-full' : ''} bg-[#070709] border border-border overflow-hidden select-none`}>
      <svg
        ref={svgRef}
        viewBox={`${vbX} ${vbZ} ${vbW} ${vbH}`}
        className={`w-full ${fullscreen ? 'h-full' : 'h-[380px] sm:h-[520px]'} touch-none block ${zoom > 1 ? 'cursor-grab active:cursor-grabbing' : ''}`}
        onWheel={handleWheel}
        onPointerDown={(e) => {
          if (e.target === svgRef.current && (zoom > 1 || e.button === 1)) {
            ;(e.target as Element).setPointerCapture?.(e.pointerId)
            setDrag({
              mode: 'pan',
              startClientX: e.clientX,
              startClientY: e.clientY,
              startPanX: pan.x,
              startPanZ: pan.z,
            })
          }
        }}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={handlePointerUp}
        onClick={(e) => {
          if (e.target === svgRef.current) {
            onSelectTable(null)
            onSelectMarker(null)
          }
        }}
      >
        <defs>
          <pattern id="lpm-subgrid" width="0.5" height="0.5" patternUnits="userSpaceOnUse">
            <path d="M 0.5 0 L 0 0 0 0.5" fill="none" stroke="rgba(255,255,255,0.035)" strokeWidth="0.015" />
          </pattern>
        </defs>

        {/* Room interior floor */}
        <rect x={0} y={0} width={roomWidthM} height={roomDepthM} fill="#0B0B0F" />
        <rect x={0} y={0} width={roomWidthM} height={roomDepthM} fill="url(#lpm-subgrid)" />

        {/* 1m architectural grid */}
        {gridLinesX.map((x) => (
          <g key={`gx-${x}`}>
            <line x1={x} y1={0} x2={x} y2={roomDepthM} stroke="rgba(255,255,255,0.08)" strokeWidth={0.02} />
            <text
              x={x}
              y={-0.18}
              textAnchor="middle"
              fill="#71717A"
              fontSize={0.22}
              fontFamily="JetBrains Mono, monospace"
            >
              {x}m
            </text>
          </g>
        ))}
        {gridLinesZ.map((z) => (
          <g key={`gz-${z}`}>
            <line x1={0} y1={z} x2={roomWidthM} y2={z} stroke="rgba(255,255,255,0.08)" strokeWidth={0.02} />
            <text
              x={-0.16}
              y={z + 0.07}
              textAnchor="end"
              fill="#71717A"
              fontSize={0.22}
              fontFamily="JetBrains Mono, monospace"
            >
              {z}m
            </text>
          </g>
        ))}

        {/* Room perimeter walls (Tron orange rail) */}
        <rect
          x={0}
          y={0}
          width={roomWidthM}
          height={roomDepthM}
          fill="none"
          stroke="#FF3D00"
          strokeWidth={0.055}
          strokeOpacity={0.85}
        />

        {/* Room dimension callout */}
        <text
          x={roomWidthM / 2}
          y={roomDepthM + 0.48}
          textAnchor="middle"
          fill="#FF3D00"
          fontSize={0.25}
          fontWeight={700}
          fontFamily="JetBrains Mono, monospace"
        >
          {roomWidthM.toFixed(1)} m × {roomDepthM.toFixed(1)} m · H {roomHeightM.toFixed(1)} m
        </text>

        {/* Markers (doors, windows, switch, projector, power, fridge, pillar) */}
        {markers.map((m) => {
          const st = MARKER_STYLE[m.kind]
          const isSelected = selectedMarkerId === m.id
          const { elevation_m } = resolveMarkerElevation(m, roomHeightM)
          const rotHandleDist = Math.max(m.depth_m / 2 + 0.42, 0.55)
          return (
            <g
              key={m.id}
              transform={`translate(${m.x}, ${m.z}) rotate(${m.rotation_deg})`}
              className={editMode ? 'cursor-grab active:cursor-grabbing' : ''}
              onPointerDown={(e) => {
                if (!editMode) return
                e.stopPropagation()
                ;(e.target as Element).setPointerCapture?.(e.pointerId)
                const pt = clientToMeters(e.clientX, e.clientY)
                onSelectMarker(m.id)
                onSelectTable(null)
                setDrag({ mode: 'move', kind: 'marker', id: m.id, offsetX: pt.x - m.x, offsetZ: pt.z - m.z })
              }}
              onClick={(e) => {
                if (!editMode) return
                e.stopPropagation()
                onSelectMarker(m.id)
                onSelectTable(null)
              }}
            >
              {/* Projector beam direction preview in 2D */}
              {m.kind === 'projector' && (
                <polygon
                  points={`0,${m.depth_m / 2} -0.7,${m.depth_m / 2 + 1.8} 0.7,${m.depth_m / 2 + 1.8}`}
                  fill="#A855F7"
                  fillOpacity={0.14}
                  stroke="#A855F7"
                  strokeOpacity={0.35}
                  strokeWidth={0.02}
                  className="pointer-events-none"
                />
              )}

              <rect
                x={-m.width_m / 2}
                y={-m.depth_m / 2}
                width={m.width_m}
                height={m.depth_m}
                fill={st.color}
                fillOpacity={m.kind === 'window' || m.kind === 'double_window' ? 0.35 : m.kind === 'stage' ? 0.14 : m.kind === 'wall' ? 0.55 : 0.22}
                stroke={isSelected ? '#FFFFFF' : st.color}
                strokeWidth={isSelected ? 0.055 : 0.035}
                strokeDasharray={m.kind === 'stage' ? '0.2 0.1' : undefined}
              />
              {/* Glass pane center line for windows & sliding bay windows */}
              {(m.kind === 'window' || m.kind === 'double_window') && (
                <>
                  <line
                    x1={-m.width_m / 2}
                    y1={0}
                    x2={m.width_m / 2}
                    y2={0}
                    stroke="#E0F2FE"
                    strokeWidth={0.025}
                  />
                  {m.kind === 'double_window' && (
                    <line x1={0} y1={-m.depth_m / 2} x2={0} y2={m.depth_m / 2} stroke="#E0F2FE" strokeWidth={0.04} />
                  )}
                </>
              )}
              <text
                x={0}
                y={0.06}
                textAnchor="middle"
                fill={m.kind === 'window' || m.kind === 'double_window' ? '#E0F2FE' : st.color}
                fontSize={0.16}
                fontWeight={700}
                fontFamily="JetBrains Mono, monospace"
              >
                {m.kind === 'projector'
                  ? `${m.label || st.short} · ${elevation_m.toFixed(1)}m`
                  : m.kind === 'tv' && m.size_inches
                    ? `${m.label || st.short} ${m.size_inches}"`
                    : m.kind === 'stage'
                      ? `${m.label || st.short} · H ${(m.height_m ?? 0.6).toFixed(1)}m`
                      : m.label || st.short}
              </text>

              {/* Visual rotation handle on selected marker */}
              {editMode && isSelected && (
                <g
                  className="cursor-ew-resize"
                  onPointerDown={(e) => {
                    e.stopPropagation()
                    ;(e.target as Element).setPointerCapture?.(e.pointerId)
                    setDrag({ mode: 'rotate', kind: 'marker', id: m.id, cx: m.x, cz: m.z })
                  }}
                >
                  <line x1={0} y1={-m.depth_m / 2} x2={0} y2={-rotHandleDist} stroke="#FF3D00" strokeWidth={0.03} />
                  <circle cx={0} cy={-rotHandleDist} r={0.14} fill="#FF3D00" stroke="#FFFFFF" strokeWidth={0.03} />
                  <text
                    x={0}
                    y={-rotHandleDist - 0.2}
                    textAnchor="middle"
                    fill="#FF3D00"
                    fontSize={0.16}
                    fontWeight={700}
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {m.rotation_deg}°
                  </text>
                </g>
              )}
            </g>
          )
        })}

        {/* Tables */}
        {tables.map((tbl) => {
          const isSelected = selectedTableId === tbl.id
          const hasWarn = warnSet.has(tbl.id)
          const hw = tbl.length_m / 2
          const hd = tbl.depth_m / 2
          const rotHandleDist = hd + 0.58
          const seatsL = tbl.seats_left ?? 0
          const seatsR = tbl.seats_right ?? 0

          return (
            <g
              key={tbl.id}
              transform={`translate(${tbl.x}, ${tbl.z}) rotate(${tbl.rotation_deg})`}
              className={editMode ? 'cursor-grab active:cursor-grabbing' : ''}
              onPointerDown={(e) => {
                if (!editMode) return
                e.stopPropagation()
                ;(e.target as Element).setPointerCapture?.(e.pointerId)
                const pt = clientToMeters(e.clientX, e.clientY)
                onSelectTable(tbl.id)
                onSelectMarker(null)
                setDrag({ mode: 'move', kind: 'table', id: tbl.id, offsetX: pt.x - tbl.x, offsetZ: pt.z - tbl.z })
              }}
              onClick={(e) => {
                if (!editMode) return
                e.stopPropagation()
                onSelectTable(tbl.id)
                onSelectMarker(null)
              }}
            >
              <rect
                x={-hw}
                y={-hd}
                width={tbl.length_m}
                height={tbl.depth_m}
                fill="#17171D"
                stroke={isSelected ? '#FF3D00' : hasWarn ? '#F59E0B' : '#3F3F46'}
                strokeWidth={isSelected ? 0.06 : 0.035}
              />
              <text
                x={0}
                y={-0.04}
                textAnchor="middle"
                fill="#FAFAFA"
                fontSize={0.21}
                fontWeight={700}
                fontFamily="JetBrains Mono, monospace"
              >
                {tbl.label}
              </text>
              <text
                x={0}
                y={0.18}
                textAnchor="middle"
                fill="#71717A"
                fontSize={0.15}
                fontFamily="JetBrains Mono, monospace"
              >
                {tbl.length_m.toFixed(1)}×{tbl.depth_m.toFixed(1)}m · {tbl.rotation_deg}°
              </text>

              {/* Selected table: visual rotation handle + inline 4-side seat +/- buttons */}
              {editMode && isSelected && (
                <>
                  {/* Rotation handle */}
                  <g
                    className="cursor-ew-resize"
                    onPointerDown={(e) => {
                      e.stopPropagation()
                      ;(e.target as Element).setPointerCapture?.(e.pointerId)
                      setDrag({ mode: 'rotate', kind: 'table', id: tbl.id, cx: tbl.x, cz: tbl.z })
                    }}
                  >
                    <line x1={0} y1={-hd} x2={0} y2={-rotHandleDist} stroke="#FF3D00" strokeWidth={0.035} />
                    <circle cx={0} cy={-rotHandleDist} r={0.16} fill="#FF3D00" stroke="#FFFFFF" strokeWidth={0.035} />
                  </g>

                  {/* Front (+Z) seat +/- */}
                  {renderSeatButton(0.22, hd + 0.12, '+', tbl.seats_front >= 20, () =>
                    onUpdateTable(tbl.id, { seats_front: Math.min(20, tbl.seats_front + 1) }),
                  )}
                  {renderSeatButton(-0.22, hd + 0.12, '−', tbl.seats_front <= 0, () =>
                    onUpdateTable(tbl.id, { seats_front: Math.max(0, tbl.seats_front - 1) }),
                  )}

                  {/* Back (-Z) seat +/- */}
                  {renderSeatButton(0.45, -hd - 0.12, '+', tbl.seats_back >= 20, () =>
                    onUpdateTable(tbl.id, { seats_back: Math.min(20, tbl.seats_back + 1) }),
                  )}
                  {renderSeatButton(-0.45, -hd - 0.12, '−', tbl.seats_back <= 0, () =>
                    onUpdateTable(tbl.id, { seats_back: Math.max(0, tbl.seats_back - 1) }),
                  )}

                  {/* Left (-X) end seat +/- */}
                  {renderSeatButton(-hw - 0.12, -0.2, '+', seatsL >= 6, () =>
                    onUpdateTable(tbl.id, { seats_left: Math.min(6, seatsL + 1) }),
                  )}
                  {renderSeatButton(-hw - 0.12, 0.2, '−', seatsL <= 0, () =>
                    onUpdateTable(tbl.id, { seats_left: Math.max(0, seatsL - 1) }),
                  )}

                  {/* Right (+X) end seat +/- */}
                  {renderSeatButton(hw + 0.12, -0.2, '+', seatsR >= 6, () =>
                    onUpdateTable(tbl.id, { seats_right: Math.min(6, seatsR + 1) }),
                  )}
                  {renderSeatButton(hw + 0.12, 0.2, '−', seatsR <= 0, () =>
                    onUpdateTable(tbl.id, { seats_right: Math.max(0, seatsR - 1) }),
                  )}
                </>
              )}
            </g>
          )
        })}

        {/* Seats (clickable pads + occupant initials) */}
        {seats.map((seat) => {
          const booking = bookingsByKey.get(seat.seatKey)
          const isMine = !!booking && booking.user_id === currentUserId
          const isSelected = selectedSeatKey === seat.seatKey
          const fill = isMine ? '#10B981' : booking ? '#FF3D00' : '#14141A'
          const stroke = isSelected ? '#FFFFFF' : isMine ? '#34D399' : booking ? '#FF6A3D' : '#38BDF8'
          return (
            <g
              key={seat.seatKey}
              transform={`translate(${seat.chairX}, ${seat.chairZ})`}
              className="cursor-pointer"
              onClick={(e) => {
                e.stopPropagation()
                onSeatClick(seat)
              }}
            >
              <circle
                cx={0}
                cy={0}
                r={0.26}
                fill={fill}
                fillOpacity={booking ? 0.92 : 0.85}
                stroke={stroke}
                strokeWidth={isSelected ? 0.06 : 0.035}
              />
              {booking?.live_status && (
                <circle
                  cx={0.2}
                  cy={-0.2}
                  r={0.075}
                  fill={LIVE_STATUS_BY_ID[booking.live_status]?.dotColor ?? '#34D399'}
                  stroke="#0A0A0A"
                  strokeWidth={0.025}
                />
              )}
              <text
                x={0}
                y={0.07}
                textAnchor="middle"
                fill={booking ? '#0A0A0A' : '#E4E4E7'}
                fontSize={0.18}
                fontWeight={800}
                fontFamily="JetBrains Mono, monospace"
              >
                {booking ? booking.username.slice(0, 2).toUpperCase() : seat.seatNumber}
              </text>
              {booking && (
                <text
                  x={0}
                  y={0.43}
                  textAnchor="middle"
                  fill={isMine ? '#34D399' : '#FAFAFA'}
                  fontSize={0.15}
                  fontWeight={700}
                  fontFamily="JetBrains Mono, monospace"
                >
                  {booking.username.slice(0, 10)}
                </text>
              )}
            </g>
          )
        })}
      </svg>

      {/* 2D Zoom & Pan controls (essential for 400m² banquet halls) */}
      <div className="absolute top-2.5 right-2.5 flex items-center gap-1">
        <button
          type="button"
          onClick={() => setZoom((z) => clampZoom(z * 1.25))}
          aria-label={t('floorplan.zoomIn')}
          title={t('floorplan.zoomIn')}
          className="p-2 sm:p-1.5 min-h-[36px] min-w-[36px] sm:min-h-[30px] sm:min-w-[30px] bg-background/85 border border-border hover:border-accent active:border-accent text-muted-foreground hover:text-foreground inline-flex items-center justify-center transition-colors"
        >
          <ZoomIn size={14} />
        </button>
        <button
          type="button"
          onClick={() =>
            setZoom((z) => {
              const next = clampZoom(z / 1.25)
              if (next <= 1) setPan({ x: 0, z: 0 })
              return next
            })
          }
          aria-label={t('floorplan.zoomOut')}
          title={t('floorplan.zoomOut')}
          className="p-2 sm:p-1.5 min-h-[36px] min-w-[36px] sm:min-h-[30px] sm:min-w-[30px] bg-background/85 border border-border hover:border-accent active:border-accent text-muted-foreground hover:text-foreground inline-flex items-center justify-center transition-colors"
        >
          <ZoomOut size={14} />
        </button>
        {(zoom !== 1 || pan.x !== 0 || pan.z !== 0) && (
          <button
            type="button"
            onClick={() => {
              setZoom(1)
              setPan({ x: 0, z: 0 })
            }}
            className="px-2.5 sm:px-2 py-1 min-h-[36px] sm:min-h-[30px] bg-background/85 border border-border hover:border-accent text-[10px] font-mono text-foreground inline-flex items-center gap-1"
          >
            <RotateCcw size={11} /> {Math.round(zoom * 100)}%
          </button>
        )}
      </div>

      {editMode && (
        <div className="absolute bottom-2 left-2 px-2.5 py-1 bg-background/90 border border-border font-mono-label text-[10px] text-muted-foreground pointer-events-none">
          {t('floorplan.dragHint')}
        </div>
      )}
    </div>
  )
}
