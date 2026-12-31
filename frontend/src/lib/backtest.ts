import type { BacktestResult, TradeAuditRow } from '../types/pipeline'
import { money, pct, shortDay } from './format'

const EXIT_NAMES: Record<string, string> = {
  stop_loss: 'Stop-loss',
  take_profit: 'Take-profit',
  horizon_end: 'Held to plan',
  rebalance: 'Rebalance',
  end_of_data: 'End of period',
}

export const exitName = (reason: string) => EXIT_NAMES[reason] ?? reason.replaceAll('_', ' ')

export type ExitTotal = { reason: string; count: number; profit: number }

/** Profit by how trades closed, biggest effect first. */
export function exitTotals(trades: TradeAuditRow[]): ExitTotal[] {
  const totals = new Map<string, ExitTotal>()
  for (const t of trades) {
    if (!t.exit_reason || t.exit_reason === 'rejected') continue
    const row = totals.get(t.exit_reason) ?? { reason: t.exit_reason, count: 0, profit: 0 }
    row.count += 1
    row.profit += t.net_pnl ?? 0
    totals.set(t.exit_reason, row)
  }
  return [...totals.values()].sort((a, b) => Math.abs(b.profit) - Math.abs(a.profit))
}

/** "Down 22.8%, and behind both comparisons" */
export function headline(bt: Pick<BacktestResult, 'metrics' | 'baselines'>): string {
  const ret = bt.metrics.total_return
  const flat = Math.abs(ret) < 0.0005
  const start = flat ? 'Flat' : `${ret > 0 ? 'Up' : 'Down'} ${pct(Math.abs(ret))}`
  const others = Object.values(bt.baselines).map((b) => b.total_return)
  if (!others.length) return start
  const beaten = others.filter((r) => ret > r).length
  const all = others.length === 1 ? 'the comparison' : others.length === 2 ? 'both comparisons' : `all ${others.length} comparisons`
  if (beaten === others.length) return `${start}, and ahead of ${all}`
  if (beaten === 0) return `${start}, and behind ${all}`
  return `${start}, and ahead of ${beaten} of ${others.length} comparisons`
}

export function subline(bt: BacktestResult): string {
  const from = bt.window.effective_start ?? bt.window.start
  const first = `${money(bt.metrics.start_equity)} became ${money(bt.metrics.final_equity)} between ${shortDay(from)} and ${shortDay(bt.window.end)}.`
  // A capped trade list can't support a claim about where the money went.
  if (bt.trades_truncated || !bt.trades?.length) return first
  const exits = exitTotals(bt.trades)
  const stops = exits.find((e) => e.reason === 'stop_loss')
  if (!stops || stops.profit >= 0) return first
  const earned = exits.reduce((sum, e) => sum + Math.max(0, e.profit), 0)
  const cost = `Stop-losses cost ${money(-stops.profit)}`
  return `${first} ${cost}${-stops.profit > earned ? ', more than every other exit earned.' : '.'}`
}
