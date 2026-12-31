import { useMemo } from 'react'
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { monthYear, pct, shortDay } from '../lib/format'
import { MAX_TICKER_SLOTS, OTHER_COLOR, TONE, tickerColors } from '../lib/palette'
import type { PositionPoint } from '../types/pipeline'

const OTHER = 'Other'

type Props = {
  positions: PositionPoint[]
  downsampled?: boolean
}

/** Where the book's capital actually sat over the run.
 *
 *  `position_history` was returned by the API and never drawn. Longs stack up
 *  from zero, shorts stack down, and the net line is the sum — all three are
 *  the same unit (share of equity), so they share one axis.
 *
 *  Past eight names the tail folds into "Other" rather than cycling hues.
 */
export function ExposureChart({ positions, downsampled }: Props) {
  const { data, tickers, colors, hasShorts } = useMemo(() => {
    const totals = new Map<string, number>()
    for (const p of positions) {
      totals.set(p.ticker, (totals.get(p.ticker) ?? 0) + Math.abs(p.weight))
    }
    const ranked = Array.from(totals.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([t]) => t)

    const shown = ranked.slice(0, MAX_TICKER_SLOTS)
    const folded = ranked.length > MAX_TICKER_SLOTS
    const names = folded ? [...shown, OTHER] : shown

    const palette = tickerColors(shown)
    if (folded) palette[OTHER] = OTHER_COLOR

    const byDate = new Map<string, Record<string, number | string>>()
    for (const p of positions) {
      const row = byDate.get(p.date) ?? { date: p.date }
      const key = shown.includes(p.ticker) ? p.ticker : OTHER
      row[key] = ((row[key] as number) ?? 0) + p.weight
      byDate.set(p.date, row)
    }

    const rows = Array.from(byDate.values()).sort((a, b) => String(a.date).localeCompare(String(b.date)))
    let shorts = false
    for (const row of rows) {
      let net = 0
      let gross = 0
      for (const name of names) {
        const w = (row[name] as number) ?? 0
        if (w < 0) shorts = true
        net += w
        gross += Math.abs(w)
      }
      row.net = net
      row.gross = gross
    }

    return { data: rows, tickers: names, colors: palette, hasShorts: shorts }
  }, [positions])

  if (!data.length) {
    return (
      <p className="text-sm text-muted">
        No open positions were recorded in this window — the book stayed flat.
      </p>
    )
  }

  return (
    <div className="min-w-0 space-y-3">
      <ul className="flex flex-wrap gap-x-5 gap-y-1 text-[15px]">
        {tickers.map((t) => (
          <li key={t} className="flex items-center gap-2">
            <span aria-hidden className="size-3 rounded-sm" style={{ background: colors[t] }} />
            {t}
          </li>
        ))}
        <li className="flex items-center gap-2">
          <span aria-hidden className="w-5 border-t-2 border-dashed border-muted" />
          Longs minus shorts
        </li>
      </ul>
      <div className="h-96 w-full min-w-0 overflow-hidden">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={data} margin={{ top: 8, right: 12, left: 4, bottom: 4 }}>
            <CartesianGrid stroke={TONE.grid} vertical={false} />
            <XAxis
              dataKey="date"
              tick={{ fontSize: 14, fill: TONE.axis }}
              minTickGap={70}
              axisLine={false}
              tickLine={false}
              tickFormatter={monthYear}
            />
            <YAxis
              tick={{ fontSize: 14, fill: TONE.axis }}
              axisLine={false}
              tickLine={false}
              tickFormatter={(v: number) => pct(v, 0)}
              width={52}
            />
            {hasShorts ? <ReferenceLine y={0} stroke={TONE.axis} strokeOpacity={0.35} /> : null}
            <Tooltip
              cursor={{ stroke: TONE.axis, strokeOpacity: 0.3 }}
              content={({ label, payload }) => {
                const rows = (payload ?? []).filter(
                  (p) => typeof p.value === 'number' && Math.abs(p.value as number) > 1e-6,
                )
                if (!rows.length) return null
                return (
                  <div className="max-w-xs rounded-md border border-line bg-white px-3 py-2 text-sm shadow-md">
                    <p className="font-medium text-ink">{shortDay(String(label ?? ''))}</p>
                    <div className="mt-1 space-y-0.5">
                      {rows.map((p) => (
                        <p key={String(p.dataKey)} className="flex items-center gap-1.5 text-muted">
                          <span
                            aria-hidden
                            className="size-2 shrink-0 rounded-full"
                            style={{
                              background:
                                String(p.dataKey) === 'net' ? TONE.neutral : colors[String(p.dataKey)],
                            }}
                          />
                          <span className="text-ink">{String(p.name)}</span>
                          <span className="ml-auto">{pct(p.value as number)}</span>
                        </p>
                      ))}
                    </div>
                  </div>
                )
              }}
            />
            {tickers.map((ticker) => (
              <Area
                key={ticker}
                type="monotone"
                dataKey={ticker}
                name={ticker}
                stackId="exposure"
                stroke={colors[ticker]}
                strokeWidth={0}
                fill={colors[ticker]}
                fillOpacity={0.75}
                // 2px surface gap between stacked fills, not a border.
                style={{ filter: 'drop-shadow(0 0 0 #fff)' }}
                connectNulls={false}
                isAnimationActive={false}
              />
            ))}
            <Line
              type="monotone"
              dataKey="net"
              name="Longs minus shorts"
              stroke={TONE.neutral}
              strokeWidth={1.5}
              strokeDasharray="4 3"
              dot={false}
              isAnimationActive={false}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      {downsampled ? (
        <p className="text-sm text-muted">Drawn from {data.length} days spread across the period.</p>
      ) : null}
    </div>
  )
}
