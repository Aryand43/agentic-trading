import { humanize } from '../lib/format'
import type { TickerCoverageRow } from '../types/pipeline'
import { Callout } from './ui'

const STATUS_LABELS: Record<string, string> = {
  no_data: 'No data',
  insufficient_history: 'Too little history',
  late_start: 'Late listing',
  stale: 'Stopped trading',
  sparse: 'Gaps',
}

/** Per-ticker data problems the backend found, so a symbol that silently
 *  dropped out of the book — or only joined halfway — is never a mystery. */
export function DataCoverage({
  coverage = [],
  warnings = [],
}: {
  coverage?: TickerCoverageRow[]
  warnings?: string[]
}) {
  const issues = coverage.filter((row) => row.status !== 'ok')
  const covered = new Set(issues.map((row) => row.message))
  const other = warnings.filter((w) => !covered.has(w))
  if (!issues.length && !other.length) return null

  const excluded = issues.filter((row) => row.status === 'no_data' || row.status === 'insufficient_history')
  const title = excluded.length
    ? `${excluded.map((r) => r.ticker).join(', ')} excluded — no usable price data`
    : 'Data coverage notes'

  return (
    <Callout tone="warn" title={title}>
      <ul className="space-y-1" data-testid="data-coverage">
        {issues.map((row) => (
          <li key={row.ticker}>
            <span className="font-mono text-ink">{row.ticker}</span>{' '}
            <span className="rounded bg-white/70 px-1 py-0.5 text-[10px] uppercase tracking-wide text-ink">
              {STATUS_LABELS[row.status] ?? humanize(row.status)}
            </span>{' '}
            {row.message}
          </li>
        ))}
        {other.map((warning) => (
          <li key={warning}>{warning}</li>
        ))}
      </ul>
    </Callout>
  )
}
