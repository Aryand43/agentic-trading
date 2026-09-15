import type { ReactNode } from 'react'
import { humanize, pct, signedNum } from '../lib/format'
import type { StrategyComponent } from '../types/pipeline'

/** Labelled key/value grid used by the trade and signal drill-downs. */
export function DetailList({ title, rows }: { title: string; rows: [string, ReactNode][] }) {
  return (
    <div>
      <p className="mb-1.5 text-[10px] font-medium uppercase tracking-wide text-muted">{title}</p>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-1.5 sm:grid-cols-3">
        {rows.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-[10px] uppercase tracking-wide text-muted">{label}</dt>
            <dd className="break-words font-mono text-[12px] tabular-nums text-ink">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

/** Constituents of an ensemble signal: who voted, with what weight, and how
 *  much of the final score each vote contributed. */
export function ComponentsTable({
  components,
  rule,
}: {
  components: StrategyComponent[]
  rule?: string | null
}) {
  return (
    <div data-testid="signal-components">
      <p className="mb-1.5 text-[10px] font-medium uppercase tracking-wide text-muted">
        Ensemble constituents{rule ? ` · ${humanize(rule).toLowerCase()}` : ''}
      </p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[480px] text-left text-[12px]">
          <thead>
            <tr className="border-b border-line text-[10px] uppercase tracking-wide text-muted">
              <th scope="col" className="pb-1 pr-3 font-medium">Strategy</th>
              <th scope="col" className="pb-1 pr-3 text-right font-medium">Weight</th>
              <th scope="col" className="pb-1 pr-3 text-right font-medium">Score</th>
              <th scope="col" className="pb-1 pr-3 text-right font-medium">Contribution</th>
              <th scope="col" className="pb-1 font-medium">Status</th>
            </tr>
          </thead>
          <tbody className="font-mono tabular-nums">
            {components.map((c) => (
              <tr key={c.strategy_id} className="border-b border-line/60 last:border-0">
                <td className="py-1 pr-3 font-sans text-ink" title={c.strategy_version ?? undefined}>
                  {c.strategy_name ?? c.strategy_id}
                </td>
                <td className="py-1 pr-3 text-right">{pct(c.weight, 0)}</td>
                <td className="py-1 pr-3 text-right">{signedNum(c.score, 3)}</td>
                <td className="py-1 pr-3 text-right">{signedNum(c.contribution, 3)}</td>
                <td className="py-1">{humanize(c.status).toLowerCase()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
