import { useMemo, useState, type ReactNode } from 'react'
import { fetchBacktestTrades } from '../api/client'
import {
  EXIT_CATEGORY_CLASS,
  REJECTION_REASONS,
  exitReasonInfo,
  formatDiagnostics,
  formatParams,
  strategyLabel,
} from '../lib/audit'
import {
  downloadCsv,
  humanize,
  money,
  num,
  pct,
  signedMoney,
  signedNum,
  signedPct,
} from '../lib/format'
import type { DeskMeta, SignalEventRow, TradeAuditRow } from '../types/pipeline'
import { ComponentsTable, DetailList } from './AuditDetail'
import { Callout, GhostButton, inputClass } from './ui'

type Props = {
  trades: TradeAuditRow[]
  signalEvents?: SignalEventRow[]
  truncated?: boolean
  runId?: string | null
  meta?: DeskMeta | null
}

type SortKey = 'date' | 'ticker' | 'pnl' | 'return'

const PAGE_SIZE = 25

function yesNo(value: boolean | null | undefined): string {
  if (value == null) return '—'
  return value ? 'yes' : 'no'
}

function sizingRows(t: TradeAuditRow): [string, ReactNode][] {
  const s = t.sizing ?? {}
  return [
    ['Method', s.method ? humanize(s.method) : '—'],
    ['Ticker conviction', signedNum(s.conviction ?? t.conviction, 3)],
    ['Horizons blended', s.horizons_used?.length ? s.horizons_used.join(', ') : '—'],
    ['Volatility (ann.)', pct(s.volatility, 1)],
    ['Inverse-vol weight', num(s.raw_weight, 3)],
    [
      'Position cap',
      s.max_position != null
        ? `${pct(s.max_position, 0)} · ${s.position_cap_binding ? 'binding' : 'not binding'}`
        : '—',
    ],
    ['Gross scale', num(s.gross_scale, 3)],
    [
      'Vol-target scale',
      s.vol_scale != null
        ? `${num(s.vol_scale, 3)}${s.leverage_capped ? ' · leverage capped' : ''}${
            s.vol_target_applied === false ? ' · not applied' : ''
          }`
        : '—',
    ],
    ['Ticker weight', pct(s.ticker_weight, 2)],
    ['Sleeve weight', pct(s.sleeve_weight ?? t.portfolio_weight, 2)],
    ['Equity at signal', money(s.equity_at_signal, 2)],
    ['Notional', money(t.notional, 2)],
  ]
}

function priceWithSource(price: number | null | undefined, date: string | null | undefined, source?: string | null) {
  if (!date) return '—'
  return `${num(price)} · ${date}${source ? ` (${humanize(source).toLowerCase()})` : ''}`
}

function levelText(pctValue: number | null | undefined, threshold: number | null | undefined): string {
  if (pctValue == null) return num(threshold)
  if (pctValue === 0) return 'off'
  return `${pct(pctValue, 1)} → ${num(threshold)}`
}

export function TradeAuditTable({ trades, signalEvents = [], truncated, runId, meta }: Props) {
  const [ticker, setTicker] = useState('')
  const [horizon, setHorizon] = useState('')
  const [reason, setReason] = useState('')
  const [side, setSide] = useState('')
  const [strategy, setStrategy] = useState('')
  const [sort, setSort] = useState<SortKey>('date')
  const [descending, setDescending] = useState(true)
  const [page, setPage] = useState(0)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [allTrades, setAllTrades] = useState<TradeAuditRow[] | null>(null)
  const [loadingAll, setLoadingAll] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)

  const source = allTrades ?? trades

  const options = useMemo(
    () => ({
      tickers: Array.from(new Set(source.map((t) => t.ticker))).sort(),
      horizons: Array.from(new Set(source.map((t) => t.signal_horizon))).sort(),
      reasons: Array.from(
        new Set(source.map((t) => t.exit_reason).filter(Boolean) as string[]),
      ).sort(),
      sides: Array.from(new Set(source.map((t) => t.signal_side))).sort(),
      strategies: Array.from(
        new Map(
          source
            .filter((t) => t.strategy_id)
            .map((t) => [t.strategy_id as string, strategyLabel(t)]),
        ).entries(),
      ).sort((a, b) => a[1].localeCompare(b[1])),
    }),
    [source],
  )

  // Everything except the exit-reason filter, so the reason chips keep showing
  // the full breakdown while one of them is selected.
  const beforeReason = useMemo(
    () =>
      source.filter((t) => {
        if (ticker && t.ticker !== ticker) return false
        if (horizon && t.signal_horizon !== horizon) return false
        if (side && t.signal_side !== side) return false
        if (strategy && t.strategy_id !== strategy) return false
        return true
      }),
    [source, ticker, horizon, side, strategy],
  )

  const reasonCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const t of beforeReason) {
      if (!t.exit_reason) continue
      counts.set(t.exit_reason, (counts.get(t.exit_reason) ?? 0) + 1)
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1])
  }, [beforeReason])

  const filtered = useMemo(() => {
    const rows = reason ? beforeReason.filter((t) => t.exit_reason === reason) : beforeReason
    const direction = descending ? -1 : 1
    return [...rows].sort((a, b) => {
      switch (sort) {
        case 'ticker':
          return direction * a.ticker.localeCompare(b.ticker)
        case 'pnl':
          return direction * ((a.net_pnl ?? 0) - (b.net_pnl ?? 0))
        case 'return':
          return direction * ((a.return ?? 0) - (b.return ?? 0))
        default:
          return direction * a.signal_date.localeCompare(b.signal_date)
      }
    })
  }, [beforeReason, reason, sort, descending])

  // Win rate and net PnL over the *filtered* set — the reason to filter is
  // usually to ask "how did the stops do", and the answer belongs right here.
  const summary = useMemo(() => {
    const closed = filtered.filter((t) => t.net_pnl != null && t.exit_reason !== 'rejected')
    const wins = closed.filter((t) => (t.net_pnl ?? 0) > 0).length
    const net = closed.reduce((acc, t) => acc + (t.net_pnl ?? 0), 0)
    const costs = filtered.reduce((acc, t) => acc + (t.transaction_cost ?? 0), 0)
    const returns = closed.map((t) => t.return).filter((r): r is number => r != null)
    return {
      n: filtered.length,
      closed: closed.length,
      winRate: closed.length ? wins / closed.length : null,
      net,
      costs,
      avgReturn: returns.length ? returns.reduce((a, b) => a + b, 0) / returns.length : null,
    }
  }, [filtered])

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const safePage = Math.min(page, pageCount - 1)
  const visible = filtered.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE)

  const selected = filtered.find((t) => t.trade_id === selectedId) ?? null
  const linked = selected
    ? signalEvents.find(
        (e) =>
          e.ticker === selected.ticker &&
          e.horizon === selected.signal_horizon &&
          e.date === selected.signal_date,
      )
    : null

  const resetFilters = () => {
    setTicker('')
    setHorizon('')
    setReason('')
    setSide('')
    setStrategy('')
    setPage(0)
  }

  const loadAll = async () => {
    if (!runId) return
    setLoadingAll(true)
    setLoadError(null)
    try {
      const result = await fetchBacktestTrades(runId)
      setAllTrades(result.trades)
      setPage(0)
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Could not load the full trade list.')
    } finally {
      setLoadingAll(false)
    }
  }

  const exportCsv = () => {
    downloadCsv(
      `${runId ?? 'trades'}-trades.csv`,
      filtered.map((t) => ({
        trade_id: t.trade_id,
        ticker: t.ticker,
        strategy_id: t.strategy_id,
        strategy_name: t.strategy_name,
        strategy_version: t.strategy_version,
        strategy_params: JSON.stringify(t.strategy_params ?? {}),
        aggregation_rule: t.aggregation_rule,
        components: JSON.stringify(t.components ?? []),
        signal_date: t.signal_date,
        signal_horizon: t.signal_horizon,
        signal_side: t.signal_side,
        signal_value: t.signal_value,
        conviction: t.conviction,
        entry_date: t.entry_date,
        entry_price: t.entry_price,
        entry_price_source: t.entry_price_source,
        planned_exit_date: t.planned_exit_date,
        exit_date: t.exit_date,
        exit_price: t.exit_price,
        exit_price_source: t.exit_price_source,
        exit_reason: t.exit_reason,
        rejection_reason: t.rejection_reason,
        exit_decision_date: t.exit_decision_date,
        holding_bars: t.holding_bars,
        bars_held: t.bars_held,
        quantity: t.quantity,
        notional: t.notional,
        position_direction: t.position_direction,
        take_profit_pct: t.take_profit_pct,
        stop_loss_pct: t.stop_loss_pct,
        gross_pnl: t.gross_pnl,
        transaction_cost: t.transaction_cost,
        net_pnl: t.net_pnl,
        return: t.return,
        net_return: t.net_return,
        portfolio_weight: t.portfolio_weight,
        sizing: JSON.stringify(t.sizing ?? {}),
      })),
    )
  }

  if (!trades.length) {
    return <p className="text-sm text-muted">No trades in this window.</p>
  }

  const filtersActive = Boolean(ticker || horizon || reason || side || strategy)

  const sortButton = (key: SortKey, label: string, align = 'left') => (
    <th scope="col" className={`pb-2 pr-3 font-medium ${align === 'right' ? 'text-right' : ''}`}>
      <button
        type="button"
        onClick={() => {
          if (sort === key) setDescending((d) => !d)
          else {
            setSort(key)
            setDescending(true)
          }
          setPage(0)
        }}
        className={`inline-flex items-center gap-1 transition hover:text-ink ${
          sort === key ? 'text-ink' : ''
        }`}
        aria-sort={sort === key ? (descending ? 'descending' : 'ascending') : 'none'}
      >
        {label}
        <span aria-hidden className="font-mono text-[9px]">
          {sort === key ? (descending ? '▼' : '▲') : '·'}
        </span>
      </button>
    </th>
  )

  const selectedInfo = selected?.exit_reason ? exitReasonInfo(selected.exit_reason, meta) : null

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label="Filter ticker"
          className={`${inputClass} h-8 w-auto`}
          value={ticker}
          onChange={(e) => {
            setTicker(e.target.value)
            setPage(0)
          }}
        >
          <option value="">All tickers</option>
          {options.tickers.map((t) => (
            <option key={t} value={t}>{t}</option>
          ))}
        </select>
        <select
          aria-label="Filter horizon"
          className={`${inputClass} h-8 w-auto`}
          value={horizon}
          onChange={(e) => {
            setHorizon(e.target.value)
            setPage(0)
          }}
        >
          <option value="">All horizons</option>
          {options.horizons.map((h) => (
            <option key={h} value={h}>{h}</option>
          ))}
        </select>
        {options.strategies.length ? (
          <select
            aria-label="Filter strategy"
            className={`${inputClass} h-8 w-auto max-w-[16rem]`}
            value={strategy}
            onChange={(e) => {
              setStrategy(e.target.value)
              setPage(0)
            }}
          >
            <option value="">All strategies</option>
            {options.strategies.map(([id, label]) => (
              <option key={id} value={id}>{label}</option>
            ))}
          </select>
        ) : null}
        <select
          aria-label="Filter side"
          className={`${inputClass} h-8 w-auto`}
          value={side}
          onChange={(e) => {
            setSide(e.target.value)
            setPage(0)
          }}
        >
          <option value="">Both sides</option>
          {options.sides.map((s) => (
            <option key={s} value={s}>{humanize(s)}</option>
          ))}
        </select>
        <select
          aria-label="Filter exit reason"
          className={`${inputClass} h-8 w-auto`}
          value={reason}
          onChange={(e) => {
            setReason(e.target.value)
            setPage(0)
          }}
        >
          <option value="">All exits</option>
          {options.reasons.map((r) => (
            <option key={r} value={r}>{exitReasonInfo(r, meta).label}</option>
          ))}
        </select>
        {filtersActive ? <GhostButton onClick={resetFilters}>Clear filters</GhostButton> : null}
        <div className="ml-auto flex items-center gap-2">
          <GhostButton onClick={exportCsv} disabled={!filtered.length}>
            Export CSV
          </GhostButton>
        </div>
      </div>

      {reasonCounts.length ? (
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Exits by reason">
          {reasonCounts.map(([r, count]) => {
            const info = exitReasonInfo(r, meta)
            const on = reason === r
            return (
              <button
                key={r}
                type="button"
                aria-pressed={on}
                title={info.description}
                onClick={() => {
                  setReason(on ? '' : r)
                  setPage(0)
                }}
                className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] transition ${
                  on ? 'border-teal/40 bg-teal-soft/50' : 'border-line bg-white hover:border-muted/40'
                }`}
              >
                <span className={EXIT_CATEGORY_CLASS[info.category ?? ''] ?? 'text-ink'}>{info.label}</span>
                <span className="font-mono text-muted">{count}</span>
              </button>
            )
          })}
        </div>
      ) : null}

      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-5">
        {[
          { label: 'Trades', value: String(summary.n) },
          {
            label: 'Win rate',
            value: pct(summary.winRate),
            tone: (summary.winRate ?? 0) >= 0.5 ? 'up' : 'down',
          },
          {
            label: 'Net PnL',
            value: signedMoney(summary.net),
            tone: summary.net >= 0 ? 'up' : 'down',
          },
          { label: 'Avg return', value: signedPct(summary.avgReturn, 2) },
          { label: 'Costs paid', value: money(summary.costs, 2) },
        ].map((cell) => (
          <div key={cell.label} className="bg-white px-3 py-2">
            <dt className="text-[10px] font-medium uppercase tracking-wide text-muted">
              {cell.label}
            </dt>
            <dd
              className={`font-mono text-sm font-semibold tabular-nums ${
                cell.tone === 'up' ? 'text-teal' : cell.tone === 'down' ? 'text-rose' : 'text-ink'
              }`}
            >
              {cell.value}
            </dd>
          </div>
        ))}
      </dl>

      {truncated && !allTrades ? (
        <Callout
          tone="warn"
          title={`Only the first ${trades.length} trades are in this response`}
          action={
            runId ? (
              <GhostButton onClick={loadAll} disabled={loadingAll}>
                {loadingAll ? 'Loading…' : 'Load every trade from disk'}
              </GhostButton>
            ) : undefined
          }
        >
          Summary figures above cover the loaded rows only.
        </Callout>
      ) : null}

      {allTrades ? (
        <p className="font-mono text-[11px] text-muted">
          Loaded all {allTrades.length} trades from the run artifacts.
        </p>
      ) : null}

      {loadError ? (
        <Callout tone="error" title="Could not load the full trade list">
          {loadError}
        </Callout>
      ) : null}

      <div className="overflow-x-auto">
        <table className="w-full min-w-[980px] text-left text-sm" data-testid="trade-audit-table">
          <thead>
            <tr className="border-b border-line text-[11px] uppercase tracking-wide text-muted">
              {sortButton('date', 'Signal')}
              {sortButton('ticker', 'Ticker')}
              <th scope="col" className="pb-2 pr-3 font-medium">Horizon</th>
              <th scope="col" className="pb-2 pr-3 font-medium">Strategy</th>
              <th scope="col" className="pb-2 pr-3 font-medium">Score</th>
              <th scope="col" className="pb-2 pr-3 text-right font-medium">Entry</th>
              <th scope="col" className="pb-2 pr-3 text-right font-medium">Exit</th>
              <th scope="col" className="pb-2 pr-3 font-medium">Exit reason</th>
              {sortButton('pnl', 'PnL', 'right')}
              {sortButton('return', 'Return', 'right')}
              <th scope="col" className="pb-2 font-medium">Dir</th>
            </tr>
          </thead>
          <tbody className="font-mono text-[12px] tabular-nums">
            {visible.map((t) => {
              const win = (t.net_pnl ?? 0) > 0
              const info = t.exit_reason ? exitReasonInfo(t.exit_reason, meta) : null
              return (
                <tr
                  key={t.trade_id}
                  tabIndex={0}
                  aria-selected={selectedId === t.trade_id}
                  className={`cursor-pointer border-b border-line/70 align-top transition last:border-0 hover:bg-mist/50 focus:bg-mist/50 focus:outline-none ${
                    selectedId === t.trade_id ? 'bg-teal-soft/40' : ''
                  }`}
                  onClick={() => setSelectedId(t.trade_id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      setSelectedId(t.trade_id)
                    }
                  }}
                >
                  <td className="py-2 pr-3">{t.signal_date}</td>
                  <td className="py-2 pr-3 font-medium text-ink">{t.ticker}</td>
                  <td className="py-2 pr-3">{t.signal_horizon}</td>
                  <td
                    className="max-w-[13rem] truncate py-2 pr-3 font-sans text-[12px] text-ink"
                    title={`${strategyLabel(t)}${t.strategy_version ? ` · v${t.strategy_version}` : ''}`}
                  >
                    {strategyLabel(t)}
                    {t.components?.length ? (
                      <span className="ml-1 font-mono text-[10px] text-muted">×{t.components.length}</span>
                    ) : null}
                  </td>
                  <td className="py-2 pr-3">
                    {t.signal_side} {signedNum(t.signal_value)}
                  </td>
                  <td className="py-2 pr-3 text-right">
                    {num(t.entry_price)}
                    <div className="text-[10px] text-muted">{t.entry_date ?? '—'}</div>
                  </td>
                  <td className="py-2 pr-3 text-right">
                    {num(t.exit_price)}
                    <div className="text-[10px] text-muted">{t.exit_date ?? '—'}</div>
                  </td>
                  <td className="py-2 pr-3 font-sans" title={info?.description}>
                    {info ? (
                      <span className={EXIT_CATEGORY_CLASS[info.category ?? ''] ?? 'text-ink'}>
                        {info.label}
                      </span>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td
                    className={`py-2 pr-3 text-right ${
                      t.net_pnl == null ? '' : win ? 'text-teal' : 'text-rose'
                    }`}
                  >
                    {signedMoney(t.net_pnl)}
                  </td>
                  <td
                    className={`py-2 pr-3 text-right ${
                      t.return == null ? '' : (t.return ?? 0) >= 0 ? 'text-teal' : 'text-rose'
                    }`}
                  >
                    {signedPct(t.return, 2)}
                  </td>
                  <td className="py-2">{t.position_direction}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {pageCount > 1 ? (
        <div className="flex items-center justify-between gap-3 text-xs text-muted">
          <span className="font-mono">
            {safePage * PAGE_SIZE + 1}–{Math.min(filtered.length, (safePage + 1) * PAGE_SIZE)} of{' '}
            {filtered.length}
          </span>
          <div className="flex items-center gap-2">
            <GhostButton onClick={() => setPage((p) => Math.max(0, p - 1))} disabled={safePage === 0}>
              Previous
            </GhostButton>
            <span className="font-mono">
              {safePage + 1}/{pageCount}
            </span>
            <GhostButton
              onClick={() => setPage((p) => Math.min(pageCount - 1, p + 1))}
              disabled={safePage >= pageCount - 1}
            >
              Next
            </GhostButton>
          </div>
        </div>
      ) : null}

      {selected ? (
        <div
          className="space-y-4 rounded-lg border border-line bg-white px-4 py-3 text-sm"
          data-testid="trade-detail"
        >
          <div className="flex items-baseline justify-between gap-3">
            <p className="text-[11px] font-medium uppercase tracking-wide text-muted">
              Why this trade happened
            </p>
            <button
              type="button"
              onClick={() => setSelectedId(null)}
              className="text-xs text-muted transition hover:text-ink"
            >
              Close
            </button>
          </div>
          <p className="font-mono text-[12px] leading-relaxed text-ink">
            {selected.signal_date} close: {strategyLabel(selected)} scored {selected.ticker}{' '}
            {selected.signal_horizon} {selected.signal_side} {num(selected.signal_value, 3)}
            {` → sleeve weight ${pct(selected.sizing?.sleeve_weight ?? linked?.weight ?? selected.portfolio_weight, 2)}`}
            {` → entry ${num(selected.entry_price)} (${selected.entry_date ?? 'not filled'})`}
            {` → exit ${num(selected.exit_price)} (${selected.exit_date ?? '—'}, ${
              selectedInfo ? selectedInfo.label.toLowerCase() : '—'
            })`}
            {` → net ${signedMoney(selected.net_pnl)}`}
          </p>

          <DetailList
            title="Strategy & signal"
            rows={[
              ['Strategy', strategyLabel(selected)],
              ['Strategy ID', selected.strategy_id ?? '—'],
              ['Version', selected.strategy_version ?? '—'],
              ['Parameters', formatParams(selected.strategy_params)],
              ['Aggregation', selected.aggregation_rule ? humanize(selected.aggregation_rule) : 'single strategy'],
              ['Signal', `${selected.signal_side} ${num(selected.signal_value, 3)}`],
              ['Diagnostics', formatDiagnostics(selected.signal_diagnostics)],
              ['Config', selected.config_version ?? '—'],
            ]}
          />

          {selected.components?.length ? (
            <ComponentsTable components={selected.components} rule={selected.aggregation_rule} />
          ) : null}

          <DetailList title="Risk adjustment & sizing" rows={sizingRows(selected)} />

          <DetailList
            title="Execution & exit"
            rows={[
              ['Entry', priceWithSource(selected.entry_price, selected.entry_date, selected.entry_price_source)],
              [
                'Holding · lag',
                selected.holding_bars != null
                  ? `${selected.holding_bars} bars · fill T+${selected.signal_lag_bars ?? 1}`
                  : '—',
              ],
              ['Planned exit', selected.planned_exit_date ?? '—'],
              ['Exit', priceWithSource(selected.exit_price, selected.exit_date, selected.exit_price_source)],
              ['Bars held', selected.bars_held ?? '—'],
              ['Exit reason', selectedInfo?.label ?? '—'],
              ['Exit decided on', selected.exit_decision_date ?? '—'],
              ['Take profit', levelText(selected.take_profit_pct, selected.take_profit_threshold)],
              ['Stop loss', levelText(selected.stop_loss_pct, selected.stop_loss_threshold)],
              ['Gross PnL', signedMoney(selected.gross_pnl)],
              ['Costs', money(selected.transaction_cost, 2)],
              ['Net return', signedPct(selected.net_return, 2)],
              ['Quantity', num(selected.quantity, 4)],
              ['Price source', selected.price_source ?? '—'],
              ['Cap binding', yesNo(selected.sizing?.position_cap_binding)],
            ]}
          />

          {selectedInfo?.description ? (
            <p className="text-[12px] leading-relaxed text-muted">
              <span className="text-ink">{selectedInfo.label}:</span> {selectedInfo.description}
              {selected.rejection_reason
                ? ` ${REJECTION_REASONS[selected.rejection_reason] ?? humanize(selected.rejection_reason)}`
                : ''}
              {selected.exit_note ? ` Note: ${selected.exit_note}.` : ''}
            </p>
          ) : null}
        </div>
      ) : (
        <p className="text-xs text-muted">
          Select a row to see the strategy, sizing decision and exit behind it.
        </p>
      )}
    </div>
  )
}
