import type { AnnualWrapped } from '../types'

export interface AnnualWrappedCardLabels {
  kicker: string
  subtitle: string
  lans: string
  personNights: string
  matches: string
  media: string
  messages: string
  cards: string
  legends: string
  topWinner: string
  topChatter: string
  topPhotographer: string
  eventsHeading: string
  footer: string
}

/** Draw a crisp 1080x1350 brutalist midnight-gold PNG poster for the crew's
 *  annual year-in-review ("Crew Wrapped 2026"), ready to drop into Discord,
 *  WhatsApp or Craving Chat. Pure Canvas 2D — zero external dependency. */
export async function renderAnnualWrappedPoster(
  data: AnnualWrapped,
  labels: AnnualWrappedCardLabels,
): Promise<Blob> {
  const W = 1080
  const H = 1350
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas 2D unavailable')

  const BG = '#08080A'
  const CARD = '#121216'
  const BORDER = '#26262C'
  const FG = '#FAFAFA'
  const MUTED = '#9A9692'
  const GOLD = '#F5C451'
  const ACCENT = '#FF3D00'
  const SANS = "'Inter Tight', system-ui, -apple-system, sans-serif"
  const MONO = "'JetBrains Mono', ui-monospace, monospace"

  // Background + subtle midnight-gold top gradient accent bar
  ctx.fillStyle = BG
  ctx.fillRect(0, 0, W, H)

  const barGrad = ctx.createLinearGradient(0, 0, W, 0)
  barGrad.addColorStop(0, GOLD)
  barGrad.addColorStop(0.55, ACCENT)
  barGrad.addColorStop(1, GOLD)
  ctx.fillStyle = barGrad
  ctx.fillRect(0, 0, W, 10)

  const pad = 72
  let y = 78

  // Top kicker & optional signature
  const showSig = data.show_signature !== false
  const topLeft = data.crew_name
    ? `${data.crew_name.toUpperCase()} · ${labels.kicker.toUpperCase()}`
    : labels.kicker.toUpperCase()
  ctx.font = `700 22px ${MONO}`
  ctx.fillStyle = GOLD
  ctx.fillText(topLeft.slice(0, 44), pad, y)

  if (showSig) {
    ctx.font = `700 20px ${MONO}`
    ctx.fillStyle = MUTED
    ctx.textAlign = 'right'
    ctx.fillText('LAN PARTY MANAGER', W - pad, y)
    ctx.textAlign = 'left'
  }

  // Hero year headline
  y += 96
  ctx.font = `900 112px ${SANS}`
  ctx.fillStyle = FG
  ctx.fillText(String(data.year), pad, y)

  ctx.font = `700 24px ${MONO}`
  ctx.fillStyle = ACCENT
  ctx.textAlign = 'right'
  ctx.fillText(labels.subtitle.toUpperCase().slice(0, 32), W - pad, y - 14)
  ctx.textAlign = 'left'

  y += 34
  ctx.fillStyle = BORDER
  ctx.fillRect(pad, y, W - pad * 2, 1)
  y += 34

  // 6-cell KPI grid (3x2)
  const kpis = [
    { label: labels.lans, value: String(data.lan_count), highlight: GOLD },
    { label: labels.personNights, value: String(data.total_person_nights), highlight: ACCENT },
    { label: labels.matches, value: String(data.matches_completed), highlight: FG },
    { label: labels.media, value: String(data.photos_count + data.videos_count), highlight: FG },
    { label: labels.messages, value: String(data.chat_messages_count), highlight: FG },
    { label: labels.cards, value: String(data.cards_pulled_count), highlight: FG },
  ]
  const gap = 16
  const cellW = (W - pad * 2 - gap * 2) / 3
  const cellH = 148
  kpis.forEach((k, i) => {
    const col = i % 3
    const row = Math.floor(i / 3)
    const x = pad + col * (cellW + gap)
    const cy = y + row * (cellH + gap)
    ctx.fillStyle = CARD
    ctx.fillRect(x, cy, cellW, cellH)
    ctx.strokeStyle = BORDER
    ctx.lineWidth = 2
    ctx.strokeRect(x, cy, cellW, cellH)

    ctx.font = `700 16px ${MONO}`
    ctx.fillStyle = MUTED
    ctx.fillText(k.label.toUpperCase().slice(0, 18), x + 22, cy + 40)

    ctx.font = `900 56px ${SANS}`
    ctx.fillStyle = k.highlight
    ctx.fillText(k.value, x + 22, cy + 114)
  })
  y += cellH * 2 + gap + 42

  // Hall of Legends (up to 3)
  const legends: { role: string; name: string; stat: string }[] = []
  if (data.top_winner) {
    legends.push({ role: labels.topWinner, name: data.top_winner.username, stat: `${data.top_winner.count}` })
  }
  if (data.top_chatter) {
    legends.push({ role: labels.topChatter, name: data.top_chatter.username, stat: `${data.top_chatter.count}` })
  }
  if (data.top_photographer) {
    legends.push({ role: labels.topPhotographer, name: data.top_photographer.username, stat: `${data.top_photographer.count}` })
  }

  if (legends.length > 0) {
    ctx.font = `700 18px ${MONO}`
    ctx.fillStyle = GOLD
    ctx.fillText(`// ${labels.legends.toUpperCase()}`, pad, y)
    y += 24
    for (const item of legends) {
      ctx.fillStyle = '#17140E'
      ctx.fillRect(pad, y, W - pad * 2, 78)
      ctx.strokeStyle = '#3B2F14'
      ctx.lineWidth = 1.5
      ctx.strokeRect(pad, y, W - pad * 2, 78)

      ctx.font = `700 17px ${MONO}`
      ctx.fillStyle = GOLD
      ctx.fillText(item.role.toUpperCase().slice(0, 26), pad + 24, y + 32)

      ctx.font = `900 30px ${SANS}`
      ctx.fillStyle = FG
      ctx.fillText(item.name.slice(0, 24), pad + 24, y + 65)

      ctx.font = `900 34px ${MONO}`
      ctx.fillStyle = ACCENT
      ctx.textAlign = 'right'
      ctx.fillText(item.stat, W - pad - 24, y + 52)
      ctx.textAlign = 'left'
      y += 90
    }
    y += 16
  }

  // LAN events list (up to 4)
  if (data.events.length > 0 && y < H - 180) {
    ctx.font = `700 18px ${MONO}`
    ctx.fillStyle = ACCENT
    ctx.fillText(`// ${labels.eventsHeading.toUpperCase()}`, pad, y)
    y += 24
    for (const ev of data.events.slice(0, 4)) {
      if (y > H - 150) break
      ctx.fillStyle = CARD
      ctx.fillRect(pad, y, W - pad * 2, 58)
      ctx.strokeStyle = BORDER
      ctx.lineWidth = 1.5
      ctx.strokeRect(pad, y, W - pad * 2, 58)

      ctx.font = `800 24px ${SANS}`
      ctx.fillStyle = FG
      ctx.fillText(ev.title.slice(0, 34), pad + 22, y + 38)

      ctx.font = `600 18px ${MONO}`
      ctx.fillStyle = MUTED
      ctx.textAlign = 'right'
      ctx.fillText(`${ev.start_date} · ${ev.nights}N`, W - pad - 22, y + 36)
      ctx.textAlign = 'left'
      y += 68
    }
  }

  // Footer
  ctx.fillStyle = BORDER
  ctx.fillRect(pad, H - 96, W - pad * 2, 1)
  ctx.font = `600 18px ${MONO}`
  ctx.fillStyle = MUTED
  ctx.fillText(labels.footer.toUpperCase(), pad, H - 52)
  if (showSig) {
    ctx.fillStyle = GOLD
    ctx.textAlign = 'right'
    ctx.fillText('lanpartymanager.com', W - pad, H - 52)
    ctx.textAlign = 'left'
  }

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob)
      else reject(new Error('Poster export failed'))
    }, 'image/png')
  })
}

export function buildAnnualWrappedDiscordText(
  data: AnnualWrapped,
  lang: string,
): string {
  const isFr = lang.startsWith('fr')
  const title = data.crew_name
    ? `✨ **${data.crew_name} — Crew Wrapped ${data.year}**`
    : `✨ **Crew Wrapped ${data.year}**`
  const lines: string[] = [title, '']

  if (isFr) {
    lines.push(
      `🏠 **${data.lan_count}** LAN (${data.total_person_nights} nuits-joueurs)`,
      `⚔️ **${data.matches_completed}** matchs joués · **${data.tournaments_count}** tournois`,
      `📸 **${data.photos_count}** photos & **${data.videos_count}** vidéos`,
      `💬 **${data.chat_messages_count}** messages dans le Craving Chat`,
    )
    if (data.cards_pulled_count > 0) lines.push(`🃏 **${data.cards_pulled_count}** cartes tirées`)
    if (data.trophies_revealed_count > 0) lines.push(`🏆 **${data.trophies_revealed_count}** trophées décernés`)
    if (data.top_winner || data.top_chatter || data.top_photographer) {
      lines.push('')
      if (data.top_winner) lines.push(`🥇 Champion de l'année : **${data.top_winner.username}** (${data.top_winner.count})`)
      if (data.top_chatter) lines.push(`🗣️ Plus bavard : **${data.top_chatter.username}** (${data.top_chatter.count} msg)`)
      if (data.top_photographer) lines.push(`📷 Reporter officiel : **${data.top_photographer.username}** (${data.top_photographer.count} médias)`)
    }
  } else {
    lines.push(
      `🏠 **${data.lan_count}** LANs (${data.total_person_nights} player-nights)`,
      `⚔️ **${data.matches_completed}** matches played · **${data.tournaments_count}** tournaments`,
      `📸 **${data.photos_count}** photos & **${data.videos_count}** videos`,
      `💬 **${data.chat_messages_count}** Craving Chat messages`,
    )
    if (data.cards_pulled_count > 0) lines.push(`🃏 **${data.cards_pulled_count}** cards pulled`)
    if (data.trophies_revealed_count > 0) lines.push(`🏆 **${data.trophies_revealed_count}** trophies revealed`)
    if (data.top_winner || data.top_chatter || data.top_photographer) {
      lines.push('')
      if (data.top_winner) lines.push(`🥇 Champion of the Year: **${data.top_winner.username}** (${data.top_winner.count})`)
      if (data.top_chatter) lines.push(`🗣️ Top Chatter: **${data.top_chatter.username}** (${data.top_chatter.count} msgs)`)
      if (data.top_photographer) lines.push(`📷 Official Photographer: **${data.top_photographer.username}** (${data.top_photographer.count} uploads)`)
    }
  }

  return lines.join('\n')
}
