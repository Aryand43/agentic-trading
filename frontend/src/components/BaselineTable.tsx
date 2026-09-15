import { humanize, money, num, pct, signedPct } from '../lib/format'
import { seriesColor } from '../lib/palette'
import type { MetricsBlock } from '../types/pipeline'

/** Strategy against every baseline that was run.
 *
 *  The previous version showed three columns; the API returns a full metrics
 *  block per baseline, including the hit rate and turnover that explain the
 *  Sharpe difference.
 */
export function BaselineTable({
  metrics,
  baselines,
}: {
  metrics: MetricsBlock
  baselines: Record<string, MetricsBlock>
}) {
  const rows: { name: string; label: string; m: MetricsBlock; strategy: boolean }[] = [
    { name: 'strategy', label: 'Strategy', m: metrics, strategy: true },
    ...Object.entries(baselines).map(([name, m]) => ({
      name,
      label: humanize(name),
      m,
      strategy: false,
    })),
  ]

  const bestSharpe = Math.max(...rows.map((r) => r.m.sharpe))

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[560px] text-left text-sm">
        <thead>
          <tr className="border-b border-line text-[11px] uppercase tracking-wide text-muted">
            <th scope="col" className="pb-2 pr-4 font-medium">Series</th>
            <th scope="col" className="pb-2 pr-4 text-right font-medium">Sharpe</th>
            <th scope="col" className="pb-2 pr-4 text-right font-medium">Return</th>
            <th scope="col" className="pb-2 pr-4 text-right font-medium">Max DD</th>
            <th scope="col" className="pb-2 pr-4 text-right font-medium">Hit</th>
            <th scope="col" className="pb-2 text-right font-medium">Final</th>
          </tr>
        </thead>
        <tbody className="font-mono text-[13px] tabular-nums">
          {rows.map(({ name, label, m, strategy }) => (
            <tr
              key={name}
              className={`border-b border-line/70 last:border-0 ${strategy ? 'bg-mist/40' : ''}`}
            >
              <th scope="row" className="py-2.5 pr-4 text-left font-sans font-medium text-ink">
                <span className="flex items-center gap-2">
                  <span
                    aria-hidden
                    className="size-2.5 shrink-0 rounded-full"
                    style={{ background: seriesColor(name) }}
                  />
                  {label}
                  {m.sharpe === bestSharpe ? (
                    <span className="rounded bg-teal-soft/60 px-1 py-0.5 text-[10px] font-medium text-teal">
                      best
                    </span>
                  ) : null}
                </span>
              </th>
              <td className="py-2.5 pr-4 text-right">{num(m.sharpe)}</td>
              <td
                className={`py-2.5 pr-4 text-right ${
                  m.total_return >= 0 ? 'text-teal' : 'text-rose'
                }`}
              >
                {signedPct(m.total_return)}
              </td>
              <td className="py-2.5 pr-4 text-right">{pct(m.max_drawdown)}</td>
              <td className="py-2.5 pr-4 text-right">
                {pct(m.signal_hit_rate ?? m.hit_rate)}
              </td>
              <td className="py-2.5 text-right">{money(m.final_equity)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
