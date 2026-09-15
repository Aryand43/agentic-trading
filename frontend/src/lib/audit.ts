import type { DeskMeta, LabelInfo } from '../types/pipeline'
import { humanize, num } from './format'

export function formatParams(params: Record<string, unknown> | undefined): string {
  const entries = Object.entries(params ?? {})
  if (!entries.length) return '—'
  return entries
    .map(([k, v]) => `${k}=${typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v)}`)
    .join(', ')
}

export function formatDiagnostics(diagnostics: Record<string, number> | undefined): string {
  const entries = Object.entries(diagnostics ?? {})
  if (!entries.length) return '—'
  return entries.map(([k, v]) => `${k}=${num(v, 4)}`).join(', ')
}

/** Fallback vocabulary for when /api/meta is unavailable. Kept in step with
 *  `EXIT_REASON_INFO` / `SIGNAL_STATUS_INFO` in `src/backtest/trades.py`. */
const EXIT_REASONS: Record<string, Omit<LabelInfo, 'id'>> = {
  take_profit: {
    label: 'Take-profit',
    category: 'barrier',
    description: "Price reached the horizon's take-profit level on a bar after the fill.",
  },
  stop_loss: {
    label: 'Stop-loss',
    category: 'barrier',
    description: "Price reached the horizon's stop-loss level on a bar after the fill.",
  },
  horizon_end: {
    label: 'Horizon (time) exit',
    category: 'time',
    description: 'Holding period elapsed; closed at the close of entry bar + h − 1.',
  },
  rebalance: {
    label: 'Rebalance exit',
    category: 'discretionary',
    description: 'A later rebalance dropped this sleeve; closed at the next open after that decision.',
  },
  end_of_data: {
    label: 'End-of-backtest liquidation',
    category: 'liquidation',
    description: 'Still open on the final bar; liquidated at that close.',
  },
  rejected: {
    label: 'Rejected (never filled)',
    category: 'not_filled',
    description: 'The entry order could not be filled; see rejection reason.',
  },
}

const SIGNAL_STATUSES: Record<string, Omit<LabelInfo, 'id'>> = {
  traded: { label: 'Traded', description: 'Opened a new position (fills at the next open).' },
  held: { label: 'Held', description: 'A position for this sleeve was already open.' },
  neutral: { label: 'Neutral', description: 'Score inside the buy/sell thresholds.' },
  filtered: {
    label: 'Filtered by sizing',
    description: 'Directional vote, but the blended ticker weight was zero or pointed the other way.',
  },
  entry_rejected: { label: 'Entry rejected', description: 'An order was created but could not be filled.' },
  suppressed_warmup: {
    label: 'Suppressed: warm-up',
    description: 'The ticker has fewer than warm-up bars of its own price history.',
  },
  suppressed_insufficient_history: {
    label: 'Suppressed: strategy history',
    description: 'The strategy needs more bars than the ticker has.',
  },
  suppressed_no_price: {
    label: 'Suppressed: no price',
    description: 'No valid close for the ticker on the signal bar.',
  },
  suppressed_error: {
    label: 'Suppressed: strategy error',
    description: 'The strategy raised or produced a non-finite score.',
  },
}

export const REJECTION_REASONS: Record<string, string> = {
  no_price_at_fill: 'No valid open or close on the fill bar.',
  zero_notional: 'Equity at the signal bar was not positive.',
  entry_on_final_bar: 'The fill bar is the last bar; the position would be liquidated at the same close.',
  no_bars_after_signal: 'Signal generated too close to the end of the data to fill.',
  superseded: 'A later rebalance removed the sleeve before the order filled.',
}

function lookup(
  id: string,
  fromMeta: LabelInfo[] | undefined,
  fallback: Record<string, Omit<LabelInfo, 'id'>>,
): LabelInfo {
  const hit = fromMeta?.find((row) => row.id === id)
  if (hit) return hit
  const local = fallback[id]
  return local ? { id, ...local } : { id, label: humanize(id), description: '' }
}

export function exitReasonInfo(reason: string, meta?: DeskMeta | null): LabelInfo {
  return lookup(reason, meta?.exit_reasons, EXIT_REASONS)
}

export function signalStatusInfo(status: string, meta?: DeskMeta | null): LabelInfo {
  return lookup(status, meta?.signal_statuses, SIGNAL_STATUSES)
}

export function isSuppressed(status: string | null | undefined): boolean {
  return Boolean(status?.startsWith('suppressed_'))
}

/** "Z-score mean reversion (Bollinger)" or the id when a run predates provenance. */
export function strategyLabel(row: { strategy_name?: string | null; strategy_id?: string | null }): string {
  return row.strategy_name || row.strategy_id || '—'
}

export const EXIT_CATEGORY_CLASS: Record<string, string> = {
  barrier: 'text-teal',
  time: 'text-ink',
  discretionary: 'text-amber-700',
  liquidation: 'text-muted',
  not_filled: 'text-rose',
}
