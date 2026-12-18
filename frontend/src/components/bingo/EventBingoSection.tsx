import { useCallback, useEffect, useMemo, useState } from 'react'
import { CheckCircle2, Clock, Grid3x3, Sparkles, RefreshCw } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { bingoApi } from '../../lib/api'
import { apiErrorMessage } from '../../lib/apiError'
import { useToast } from '../../contexts/ToastContext'
import CollapsibleCard from '../ui/CollapsibleCard'
import Button from '../ui/Button'
import BingoCellModal from './BingoCellModal'
import type { BingoCell, EventBingoGrid } from '../../types'

interface EventBingoSectionProps {
  eventId: number
  isAdmin: boolean
}

export default function EventBingoSection({ eventId, isAdmin }: EventBingoSectionProps) {
  const { t, i18n } = useTranslation()
  const { push } = useToast()
  const [grid, setGrid] = useState<EventBingoGrid | null>(null)
  const [loading, setLoading] = useState(true)
  const [generating, setGenerating] = useState(false)
  const [selectedSize, setSelectedSize] = useState<3 | 4>(4)
  const [activeCell, setActiveCell] = useState<BingoCell | null>(null)

  const load = useCallback(() => {
    bingoApi
      .getEvent(eventId)
      .then((data) => {
        setGrid(data)
        if (data.cells.length > 0) setSelectedSize(data.grid_size)
      })
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [eventId])

  useEffect(() => {
    load()
  }, [load])

  const winningPositions = useMemo(() => {
    const s = new Set<number>()
    if (!grid) return s
    for (const line of grid.completed_lines) {
      for (const pos of line) s.add(pos)
    }
    return s
  }, [grid])

  const handleGenerate = async (size: 3 | 4) => {
    if (generating) return
    setGenerating(true)
    try {
      const lang = i18n.language.startsWith('fr') ? 'fr' : 'en'
      const next = await bingoApi.generate(eventId, { grid_size: size, lang })
      setGrid(next)
      setSelectedSize(size)
      push(t('bingo.generatedToast'), 'success')
    } catch (err) {
      push(apiErrorMessage(err, t), 'error')
    } finally {
      setGenerating(false)
    }
  }

  const summaryText = grid && grid.stats.total > 0
    ? `${grid.stats.validated}/${grid.stats.total}${grid.completed_lines.length > 0 ? ` · ${grid.completed_lines.length}L` : ''}`
    : t('bingo.emptySummary')

  return (
    <>
      <CollapsibleCard
        id="event-bingo"
        storageKey={`event_${eventId}_bingo`}
        defaultOpen
        icon={<Grid3x3 size={12} strokeWidth={1.6} />}
        title={t('bingo.title')}
        summary={summaryText}
        actions={
          isAdmin ? (
            <div className="flex items-center gap-1.5">
              <div className="flex border border-border">
                {([3, 4] as const).map((sz) => (
                  <button
                    key={sz}
                    type="button"
                    onClick={() => setSelectedSize(sz)}
                    className={`px-2 py-1 font-mono-label text-[10px] transition-colors ${
                      selectedSize === sz ? 'bg-accent text-accent-foreground' : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {sz}×{sz}
                  </button>
                ))}
              </div>
              <Button size="sm" variant="outline" onClick={() => handleGenerate(selectedSize)} disabled={generating}>
                <RefreshCw size={11} className={generating ? 'animate-spin' : ''} />
                {grid && grid.cells.length > 0 ? t('bingo.regenerate') : t('bingo.generate')}
              </Button>
            </div>
          ) : undefined
        }
      >
        <div className="pt-3 space-y-3">
          {loading ? (
            <div className="h-32 bg-muted animate-pulse" />
          ) : !grid || grid.cells.length === 0 ? (
            <div className="border border-dashed border-border p-5 text-center space-y-2">
              <p className="font-mono-label text-xs text-muted-foreground">{t('bingo.notGeneratedYet')}</p>
              {isAdmin && (
                <Button size="sm" onClick={() => handleGenerate(selectedSize)} disabled={generating}>
                  <Sparkles size={12} /> {t('bingo.generate')} ({selectedSize}×{selectedSize})
                </Button>
              )}
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <p className="font-mono-label text-[10px] text-muted-foreground">
                  {t('bingo.progressBar', {
                    validated: grid.stats.validated,
                    total: grid.stats.total,
                    lines: grid.completed_lines.length,
                  })}
                </p>
                {grid.full_bingo && (
                  <span className="px-2 py-0.5 bg-accent text-accent-foreground font-mono-label text-[10px]">
                    🔥 {t('bingo.fullBingoBadge')}
                  </span>
                )}
              </div>

              <div
                className={`grid gap-1.5 sm:gap-2 ${
                  grid.grid_size === 3 ? 'grid-cols-3' : 'grid-cols-2 sm:grid-cols-4'
                }`}
              >
                {grid.cells.map((cell) => {
                  const inLine = winningPositions.has(cell.position)
                  const borderCls = inLine
                    ? 'border-accent bg-accent/15 shadow-[0_0_14px_rgba(255,61,0,0.22)]'
                    : cell.status === 'validated'
                      ? 'border-emerald-500/60 bg-emerald-500/10'
                      : cell.status === 'pending'
                        ? 'border-amber-500/60 bg-amber-500/10'
                        : 'border-border bg-background hover:border-accent/70'

                  return (
                    <button
                      key={cell.id}
                      type="button"
                      onClick={() => setActiveCell(cell)}
                      className={`relative text-left p-2.5 sm:p-3 border min-h-[84px] flex flex-col justify-between gap-2 transition-colors ${borderCls}`}
                    >
                      <span className="text-[11px] sm:text-xs font-semibold text-foreground leading-snug line-clamp-3">
                        {cell.label}
                      </span>

                      <div className="flex items-center justify-between gap-1 w-full">
                        {cell.status === 'validated' ? (
                          <span className="inline-flex items-center gap-1 font-mono-label text-[10px] text-emerald-400 truncate">
                            <CheckCircle2 size={11} className="shrink-0" />
                            <span className="truncate">{cell.claimed_by_username}</span>
                          </span>
                        ) : cell.status === 'pending' ? (
                          <span className="inline-flex items-center gap-1 font-mono-label text-[10px] text-amber-400">
                            <Clock size={11} className="shrink-0" />
                            {cell.votes_count}/{cell.votes_required}
                          </span>
                        ) : (
                          <span className="font-mono-label text-[9px] text-muted-foreground">
                            +25 XP
                          </span>
                        )}

                        {cell.thumbnail_url && (
                          <img
                            src={cell.thumbnail_url}
                            alt=""
                            className="w-5 h-5 object-cover border border-border shrink-0"
                          />
                        )}
                      </div>
                    </button>
                  )
                })}
              </div>
            </>
          )}
        </div>
      </CollapsibleCard>

      {activeCell && (
        <BingoCellModal
          cell={activeCell}
          onClose={() => setActiveCell(null)}
          onUpdated={setGrid}
        />
      )}
    </>
  )
}
