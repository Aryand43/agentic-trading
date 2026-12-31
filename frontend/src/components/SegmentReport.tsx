import clsx from 'clsx'
import { humanize, num, pct, signedPct } from '../lib/format'
import type { BacktestResult, MetricsBlock } from '../types/pipeline'
import { gain, rowClass, tableClass, tdClass, thClass } from './ui'

const GROUPS = [
  {
    key: 'regime',
    title: 'Market direction',
    order: ['bull', 'bear'],
    names: { bull: 'Rising market', bear: 'Falling market' },
  },
  {
    key: 'volatility',
    title: 'Market calm',
    order: ['low', 'mid', 'high'],
    names: { low: 'Calm', mid: 'Normal', high: 'Jumpy' },
  },
  { key: 'industry', title: 'Industry', order: [], names: {} },
] as const

const isMetrics = (v: unknown): v is MetricsBlock => typeof v === 'object' && v !== null && 'sharpe' in v

/** The run split by market conditions. Each row is computed on those days alone. */
export function SegmentReport({ segments }: { segments: BacktestResult['segments'] }) {
  const groups = GROUPS.map((g) => {
    const block = (segments[g.key] ?? {}) as Record<string, unknown>
    const names = g.names as Record<string, string>
    const keys = [
      ...g.order,
      ...Object.keys(block).filter((k) => !(g.order as readonly string[]).includes(k)),
    ]
    return {
      title: g.title,
      rows: keys.flatMap((k) => {
        const m = block[k]
        return isMetrics(m) && k !== 'Unknown' && k !== 'unknown'
          ? [{ name: names[k] ?? humanize(k), m }]
          : []
      }),
    }
  }).filter((g) => g.rows.length)

  if (!groups.length) return <p className="text-[15px] text-muted">This run has no split.</p>

  return (
    <div className="space-y-8">
      {groups.map((g) => (
        <table key={g.title} className={clsx(tableClass, 'max-w-3xl')}>
          <thead>
            <tr className={rowClass}>
              <th scope="col" className="pb-2 text-base font-bold">
                {g.title}
              </th>
              {['Days', 'Return', 'Sharpe', 'Hit rate'].map((h) => (
                <th key={h} scope="col" className={clsx(thClass, 'w-28 pr-0! text-right')}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {g.rows.map(({ name, m }) => (
              <tr key={name} className={rowClass}>
                <th scope="row" className={clsx(tdClass, 'font-normal')}>
                  {name}
                  {m.low_sample || m.n_days < 120 ? (
                    <span className="ml-2 text-sm text-muted">Barely traded</span>
                  ) : null}
                </th>
                <td className="text-right">{Math.round(m.n_days)}</td>
                <td className={clsx('text-right font-semibold', gain(m.total_return))}>
                  {signedPct(m.total_return)}
                </td>
                <td className="text-right">{num(m.sharpe)}</td>
                <td className="text-right">{pct(m.hit_rate)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ))}
    </div>
  )
}
