import { exitReasonInfo } from '../lib/audit'
import { pct } from '../lib/format'
import type { BacktestDiagnostics, DeskMeta } from '../types/pipeline'
import { Callout } from './ui'

const ORDER = ['take_profit', 'stop_loss', 'horizon_end', 'rebalance', 'end_of_data', 'rejected']
const FORCED = new Set(['horizon_end', 'rebalance', 'end_of_data'])

function forcedShare(counts: Record<string, number>): number | null {
  const filled = Object.entries(counts).filter(([r]) => r !== 'rejected')
  const total = filled.reduce((acc, [, n]) => acc + n, 0)
  if (!total) return null
  return filled.filter(([r]) => FORCED.has(r)).reduce((acc, [, n]) => acc + n, 0) / total
}

/** Exit reasons split across the two halves of the tradeable window, plus the
 *  tickers whose signals waited for their own warm-up. This is the evidence
 *  for (or against) "forced exits cluster in one part of the sample". */
export function ExitBreakdown({
  diagnostics,
  meta,
}: {
  diagnostics?: BacktestDiagnostics | null
  meta?: DeskMeta | null
}) {
  if (!diagnostics) return null
  const halves = diagnostics.exit_reasons_by_half ?? {}
  const first = halves.first_half ?? {}
  const second = halves.second_half ?? {}
  const reasons = ORDER.filter((r) => first[r] || second[r])

  const delayed = Object.entries(diagnostics.first_signal_date_by_ticker ?? {})
    .map(([ticker, signal]) => ({ ticker, signal, priced: diagnostics.first_priced_date_by_ticker?.[ticker] }))
    .filter((row) => row.priced && row.signal)
  const earliest = delayed.map((r) => r.signal).sort()[0]
  const late = delayed.filter((row) => row.signal !== earliest)

  return (
    <div className="space-y-3" data-testid="exit-breakdown">
      {diagnostics.integrity_ok === false ? (
        <Callout tone="error" title="Execution integrity check failed">
          <ul className="list-disc pl-4">
            {diagnostics.integrity_errors.slice(0, 5).map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </Callout>
      ) : null}

      {reasons.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[420px] text-left text-[12px]">
            <caption className="pb-1.5 text-left text-[11px] text-muted">
              Exits by half of the tradeable window
              {diagnostics.half_split_date ? ` (split at ${diagnostics.half_split_date})` : ''}.
              Forced exits are time, rebalance and end-of-backtest.
            </caption>
            <thead>
              <tr className="border-b border-line text-[10px] uppercase tracking-wide text-muted">
                <th scope="col" className="pb-1 pr-3 font-medium">Exit reason</th>
                <th scope="col" className="pb-1 pr-3 text-right font-medium">First half</th>
                <th scope="col" className="pb-1 text-right font-medium">Second half</th>
              </tr>
            </thead>
            <tbody className="font-mono tabular-nums">
              {reasons.map((r) => (
                <tr key={r} className="border-b border-line/60">
                  <td className="py-1 pr-3 font-sans text-ink">{exitReasonInfo(r, meta).label}</td>
                  <td className="py-1 pr-3 text-right">{first[r] ?? 0}</td>
                  <td className="py-1 text-right">{second[r] ?? 0}</td>
                </tr>
              ))}
              <tr>
                <td className="py-1 pr-3 font-sans text-muted">Forced-exit share</td>
                <td className="py-1 pr-3 text-right">{pct(forcedShare(first), 0)}</td>
                <td className="py-1 text-right">{pct(forcedShare(second), 0)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      ) : null}

      {late.length ? (
        <p className="text-[12px] leading-relaxed text-muted">
          <span className="text-ink">Per-ticker warm-up:</span>{' '}
          {late
            .map((row) => `${row.ticker} first priced ${row.priced}, first tradeable signal ${row.signal}`)
            .join('; ')}
          . Signals before that are recorded as suppressed, not traded.
        </p>
      ) : null}
    </div>
  )
}
