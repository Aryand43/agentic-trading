import { dayMonth } from './format'
import { describeIdea, EXIT_REASON, SERIES } from './strategies'
import type { Trade } from './types'
import { useSize } from './ui'
import type { Contest } from './useContest'

/** Stock price around one trade, with the buy and sell marked. */
export function TradeChart({ contest, trade, large = false, className }: { contest: Contest; trade: Trade; large?: boolean; className?: string }) {
  const { data, state } = contest
  const [box, { w, h }] = useSize<HTMLDivElement>()
  const offset = data.val.length
  const enter = offset + data.test.indexOf(trade[4])
  const exit = offset + data.test.indexOf(trade[6])
  const from = Math.max(0, enter - (large ? 63 : 40))
  const to = Math.min(offset + data.test.length - 1, exit + 14)
  const prices = data.px[trade[0]].slice(from, to + 1)
  const lo = Math.min(...prices, trade[5], trade[7])
  const hi = Math.max(...prices, trade[5], trade[7])
  const pad = large ? { l: 64, r: 104, t: 40, b: 78 } : { l: 8, r: 8, t: 14, b: 14 }
  const x = (i: number) => pad.l + ((w - pad.l - pad.r) * (i - from)) / (to - from)
  const y = (v: number) => pad.t + ((h - pad.t - pad.b) * (hi - v)) / (hi - lo || 1)
  const color = SERIES[state.player].color
  const days = [...data.val, ...data.test]
  const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 500].find((s) => (hi - lo) / s <= 6) ?? 1000
  const ticks: number[] = []
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) ticks.push(v)
  // Put each label on the side of its dot that the line leaves free.
  const buyLow = trade[5] <= trade[7]

  return (
    <div ref={box} className={className}>
      {w > 0 && h > 0 ? (
        <svg width={w} height={h} className="block overflow-visible" role="img" aria-label={`${trade[0]} price around the trade`}>
          {large
            ? ticks.map((v) => (
                <g key={v}>
                  <line x1={pad.l} x2={w - pad.r} y1={y(v)} y2={y(v)} stroke="var(--color-line)" />
                  <text x={pad.l - 10} y={y(v) + 6} textAnchor="end" fontSize="17" fill="var(--color-muted)">
                    ${v}
                  </text>
                </g>
              ))
            : null}
          <rect x={x(enter)} y={large ? pad.t - 12 : 0} width={Math.max(x(exit) - x(enter), 3)} height={large ? h - pad.t - pad.b + 24 : h} fill={color} opacity=".14" />
          <path d={`M${prices.map((v, i) => `${x(from + i).toFixed(1)} ${y(v).toFixed(1)}`).join('L')}`} fill="none" stroke="var(--color-ink)" strokeWidth={large ? 3 : 2} strokeLinejoin="round" />
          {(
            [
              [enter, trade[5], trade[1] > 0 ? 'Bought' : 'Sold short', buyLow, 'end'],
              [exit, trade[7], trade[1] > 0 ? 'Sold' : 'Bought back', !buyLow, 'start'],
            ] as const
          ).map(([i, price, word, below, anchor]) => (
            <g key={word}>
              <circle cx={x(i)} cy={y(price)} r={large ? 10 : 6} fill={color} stroke="#fff" strokeWidth={large ? 3 : 1.5} />
              {large ? (
                <text x={x(i) + (anchor === 'end' ? -14 : 14)} y={y(price) + (below ? 28 : -14)} textAnchor={anchor} fontSize="19" fontWeight="700" fill={color} className="chart-halo">
                  {word} at ${price.toFixed(0)}
                </text>
              ) : null}
            </g>
          ))}
          {large
            ? days.slice(from, to + 1).map((d, k) =>
                k && d.slice(5, 7) !== days[from + k - 1].slice(5, 7) ? (
                  <text key={d} x={x(from + k)} y={h - 6} textAnchor="middle" fontSize="17" fill="var(--color-muted)">
                    {dayMonth(d).split(' ')[1]}
                  </text>
                ) : null,
              )
            : null}
        </svg>
      ) : null}
    </div>
  )
}

export const tradeQuestion = (t: Trade) => `Why did it ${t[1] > 0 ? 'buy' : 'bet against'} ${t[0]}?`

export function tradeSteps(contest: Contest, t: Trade): { day: string; title: string; text: string }[] {
  const { run, state } = contest
  const idea = describeIdea(run[state.player].s[run[state.player].w])
  return [
    {
      day: dayMonth(t[2]),
      title: 'It saw a signal',
      text: `${idea.detail} The signal for ${t[0]} was ${Math.abs(t[3]).toFixed(2)} out of 1 to ${t[1] > 0 ? 'buy' : 'sell'}.`,
    },
    {
      day: dayMonth(t[4]),
      title: t[1] > 0 ? 'It bought' : 'It sold short',
      text: `At $${t[5].toFixed(2)}, the next trading day's close.`,
    },
    {
      day: dayMonth(t[6]),
      title: 'It closed the trade',
      text: `At $${t[7].toFixed(2)}, because ${EXIT_REASON[t[8]]?.long ?? t[8]}.`,
    },
  ]
}
