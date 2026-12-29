import type { Recap } from '../types'

export interface WrappedCardLabels {
  kicker: string
  nights: string
  players: string
  media: string
  tournaments: string
  mvp: string
  mvpWins: string
  champions: string
  trophies: string
  footer: string
  /** Subtle "LAN Party Manager / lanpartymanager.com" sign-off (default true). */
  showSignature?: boolean
  /** Optional custom crew name shown alongside the kicker on the poster header. */
  crewName?: string | null
}

/** Draw a crisp 1080x1350 brutalist dark editorial PNG poster for a LAN recap,
 *  ready to drop in Discord, WhatsApp, or Instagram. Pure Canvas 2D — zero
 *  external dependency, works offline on a local LAN. */
export async function renderWrappedPoster(
  recap: Recap,
  dateRange: string,
  labels: WrappedCardLabels,
): Promise<Blob> {
  const W = 1080
  const H = 1350
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas 2D unavailable')

  const BG = '#0A0A0A'
  const CARD = '#121212'
  const BORDER = '#262626'
  const FG = '#FAFAFA'
  const MUTED = '#8F8A87'
  const ACCENT = '#FF3D00'
  const SANS = "'Inter Tight', system-ui, -apple-system, sans-serif"
  const MONO = "'JetBrains Mono', ui-monospace, monospace"

  // Background + top accent rule
  ctx.fillStyle = BG
  ctx.fillRect(0, 0, W, H)
  ctx.fillStyle = ACCENT
  ctx.fillRect(0, 0, W, 10)

  const pad = 72
  let y = 78

  // Header brand + kicker
  const showSig = labels.showSignature !== false
  const topLeft = labels.crewName
    ? `${labels.crewName.toUpperCase()} · ${labels.kicker.toUpperCase()}`
    : labels.kicker.toUpperCase()
  ctx.font = `700 22px ${MONO}`
  ctx.fillStyle = ACCENT
  ctx.fillText(topLeft.slice(0, 44), pad, y)

  if (showSig) {
    ctx.font = `700 20px ${MONO}`
    ctx.fillStyle = MUTED
    ctx.textAlign = 'right'
    ctx.fillText('LAN PARTY MANAGER', W - pad, y)
    ctx.textAlign = 'left'
  }

  y += 74
  // Event title (wrapped cleanly to at most 2 lines)
  ctx.font = `900 76px ${SANS}`
  ctx.fillStyle = FG
  const words = recap.event.title.split(/\s+/)
  const lines: string[] = []
  let cur = ''
  for (const w of words) {
    const test = cur ? `${cur} ${w}` : w
    if (ctx.measureText(test).width > W - pad * 2 && cur) {
      lines.push(cur)
      cur = w
    } else {
      cur = test
    }
  }
  if (cur) lines.push(cur)
  for (const line of lines.slice(0, 2)) {
    ctx.fillText(line, pad, y)
    y += 82
  }

  // Date range
  ctx.font = `500 22px ${MONO}`
  ctx.fillStyle = MUTED
  ctx.fillText(dateRange.toUpperCase(), pad, y)
  y += 44

  // Divider
  ctx.fillStyle = BORDER
  ctx.fillRect(pad, y, W - pad * 2, 1)
  y += 36

  // 4-cell KPI grid (2x2)
  const kpis = [
    { label: labels.nights, value: String(recap.event.nights) },
    { label: labels.players, value: String(recap.attendance.attendee_count) },
    { label: labels.media, value: String(recap.media.total) },
    { label: labels.tournaments, value: String(recap.tournaments.length) },
  ]
  const gap = 16
  const cellW = (W - pad * 2 - gap) / 2
  const cellH = 152
  kpis.forEach((k, i) => {
    const col = i % 2
    const row = Math.floor(i / 2)
    const x = pad + col * (cellW + gap)
    const cy = y + row * (cellH + gap)
    ctx.fillStyle = CARD
    ctx.fillRect(x, cy, cellW, cellH)
    ctx.strokeStyle = BORDER
    ctx.lineWidth = 2
    ctx.strokeRect(x, cy, cellW, cellH)

    ctx.font = `700 18px ${MONO}`
    ctx.fillStyle = MUTED
    ctx.fillText(k.label.toUpperCase(), x + 26, cy + 44)

    ctx.font = `900 64px ${SANS}`
    ctx.fillStyle = i === 0 ? ACCENT : FG
    ctx.fillText(k.value, x + 26, cy + 120)
  })
  y += cellH * 2 + gap + 36

  // MVP highlight box
  if (recap.mvp) {
    const boxH = 148
    ctx.fillStyle = '#190D08'
    ctx.fillRect(pad, y, W - pad * 2, boxH)
    ctx.strokeStyle = ACCENT
    ctx.lineWidth = 2
    ctx.strokeRect(pad, y, W - pad * 2, boxH)

    ctx.font = `700 18px ${MONO}`
    ctx.fillStyle = ACCENT
    ctx.fillText(`// ${labels.mvp.toUpperCase()}`, pad + 28, y + 42)

    ctx.font = `900 48px ${SANS}`
    ctx.fillStyle = FG
    ctx.fillText(recap.mvp.username, pad + 28, y + 104)

    ctx.font = `700 22px ${MONO}`
    ctx.fillStyle = MUTED
    ctx.textAlign = 'right'
    ctx.fillText(labels.mvpWins.toUpperCase(), W - pad - 28, y + 102)
    ctx.textAlign = 'left'
    y += boxH + 28
  }

  // Champions list (up to 3)
  const champs = recap.tournaments.filter((t) => t.champion).slice(0, 3)
  if (champs.length > 0 && y < H - 240) {
    ctx.font = `700 18px ${MONO}`
    ctx.fillStyle = ACCENT
    ctx.fillText(`// ${labels.champions.toUpperCase()}`, pad, y + 18)
    y += 38
    for (const c of champs) {
      if (y > H - 170) break
      ctx.fillStyle = CARD
      ctx.fillRect(pad, y, W - pad * 2, 68)
      ctx.strokeStyle = BORDER
      ctx.lineWidth = 1.5
      ctx.strokeRect(pad, y, W - pad * 2, 68)

      ctx.font = `700 20px ${MONO}`
      ctx.fillStyle = MUTED
      ctx.fillText(c.game_name.toUpperCase().slice(0, 26), pad + 22, y + 42)

      ctx.font = `800 26px ${SANS}`
      ctx.fillStyle = FG
      ctx.textAlign = 'right'
      ctx.fillText(c.champion!.team_name.slice(0, 26), W - pad - 22, y + 44)
      ctx.textAlign = 'left'
      y += 80
    }
    y += 12
  }

  // Trophies (up to 2)
  if (recap.trophies.length > 0 && y < H - 180) {
    ctx.font = `700 18px ${MONO}`
    ctx.fillStyle = ACCENT
    ctx.fillText(`// ${labels.trophies.toUpperCase()}`, pad, y + 18)
    y += 38
    for (const tr of recap.trophies.slice(0, 2)) {
      if (y > H - 130) break
      const winnerNames = tr.winners.map((w) => w.username).join(', ')
      ctx.font = `800 24px ${SANS}`
      ctx.fillStyle = FG
      ctx.fillText(`${tr.trophy.emoji || '*'} ${tr.trophy.name}`, pad, y + 26)
      ctx.font = `700 20px ${MONO}`
      ctx.fillStyle = ACCENT
      ctx.textAlign = 'right'
      ctx.fillText(winnerNames.slice(0, 28), W - pad, y + 26)
      ctx.textAlign = 'left'
      y += 44
    }
  }

  // Footer colophon
  ctx.fillStyle = BORDER
  ctx.fillRect(pad, H - 96, W - pad * 2, 1)
  ctx.font = `500 18px ${MONO}`
  ctx.fillStyle = MUTED
  ctx.fillText(labels.footer.toUpperCase(), pad, H - 54)
  if (showSig) {
    ctx.textAlign = 'right'
    ctx.fillStyle = ACCENT
    ctx.fillText('LANPARTYMANAGER.COM', W - pad, H - 54)
    ctx.textAlign = 'left'
  }

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob)
      else reject(new Error('Failed to export PNG'))
    }, 'image/png')
  })
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}
