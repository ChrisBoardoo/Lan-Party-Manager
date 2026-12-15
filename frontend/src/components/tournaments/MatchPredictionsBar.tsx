import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Coins, X, Check, Lock } from 'lucide-react'
import { Match, MatchPredictionSummary } from '../../types'
import { predictionsApi } from '../../lib/api'
import { useToast } from '../../contexts/ToastContext'
import { apiErrorMessage } from '../../lib/apiError'

interface MatchPredictionsBarProps {
  match: Match
  summary: MatchPredictionSummary
  xpBalance: number
  presets: number[]
  onUpdated: (summary: MatchPredictionSummary, newBalance: number) => void
}

export default function MatchPredictionsBar({
  match,
  summary,
  xpBalance,
  presets,
  onUpdated,
}: MatchPredictionsBarProps) {
  const { t } = useTranslation()
  const { push } = useToast()

  const teamA = match.team_a
  const teamB = match.team_b
  const mine = summary.my_prediction

  const [open, setOpen] = useState(false)
  const [pickedTeamId, setPickedTeamId] = useState<number>(
    mine?.predicted_team_id ?? teamA?.id ?? 0,
  )
  const [wager, setWager] = useState<number>(mine?.wager_xp ?? presets[0] ?? 10)
  const [busy, setBusy] = useState(false)

  if (!teamA || !teamB) return null

  const effectiveBudget = xpBalance + (mine?.status === 'pending' ? mine.wager_xp : 0)

  const openForm = () => {
    setPickedTeamId(mine?.predicted_team_id ?? teamA.id)
    setWager(mine?.wager_xp ?? presets[0] ?? 10)
    setOpen(true)
  }

  const handleSubmit = async () => {
    if (!pickedTeamId || busy) return
    setBusy(true)
    try {
      const res = await predictionsApi.place(match.id, {
        predicted_team_id: pickedTeamId,
        wager_xp: wager,
      })
      onUpdated(res.prediction, res.xp_balance)
      setOpen(false)
      push(t('predictions.placedToast', { xp: wager }), 'success')
    } catch (err) {
      push(apiErrorMessage(err, t), 'error')
    } finally {
      setBusy(false)
    }
  }

  const handleCancel = async () => {
    if (busy) return
    setBusy(true)
    try {
      const res = await predictionsApi.cancel(match.id)
      onUpdated(res.prediction, res.xp_balance)
      setOpen(false)
      push(t('predictions.cancelledToast'), 'info')
    } catch (err) {
      push(apiErrorMessage(err, t), 'error')
    } finally {
      setBusy(false)
    }
  }

  const pickedTeamName =
    mine?.predicted_team_id === teamA.id
      ? teamA.team_name
      : mine?.predicted_team_id === teamB.id
        ? teamB.team_name
        : ''

  return (
    <div className="px-3 py-2 border-t border-border bg-background/60 space-y-2">
      {/* Odds bar + pot */}
      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2 text-[10px] font-mono-label">
          <span className="text-muted-foreground flex items-center gap-1 min-w-0 truncate">
            <Coins size={11} strokeWidth={1.6} className="text-accent shrink-0" />
            {summary.count > 0
              ? t('predictions.potSummary', { xp: summary.total_xp, count: summary.count })
              : t('predictions.noBetsYet')}
          </span>
          {summary.count > 0 && (
            <span className="text-foreground tabular-nums shrink-0">
              {summary.team_a_pct}% · {summary.team_b_pct}%
            </span>
          )}
        </div>
        {summary.count > 0 && (
          <div className="h-1.5 w-full bg-muted flex overflow-hidden">
            <div
              className="h-full bg-accent transition-[width] duration-200"
              style={{ width: `${summary.team_a_pct}%` }}
            />
            <div
              className="h-full bg-sky-500/80 transition-[width] duration-200"
              style={{ width: `${summary.team_b_pct}%` }}
            />
          </div>
        )}
      </div>

      {/* My existing prediction badge */}
      {mine && !open && (
        <div className="flex items-center justify-between gap-2 text-[10px] font-mono-label">
          {mine.status === 'pending' && (
            <span className="text-foreground truncate">
              {t('predictions.myBetPending', { team: pickedTeamName, xp: mine.wager_xp })}
            </span>
          )}
          {mine.status === 'won' && (
            <span className="text-emerald-400 font-bold">
              {t('predictions.myBetWon', { net: mine.net_xp, payout: mine.payout_xp })}
            </span>
          )}
          {mine.status === 'lost' && (
            <span className="text-red-400">
              {t('predictions.myBetLost', { xp: mine.wager_xp })}
            </span>
          )}
          {mine.status === 'refunded' && (
            <span className="text-muted-foreground">
              {t('predictions.myBetRefunded', { xp: mine.wager_xp })}
            </span>
          )}
          {summary.is_open && (
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={openForm}
                disabled={busy}
                className="px-2 py-1 min-h-[28px] border border-border text-muted-foreground hover:text-foreground hover:border-border-hover transition-colors"
              >
                {t('predictions.edit')}
              </button>
              <button
                type="button"
                onClick={handleCancel}
                disabled={busy}
                aria-label={t('predictions.cancel')}
                className="p-1 min-h-[28px] min-w-[28px] flex items-center justify-center border border-border text-muted-foreground hover:text-red-400 hover:border-red-400/50 transition-colors"
              >
                <X size={12} />
              </button>
            </div>
          )}
        </div>
      )}

      {/* Open CTA when no bet yet */}
      {!mine && summary.is_open && !open && (
        <button
          type="button"
          onClick={openForm}
          className="w-full min-h-[34px] px-2.5 py-1 border border-accent/40 bg-accent/5 hover:bg-accent/15 text-accent font-mono-label text-[10px] tracking-wider transition-colors flex items-center justify-center gap-1.5"
        >
          <Coins size={11} strokeWidth={1.6} />
          {t('predictions.placeCta')}
        </button>
      )}

      {/* Participant lock notice */}
      {summary.viewer_is_participant && match.status !== 'completed' && (
        <p className="text-[10px] font-mono-label text-muted-foreground flex items-center gap-1">
          <Lock size={10} className="shrink-0" />
          {t('predictions.participantLocked')}
        </p>
      )}

      {/* Inline wager picker */}
      {open && summary.is_open && (
        <div className="space-y-2 pt-1 border-t border-border">
          <div className="grid grid-cols-2 gap-1">
            {[teamA, teamB].map((team) => {
              const selected = pickedTeamId === team.id
              return (
                <button
                  key={team.id}
                  type="button"
                  onClick={() => setPickedTeamId(team.id)}
                  className={`min-h-[34px] px-2 py-1 text-[11px] font-semibold truncate border transition-colors ${
                    selected
                      ? 'border-accent bg-accent/15 text-accent'
                      : 'border-border bg-card text-foreground hover:border-border-hover'
                  }`}
                >
                  {team.team_name}
                </button>
              )
            })}
          </div>

          <div className="flex items-center gap-1">
            {presets.map((amount) => {
              const disabled = amount > effectiveBudget
              const selected = wager === amount
              return (
                <button
                  key={amount}
                  type="button"
                  disabled={disabled}
                  onClick={() => setWager(amount)}
                  className={`flex-1 min-h-[32px] font-mono text-[11px] font-bold border tabular-nums transition-colors ${
                    selected
                      ? 'border-accent bg-accent text-accent-foreground'
                      : disabled
                        ? 'border-border/50 text-muted-foreground/40 cursor-not-allowed'
                        : 'border-border bg-card text-foreground hover:border-accent/60'
                  }`}
                >
                  {amount}
                </button>
              )
            })}
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={busy || wager > effectiveBudget}
              onClick={handleSubmit}
              className="flex-1 min-h-[34px] px-2 bg-accent text-accent-foreground hover:bg-accent/90 disabled:opacity-50 font-mono-label text-[10px] flex items-center justify-center gap-1 transition-colors"
            >
              <Check size={12} />
              {t('predictions.confirmBet', { xp: wager })}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setOpen(false)}
              className="min-h-[34px] px-2.5 border border-border text-muted-foreground hover:text-foreground font-mono-label text-[10px] transition-colors"
            >
              {t('common.cancel')}
            </button>
          </div>
          {effectiveBudget < (presets[0] ?? 10) && (
            <p className="text-[10px] font-mono-label text-red-400">
              {t('predictions.notEnoughXp', { balance: effectiveBudget })}
            </p>
          )}
        </div>
      )}
    </div>
  )
}
