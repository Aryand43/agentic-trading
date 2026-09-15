import { useMemo, useState } from 'react'
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { exitReasonInfo } from '../lib/audit'
import { humanize, money, pct, signedMoney } from '../lib/format'
import { SERIES_COLORS, TONE, seriesColor } from '../lib/palette'
import type { EquityPoint, TradeAuditRow } from '../types/pipeline'
import { SegmentedControl, Toggle } from './ui'

const MARKER_COLORS: Record<string, string> = {
  buy: TONE.up,
  sell: TONE.down,
  take_profit: '#0e7490',
  stop_loss: '#9f1239',
  exit: '#a16207',
}

type Scale = 'capital' | 'indexed' | 'drawdown'

type Props = {
  equityCurve: EquityPoint[]
  baselineCurves?: Record<string, EquityPoint[]>
  initialCapital: number
  trades?: TradeAuditRow[]
  /** First date the book could trade; everything before is warmup. */
  effectiveStart?: string | null
}

type Row = Record<string, number | string | null | undefined> & { date: string }

function drawdown(values: (number | undefined)[]): (number | undefined)[] {
  let peak = -Infinity
  return values.map((v) => {
    if (typeof v !== 'number') return undefined
    peak = Math.max(peak, v)
    return peak > 0 ? v / peak - 1 : 0
  })
}

export function EquityChart({
  equityCurve,
  baselineCurves = {},
  initialCapital,
  trades = [],
  effectiveStart,
}: Props) {
  const [scale, setScale] = useState<Scale>('capital')
  const [showTrades, setShowTrades] = useState(true)

  const series = useMemo(
    () => ['strategy', ...Object.keys(baselineCurves)],
    [baselineCurves],
  )

  const tradesByDate = useMemo(() => {
    const map = new Map<string, TradeAuditRow[]>()
    const add = (date: string | null | undefined, trade: TradeAuditRow) => {
      if (!date) return
      const list = map.get(date) ?? []
      list.push(trade)
      map.set(date, list)
    }
    for (const trade of trades) {
      add(trade.entry_date, trade)
      add(trade.exit_date, trade)
    }
    return map
  }, [trades])

  const data = useMemo<Row[]>(() => {
    const byDate = new Map<string, Row>()
    for (const p of equityCurve) {
      byDate.set(p.date, { date: p.date, strategy: p.equity })
    }
    for (const [name, points] of Object.entries(baselineCurves)) {
      for (const p of points) {
        const row = byDate.get(p.date) ?? { date: p.date }
        row[name] = p.equity
        byDate.set(p.date, row)
      }
    }

    const rows = Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date))

    if (scale === 'drawdown') {
      for (const key of series) {
        const dd = drawdown(rows.map((r) => r[key] as number | undefined))
        rows.forEach((r, i) => {
          r[key] = dd[i] ?? null
        })
      }
      return rows
    }

    if (scale === 'indexed') {
      for (const key of series) {
        const base = rows.find((r) => typeof r[key] === 'number')?.[key] as number | undefined
        if (!base) continue
        for (const r of rows) {
          if (typeof r[key] === 'number') r[key] = ((r[key] as number) / base) * 100
        }
      }
      return rows
    }

    // Capital scale: hang trade markers off the strategy line.
    for (const row of rows) {
      const list = tradesByDate.get(row.date)
      if (!list || typeof row.strategy !== 'number') continue
      const y = row.strategy
      if (list.some((t) => t.entry_date === row.date && t.signal_side === 'buy')) row.buyMark = y
      if (list.some((t) => t.entry_date === row.date && t.signal_side === 'sell')) row.sellMark = y
      if (list.some((t) => t.exit_date === row.date && t.exit_reason === 'take_profit')) row.tpMark = y
      if (list.some((t) => t.exit_date === row.date && t.exit_reason === 'stop_loss')) row.slMark = y
      if (
        list.some(
          (t) =>
            t.exit_date === row.date &&
            t.exit_reason != null &&
            t.exit_reason !== 'take_profit' &&
            t.exit_reason !== 'stop_loss',
        )
      ) {
        row.exitMark = y
      }
    }
    return rows
  }, [equityCurve, baselineCurves, scale, series, tradesByDate])

  const hasBuy = data.some((row) => typeof row.buyMark === 'number')
  const hasSell = data.some((row) => typeof row.sellMark === 'number')
  const markersOn = scale === 'capital' && showTrades

  const formatValue = (v: number): string => {
    if (scale === 'drawdown') return pct(v)
    if (scale === 'indexed') return v.toFixed(1)
    return money(v)
  }

  return (
    <div className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedControl
          size="sm"
          ariaLabel="Chart scale"
          value={scale}
          onChange={setScale}
          options={[
            { id: 'capital', label: 'Capital', hint: 'Portfolio value in dollars.' },
            {
              id: 'indexed',
              label: 'Indexed',
              hint: 'Every series rebased to 100 at the start, so shapes are comparable regardless of starting capital.',
            },
            {
              id: 'drawdown',
              label: 'Drawdown',
              hint: 'Percentage below each series’ own running peak — where the pain was.',
            },
          ]}
        />
        {scale === 'capital' && trades.length ? (
          <Toggle
            checked={showTrades}
            onChange={setShowTrades}
            label="Trade markers"
            hint="Entries and exits on the strategy line, shaped by exit reason."
          />
        ) : null}
      </div>

      <div className="relative isolate h-72 w-full min-w-0 overflow-hidden sm:h-80">
        <div
          data-testid="trade-markers"
          data-buy={hasBuy ? 'true' : 'false'}
          data-sell={hasSell ? 'true' : 'false'}
          className="hidden"
        />
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={data} margin={{ top: 8, right: 12, left: 4, bottom: 4 }}>
            <CartesianGrid stroke={TONE.grid} vertical={false} />
            <XAxis
              dataKey="date"
              tick={{ fontSize: 10, fill: TONE.axis }}
              minTickGap={48}
              axisLine={false}
              tickLine={false}
              tickFormatter={(v: string) => v.slice(0, 7)}
            />
            <YAxis
              tick={{ fontSize: 10, fill: TONE.axis }}
              domain={scale === 'drawdown' ? ['auto', 0] : ['auto', 'auto']}
              axisLine={false}
              tickLine={false}
              tickFormatter={formatValue}
              width={60}
            />
            {scale === 'capital' ? (
              <ReferenceLine
                y={initialCapital}
                stroke={TONE.axis}
                strokeOpacity={0.35}
                label={{
                  value: 'start',
                  position: 'insideTopLeft',
                  fontSize: 10,
                  fill: TONE.axis,
                }}
              />
            ) : null}
            {scale === 'indexed' ? (
              <ReferenceLine y={100} stroke={TONE.axis} strokeOpacity={0.35} />
            ) : null}
            {scale === 'drawdown' ? (
              <ReferenceLine y={0} stroke={TONE.axis} strokeOpacity={0.35} />
            ) : null}
            {effectiveStart ? (
              <ReferenceLine
                x={effectiveStart}
                stroke={TONE.axis}
                strokeOpacity={0.3}
                label={{
                  value: 'warmup ends',
                  position: 'insideTopRight',
                  fontSize: 10,
                  fill: TONE.axis,
                }}
              />
            ) : null}
            <Tooltip
              cursor={{ stroke: TONE.axis, strokeOpacity: 0.3 }}
              content={({ label, payload }) => {
                const date = String(label ?? '')
                const nearby = markersOn ? (tradesByDate.get(date) ?? []) : []
                const rows = (payload ?? []).filter(
                  (p) => p.dataKey && series.includes(String(p.dataKey)),
                )
                if (!rows.length && !nearby.length) return null
                return (
                  <div
                    className="max-w-xs rounded-md border border-line bg-white px-3 py-2 text-xs shadow-md"
                    data-testid="equity-tooltip"
                  >
                    <p className="font-medium text-ink">{date}</p>
                    <div className="mt-1 space-y-0.5">
                      {rows.map((p) => (
                        <p key={String(p.dataKey)} className="flex items-center gap-1.5 text-muted">
                          <span
                            aria-hidden
                            className="size-2 shrink-0 rounded-full"
                            style={{ background: seriesColor(String(p.dataKey)) }}
                          />
                          <span className="text-ink">{humanize(String(p.name))}</span>
                          <span className="ml-auto font-mono tabular-nums">
                            {typeof p.value === 'number' ? formatValue(p.value) : '—'}
                          </span>
                        </p>
                      ))}
                    </div>
                    {nearby.slice(0, 4).map((t) => (
                      <p key={t.trade_id} className="mt-1 border-t border-line/70 pt-1 text-ink">
                        {t.ticker} {t.signal_horizon} {t.signal_side}
                        {t.exit_reason ? ` · ${exitReasonInfo(t.exit_reason).label.toLowerCase()}` : ''}
                        {` · ${signedMoney(t.net_pnl)}`}
                      </p>
                    ))}
                    {nearby.length > 4 ? (
                      <p className="mt-0.5 text-muted">+{nearby.length - 4} more</p>
                    ) : null}
                  </div>
                )
              }}
            />
            <Legend
              formatter={(v) => humanize(String(v))}
              wrapperStyle={{ fontSize: 12, paddingTop: 8 }}
            />
            {scale === 'drawdown' ? (
              <Area
                type="monotone"
                dataKey="strategy"
                name="strategy"
                stroke={SERIES_COLORS.strategy}
                fill={SERIES_COLORS.strategy}
                fillOpacity={0.14}
                strokeWidth={2}
                dot={false}
                connectNulls={false}
              />
            ) : (
              <Line
                type="monotone"
                dataKey="strategy"
                name="strategy"
                stroke={SERIES_COLORS.strategy}
                strokeWidth={2}
                dot={false}
                connectNulls={false}
              />
            )}
            {series
              .filter((key) => key !== 'strategy')
              .map((key) => (
                <Line
                  key={key}
                  type="monotone"
                  dataKey={key}
                  name={key}
                  stroke={seriesColor(key)}
                  strokeWidth={1.5}
                  dot={false}
                  connectNulls={false}
                />
              ))}
            {markersOn ? (
              <>
                <Scatter dataKey="buyMark" name="buy" fill={MARKER_COLORS.buy} legendType="circle" />
                <Scatter
                  dataKey="sellMark"
                  name="sell"
                  fill={MARKER_COLORS.sell}
                  legendType="circle"
                />
                <Scatter
                  dataKey="tpMark"
                  name="take profit"
                  fill={MARKER_COLORS.take_profit}
                  shape="diamond"
                  legendType="diamond"
                />
                <Scatter
                  dataKey="slMark"
                  name="stop loss"
                  fill={MARKER_COLORS.stop_loss}
                  shape="triangle"
                  legendType="triangle"
                />
                <Scatter
                  dataKey="exitMark"
                  name="time / rebalance / final exit"
                  fill={MARKER_COLORS.exit}
                  shape="square"
                  legendType="square"
                />
              </>
            ) : null}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}
