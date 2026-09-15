import { humanize, money, tradingSpan } from '../lib/format'
import type { ResearchWindows, WindowInfo } from '../types/pipeline'
import { Callout } from './ui'

/** What data this run actually covered.
 *
 *  Includes the warmup the engine consumes before it can trade — a 1y window
 *  against a 260-bar warmup leaves a handful of tradeable days, and every
 *  metric computed on it is noise.
 */
export function WindowStrip({
  window,
  researchWindows,
  initialCapital,
  tickers,
  minSampleDays = 120,
}: {
  window: WindowInfo
  researchWindows?: ResearchWindows | null
  initialCapital?: number
  tickers?: string[]
  minSampleDays?: number
}) {
  const effective = window.n_effective_days
  const starved = effective != null && effective < minSampleDays
  const shortWindow = window.n_days < minSampleDays

  return (
    <div className="space-y-2">
      <p className="font-mono text-xs text-muted">
        <span className="text-ink">
          {window.start}
          <span className="mx-1.5 text-line">→</span>
          {window.end}
        </span>
        <span className="mx-2 text-line">·</span>
        {window.n_days} trading days ({tradingSpan(window.n_days)})
        {initialCapital != null ? (
          <>
            <span className="mx-2 text-line">·</span>
            {money(initialCapital)}
          </>
        ) : null}
        {tickers?.length ? (
          <>
            <span className="mx-2 text-line">·</span>
            {tickers.join(', ')}
          </>
        ) : null}
      </p>

      {window.warmup_prefetched && window.history_start ? (
        <p className="font-mono text-[11px] text-muted">
          <span className="text-muted">Warm-up history loaded from </span>
          <span className="text-ink">{window.history_start}</span>
          <span className="text-muted"> so trading can start on </span>
          <span className="text-ink">{window.start}</span>
        </p>
      ) : null}

      {window.warmup_days != null ? (
        <p className="font-mono text-[11px] text-muted">
          <span className="text-muted">Warmup </span>
          <span className="text-ink">{window.warmup_days} bars per ticker</span>
          <span className="mx-1.5 text-line">·</span>
          <span className="text-muted">Tradeable </span>
          <span className="text-ink">
            {window.effective_start ?? '—'}
            {effective != null ? ` (${effective} days)` : ''}
          </span>
        </p>
      ) : null}

      {researchWindows?.train ? (
        <p className="font-mono text-[11px] text-muted">
          <span className="text-muted">Train </span>
          <span className="text-ink">
            {researchWindows.train.start}→{researchWindows.train.end}
          </span>
          <span className="mx-1.5 text-line">·</span>
          <span className="text-muted">Val </span>
          <span className="text-ink">
            {researchWindows.val?.start}→{researchWindows.val?.end}
          </span>
          <span className="mx-1.5 text-line">·</span>
          <span className="text-muted">Test </span>
          <span className="text-ink">
            {researchWindows.test?.start}→{researchWindows.test?.end}
          </span>
        </p>
      ) : null}

      {starved ? (
        <Callout
          tone="warn"
          title={`Only ${effective} tradeable days after ${window.warmup_days} bars of warmup`}
        >
          Signals consume the first {window.warmup_days} bars before the book can open a position,
          so almost all of this window is warmup. Sharpe, hit rate and drawdown below are computed
          on what is left and should not be read as performance. Run 3y or longer.
        </Callout>
      ) : shortWindow ? (
        <Callout tone="warn" title={`Short window — ${window.n_days} trading days`}>
          Under {minSampleDays} days, metrics carry wide error bars.
          {window.period_used ? ` Window requested: ${humanize(window.period_used)}.` : ''}
        </Callout>
      ) : null}
    </div>
  )
}
