import { useEffect, useMemo, useState } from 'react'
import { CheckCircle2, Flag, RotateCcw, Save, Trophy } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { tournamentsApi } from '../../lib/api'
import { apiErrorMessage } from '../../lib/apiError'
import { useToast } from '../../contexts/ToastContext'
import Button from '../ui/Button'
import type { Tournament } from '../../types'

const DEFAULT_GP_POINTS = [15, 12, 10, 8, 6, 5, 4, 3, 2, 1] as const

interface FfaGrandPrixViewProps {
  tournament: Tournament
  canEdit: boolean
  onUpdate: () => void
  onSelectTeam?: (team: Tournament['teams'][number], subtitle?: string) => void
}

export default function FfaGrandPrixView({ tournament, canEdit, onUpdate, onSelectTeam }: FfaGrandPrixViewProps) {
  const { t } = useTranslation()
  const { push } = useToast()
  const totalRounds = Math.max(1, tournament.ffa_rounds ?? 4)
  const results = useMemo(() => tournament.ffa_results ?? [], [tournament.ffa_results])
  const maxSavedRound = results.reduce((acc, r) => Math.max(acc, r.round_number), 0)
  const roundCount = Math.max(totalRounds, maxSavedRound)
  const [selectedRound, setSelectedRound] = useState(1)
  const [saving, setSaving] = useState(false)

  // Local editable form state per team for the currently selected round
  const [entries, setEntries] = useState<Record<number, { placement: string; points: string }>>({})

  useEffect(() => {
    const initial: Record<number, { placement: string; points: string }> = {}
    const existingForRound = results.filter((r) => r.round_number === selectedRound)
    const byTeam = new Map(existingForRound.map((r) => [r.team_id, r]))
    tournament.teams.forEach((tm, idx) => {
      const row = byTeam.get(tm.id)
      const defaultRank = idx + 1
      initial[tm.id] = row
        ? { placement: row.placement != null ? String(row.placement) : '', points: String(row.points) }
        : {
            placement: String(defaultRank),
            points: String(DEFAULT_GP_POINTS[idx] ?? Math.max(0, 10 - idx)),
          }
    })
    setEntries(initial)
  }, [selectedRound, tournament.id, tournament.teams, results])

  const cumulative = useMemo(() => {
    const totals = new Map<number, { points: number; wins: number; rounds: number }>()
    for (const tm of tournament.teams) totals.set(tm.id, { points: 0, wins: 0, rounds: 0 })
    for (const r of results) {
      const cur = totals.get(r.team_id) ?? { points: 0, wins: 0, rounds: 0 }
      cur.points += r.points
      cur.rounds += 1
      if (r.placement === 1) cur.wins += 1
      totals.set(r.team_id, cur)
    }
    return [...tournament.teams]
      .map((tm) => ({ team: tm, ...(totals.get(tm.id) ?? { points: 0, wins: 0, rounds: 0 }) }))
      .sort((a, b) => b.points - a.points || b.wins - a.wins || a.team.id - b.team.id)
  }, [tournament.teams, results])

  const handleSaveRound = async () => {
    setSaving(true)
    try {
      const payload = tournament.teams.map((tm) => {
        const raw = entries[tm.id] ?? { placement: '', points: '0' }
        const placement = raw.placement.trim() ? Math.max(1, Number(raw.placement)) : null
        const points = Number(raw.points) || 0
        return { team_id: tm.id, placement, points }
      })
      await tournamentsApi.saveFfaRound(tournament.id, selectedRound, payload)
      push(t('tournaments.ffa.savedToast', { n: selectedRound }), 'success')
      onUpdate()
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
    } finally {
      setSaving(false)
    }
  }

  const handleComplete = async () => {
    setSaving(true)
    try {
      await tournamentsApi.completeFfa(tournament.id)
      push(t('tournaments.ffa.completedToast'), 'success')
      onUpdate()
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
    } finally {
      setSaving(false)
    }
  }

  const handleReopen = async () => {
    setSaving(true)
    try {
      await tournamentsApi.reopenFfa(tournament.id)
      onUpdate()
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
    } finally {
      setSaving(false)
    }
  }

  const roundSaved = (rn: number) => results.some((r) => r.round_number === rn)

  return (
    <div className="space-y-6">
      {/* Grand Prix overall leaderboard */}
      <div className="border border-border bg-background/60 overflow-x-auto">
        <div className="px-4 py-3 border-b border-border flex items-center justify-between gap-2">
          <span className="font-mono-label text-xs text-accent flex items-center gap-1.5">
            <Trophy size={13} /> {t('tournaments.ffa.standingsTitle')}
          </span>
          {canEdit && results.length > 0 && (
            tournament.status === 'completed' ? (
              <Button size="sm" variant="outline" onClick={handleReopen} disabled={saving}>
                <RotateCcw size={12} /> {t('tournaments.ffa.reopen')}
              </Button>
            ) : (
              <Button size="sm" onClick={handleComplete} disabled={saving}>
                <Flag size={12} /> {t('tournaments.ffa.finish')}
              </Button>
            )
          )}
        </div>
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border bg-muted/40">
              <th className="px-3 py-2 text-left font-mono-label text-[10px] text-muted-foreground">#</th>
              <th className="px-3 py-2 text-left font-mono-label text-[10px] text-muted-foreground">{t('tournaments.standingsTable.team')}</th>
              <th className="px-3 py-2 text-center font-mono-label text-[10px] text-muted-foreground">{t('tournaments.ffa.roundsPlayed')}</th>
              <th className="px-3 py-2 text-center font-mono-label text-[10px] text-muted-foreground">{t('tournaments.ffa.firstPlaces')}</th>
              <th className="px-3 py-2 text-right font-mono-label text-[10px] text-muted-foreground">{t('tournaments.standingsTable.pts')}</th>
            </tr>
          </thead>
          <tbody>
            {cumulative.map((row, idx) => (
              <tr key={row.team.id} className={`border-b border-border last:border-0 ${idx === 0 ? 'bg-accent/5' : ''}`}>
                <td className="px-3 py-2.5 font-mono-label text-muted-foreground">{idx + 1}</td>
                <td className="px-3 py-2.5">
                  {onSelectTeam ? (
                    <button
                      type="button"
                      onClick={() =>
                        onSelectTeam(
                          row.team,
                          t('tournaments.rosterModal.ffaSummary', { points: row.points, wins: row.wins }),
                        )
                      }
                      aria-label={t('tournaments.rosterModal.viewRoster', { team: row.team.team_name })}
                      className="inline-flex items-center gap-2 font-bold text-foreground hover:text-accent transition-colors text-left min-h-[32px]"
                    >
                      {row.team.color && (
                        <span className="w-2.5 h-2.5 flex-shrink-0" style={{ backgroundColor: row.team.color }} />
                      )}
                      <span className="hover:underline decoration-accent/60 underline-offset-2">{row.team.team_name}</span>
                    </button>
                  ) : (
                    <span className="font-bold text-foreground">{row.team.team_name}</span>
                  )}
                </td>
                <td className="px-3 py-2.5 text-center font-mono text-muted-foreground">{row.rounds}</td>
                <td className="px-3 py-2.5 text-center font-mono text-foreground">{row.wins}</td>
                <td className="px-3 py-2.5 text-right font-mono font-black text-accent">{row.points}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Round tabs + scoring editor */}
      <div className="space-y-3">
        <div className="flex flex-wrap gap-1.5">
          {Array.from({ length: roundCount }, (_, i) => i + 1).map((rn) => {
            const active = rn === selectedRound
            const saved = roundSaved(rn)
            return (
              <button
                key={rn}
                type="button"
                onClick={() => setSelectedRound(rn)}
                className={`px-3 py-2 border font-mono-label text-xs inline-flex items-center gap-1.5 transition-colors ${
                  active
                    ? 'border-accent bg-accent text-accent-foreground'
                    : saved
                      ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-400 hover:border-emerald-400'
                      : 'border-border bg-card text-muted-foreground hover:text-foreground'
                }`}
              >
                {saved && <CheckCircle2 size={11} />}
                {t('tournaments.ffa.roundTab', { n: rn })}
              </button>
            )
          })}
        </div>

        <div className="border border-border bg-card divide-y divide-border">
          {tournament.teams.map((tm) => {
            const val = entries[tm.id] ?? { placement: '', points: '0' }
            return (
              <div key={tm.id} className="p-3 flex flex-wrap items-center justify-between gap-3">
                {onSelectTeam ? (
                  <button
                    type="button"
                    onClick={() => onSelectTeam(tm)}
                    aria-label={t('tournaments.rosterModal.viewRoster', { team: tm.team_name })}
                    className="font-semibold text-sm text-foreground hover:text-accent transition-colors min-w-[120px] flex-1 text-left inline-flex items-center gap-2 min-h-[32px]"
                  >
                    {tm.color && <span className="w-2.5 h-2.5 flex-shrink-0" style={{ backgroundColor: tm.color }} />}
                    <span className="truncate hover:underline decoration-accent/60 underline-offset-2">{tm.team_name}</span>
                  </button>
                ) : (
                  <span className="font-semibold text-sm text-foreground min-w-[120px] flex-1">{tm.team_name}</span>
                )}
                <div className="flex items-center gap-2">
                  <label className="flex items-center gap-1.5 text-xs text-muted-foreground font-mono-label">
                    {t('tournaments.ffa.rankLabel')}
                    <input
                      type="number"
                      min={1}
                      max={200}
                      disabled={!canEdit}
                      value={val.placement}
                      onChange={(e) => {
                        const rankNum = Number(e.target.value)
                        const autoPts = rankNum >= 1 && rankNum <= DEFAULT_GP_POINTS.length
                          ? String(DEFAULT_GP_POINTS[rankNum - 1])
                          : val.points
                        setEntries((prev) => ({
                          ...prev,
                          [tm.id]: { placement: e.target.value, points: autoPts },
                        }))
                      }}
                      className="w-16 h-9 px-2 bg-input border border-border text-foreground font-mono text-sm text-center"
                    />
                  </label>
                  <label className="flex items-center gap-1.5 text-xs text-muted-foreground font-mono-label">
                    {t('tournaments.ffa.pointsLabel')}
                    <input
                      type="number"
                      disabled={!canEdit}
                      value={val.points}
                      onChange={(e) =>
                        setEntries((prev) => ({
                          ...prev,
                          [tm.id]: { ...val, points: e.target.value },
                        }))
                      }
                      className="w-20 h-9 px-2 bg-input border border-border text-foreground font-mono font-bold text-sm text-right"
                    />
                  </label>
                </div>
              </div>
            )
          })}
          {canEdit && (
            <div className="p-3 flex justify-end bg-muted/30">
              <Button size="sm" onClick={handleSaveRound} disabled={saving}>
                <Save size={13} /> {t('tournaments.ffa.saveRound', { n: selectedRound })}
              </Button>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
