import { useMemo, useState } from 'react'
import { humanize, num, pct } from '../lib/format'
import type { RiskComparisonRow } from '../types/pipeline'
import { SegmentedControl, inputClass } from './ui'

type Props = {
  rows: RiskComparisonRow[]
  minSampleDays?: number
}

function methodLabel(method: string): string {
  if (method === 'ewma_cornish_fisher') return 'EWMA / Cornish-Fisher'
  if (method === 'historical_std') return 'Historical std'
  if (method === 'historical_var') return 'Historical VaR'
  return humanize(method)
}

/** Predicted vs realized risk per method and horizon.
 *
 *  The API returns one row per method × horizon × confidence — 35 for the
 *  default horizon set. Flat, that is a wall; split by risk type and filtered
 *  by horizon it answers "which estimator should I trust at 10 days".
 */
export function RiskComparisonTable({ rows, minSampleDays = 120 }: Props) {
  const [riskType, setRiskType] = useState<string>('all')
  const [horizon, setHorizon] = useState('')

  const riskTypes = useMemo(
    () => Array.from(new Set(rows.map((r) => r.risk_type).filter(Boolean) as string[])).sort(),
    [rows],
  )
  const horizons = useMemo(
    () => Array.from(new Set(rows.map((r) => r.horizon))),
    [rows],
  )

  const filtered = useMemo(
    () =>
      rows.filter((r) => {
        if (riskType !== 'all' && r.risk_type !== riskType) return false
        if (horizon && r.horizon !== horizon) return false
        return true
      }),
    [rows, riskType, horizon],
  )

  // Lowest error per horizon, so the winning estimator is visible without
  // reading down 35 rows of four-decimal numbers.
  const bestByHorizon = useMemo(() => {
    const best = new Map<string, number>()
    for (const r of filtered) {
      if (r.error == null) continue
      const current = best.get(r.horizon)
      if (current == null || r.error < current) best.set(r.horizon, r.error)
    }
    return best
  }, [filtered])

  if (!rows.length) {
    return <p className="text-sm text-muted">No risk comparison for this window.</p>
  }

  const lowSample = filtered.filter((r) => r.low_sample || r.n_obs < minSampleDays).length

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <SegmentedControl
          size="sm"
          ariaLabel="Risk type"
          value={riskType}
          onChange={setRiskType}
          options={[
            { id: 'all', label: 'All' },
            ...riskTypes.map((t) => ({
              id: t,
              label: t === 'var' ? 'VaR' : humanize(t),
              hint:
                t === 'var'
                  ? 'Loss threshold at a confidence level — judged by how often it is breached.'
                  : 'Forecast size of typical moves — judged by error against realized.',
            })),
          ]}
        />
        <select
          aria-label="Filter horizon"
          className={`${inputClass} h-8 w-auto`}
          value={horizon}
          onChange={(e) => setHorizon(e.target.value)}
        >
          <option value="">All horizons</option>
          {horizons.map((h) => (
            <option key={h} value={h}>{h}</option>
          ))}
        </select>
        <span className="text-xs text-muted">
          {filtered.length} of {rows.length} rows
          {lowSample ? ` · ${lowSample} on a short sample` : ''}
        </span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[680px] text-left text-sm" data-testid="risk-comparison-table">
          <thead>
            <tr className="border-b border-line text-[11px] uppercase tracking-wide text-muted">
              <th scope="col" className="pb-2 pr-3 font-medium">Method</th>
              <th scope="col" className="pb-2 pr-3 font-medium">Horizon</th>
              <th scope="col" className="pb-2 pr-3 text-right font-medium">Predicted</th>
              <th scope="col" className="pb-2 pr-3 text-right font-medium">Realized</th>
              <th scope="col" className="pb-2 pr-3 text-right font-medium">Error</th>
              <th scope="col" className="pb-2 pr-3 text-right font-medium">Breach</th>
              <th scope="col" className="pb-2 text-right font-medium">Sample</th>
            </tr>
          </thead>
          <tbody className="font-mono text-[12px] tabular-nums">
            {filtered.map((row, i) => {
              const short = row.low_sample || row.n_obs < minSampleDays
              const best = row.error != null && row.error === bestByHorizon.get(row.horizon)
              return (
                <tr
                  key={`${row.method}-${row.horizon}-${row.confidence ?? 'na'}-${i}`}
                  className="border-b border-line/70 last:border-0"
                >
                  <th scope="row" className="py-2 pr-3 text-left font-sans font-normal text-ink">
                    {methodLabel(row.method)}
                    {row.confidence != null ? (
                      <span className="ml-1 text-muted">{pct(row.confidence, 0)}</span>
                    ) : null}
                  </th>
                  <td className="py-2 pr-3">{row.horizon}</td>
                  <td className="py-2 pr-3 text-right">{num(row.predicted_risk, 4)}</td>
                  <td className="py-2 pr-3 text-right">{num(row.realized_risk, 4)}</td>
                  <td className="py-2 pr-3 text-right">
                    <span className="inline-flex items-center gap-1">
                      {num(row.error, 4)}
                      {best ? (
                        <span className="rounded bg-teal-soft/60 px-1 text-[9px] font-medium text-teal">
                          best
                        </span>
                      ) : null}
                    </span>
                  </td>
                  <td className="py-2 pr-3 text-right">{pct(row.breach_rate)}</td>
                  <td className={`py-2 text-right ${short ? 'text-rose' : ''}`}>
                    {row.n_obs || '—'}
                    {short ? <span className="ml-1 text-[10px] uppercase">low</span> : null}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="text-[11px] leading-relaxed text-muted">
        Error is mean absolute error against realized moves; lower is better. Breach rate applies to
        VaR only — it should sit near 1 − confidence. Missing values show as dashes, never zeros.
        Rows under {minSampleDays} observations are marked low.
      </p>
    </div>
  )
}
