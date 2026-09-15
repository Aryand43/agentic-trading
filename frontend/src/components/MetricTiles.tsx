import { money, num, pct, signedPct } from '../lib/format'
import type { MetricsBlock } from '../types/pipeline'
import { Hint } from './Hint'

type Tile = {
  label: string
  value: string
  hint: string
  tone?: 'up' | 'down'
  sub?: string
}

const TONE_CLASS = {
  up: 'text-teal',
  down: 'text-rose',
  none: 'text-ink',
} as const

/** The headline numbers.
 *
 *  Each carries a second line of context — a bare Sharpe of 1.35 over a window
 *  the book barely traded reads very differently once you can see it came from
 *  13 fills.
 */
export function MetricTiles({
  metrics,
  initialCapital,
  nTrades,
}: {
  metrics: MetricsBlock
  initialCapital: number
  nTrades?: number
}) {
  const tiles: Tile[] = [
    {
      label: 'Sharpe',
      value: num(metrics.sharpe),
      hint: 'Annualized return per unit of volatility. Above 1 is good, above 2 is suspicious on a short window.',
      tone: metrics.sharpe >= 0 ? 'up' : 'down',
      sub: `${Math.round(metrics.n_days)} trading days`,
    },
    {
      label: 'Annualized',
      value: signedPct(metrics.annualized_return),
      hint: 'Compound growth rate implied by the equity curve over this window.',
      tone: metrics.annualized_return >= 0 ? 'up' : 'down',
      sub: `${signedPct(metrics.total_return)} total`,
    },
    {
      label: 'Max drawdown',
      value: pct(metrics.max_drawdown),
      hint: 'Deepest peak-to-trough fall in portfolio value.',
      tone: 'down',
      sub: `${money(metrics.final_equity)} final`,
    },
    {
      label: 'Hit rate',
      value: pct(metrics.signal_hit_rate ?? metrics.hit_rate),
      hint: 'Share of days the book was positioned on the right side of the move.',
      sub: nTrades != null ? `${nTrades} fills` : undefined,
    },
    {
      label: 'Utility',
      value: num(metrics.utility ?? 0),
      hint: 'Blend of hit rate and annualized return used to rank strategies.',
      sub: `${pct(metrics.turnover, 1)} turnover`,
    },
  ]

  return (
    <dl className="grid min-w-0 grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-5">
      {tiles.map((tile) => (
        <div key={tile.label} className="bg-white px-3 py-3 sm:px-4">
          <Hint text={tile.hint}>
            <dt className="cursor-help text-[10px] font-medium uppercase tracking-wide text-muted">
              {tile.label}
            </dt>
          </Hint>
          <dd
            className={`mt-0.5 font-mono text-lg font-semibold tabular-nums ${
              TONE_CLASS[tile.tone ?? 'none']
            }`}
          >
            {tile.value}
          </dd>
          {tile.sub ? (
            <p className="mt-0.5 font-mono text-[10px] tabular-nums text-muted">{tile.sub}</p>
          ) : null}
        </div>
      ))}
      <p className="sr-only">Starting capital {money(initialCapital)}.</p>
    </dl>
  )
}
