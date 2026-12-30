import { useMemo, useState } from 'react'
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { exitReasonInfo } from '../lib/audit'
import { money, monthYear, pct, shortDay, signedMoney } from '../lib/format'
import { SERIES_COLORS, TONE, seriesColor, seriesName } from '../lib/palette'
import type { EquityPoint, TradeAuditRow } from '../types/pipeline'
import { SegmentedControl, Toggle } from './ui'

const MARKER_COLORS: Record<string, string> = {
  buy: TONE.up,
  sell: TONE.down,
  take_profit: '#0f8f7e',
  stop_loss: '#7d1620',
  exit: '#7a8395',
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
  // Off by default: hundreds of markers hide the strategy line.
  const [showTrades, setShowTrades] = useState(false)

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

    // Nothing can trade during warm-up, so the chart starts where trading does.
    const rows = Array.from(byDate.values())
      .filter((r) => !effectiveStart || r.date >= effectiveStart)
      .sort((a, b) => a.date.localeCompare(b.date))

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
  }, [equityCurve, baselineCurves, scale, series, tradesByDate, effectiveStart])

  const hasBuy = data.some((row) => typeof row.buyMark === 'number')
  const hasSell = data.some((row) => typeof row.sellMark === 'number')
  const markersOn = scale === 'capital' && showTrades

  const formatValue = (v: number): string => {
    if (scale === 'drawdown') return pct(v)
    if (scale === 'indexed') return v.toFixed(1)
    return money(v)
  }

  const last = data[data.length - 1]

  return (
    <div className="min-w-0">
      <div className="mb-3 flex flex-wrap items-center gap-x-6 gap-y-2">
        <h2 className="text-lg font-bold tracking-tight">Account value</h2>
        <ul className="flex flex-wrap gap-x-5 gap-y-1 text-[15px]">
          {series.map((key) => (
            <li key={key} className="flex items-center gap-2">
              <span aria-hidden className="h-1 w-4 rounded-full" style={{ background: seriesColor(key) }} />
              <span className={key === 'strategy' ? 'font-bold' : ''}>{seriesName(key)}</span>
              <span className="text-muted">
                {typeof last?.[key] === 'number' ? formatValue(last[key] as number) : '—'}
              </span>
            </li>
          ))}
        </ul>
        <div className="ml-auto flex items-center gap-5">
          {scale === 'capital' && trades.length ? (
            <Toggle checked={showTrades} onChange={setShowTrades} label="Show trades" />
          ) : null}
          <SegmentedControl
            ariaLabel="Chart scale"
            value={scale}
            onChange={setScale}
            options={[
              { id: 'capital', label: 'Value' },
              { id: 'indexed', label: 'Indexed', hint: 'Every line starts at 100.' },
              { id: 'drawdown', label: 'Drawdown', hint: 'How far each line is below its own highest point.' },
            ]}
          />
        </div>
      </div>

      <div className="relative isolate h-80 w-full min-w-0 overflow-hidden xl:h-96">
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
              tick={{ fontSize: 14, fill: TONE.axis }}
              minTickGap={70}
              axisLine={false}
              tickLine={false}
              tickFormatter={monthYear}
            />
            <YAxis
              tick={{ fontSize: 14, fill: TONE.axis }}
              domain={scale === 'drawdown' ? ['auto', 0] : ['auto', 'auto']}
              axisLine={false}
              tickLine={false}
              tickFormatter={formatValue}
              width={68}
            />
            {scale === 'capital' ? (
              <ReferenceLine
                y={initialCapital}
                stroke={TONE.axis}
                strokeOpacity={0.6}
                strokeDasharray="4 4"
              />
            ) : null}
            {scale === 'indexed' ? (
              <ReferenceLine y={100} stroke={TONE.axis} strokeOpacity={0.35} />
            ) : null}
            {scale === 'drawdown' ? (
              <ReferenceLine y={0} stroke={TONE.axis} strokeOpacity={0.35} />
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
                    className="max-w-sm rounded-lg border border-line bg-white px-3.5 py-2.5 text-sm shadow-lg"
                    data-testid="equity-tooltip"
                  >
                    <p className="font-bold">{shortDay(date)}</p>
                    <div className="mt-1 space-y-0.5">
                      {rows.map((p) => (
                        <p key={String(p.dataKey)} className="flex items-center gap-1.5 text-muted">
                          <span
                            aria-hidden
                            className="size-2 shrink-0 rounded-full"
                            style={{ background: seriesColor(String(p.dataKey)) }}
                          />
                          <span className="text-ink">{seriesName(String(p.dataKey))}</span>
                          <span className="ml-auto pl-4">
                            {typeof p.value === 'number' ? formatValue(p.value) : '—'}
                          </span>
                        </p>
                      ))}
                    </div>
                    {nearby.slice(0, 4).map((t) => (
                      <p key={t.trade_id} className="mt-1 border-t border-line/70 pt-1 text-ink">
                        {t.ticker}, {t.position_direction}
                        {t.exit_reason ? `, ${exitReasonInfo(t.exit_reason).label.toLowerCase()}` : ''}{' '}
                        {signedMoney(t.net_pnl)}
                      </p>
                    ))}
                    {nearby.length > 4 ? (
                      <p className="mt-0.5 text-muted">+{nearby.length - 4} more</p>
                    ) : null}
                  </div>
                )
              }}
            />
            {scale === 'drawdown' ? (
              <Area
                type="monotone"
                dataKey="strategy"
                name="strategy"
                stroke={SERIES_COLORS.strategy}
                fill={SERIES_COLORS.strategy}
                fillOpacity={0.14}
                strokeWidth={2.5}
                dot={false}
                isAnimationActive={false}
                connectNulls={false}
              />
            ) : (
              <Line
                type="monotone"
                dataKey="strategy"
                name="strategy"
                stroke={SERIES_COLORS.strategy}
                strokeWidth={2.5}
                dot={false}
                isAnimationActive={false}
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
                  strokeWidth={1.75}
                  dot={false}
                  isAnimationActive={false}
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
