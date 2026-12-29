import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { RotateCcw, RotateCw, Eye, Compass, Layers, ArrowUp, ArrowDown, Tag } from 'lucide-react'
import {
  FloorplanMarker,
  FloorplanMarkerKind,
  FloorplanSeatBooking,
  FloorplanTable,
  UserLiveStatus,
} from '../../types'
import { LIVE_STATUS_BY_ID } from '../../lib/liveStatus'
import {
  ComputedSeat,
  isWallMountedKind,
  resolveMarkerElevation,
  round1,
  round2,
  snapAngle15,
  snapWallMarker,
} from '../../lib/floorplanGeometry'

interface Floorplan3DCanvasProps {
  roomWidthM: number
  roomDepthM: number
  roomHeightM: number
  tables: FloorplanTable[]
  markers: FloorplanMarker[]
  seats: ComputedSeat[]
  bookingsByKey: Map<string, FloorplanSeatBooking>
  currentUserId?: number
  editMode: boolean
  fullscreen?: boolean
  /** Read-only ambient projector mode: hides HUD controls, disables pointer drag so
   *  kiosk swipes work, caps DPR to 1, and drives smooth cinematic camera shots. */
  kioskMode?: boolean
  /** Index (0..4) selecting which cinematic camera trajectory plays in kioskMode. */
  cinematicShot?: number
  /** Duration in ms for one cinematic shot sweep in kioskMode (default 18 000 ms). */
  cinematicDurationMs?: number
  selectedTableId: string | null
  selectedMarkerId: string | null
  selectedSeatKey: string | null
  onSelectTable: (id: string | null) => void
  onSelectMarker: (id: string | null) => void
  onUpdateTable: (id: string, patch: Partial<FloorplanTable>) => void
  onUpdateMarker: (id: string, patch: Partial<FloorplanMarker>) => void
  onSeatClick: (seat: ComputedSeat) => void
  onWebglFallback?: () => void
  /** Optional ref populated with the rendered Three.js room group for .glb export. */
  exportRootRef?: React.MutableRefObject<THREE.Object3D | null>
}

interface ProjectedLabel {
  seatKey: string
  seatNumber: number
  username: string | null
  liveStatus: UserLiveStatus | null
  isMine: boolean
  isSelected: boolean
  x: number
  y: number
  visible: boolean
}

const MARKER_HEX: Record<FloorplanMarkerKind, number> = {
  door: 0x10b981,
  window: 0x38bdf8,
  double_window: 0x0ea5e9,
  switch: 0x3b82f6,
  rack: 0x6366f1,
  projector: 0xa855f7,
  tv: 0x22d3ee,
  power: 0xf59e0b,
  fridge: 0x06b6d4,
  chair: 0x94a3b8,
  coffee_table: 0xfb923c,
  stage: 0xff3d00,
  wall: 0x52525b,
  pillar: 0x71717a,
}

type CameraPreset = 'orbit' | 'iso' | 'top'

type PickTarget =
  | { kind: 'seat'; seat: ComputedSeat }
  | { kind: 'table'; id: string }
  | { kind: 'marker'; id: string }
  | { kind: 'rotate'; targetKind: 'table' | 'marker'; id: string }

export default function Floorplan3DCanvas({
  roomWidthM,
  roomDepthM,
  roomHeightM,
  tables,
  markers,
  seats,
  bookingsByKey,
  currentUserId,
  editMode,
  fullscreen = false,
  kioskMode = false,
  cinematicShot = 0,
  cinematicDurationMs = 18_000,
  selectedTableId,
  selectedMarkerId,
  selectedSeatKey,
  onSelectTable,
  onSelectMarker,
  onUpdateTable,
  onUpdateMarker,
  onSeatClick,
  onWebglFallback,
  exportRootRef,
}: Floorplan3DCanvasProps) {
  const { t } = useTranslation()
  const mountRef = useRef<HTMLDivElement>(null)
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null)
  const sceneRef = useRef<THREE.Scene | null>(null)
  const contentGroupRef = useRef<THREE.Group | null>(null)
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null)
  const controlsRef = useRef<OrbitControls | null>(null)

  const pickablesRef = useRef<THREE.Object3D[]>([])
  const targetByMeshRef = useRef<Map<THREE.Object3D, PickTarget>>(new Map())
  const labelAnchorsRef = useRef<{ seat: ComputedSeat; pos: THREE.Vector3 }[]>([])

  // Latest props in refs so pointer handlers & animation loop never go stale (and camera never resets!)
  const propsRef = useRef({
    roomWidthM,
    roomDepthM,
    roomHeightM,
    tables,
    markers,
    seats,
    bookingsByKey,
    currentUserId,
    editMode,
    kioskMode,
    cinematicShot,
    cinematicDurationMs,
    selectedTableId,
    selectedMarkerId,
    selectedSeatKey,
    onSelectTable,
    onSelectMarker,
    onUpdateTable,
    onUpdateMarker,
    onSeatClick,
  })
  propsRef.current = {
    roomWidthM,
    roomDepthM,
    roomHeightM,
    tables,
    markers,
    seats,
    bookingsByKey,
    currentUserId,
    editMode,
    kioskMode,
    cinematicShot,
    cinematicDurationMs,
    selectedTableId,
    selectedMarkerId,
    selectedSeatKey,
    onSelectTable,
    onSelectMarker,
    onUpdateTable,
    onUpdateMarker,
    onSeatClick,
  }

  const cinematicStartRef = useRef<number>(performance.now())
  useEffect(() => {
    cinematicStartRef.current = performance.now()
  }, [cinematicShot, kioskMode])

  const [webglError, setWebglError] = useState(false)
  const [labels, setLabels] = useState<ProjectedLabel[]>([])
  const [showAllBadges, setShowAllBadges] = useState<boolean | null>(null)
  const effectiveShowAllBadges = showAllBadges ?? seats.length <= 40

  const setCameraPreset = (preset: CameraPreset) => {
    const cam = cameraRef.current
    const ctrl = controlsRef.current
    if (!cam || !ctrl) return
    const diag = Math.max(roomWidthM, roomDepthM)
    ctrl.target.set(0, 0.4, 0)
    if (preset === 'orbit') {
      cam.position.set(diag * 0.72, diag * 0.68, diag * 0.92)
    } else if (preset === 'iso') {
      cam.position.set(diag * 0.95, diag * 0.85, diag * 0.95)
    } else {
      cam.position.set(0, diag * 1.32, 0.01)
    }
    ctrl.update()
  }

  // 1) Mount WebGL renderer, camera, lights, OrbitControls & Leroy Merlin drag/rotate handlers ONCE
  useEffect(() => {
    const container = mountRef.current
    if (!container) return

    let renderer: THREE.WebGLRenderer
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' })
    } catch {
      setWebglError(true)
      onWebglFallback?.()
      return
    }
    rendererRef.current = renderer

    const width = container.clientWidth || 640
    const height = container.clientHeight || 460
    renderer.setPixelRatio(propsRef.current.kioskMode ? 1 : Math.min(window.devicePixelRatio || 1, 2))
    renderer.setSize(width, height)
    renderer.setClearColor(0x07070a, 1)
    container.innerHTML = ''
    container.appendChild(renderer.domElement)

    const diag = Math.max(propsRef.current.roomWidthM, propsRef.current.roomDepthM)
    const scene = new THREE.Scene()
    scene.fog = new THREE.FogExp2(0x07070a, diag > 16 ? 0.008 : 0.018)
    sceneRef.current = scene

    const camera = new THREE.PerspectiveCamera(44, width / height, 0.1, 260)
    camera.position.set(diag * 0.72, diag * 0.68, diag * 0.92)
    cameraRef.current = camera

    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enabled = !propsRef.current.kioskMode
    controls.enableDamping = true
    controls.dampingFactor = 0.07
    controls.maxPolarAngle = Math.PI / 2 - 0.04
    controls.minDistance = 2.0
    controls.maxDistance = Math.max(26, diag * 2.8)
    controls.target.set(0, 0.4, 0)
    controls.update()
    controlsRef.current = controls

    scene.add(new THREE.AmbientLight(0xd4d4d8, 0.82))
    const dirLight = new THREE.DirectionalLight(0xffffff, 0.95)
    dirLight.position.set(10, 14, 10)
    scene.add(dirLight)
    const rimLight = new THREE.DirectionalLight(0xff3d00, 0.45)
    rimLight.position.set(-10, 6, -10)
    scene.add(rimLight)
    const cyanFill = new THREE.DirectionalLight(0x38bdf8, 0.35)
    cyanFill.position.set(10, 5, -10)
    scene.add(cyanFill)

    const contentGroup = new THREE.Group()
    scene.add(contentGroup)
    contentGroupRef.current = contentGroup
    if (exportRootRef) exportRootRef.current = contentGroup

    // Raycaster + Leroy Merlin left-click drag/rotate state
    const raycaster = new THREE.Raycaster()
    const pointer = new THREE.Vector2()
    const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0)
    const hitPoint = new THREE.Vector3()

    let downX = 0
    let downY = 0
    let activeDrag:
      | { mode: 'move'; kind: 'table' | 'marker'; id: string; offsetX: number; offsetZ: number }
      | { mode: 'rotate'; kind: 'table' | 'marker'; id: string; cx: number; cz: number }
      | null = null

    const setPointerNDC = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect()
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1
    }

    const intersectGroundMeters = (): { x: number; z: number } | null => {
      raycaster.setFromCamera(pointer, camera)
      if (!raycaster.ray.intersectPlane(groundPlane, hitPoint)) return null
      return {
        x: hitPoint.x + propsRef.current.roomWidthM / 2,
        z: hitPoint.z + propsRef.current.roomDepthM / 2,
      }
    }

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0) return
      downX = e.clientX
      downY = e.clientY
      setPointerNDC(e)
      raycaster.setFromCamera(pointer, camera)
      const hits = raycaster.intersectObjects(pickablesRef.current, false)
      const p = propsRef.current

      if (p.editMode && hits.length > 0) {
        const target = targetByMeshRef.current.get(hits[0].object)
        if (target?.kind === 'rotate') {
          e.stopPropagation()
          controls.enabled = false
          const item =
            target.targetKind === 'table'
              ? p.tables.find((t) => t.id === target.id)
              : p.markers.find((m) => m.id === target.id)
          if (item) {
            activeDrag = { mode: 'rotate', kind: target.targetKind, id: target.id, cx: item.x, cz: item.z }
          }
          return
        }
        if (target && (target.kind === 'table' || target.kind === 'marker')) {
          e.stopPropagation()
          controls.enabled = false
          if (target.kind === 'table') {
            p.onSelectTable(target.id)
            p.onSelectMarker(null)
          } else {
            p.onSelectMarker(target.id)
            p.onSelectTable(null)
          }
          const ground = intersectGroundMeters()
          const item =
            target.kind === 'table'
              ? p.tables.find((t) => t.id === target.id)
              : p.markers.find((m) => m.id === target.id)
          if (ground && item) {
            activeDrag = {
              mode: 'move',
              kind: target.kind,
              id: target.id,
              offsetX: ground.x - item.x,
              offsetZ: ground.z - item.z,
            }
          }
        }
      }
    }

    const onPointerMove = (e: PointerEvent) => {
      const p = propsRef.current
      if (!activeDrag || !p.editMode) return
      setPointerNDC(e)
      const ground = intersectGroundMeters()
      if (!ground) return

      if (activeDrag.mode === 'rotate') {
        const rawDeg = (Math.atan2(ground.x - activeDrag.cx, -(ground.z - activeDrag.cz)) * 180) / Math.PI
        const snapped = snapAngle15(rawDeg)
        if (activeDrag.kind === 'table') {
          p.onUpdateTable(activeDrag.id, { rotation_deg: snapped })
        } else {
          p.onUpdateMarker(activeDrag.id, { rotation_deg: snapped })
        }
        return
      }

      const rawX = Math.max(0.1, Math.min(p.roomWidthM - 0.1, ground.x - activeDrag.offsetX))
      const rawZ = Math.max(0.1, Math.min(p.roomDepthM - 0.1, ground.z - activeDrag.offsetZ))

      if (activeDrag.kind === 'table') {
        p.onUpdateTable(activeDrag.id, { x: round1(rawX), z: round1(rawZ) })
      } else {
        const mk = p.markers.find((m) => m.id === activeDrag!.id)
        if (mk && isWallMountedKind(mk.kind)) {
          const snapped = snapWallMarker(rawX, rawZ, p.roomWidthM, p.roomDepthM, mk.depth_m)
          if (snapped.snapped) {
            p.onUpdateMarker(activeDrag.id, {
              x: snapped.x,
              z: snapped.z,
              rotation_deg: snapped.rotation_deg,
            })
            return
          }
        }
        p.onUpdateMarker(activeDrag.id, { x: round1(rawX), z: round1(rawZ) })
      }
    }

    const onPointerUp = (e: PointerEvent) => {
      if (activeDrag) {
        activeDrag = null
        controls.enabled = true
        return
      }
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 6) return
      setPointerNDC(e)
      raycaster.setFromCamera(pointer, camera)
      const hits = raycaster.intersectObjects(pickablesRef.current, false)
      const p = propsRef.current
      if (hits.length > 0) {
        const target = targetByMeshRef.current.get(hits[0].object)
        if (target?.kind === 'seat') {
          p.onSeatClick(target.seat)
        }
      } else if (p.editMode) {
        p.onSelectTable(null)
        p.onSelectMarker(null)
      }
    }

    const dom = renderer.domElement
    dom.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', onPointerUp)

    const onContextLost = (e: Event) => {
      e.preventDefault()
      setWebglError(true)
      onWebglFallback?.()
    }
    dom.addEventListener('webglcontextlost', onContextLost)

    const ro = new ResizeObserver(() => {
      const w = container.clientWidth
      const h = container.clientHeight
      if (w > 0 && h > 0) {
        camera.aspect = w / h
        camera.updateProjectionMatrix()
        renderer.setSize(w, h)
      }
    })
    ro.observe(container)

    let rafId = 0
    let frameCount = 0
    const tmpV = new THREE.Vector3()
    const reducedMotion =
      typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

    const applyCinematicCamera = (nowMs: number) => {
      const p = propsRef.current
      const d = Math.max(p.roomWidthM, p.roomDepthM)
      const dur = Math.max(4000, p.cinematicDurationMs)
      // Gentle ping-pong cosine ease so even when a viewer pauses the kiosk slide,
      // the camera breathes back and forth smoothly without jumping.
      const raw = reducedMotion ? 0.5 : ((nowMs - cinematicStartRef.current) % (dur * 2)) / dur
      const tri = raw <= 1 ? raw : 2 - raw
      const u = 0.5 - 0.5 * Math.cos(Math.PI * tri)
      const shot = ((p.cinematicShot % 5) + 5) % 5

      if (shot === 0) {
        // Shot 0: Slow 3/4 isometric orbit around the room center
        const angle = 0.48 + u * 0.74
        const radius = d * 1.12
        camera.position.set(Math.sin(angle) * radius, d * 0.66, Math.cos(angle) * radius)
        camera.lookAt(0, 0.45, 0)
      } else if (shot === 1) {
        // Shot 1: Slow diagonal push-in zoom toward the desks
        const angle = 0.82 + u * 0.14
        const radius = d * (1.32 - u * 0.42)
        const height = d * (0.74 - u * 0.22)
        camera.position.set(Math.sin(angle) * radius, height, Math.cos(angle) * radius)
        camera.lookAt(0, 0.5, 0)
      } else if (shot === 2) {
        // Shot 2: Low lateral travelling sweep along the PC rows
        const x = (u - 0.5) * p.roomWidthM * 0.92
        const z = p.roomDepthM * 0.82
        const y = Math.max(2.6, d * 0.36)
        camera.position.set(x, y, z)
        camera.lookAt((u - 0.5) * p.roomWidthM * 0.2, 0.55, -p.roomDepthM * 0.05)
      } else if (shot === 3) {
        // Shot 3: High architect plunge with slow orbital drift
        const angle = -0.35 + u * 0.6
        const radius = d * (0.52 + u * 0.26)
        const height = d * (1.26 - u * 0.3)
        camera.position.set(Math.sin(angle) * radius, height, Math.cos(angle) * radius)
        camera.lookAt(0, 0.2, 0)
      } else {
        // Shot 4: Opposite counter-angle rising sweep
        const angle = 2.55 - u * 0.62
        const radius = d * (1.18 - u * 0.16)
        const height = Math.max(2.8, d * (0.38 + u * 0.36))
        camera.position.set(Math.sin(angle) * radius, height, Math.cos(angle) * radius)
        camera.lookAt(0, 0.5, 0)
      }
    }

    const animate = () => {
      rafId = requestAnimationFrame(animate)
      if (propsRef.current.kioskMode) {
        applyCinematicCamera(performance.now())
      } else {
        controls.update()
      }
      renderer.render(scene, camera)

      frameCount++
      if (frameCount % 3 === 0) {
        const w = container.clientWidth
        const h = container.clientHeight
        const p = propsRef.current
        const projected: ProjectedLabel[] = labelAnchorsRef.current.map(({ seat, pos }) => {
          tmpV.copy(pos).project(camera)
          const visible =
            tmpV.z > -1 && tmpV.z < 1 && tmpV.x >= -1.05 && tmpV.x <= 1.05 && tmpV.y >= -1.05 && tmpV.y <= 1.05
          const booking = p.bookingsByKey.get(seat.seatKey)
          return {
            seatKey: seat.seatKey,
            seatNumber: seat.seatNumber,
            username: booking?.username ?? null,
            liveStatus: booking?.live_status ?? null,
            isMine: !!booking && booking.user_id === p.currentUserId,
            isSelected: p.selectedSeatKey === seat.seatKey,
            x: (tmpV.x * 0.5 + 0.5) * w,
            y: (-tmpV.y * 0.5 + 0.5) * h,
            visible,
          }
        })
        setLabels(projected)
      }
    }
    animate()

    return () => {
      cancelAnimationFrame(rafId)
      ro.disconnect()
      dom.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onPointerUp)
      dom.removeEventListener('webglcontextlost', onContextLost)
      controls.dispose()
      renderer.dispose()
      if (exportRootRef) exportRootRef.current = null
    }
  }, [])

  // 2) Rebuild scene geometry smoothly whenever layout/selection changes (preserving camera orbit!)
  useEffect(() => {
    const group = contentGroupRef.current
    if (!group) return

    while (group.children.length > 0) {
      const child = group.children.pop()!
      group.remove(child)
    }

    const pickables: THREE.Object3D[] = []
    const targetByMesh = new Map<THREE.Object3D, PickTarget>()
    const labelAnchors: { seat: ComputedSeat; pos: THREE.Vector3 }[] = []

    const cx = roomWidthM / 2
    const cz = roomDepthM / 2
    const wallH = Math.max(2.2, Math.min(roomHeightM, 4.5))

    // Floor slab
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(roomWidthM, roomDepthM),
      new THREE.MeshStandardMaterial({ color: 0x0d0d12, roughness: 0.9, metalness: 0.1 }),
    )
    floor.rotation.x = -Math.PI / 2
    group.add(floor)

    // 1-meter metric Tron floor grid
    const gridVerts: number[] = []
    for (let x = 0; x <= Math.floor(roomWidthM); x++) {
      gridVerts.push(x - cx, 0.004, -cz, x - cx, 0.004, roomDepthM - cz)
    }
    for (let z = 0; z <= Math.floor(roomDepthM); z++) {
      gridVerts.push(-cx, 0.004, z - cz, roomWidthM - cx, 0.004, z - cz)
    }
    const gridGeo = new THREE.BufferGeometry()
    gridGeo.setAttribute('position', new THREE.Float32BufferAttribute(gridVerts, 3))
    group.add(
      new THREE.LineSegments(
        gridGeo,
        new THREE.LineBasicMaterial({ color: 0x27272f, transparent: true, opacity: 0.72 }),
      ),
    )

    // Glowing Tron orange perimeter wireframe + 4 subtle architectural glass-smoke walls
    const wallBox = new THREE.BoxGeometry(roomWidthM, wallH, roomDepthM)
    const wallEdges = new THREE.LineSegments(
      new THREE.EdgesGeometry(wallBox),
      new THREE.LineBasicMaterial({ color: 0xff3d00, transparent: true, opacity: 0.45 }),
    )
    wallEdges.position.y = wallH / 2
    group.add(wallEdges)

    const backWallMat = new THREE.MeshStandardMaterial({
      color: 0x16161d,
      transparent: true,
      opacity: 0.24,
      side: THREE.DoubleSide,
    })
    const frontWallMat = new THREE.MeshStandardMaterial({
      color: 0x16161d,
      transparent: true,
      opacity: 0.07,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
    const northWall = new THREE.Mesh(new THREE.PlaneGeometry(roomWidthM, wallH), backWallMat)
    northWall.position.set(0, wallH / 2, -cz)
    group.add(northWall)
    const westWall = new THREE.Mesh(new THREE.PlaneGeometry(roomDepthM, wallH), backWallMat)
    westWall.rotation.y = Math.PI / 2
    westWall.position.set(-cx, wallH / 2, 0)
    group.add(westWall)
    const southWall = new THREE.Mesh(new THREE.PlaneGeometry(roomWidthM, wallH), frontWallMat)
    southWall.position.set(0, wallH / 2, cz)
    group.add(southWall)
    const eastWall = new THREE.Mesh(new THREE.PlaneGeometry(roomDepthM, wallH), frontWallMat)
    eastWall.rotation.y = Math.PI / 2
    eastWall.position.set(cx, wallH / 2, 0)
    group.add(eastWall)

    // Shared materials
    const deskTopMat = new THREE.MeshStandardMaterial({ color: 0x1c1c24, roughness: 0.55, metalness: 0.35 })
    const deskSelectedMat = new THREE.MeshStandardMaterial({
      color: 0x261a16,
      emissive: 0xff3d00,
      emissiveIntensity: 0.16,
      roughness: 0.5,
    })
    const deskEdgeMat = new THREE.LineBasicMaterial({ color: 0xff3d00, transparent: true, opacity: 0.78 })
    const selectedEdgeMat = new THREE.LineBasicMaterial({ color: 0xffffff })
    const legMat = new THREE.MeshStandardMaterial({ color: 0x2a2a34, roughness: 0.5, metalness: 0.6 })
    const monitorBodyMat = new THREE.MeshStandardMaterial({ color: 0x09090d, roughness: 0.4, metalness: 0.5 })
    const pcTowerMat = new THREE.MeshStandardMaterial({ color: 0x14141b, roughness: 0.4, metalness: 0.5 })

    // Helper: 3D Leroy Merlin rotation ring + grab spheres on the floor around a selected object
    const addRotationGizmo = (
      worldX: number,
      worldZ: number,
      radius: number,
      targetKind: 'table' | 'marker',
      id: string,
    ) => {
      const gizmo = new THREE.Group()
      gizmo.position.set(worldX, 0.03, worldZ)

      const ringGeo = new THREE.RingGeometry(radius - 0.04, radius + 0.04, 48)
      const ringMat = new THREE.MeshBasicMaterial({
        color: 0xff3d00,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.75,
      })
      const ring = new THREE.Mesh(ringGeo, ringMat)
      ring.rotation.x = -Math.PI / 2
      gizmo.add(ring)
      pickables.push(ring)
      targetByMesh.set(ring, { kind: 'rotate', targetKind, id })

      const handleGeo = new THREE.SphereGeometry(0.14, 14, 14)
      const handleMat = new THREE.MeshStandardMaterial({
        color: 0xff3d00,
        emissive: 0xff3d00,
        emissiveIntensity: 0.5,
      })
      for (const ang of [0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2]) {
        const knob = new THREE.Mesh(handleGeo, handleMat)
        knob.position.set(Math.sin(ang) * radius, 0.1, -Math.cos(ang) * radius)
        gizmo.add(knob)
        pickables.push(knob)
        targetByMesh.set(knob, { kind: 'rotate', targetKind, id })
      }
      group.add(gizmo)
    }

    // Render 3D tables
    const deskY = 0.74
    for (const tbl of tables) {
      const isSelected = editMode && selectedTableId === tbl.id
      const grp = new THREE.Group()
      grp.position.set(tbl.x - cx, 0, tbl.z - cz)
      grp.rotation.y = -(tbl.rotation_deg * Math.PI) / 180

      const topGeo = new THREE.BoxGeometry(tbl.length_m, 0.045, tbl.depth_m)
      const topMesh = new THREE.Mesh(topGeo, isSelected ? deskSelectedMat : deskTopMat)
      topMesh.position.y = deskY
      grp.add(topMesh)

      if (editMode) {
        pickables.push(topMesh)
        targetByMesh.set(topMesh, { kind: 'table', id: tbl.id })
      }

      const trim = new THREE.LineSegments(
        new THREE.EdgesGeometry(topGeo),
        isSelected ? selectedEdgeMat : deskEdgeMat,
      )
      trim.position.y = deskY
      grp.add(trim)

      // 4 legs
      const legGeo = new THREE.BoxGeometry(0.05, deskY - 0.02, 0.05)
      const lx = tbl.length_m / 2 - 0.08
      const lz = tbl.depth_m / 2 - 0.08
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const leg = new THREE.Mesh(legGeo, legMat)
          leg.position.set(sx * lx, (deskY - 0.02) / 2, sz * lz)
          grp.add(leg)
        }
      }
      group.add(grp)

      if (isSelected) {
        const r = Math.hypot(tbl.length_m / 2, tbl.depth_m / 2) + 0.35
        addRotationGizmo(tbl.x - cx, tbl.z - cz, r, 'table', tbl.id)
      }
    }

    // Render 3D venue landmarks (realistic Windows, Doors, Projectors with elevation & cone!)
    for (const m of markers) {
      const isSelected = editMode && selectedMarkerId === m.id
      const color = MARKER_HEX[m.kind] ?? 0x71717a
      const { height_m, elevation_m } = resolveMarkerElevation(m, roomHeightM)

      const grp = new THREE.Group()
      grp.position.set(m.x - cx, 0, m.z - cz)
      grp.rotation.y = -(m.rotation_deg * Math.PI) / 180

      if (m.kind === 'window') {
        // Architectural window frame + translucent sky-blue glass + center mullion at real sill elevation
        const glassGeo = new THREE.BoxGeometry(m.width_m, height_m, Math.max(0.08, m.depth_m))
        const glassMat = new THREE.MeshStandardMaterial({
          color: 0x38bdf8,
          emissive: 0x0ea5e9,
          emissiveIntensity: 0.35,
          transparent: true,
          opacity: 0.42,
          roughness: 0.15,
          metalness: 0.2,
        })
        const glass = new THREE.Mesh(glassGeo, glassMat)
        glass.position.y = elevation_m + height_m / 2
        grp.add(glass)
        if (editMode) {
          pickables.push(glass)
          targetByMesh.set(glass, { kind: 'marker', id: m.id })
        }

        // Frame border + sill bar + center mullion
        const frame = new THREE.LineSegments(
          new THREE.EdgesGeometry(glassGeo),
          new THREE.LineBasicMaterial({ color: isSelected ? 0xffffff : 0x7dd3fc }),
        )
        frame.position.copy(glass.position)
        grp.add(frame)

        const mullion = new THREE.Mesh(
          new THREE.BoxGeometry(0.04, height_m, Math.max(0.1, m.depth_m + 0.02)),
          legMat,
        )
        mullion.position.copy(glass.position)
        grp.add(mullion)

        const sill = new THREE.Mesh(
          new THREE.BoxGeometry(m.width_m + 0.08, 0.05, Math.max(0.16, m.depth_m + 0.08)),
          legMat,
        )
        sill.position.y = elevation_m
        grp.add(sill)
      } else if (m.kind === 'double_window') {
        // Sliding bay window (baie vitrée): wide twin glass panes, mullion & low track
        const glassGeo = new THREE.BoxGeometry(m.width_m, height_m, Math.max(0.08, m.depth_m))
        const glassMat = new THREE.MeshStandardMaterial({
          color: 0x38bdf8,
          emissive: 0x0284c7,
          emissiveIntensity: isSelected ? 0.55 : 0.3,
          transparent: true,
          opacity: 0.42,
          roughness: 0.1,
          metalness: 0.25,
        })
        const glass = new THREE.Mesh(glassGeo, glassMat)
        glass.position.y = elevation_m + height_m / 2
        grp.add(glass)
        if (editMode) {
          pickables.push(glass)
          targetByMesh.set(glass, { kind: 'marker', id: m.id })
        }
        const edge = new THREE.LineSegments(
          new THREE.EdgesGeometry(glassGeo),
          new THREE.LineBasicMaterial({ color: isSelected ? 0xffffff : 0x7dd3fc }),
        )
        edge.position.copy(glass.position)
        grp.add(edge)
        // Center sliding mullion + two quarter muntins
        for (const offset of [-m.width_m * 0.25, 0, m.width_m * 0.25]) {
          const bar = new THREE.Mesh(
            new THREE.BoxGeometry(offset === 0 ? 0.06 : 0.03, height_m, Math.max(0.11, m.depth_m + 0.03)),
            legMat,
          )
          bar.position.set(offset, glass.position.y, 0)
          grp.add(bar)
        }
        const track = new THREE.Mesh(
          new THREE.BoxGeometry(m.width_m + 0.08, 0.05, Math.max(0.18, m.depth_m + 0.08)),
          legMat,
        )
        track.position.y = elevation_m + 0.025
        grp.add(track)
      } else if (m.kind === 'tv') {
        // Slim flat-screen TV scaled to exact inch diagonal (16:9)
        const bezelGeo = new THREE.BoxGeometry(m.width_m, height_m, Math.max(0.06, m.depth_m))
        const bezel = new THREE.Mesh(bezelGeo, monitorBodyMat)
        bezel.position.y = elevation_m + height_m / 2
        grp.add(bezel)
        if (editMode) {
          pickables.push(bezel)
          targetByMesh.set(bezel, { kind: 'marker', id: m.id })
        }
        const screenPanel = new THREE.Mesh(
          new THREE.PlaneGeometry(Math.max(0.2, m.width_m - 0.08), Math.max(0.15, height_m - 0.08)),
          new THREE.MeshBasicMaterial({ color: isSelected ? 0x38bdf8 : 0x0e7490 }),
        )
        screenPanel.position.set(0, bezel.position.y, Math.max(0.06, m.depth_m) / 2 + 0.005)
        grp.add(screenPanel)
        const edge = new THREE.LineSegments(
          new THREE.EdgesGeometry(bezelGeo),
          new THREE.LineBasicMaterial({ color: isSelected ? 0xffffff : 0x22d3ee }),
        )
        edge.position.copy(bezel.position)
        grp.add(edge)
        if (elevation_m <= 0.9) {
          const stand = new THREE.Mesh(new THREE.BoxGeometry(Math.min(0.6, m.width_m * 0.4), Math.max(0.08, elevation_m), 0.22), legMat)
          stand.position.y = elevation_m / 2
          grp.add(stand)
        }
      } else if (m.kind === 'rack') {
        // 19" server rack cabinet with subtle glowing status LEDs
        const rackGeo = new THREE.BoxGeometry(m.width_m, height_m, m.depth_m)
        const rackMesh = new THREE.Mesh(
          rackGeo,
          new THREE.MeshStandardMaterial({ color: 0x11131a, roughness: 0.45, metalness: 0.65 }),
        )
        rackMesh.position.y = elevation_m + height_m / 2
        grp.add(rackMesh)
        if (editMode) {
          pickables.push(rackMesh)
          targetByMesh.set(rackMesh, { kind: 'marker', id: m.id })
        }
        const edge = new THREE.LineSegments(
          new THREE.EdgesGeometry(rackGeo),
          new THREE.LineBasicMaterial({ color: isSelected ? 0xffffff : 0x6366f1 }),
        )
        edge.position.copy(rackMesh.position)
        grp.add(edge)
        // LED strip on front face (+Z)
        for (let u = 0; u < 5; u++) {
          const led = new THREE.Mesh(
            new THREE.BoxGeometry(m.width_m * 0.7, 0.025, 0.015),
            new THREE.MeshBasicMaterial({ color: u % 2 === 0 ? 0x10b981 : 0xff3d00 }),
          )
          led.position.set(0, elevation_m + height_m * (0.25 + u * 0.14), m.depth_m / 2 + 0.008)
          grp.add(led)
        }
      } else if (m.kind === 'chair') {
        // Standalone chair (chill / spectator / admin desk)
        const cMat = new THREE.MeshStandardMaterial({ color: isSelected ? 0xff3d00 : 0x334155, roughness: 0.6 })
        const seatMesh = new THREE.Mesh(new THREE.BoxGeometry(m.width_m * 0.85, 0.06, m.depth_m * 0.85), cMat)
        seatMesh.position.y = elevation_m + 0.45
        grp.add(seatMesh)
        const backMesh = new THREE.Mesh(new THREE.BoxGeometry(m.width_m * 0.85, 0.48, 0.06), cMat)
        backMesh.position.set(0, elevation_m + 0.72, -m.depth_m * 0.38)
        grp.add(backMesh)
        for (const lx of [-m.width_m * 0.36, m.width_m * 0.36]) {
          for (const lz of [-m.depth_m * 0.36, m.depth_m * 0.36]) {
            const leg = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.45, 0.04), legMat)
            leg.position.set(lx, elevation_m + 0.225, lz)
            grp.add(leg)
          }
        }
        if (editMode) {
          pickables.push(seatMesh, backMesh)
          targetByMesh.set(seatMesh, { kind: 'marker', id: m.id })
          targetByMesh.set(backMesh, { kind: 'marker', id: m.id })
        }
      } else if (m.kind === 'coffee_table') {
        // Low coffee / snack table
        const topGeo = new THREE.BoxGeometry(m.width_m, 0.05, m.depth_m)
        const top = new THREE.Mesh(
          topGeo,
          new THREE.MeshStandardMaterial({ color: 0x26262e, roughness: 0.5, metalness: 0.25 }),
        )
        top.position.y = elevation_m + height_m
        grp.add(top)
        const edge = new THREE.LineSegments(
          new THREE.EdgesGeometry(topGeo),
          new THREE.LineBasicMaterial({ color: isSelected ? 0xffffff : 0xfb923c }),
        )
        edge.position.copy(top.position)
        grp.add(edge)
        for (const lx of [-m.width_m / 2 + 0.06, m.width_m / 2 - 0.06]) {
          for (const lz of [-m.depth_m / 2 + 0.06, m.depth_m / 2 - 0.06]) {
            const leg = new THREE.Mesh(new THREE.BoxGeometry(0.045, height_m, 0.045), legMat)
            leg.position.set(lx, elevation_m + height_m / 2, lz)
            grp.add(leg)
          }
        }
        if (editMode) {
          pickables.push(top)
          targetByMesh.set(top, { kind: 'marker', id: m.id })
        }
      } else if (m.kind === 'stage') {
        // Elevated stage / estrade for large banquet halls (adjustable height_m)
        const stageGeo = new THREE.BoxGeometry(m.width_m, height_m, m.depth_m)
        const stageMesh = new THREE.Mesh(
          stageGeo,
          new THREE.MeshStandardMaterial({ color: 0x181820, roughness: 0.55, metalness: 0.3 }),
        )
        stageMesh.position.y = elevation_m + height_m / 2
        grp.add(stageMesh)
        if (editMode) {
          pickables.push(stageMesh)
          targetByMesh.set(stageMesh, { kind: 'marker', id: m.id })
        }
        const edge = new THREE.LineSegments(
          new THREE.EdgesGeometry(stageGeo),
          new THREE.LineBasicMaterial({ color: isSelected ? 0xffffff : 0xff3d00 }),
        )
        edge.position.copy(stageMesh.position)
        grp.add(edge)
      } else if (m.kind === 'wall') {
        // Interior architectural partition wall (lets architects build L-shaped rooms)
        const wallGeo = new THREE.BoxGeometry(m.width_m, height_m, m.depth_m)
        const wallMesh = new THREE.Mesh(
          wallGeo,
          new THREE.MeshStandardMaterial({ color: 0x202028, transparent: true, opacity: 0.85, roughness: 0.7 }),
        )
        wallMesh.position.y = elevation_m + height_m / 2
        grp.add(wallMesh)
        if (editMode) {
          pickables.push(wallMesh)
          targetByMesh.set(wallMesh, { kind: 'marker', id: m.id })
        }
        const edge = new THREE.LineSegments(
          new THREE.EdgesGeometry(wallGeo),
          new THREE.LineBasicMaterial({ color: isSelected ? 0xffffff : 0xff3d00 }),
        )
        edge.position.copy(wallMesh.position)
        grp.add(edge)
      } else if (m.kind === 'door') {
        // Full architectural doorway frame + translucent emerald door panel
        const doorGeo = new THREE.BoxGeometry(m.width_m, height_m, Math.max(0.08, m.depth_m))
        const doorMat = new THREE.MeshStandardMaterial({
          color: 0x10b981,
          emissive: 0x059669,
          emissiveIntensity: 0.22,
          transparent: true,
          opacity: 0.48,
          roughness: 0.5,
        })
        const door = new THREE.Mesh(doorGeo, doorMat)
        door.position.y = elevation_m + height_m / 2
        grp.add(door)
        if (editMode) {
          pickables.push(door)
          targetByMesh.set(door, { kind: 'marker', id: m.id })
        }
        const edge = new THREE.LineSegments(
          new THREE.EdgesGeometry(doorGeo),
          new THREE.LineBasicMaterial({ color: isSelected ? 0xffffff : 0x34d399 }),
        )
        edge.position.copy(door.position)
        grp.add(edge)
      } else if (m.kind === 'projector') {
        // Projector body at exact elevation_m + lens + translucent light cone + mount pole
        const bodyGeo = new THREE.BoxGeometry(m.width_m, height_m, m.depth_m)
        const bodyMat = new THREE.MeshStandardMaterial({
          color: 0xa855f7,
          emissive: 0x9333ea,
          emissiveIntensity: isSelected ? 0.55 : 0.25,
          roughness: 0.35,
          metalness: 0.4,
        })
        const body = new THREE.Mesh(bodyGeo, bodyMat)
        body.position.y = elevation_m + height_m / 2
        grp.add(body)
        if (editMode) {
          pickables.push(body)
          targetByMesh.set(body, { kind: 'marker', id: m.id })
        }
        const edge = new THREE.LineSegments(
          new THREE.EdgesGeometry(bodyGeo),
          new THREE.LineBasicMaterial({ color: isSelected ? 0xffffff : 0xd8b4fe }),
        )
        edge.position.copy(body.position)
        grp.add(edge)

        // Lens ring facing +Z
        const lens = new THREE.Mesh(
          new THREE.CylinderGeometry(0.055, 0.055, 0.06, 14),
          new THREE.MeshBasicMaterial({ color: 0xe9d5ff }),
        )
        lens.rotation.x = Math.PI / 2
        lens.position.set(0, body.position.y, m.depth_m / 2 + 0.03)
        grp.add(lens)

        // Translucent purple projection beam cone pointing toward +Z
        const coneLen = 2.4
        const coneGeo = new THREE.ConeGeometry(0.75, coneLen, 16, 1, true)
        const coneMat = new THREE.MeshBasicMaterial({
          color: 0xc084fc,
          transparent: true,
          opacity: 0.14,
          side: THREE.DoubleSide,
          depthWrite: false,
        })
        const cone = new THREE.Mesh(coneGeo, coneMat)
        cone.rotation.x = -Math.PI / 2
        cone.position.set(0, body.position.y, m.depth_m / 2 + coneLen / 2 + 0.04)
        grp.add(cone)

        // Ceiling rod if mounted high (> 1.8m), or tripod stand if elevated above table (> 0.95m and <= 1.8m)
        if (elevation_m > 1.8 && wallH - (elevation_m + height_m) > 0.02) {
          const rodH = wallH - (elevation_m + height_m)
          const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, rodH, 8), legMat)
          rod.position.set(0, elevation_m + height_m + rodH / 2, 0)
          grp.add(rod)
        } else if (elevation_m > 0.95 && elevation_m <= 1.8) {
          const stand = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.04, elevation_m, 8), legMat)
          stand.position.set(0, elevation_m / 2, 0)
          grp.add(stand)
        }
      } else {
        const geo = new THREE.BoxGeometry(m.width_m, height_m, m.depth_m)
        const mat = new THREE.MeshStandardMaterial({
          color,
          transparent: true,
          opacity: 0.78,
          roughness: 0.4,
        })
        const mesh = new THREE.Mesh(geo, mat)
        mesh.position.y = elevation_m + height_m / 2
        grp.add(mesh)
        if (editMode) {
          pickables.push(mesh)
          targetByMesh.set(mesh, { kind: 'marker', id: m.id })
        }
        const edge = new THREE.LineSegments(
          new THREE.EdgesGeometry(geo),
          new THREE.LineBasicMaterial({ color: isSelected ? 0xffffff : color }),
        )
        edge.position.copy(mesh.position)
        grp.add(edge)
      }

      group.add(grp)

      if (isSelected) {
        const r = Math.max(0.55, Math.hypot(m.width_m / 2, m.depth_m / 2) + 0.25)
        addRotationGizmo(m.x - cx, m.z - cz, r, 'marker', m.id)
      }
    }

    // Render 3D gaming setups + clickable seat pads
    const padGeo = new THREE.CylinderGeometry(0.28, 0.3, 0.06, 20)
    const checkinRingGeo = new THREE.RingGeometry(0.31, 0.36, 28)
    const chairSeatGeo = new THREE.BoxGeometry(0.42, 0.06, 0.4)
    const chairBackGeo = new THREE.BoxGeometry(0.42, 0.52, 0.06)
    const chairStemGeo = new THREE.CylinderGeometry(0.03, 0.036, 0.38, 10)
    const chairSpokeGeo = new THREE.BoxGeometry(0.035, 0.03, 0.24)
    const chairWheelGeo = new THREE.CylinderGeometry(0.025, 0.025, 0.025, 8)
    const standGeo = new THREE.BoxGeometry(0.055, 0.14, 0.055)
    const towerGeo = new THREE.BoxGeometry(0.14, 0.34, 0.26)
    const tableById = new Map(tables.map((t) => [t.id, t]))

    // Real physical 16:9 diagonal inches (15"–65") -> true-scale width & height in meters
    // (swapped for vertical portrait) so architects see real 42"/55" OLED footprints!
    const monitorSizeM = (sizeIn: number, orientation: 'horizontal' | 'vertical') => {
      const clamped = Math.max(15, Math.min(65, sizeIn))
      const diagM = clamped * 0.0254
      const w16 = diagM * (16 / Math.sqrt(337))
      const h9 = diagM * (9 / Math.sqrt(337))
      return orientation === 'vertical' ? { w: h9, h: w16 } : { w: w16, h: h9 }
    }

    for (const seat of seats) {
      const booking = bookingsByKey.get(seat.seatKey)
      const isMine = !!booking && booking.user_id === currentUserId
      const isCheckedIn = !!booking?.checked_in_at
      const isSelected = selectedSeatKey === seat.seatKey

      const accentHex = isCheckedIn ? 0x10b981 : isMine ? 0x10b981 : booking ? 0xff3d00 : 0x38bdf8
      const padColor = isCheckedIn ? 0x059669 : isMine ? 0x10b981 : booking ? 0xff3d00 : 0x18222f

      const seatGrp = new THREE.Group()
      seatGrp.position.set(seat.chairX - cx, 0, seat.chairZ - cz)
      seatGrp.rotation.y = -seat.facingRad

      const padMat = new THREE.MeshStandardMaterial({
        color: padColor,
        emissive: isSelected ? 0xffffff : accentHex,
        emissiveIntensity: isCheckedIn ? 0.55 : booking ? 0.35 : 0.15,
        roughness: 0.4,
      })
      const padMesh = new THREE.Mesh(padGeo, padMat)
      padMesh.position.y = 0.03
      seatGrp.add(padMesh)
      if (isCheckedIn) {
        const ring = new THREE.Mesh(
          checkinRingGeo,
          new THREE.MeshBasicMaterial({ color: 0x34d399, side: THREE.DoubleSide }),
        )
        ring.rotation.x = -Math.PI / 2
        ring.position.y = 0.065
        seatGrp.add(ring)
      }
      if (!editMode) {
        pickables.push(padMesh)
        targetByMesh.set(padMesh, { kind: 'seat', seat })
      }

      // Grounded chair base: pneumatic central stem + 5-star caster legs touching floor (y = 0)
      const stem = new THREE.Mesh(chairStemGeo, legMat)
      stem.position.y = 0.25
      seatGrp.add(stem)
      for (let i = 0; i < 5; i++) {
        const ang = (i * Math.PI * 2) / 5
        const spoke = new THREE.Mesh(chairSpokeGeo, legMat)
        spoke.position.set(Math.sin(ang) * 0.11, 0.065, Math.cos(ang) * 0.11)
        spoke.rotation.y = ang
        seatGrp.add(spoke)
        const wheel = new THREE.Mesh(chairWheelGeo, legMat)
        wheel.position.set(Math.sin(ang) * 0.21, 0.025, Math.cos(ang) * 0.21)
        wheel.rotation.z = Math.PI / 2
        seatGrp.add(wheel)
      }

      const chairMat = new THREE.MeshStandardMaterial({
        color: isMine ? 0x065f46 : booking ? 0x451a03 : 0x1f2430,
        roughness: 0.65,
      })
      const cSeat = new THREE.Mesh(chairSeatGeo, chairMat)
      cSeat.position.y = 0.46
      seatGrp.add(cSeat)
      const cBack = new THREE.Mesh(chairBackGeo, chairMat)
      cBack.position.set(0, 0.72, 0.18)
      seatGrp.add(cBack)
      if (!editMode) {
        pickables.push(cSeat, cBack)
        targetByMesh.set(cSeat, { kind: 'seat', seat })
        targetByMesh.set(cBack, { kind: 'seat', seat })
      }
      group.add(seatGrp)

      // Compute real slot width & table half-depth so opposing / adjacent rigs NEVER collide
      const tbl = tableById.get(seat.tableId)
      const side = seat.seatKey.split(':')[1]?.[0] ?? 'F'
      const sideCount = tbl
        ? side === 'F'
          ? Math.max(1, tbl.seats_front)
          : side === 'B'
            ? Math.max(1, tbl.seats_back)
            : side === 'L'
              ? Math.max(1, tbl.seats_left ?? 0)
              : Math.max(1, tbl.seats_right ?? 0)
        : 2
      const slotSpan = tbl
        ? (side === 'F' || side === 'B' ? tbl.length_m : tbl.depth_m) / sideCount
        : 0.85
      const hasOpposite = tbl
        ? (side === 'F' && tbl.seats_back > 0) ||
          (side === 'B' && tbl.seats_front > 0) ||
          (side === 'L' && (tbl.seats_right ?? 0) > 0) ||
          (side === 'R' && (tbl.seats_left ?? 0) > 0)
        : false
      const halfDepth = tbl
        ? (side === 'F' || side === 'B' ? tbl.depth_m : tbl.length_m) / (hasOpposite ? 2 : 1)
        : 0.6

      // Keep the rig cleanly inside its own half of double-sided tables (pull slightly toward player)
      const zPull = hasOpposite && halfDepth < 0.55 ? 0.09 : 0
      const deskGrp = new THREE.Group()
      deskGrp.position.set(seat.deskX - cx, deskY + 0.025, seat.deskZ - cz)
      deskGrp.rotation.y = -seat.facingRad

      const monitors =
        booking?.monitor_config?.monitors && booking.monitor_config.monitors.length > 0
          ? booking.monitor_config.monitors.slice(0, 2)
          : [{ size_in: 27, orientation: 'horizontal' as const }]

      const dims = monitors.map((m) => monitorSizeM(m.size_in, m.orientation))
      const gap = 0.025
      const totalMonW = dims.reduce((acc, d) => acc + d.w, 0) + (dims.length > 1 ? gap : 0)
      const usableWidth = Math.max(0.45, slotSpan - 0.08)
      const overflowsSlot = totalMonW > usableWidth

      const screenColor = overflowsSlot
        ? 0xf59e0b
        : isCheckedIn
          ? 0x34d399
          : isMine
            ? 0x34d399
            : booking
              ? 0xff5a1f
              : 0x1e293b
      const screenMat = new THREE.MeshBasicMaterial({ color: screenColor })
      const monBaseZ = -0.01 + zPull

      let cursorX = -totalMonW / 2
      dims.forEach((d, idx) => {
        const centerX = cursorX + d.w / 2
        cursorX += d.w + gap
        const monCenterY = Math.max(0.12 + d.h / 2, 0.27)
        const angleY = dims.length === 2 ? (idx === 0 ? 0.12 : -0.12) : 0
        const zPos = monBaseZ + (dims.length === 2 ? 0.015 : 0)

        const stand = new THREE.Mesh(standGeo, legMat)
        stand.position.set(centerX, 0.07, zPos - 0.02)
        deskGrp.add(stand)

        const monHolder = new THREE.Group()
        monHolder.position.set(centerX, monCenterY, zPos)
        monHolder.rotation.y = angleY

        const monMesh = new THREE.Mesh(new THREE.BoxGeometry(d.w, d.h, 0.028), monitorBodyMat)
        monHolder.add(monMesh)
        if (!editMode) {
          pickables.push(monMesh)
          targetByMesh.set(monMesh, { kind: 'seat', seat })
        }
        const scrMesh = new THREE.Mesh(
          new THREE.PlaneGeometry(Math.max(0.08, d.w - 0.03), Math.max(0.08, d.h - 0.03)),
          screenMat,
        )
        scrMesh.position.z = 0.016
        monHolder.add(scrMesh)
        deskGrp.add(monHolder)
      })

      // Esports-style PC Tower: rotated 90° and tucked cleanly BEHIND the monitor(s)
      // so it adds ZERO horizontal clutter (even with 55" OLEDs or dual screens).
      // Falls back to under-desk only on ultra-narrow double-sided tables (< 0.76 m total depth).
      const tower = new THREE.Mesh(towerGeo, pcTowerMat)
      const towerFitsBehind = !hasOpposite || halfDepth >= 0.38
      if (towerFitsBehind) {
        tower.rotation.y = Math.PI / 2
        tower.position.set(0, 0.17, monBaseZ - 0.125)
      } else {
        tower.position.set(0, -deskY + 0.17, 0.04)
      }
      deskGrp.add(tower)
      group.add(deskGrp)

      labelAnchors.push({
        seat,
        pos: new THREE.Vector3(seat.chairX - cx, 1.32, seat.chairZ - cz),
      })
    }

    pickablesRef.current = pickables
    targetByMeshRef.current = targetByMesh
    labelAnchorsRef.current = labelAnchors
  }, [
    roomWidthM,
    roomDepthM,
    roomHeightM,
    tables,
    markers,
    seats,
    bookingsByKey,
    currentUserId,
    editMode,
    selectedTableId,
    selectedMarkerId,
    selectedSeatKey,
  ])

  const selectedTable = editMode ? tables.find((tbl) => tbl.id === selectedTableId) ?? null : null
  const selectedMarker = editMode ? markers.find((mk) => mk.id === selectedMarkerId) ?? null : null

  if (webglError) {
    return (
      <div className="h-[360px] flex items-center justify-center border border-border bg-[#07070A] p-6 text-center">
        <p className="font-mono-label text-xs text-muted-foreground">{t('floorplan.webglUnavailable')}</p>
      </div>
    )
  }

  return (
    <div
      className={`relative w-full ${
        fullscreen || kioskMode ? 'h-full' : 'h-[400px] sm:h-[520px]'
      } ${kioskMode ? 'border border-border/60' : 'border border-border'} bg-[#07070A] overflow-hidden select-none`}
    >
      <div ref={mountRef} className={`w-full h-full ${kioskMode ? 'pointer-events-none' : ''}`} />

      {/* Projected 2D Tron floating seat badges (auto-LOD for 40+ seat banquet halls) */}
      <div className="absolute inset-0 pointer-events-none overflow-hidden">
        {labels.map(
          (lbl) =>
            lbl.visible &&
            (effectiveShowAllBadges || lbl.isMine || lbl.isSelected || !!lbl.username) && (
              <div
                key={lbl.seatKey}
                style={{ transform: `translate(${lbl.x}px, ${lbl.y}px) translate(-50%, -100%)` }}
                className={`absolute top-0 left-0 ${
                  kioskMode ? 'px-2 py-0.5 text-[11px] sm:text-xs' : 'px-1.5 py-0.5 text-[10px]'
                } font-mono leading-none whitespace-nowrap border ${
                  lbl.isMine
                    ? 'bg-emerald-950/90 border-emerald-400 text-emerald-300'
                    : lbl.username
                      ? 'bg-background/90 border-accent text-foreground'
                      : 'bg-background/75 border-sky-500/50 text-sky-300/90'
                }`}
              >
                <span className="font-bold">#{lbl.seatNumber}</span>
                {lbl.username && <span className="ml-1">{lbl.username}</span>}
                {lbl.liveStatus && (
                  <span
                    className="inline-block w-1.5 h-1.5 ml-1 rounded-full align-middle"
                    style={{ backgroundColor: LIVE_STATUS_BY_ID[lbl.liveStatus]?.dotColor }}
                  />
                )}
              </div>
            ),
        )}
      </div>

      {/* Camera preset controls + large-room badge toggle */}
      {!kioskMode && (
      <div className="absolute top-2.5 right-2.5 flex flex-wrap items-center justify-end gap-1">
        {seats.length > 24 && (
          <button
            type="button"
            onClick={() => setShowAllBadges(!effectiveShowAllBadges)}
            className={`px-2 py-1.5 min-h-[32px] border text-[10px] font-mono-label inline-flex items-center gap-1 transition-colors ${
              effectiveShowAllBadges
                ? 'bg-accent/15 border-accent text-accent'
                : 'bg-background/85 border-border text-muted-foreground hover:text-foreground'
            }`}
            title={t('floorplan.toggleBadges')}
          >
            <Tag size={11} /> {effectiveShowAllBadges ? t('floorplan.badgesAll') : t('floorplan.badgesOccupied')}
          </button>
        )}
        <button
          type="button"
          onClick={() => setCameraPreset('orbit')}
          className="px-2 py-1.5 min-h-[32px] bg-background/85 border border-border hover:border-accent text-[10px] font-mono-label text-foreground inline-flex items-center gap-1 transition-colors"
        >
          <Compass size={11} /> {t('floorplan.camOrbit')}
        </button>
        <button
          type="button"
          onClick={() => setCameraPreset('iso')}
          className="px-2 py-1.5 min-h-[32px] bg-background/85 border border-border hover:border-accent text-[10px] font-mono-label text-foreground inline-flex items-center gap-1 transition-colors"
        >
          <Layers size={11} /> {t('floorplan.camIso')}
        </button>
        <button
          type="button"
          onClick={() => setCameraPreset('top')}
          className="px-2 py-1.5 min-h-[32px] bg-background/85 border border-border hover:border-accent text-[10px] font-mono-label text-foreground inline-flex items-center gap-1 transition-colors"
        >
          <Eye size={11} /> {t('floorplan.camTop')}
        </button>
        <button
          type="button"
          onClick={() => setCameraPreset('orbit')}
          aria-label={t('floorplan.camReset')}
          className="p-1.5 min-h-[32px] min-w-[32px] bg-background/85 border border-border hover:border-accent text-muted-foreground hover:text-foreground inline-flex items-center justify-center transition-colors"
        >
          <RotateCcw size={12} />
        </button>
      </div>
      )}

      {/* Contextual 3D Leroy Merlin Edit HUD (bottom-right) */}
      {selectedTable && (
        <div className="absolute bottom-2.5 right-2.5 max-w-[92%] bg-background/95 border border-accent px-3 py-2 space-y-1.5 shadow-[0_0_16px_rgba(255,61,0,0.25)]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono-label text-[10px] text-accent">
              {selectedTable.label} · {selectedTable.rotation_deg}°
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() =>
                  onUpdateTable(selectedTable.id, {
                    rotation_deg: (selectedTable.rotation_deg + 345) % 360,
                  })
                }
                className="px-1.5 py-1 border border-border hover:border-accent text-[10px] font-mono text-foreground"
              >
                -15°
              </button>
              <button
                type="button"
                onClick={() =>
                  onUpdateTable(selectedTable.id, {
                    rotation_deg: (selectedTable.rotation_deg + 15) % 360,
                  })
                }
                className="px-1.5 py-1 border border-border hover:border-accent text-[10px] font-mono text-foreground"
              >
                +15°
              </button>
              <button
                type="button"
                onClick={() =>
                  onUpdateTable(selectedTable.id, {
                    rotation_deg: (selectedTable.rotation_deg + 90) % 360,
                  })
                }
                className="px-1.5 py-1 border border-border hover:border-accent text-[10px] font-mono text-foreground inline-flex items-center gap-0.5"
              >
                <RotateCw size={10} /> 90°
              </button>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono">
            {(
              [
                ['seats_front', 'F', selectedTable.seats_front, 20],
                ['seats_back', 'B', selectedTable.seats_back, 20],
                ['seats_left', 'L', selectedTable.seats_left ?? 0, 6],
                ['seats_right', 'R', selectedTable.seats_right ?? 0, 6],
              ] as const
            ).map(([field, code, val, max]) => (
              <span key={field} className="inline-flex items-center gap-1 border border-border px-1.5 py-0.5">
                <span className="text-muted-foreground">{t(`floorplan.sideShort.${code}`)}</span>
                <button
                  type="button"
                  disabled={val <= 0}
                  onClick={() => onUpdateTable(selectedTable.id, { [field]: Math.max(0, val - 1) })}
                  className="px-1 text-muted-foreground hover:text-foreground disabled:opacity-30"
                >
                  −
                </button>
                <span className="text-foreground font-bold tabular-nums">{val}</span>
                <button
                  type="button"
                  disabled={val >= max}
                  onClick={() => onUpdateTable(selectedTable.id, { [field]: Math.min(max, val + 1) })}
                  className="px-1 text-accent hover:text-foreground disabled:opacity-30"
                >
                  +
                </button>
              </span>
            ))}
          </div>
        </div>
      )}

      {selectedMarker && (
        <div className="absolute bottom-2.5 right-2.5 max-w-[92%] bg-background/95 border border-sky-400 px-3 py-2 space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono-label text-[10px] text-sky-400">
              {selectedMarker.label || t(`floorplan.marker.${selectedMarker.kind}`)} · {selectedMarker.rotation_deg}° · H{' '}
              {resolveMarkerElevation(selectedMarker, roomHeightM).elevation_m.toFixed(2)}m
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() =>
                  onUpdateMarker(selectedMarker.id, {
                    rotation_deg: (selectedMarker.rotation_deg + 345) % 360,
                  })
                }
                className="px-1.5 py-1 border border-border hover:border-accent text-[10px] font-mono text-foreground"
              >
                -15°
              </button>
              <button
                type="button"
                onClick={() =>
                  onUpdateMarker(selectedMarker.id, {
                    rotation_deg: (selectedMarker.rotation_deg + 15) % 360,
                  })
                }
                className="px-1.5 py-1 border border-border hover:border-accent text-[10px] font-mono text-foreground"
              >
                +15°
              </button>
              <button
                type="button"
                onClick={() => {
                  const cur = resolveMarkerElevation(selectedMarker, roomHeightM).elevation_m
                  onUpdateMarker(selectedMarker.id, { elevation_m: round2(Math.max(0, cur - 0.1)) })
                }}
                aria-label={t('floorplan.lowerElevation')}
                className="p-1 border border-border hover:border-accent text-foreground"
              >
                <ArrowDown size={11} />
              </button>
              <button
                type="button"
                onClick={() => {
                  const cur = resolveMarkerElevation(selectedMarker, roomHeightM).elevation_m
                  onUpdateMarker(selectedMarker.id, {
                    elevation_m: round2(Math.min(roomHeightM - 0.1, cur + 0.1)),
                  })
                }}
                aria-label={t('floorplan.raiseElevation')}
                className="p-1 border border-border hover:border-accent text-foreground"
              >
                <ArrowUp size={11} />
              </button>
            </div>
          </div>
          {selectedMarker.kind === 'projector' && (
            <div className="flex flex-wrap items-center gap-1 text-[10px] font-mono">
              <button
                type="button"
                onClick={() => onUpdateMarker(selectedMarker.id, { elevation_m: 0.76 })}
                className="px-2 py-0.5 border border-border hover:border-accent text-foreground"
              >
                {t('floorplan.vpTable')}
              </button>
              <button
                type="button"
                onClick={() => onUpdateMarker(selectedMarker.id, { elevation_m: 1.4 })}
                className="px-2 py-0.5 border border-border hover:border-accent text-foreground"
              >
                {t('floorplan.vpTripod')}
              </button>
              <button
                type="button"
                onClick={() =>
                  onUpdateMarker(selectedMarker.id, {
                    elevation_m: round2(Math.max(1.8, roomHeightM - 0.25)),
                  })
                }
                className="px-2 py-0.5 border border-border hover:border-accent text-foreground"
              >
                {t('floorplan.vpCeiling')}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Room size & interaction hint */}
      {!kioskMode && (
        <div className="absolute bottom-2.5 left-2.5 px-2.5 py-1 bg-background/85 border border-border font-mono-label text-[10px] text-muted-foreground pointer-events-none">
          {roomWidthM.toFixed(1)}m × {roomDepthM.toFixed(1)}m ·{' '}
          {editMode ? t('floorplan.edit3dHint') : t('floorplan.orbitHint')}
        </div>
      )}
    </div>
  )
}
