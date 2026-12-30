import clsx from 'clsx'
import { Tabs } from 'radix-ui'
import { useEffect, useState, type ReactNode } from 'react'
import { fetchBacktestAudit } from '../api/client'
import { HINTS } from '../content/hints'
import { exitName, exitTotals, headline, subline } from '../lib/backtest'
import { int, money, num, pct, shortDay, signedMoney, signedPct } from '../lib/format'
import { seriesColor, seriesName } from '../lib/palette'
import { strategyLabel } from '../lib/audit'
import type { BacktestResult, DeskMeta, MetricsBlock } from '../types/pipeline'
import { DataCoverage } from './DataCoverage'
import { EquityChart } from './EquityChart'
import { ExitBreakdown } from './ExitBreakdown'
import { ExposureChart } from './ExposureChart'
import { RiskComparisonTable } from './RiskComparisonTable'
import { RunManifest } from './RunManifest'
import { SegmentReport } from './SegmentReport'
import { SignalEventsTable } from './SignalEventsTable'
import { TradeAuditTable } from './TradeAuditTable'
import { WindowNotes } from './WindowNotes'
import { Heading, SplitBar, StatRow, gain, rowClass, tableClass, tdClass, thClass } from './ui'

type Props = { bt: BacktestResult; meta: DeskMeta | null; minSampleDays: number; askedForSegments: boolean }

/** Results come back with at most 500 trades and signals. The rest are on disk, so fetch them. */
function useFullRun(result: BacktestResult): BacktestResult {
  const [full, setFull] = useState(result)
  const capped = Boolean(result.trades_truncated || result.signal_events_truncated)
  useEffect(() => {
    if (!capped || !result.run_id) return
    const controller = new AbortController()
    fetchBacktestAudit(result.run_id, controller.signal)
      .then((all) =>
        setFull({
          ...result,
          trades: all.trades,
          trades_truncated: false,
          signal_events: all.signal_events,
          signal_events_truncated: false,
        }),
      )
      // Keep the capped lists; the page says so where it matters.
      .catch(() => {})
    return () => controller.abort()
  }, [capped, result])
  return full
}

export function BacktestView({ bt: result, meta, minSampleDays, askedForSegments }: Props) {
  const bt = useFullRun(result)
  const [tab, setTab] = useState('overview')
  const trades = bt.trades ?? []
  const fills = bt.diagnostics
    ? Object.entries(bt.diagnostics.exit_reason_counts).reduce(
        (n, [r, c]) => (r === 'rejected' ? n : n + c),
        0,
      )
    : trades.length
  const hasSegments = Boolean(bt.segments && Object.keys(bt.segments).length)
  const noIndustry =
    askedForSegments && bt.tickers.length > 10 && !Object.keys(bt.segments?.industry ?? {}).length

  const tabs: { id: string; label: string; count?: number; content: ReactNode }[] = [
    {
      id: 'overview',
      label: 'Overview',
      content: <Overview bt={bt} fills={fills} onSeeTrades={() => setTab('trades')} />,
    },
  ]
  if (trades.length) {
    tabs.push({
      id: 'trades',
      label: 'Trades',
      count: fills,
      content: (
        <div className="space-y-8">
          <TradeAuditTable trades={trades} truncated={bt.trades_truncated} runId={bt.run_id} meta={meta} />
          <ExitBreakdown diagnostics={bt.diagnostics} meta={meta} />
        </div>
      ),
    })
  }
  if (bt.signal_events?.length) {
    tabs.push({
      id: 'signals',
      label: 'Signals',
      count: bt.signal_events.length,
      content: (
        <SignalEventsTable
          events={bt.signal_events}
          truncated={bt.signal_events_truncated}
          runId={bt.run_id}
          meta={meta}
        />
      ),
    })
  }
  if (bt.position_history?.length) {
    tabs.push({
      id: 'exposure',
      label: 'Positions',
      content: (
        <>
          <Heading hint={HINTS.exposure}>What it held each day</Heading>
          <ExposureChart positions={bt.position_history} downsampled={bt.position_history_downsampled} />
        </>
      ),
    })
  }
  if (bt.risk_comparison?.length) {
    tabs.push({
      id: 'risk',
      label: 'Risk models',
      content: (
        <>
          <Heading hint={HINTS.riskComparison}>Predicted risk against what happened</Heading>
          <RiskComparisonTable rows={bt.risk_comparison} minSampleDays={minSampleDays} />
        </>
      ),
    })
  }
  if (hasSegments) {
    tabs.push({
      id: 'segments',
      label: 'Market conditions',
      content: (
        <>
          <Heading hint={HINTS.segments}>Where it did well and badly</Heading>
          <SegmentReport segments={bt.segments} />
          {noIndustry ? (
            <p className="mt-4 text-[15px] text-muted">
              Industries are only split out for 10 stocks or fewer.
            </p>
          ) : null}
        </>
      ),
    })
  }
  tabs.push({
    id: 'setup',
    label: 'Run setup',
    content: (
      <RunManifest runId={bt.run_id} tradingRules={bt.trading_rules} artifactPaths={bt.artifact_paths} />
    ),
  })

  return (
    <>
      <h1 className="text-[32px] leading-tight font-extrabold tracking-tight text-balance">{headline(bt)}</h1>
      <p className="mt-1.5 text-lg text-muted">{subline(bt)}</p>
      <div className="mt-4 space-y-3 empty:hidden">
        <WindowNotes window={bt.window} minSampleDays={minSampleDays} />
        <DataCoverage coverage={bt.data_coverage} warnings={bt.warnings} />
      </div>

      <Tabs.Root
        value={tabs.some((t) => t.id === tab) ? tab : 'overview'}
        onValueChange={setTab}
        className="mt-5"
      >
        <Tabs.List
          aria-label="Results"
          className="flex gap-x-6 overflow-x-auto overflow-y-hidden border-b border-line [scrollbar-width:none]"
        >
          {tabs.map((t) => (
            <Tabs.Trigger
              key={t.id}
              value={t.id}
              className={clsx(
                'h-11 cursor-pointer border-b-[3px] border-transparent text-base whitespace-nowrap text-muted outline-none hover:text-ink',
                'focus-visible:rounded focus-visible:ring-3 focus-visible:ring-ai/40 data-[state=active]:border-ink data-[state=active]:font-bold data-[state=active]:text-ink',
              )}
            >
              {t.label}
              {t.count != null ? <span className="ml-1.5 font-normal text-muted">{int(t.count)}</span> : null}
            </Tabs.Trigger>
          ))}
        </Tabs.List>
        {tabs.map((t) => (
          <Tabs.Content key={t.id} value={t.id} className="pt-6 outline-none">
            {t.content}
          </Tabs.Content>
        ))}
      </Tabs.Root>
    </>
  )
}

function Overview({
  bt,
  fills,
  onSeeTrades,
}: {
  bt: BacktestResult
  fills: number
  onSeeTrades: () => void
}) {
  const trades = bt.trades ?? []
  const exits = exitTotals(trades)
  const widest = Math.max(...exits.map((e) => Math.abs(e.profit)), 1)
  const latest = trades
    .filter((t) => t.exit_date && t.exit_reason !== 'rejected')
    .sort((a, b) => (b.exit_date ?? '').localeCompare(a.exit_date ?? ''))
    .slice(0, 6)

  /** The same number for each comparison, marked with its line colour. */
  const versus = (show: (m: MetricsBlock) => string) => (
    <span className="flex flex-wrap gap-x-3.5">
      {Object.entries(bt.baselines).map(([name, m]) => (
        <span key={name} className="inline-flex items-center gap-1.5" title={seriesName(name)}>
          <span aria-hidden className="size-2.5 rounded-full" style={{ background: seriesColor(name) }} />
          <span className="sr-only">{seriesName(name)}</span>
          {show(m)}
        </span>
      ))}
    </span>
  )
  const m = bt.metrics
  const hit = (b: MetricsBlock) => pct(b.signal_hit_rate ?? b.hit_rate)

  return (
    <div className="space-y-8">
      <StatRow
        stats={[
          {
            label: 'Total return',
            value: signedPct(m.total_return),
            tone: gain(m.total_return),
            sub: versus((b) => signedPct(b.total_return)),
          },
          {
            label: 'Sharpe ratio',
            value: num(m.sharpe),
            tone: gain(m.sharpe),
            hint: HINTS.sharpe,
            sub: versus((b) => num(b.sharpe)),
          },
          {
            label: 'Worst drop',
            value: pct(m.max_drawdown),
            hint: HINTS.maxDrawdown,
            sub: versus((b) => pct(b.max_drawdown)),
          },
          { label: 'Hit rate', value: hit(m), hint: HINTS.hitRate, sub: versus(hit) },
          {
            label: 'Utility score',
            value: num(m.utility),
            hint: HINTS.utility,
            sub: versus((b) => num(b.utility)),
          },
        ]}
      />

      <EquityChart
        equityCurve={bt.equity_curve}
        baselineCurves={bt.baseline_curves}
        initialCapital={bt.initial_capital}
        trades={trades}
        effectiveStart={bt.window.effective_start}
      />

      <Comparison bt={bt} />

      {exits.length ? (
        <div className="grid gap-x-12 gap-y-8 2xl:grid-cols-[2fr_3fr]">
          <section>
            <Heading>Profit by how trades closed</Heading>
            <ul className="text-[15px]">
              {exits.map((e) => (
                <li
                  key={e.reason}
                  className="grid grid-cols-[8.5rem_3rem_1fr_6rem] items-center gap-3 border-b border-line py-2.5"
                >
                  <span>{exitName(e.reason)}</span>
                  <span className="text-muted">{int(e.count)}</span>
                  <SplitBar share={e.profit / widest} />
                  <span className={clsx('text-right font-semibold', gain(e.profit))}>
                    {signedMoney(e.profit, 0)}
                  </span>
                </li>
              ))}
            </ul>
            {bt.trades_truncated ? (
              <p className="mt-2 text-sm text-muted">
                From the first {int(trades.length)} of {int(fills)} trades.
              </p>
            ) : null}
          </section>

          <section className="min-w-0">
            <Heading
              aside={
                <button
                  type="button"
                  onClick={onSeeTrades}
                  className="cursor-pointer rounded font-semibold text-ai outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ai/40"
                >
                  See all {int(fills)}
                </button>
              }
            >
              Latest trades
            </Heading>
            <div className="overflow-x-auto">
              <table className={tableClass}>
                <thead>
                  <tr className={rowClass}>
                    {['Closed', 'Stock', 'Strategy', 'Side', 'Closed by'].map((h) => (
                      <th key={h} scope="col" className={thClass}>
                        {h}
                      </th>
                    ))}
                    <th scope="col" className={clsx(thClass, 'text-right')}>
                      Return
                    </th>
                    <th scope="col" className={clsx(thClass, 'pr-0! text-right')}>
                      Profit
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {latest.map((t) => (
                    <tr key={t.trade_id} className={rowClass}>
                      <td className={clsx(tdClass, 'whitespace-nowrap')}>{shortDay(t.exit_date)}</td>
                      <td className={clsx(tdClass, 'font-semibold')}>{t.ticker}</td>
                      <td className={clsx(tdClass, 'max-w-60 truncate')} title={strategyLabel(t)}>
                        {strategyLabel(t)}
                      </td>
                      <td className={clsx(tdClass, 'capitalize')}>{t.position_direction}</td>
                      <td className={clsx(tdClass, 'whitespace-nowrap')}>{exitName(t.exit_reason ?? '')}</td>
                      <td className={clsx(tdClass, 'text-right')}>{signedPct(t.return)}</td>
                      <td className={clsx(tdClass, 'pr-0! text-right font-semibold', gain(t.net_pnl))}>
                        {signedMoney(t.net_pnl)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      ) : (
        <p className="text-[15px] text-muted">
          It made no trades, so the account stayed at {money(bt.initial_capital)}.
        </p>
      )}

      <DatesUsed bt={bt} />
    </div>
  )
}

/** Every headline number for the strategy and each comparison, side by side. */
function Comparison({ bt }: { bt: BacktestResult }) {
  const rows = [['strategy', bt.metrics] as const, ...Object.entries(bt.baselines)]
  const columns: [string, (m: MetricsBlock) => string, ((m: MetricsBlock) => number)?][] = [
    ['Total return', (m) => signedPct(m.total_return), (m) => m.total_return],
    ['Yearly return', (m) => signedPct(m.annualized_return), (m) => m.annualized_return],
    ['Sharpe', (m) => num(m.sharpe)],
    ['Worst drop', (m) => pct(m.max_drawdown)],
    ['Hit rate', (m) => pct(m.signal_hit_rate ?? m.hit_rate)],
    ['Utility', (m) => num(m.utility)],
    ['Turnover', (m) => pct(m.turnover)],
    ['Final value', (m) => money(m.final_equity)],
  ]
  return (
    <section>
      <Heading hint={HINTS.turnover}>All the numbers</Heading>
      <div className="overflow-x-auto">
        <table className={tableClass}>
          <thead>
            <tr className={rowClass}>
              <th scope="col" className={thClass}>
                <span className="sr-only">Name</span>
              </th>
              {columns.map(([label]) => (
                <th key={label} scope="col" className={clsx(thClass, 'text-right last:pr-0!')}>
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(([name, m]) => (
              <tr key={name} className={rowClass}>
                <th
                  scope="row"
                  className={clsx(
                    tdClass,
                    'whitespace-nowrap',
                    name === 'strategy' ? 'font-bold' : 'font-normal',
                  )}
                >
                  <span className="inline-flex items-center gap-2">
                    <span
                      aria-hidden
                      className="size-2.5 rounded-full"
                      style={{ background: seriesColor(name) }}
                    />
                    {seriesName(name)}
                  </span>
                </th>
                {columns.map(([label, show, tone]) => (
                  <td key={label} className={clsx(tdClass, 'text-right last:pr-0!', tone && gain(tone(m)))}>
                    {show(m)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

/** Which days were loaded, which could trade, and how they split for research. */
function DatesUsed({ bt }: { bt: BacktestResult }) {
  const w = bt.window
  const split = bt.research_windows
  const rows: [
    string,
    string,
    string | null | undefined,
    string | null | undefined,
    number | null | undefined,
  ][] = [
    [
      'Prices loaded',
      'Everything downloaded for this run',
      w.history_start ?? w.start,
      w.end,
      w.history_start && w.history_start < w.start ? null : w.n_days,
    ],
    [
      'Trading',
      w.warmup_days ? `After ${int(w.warmup_days)} days of warm-up for each stock` : 'Days it could trade',
      w.effective_start ?? w.start,
      w.end,
      w.n_effective_days ?? w.n_days,
    ],
    [
      'Training',
      'Where Discovery builds its ideas',
      split?.train?.start,
      split?.train?.end,
      split?.train?.n_days,
    ],
    ['Validation', 'Where Discovery ranks them', split?.val?.start, split?.val?.end, split?.val?.n_days],
    ['Test', 'Held back until the end', split?.test?.start, split?.test?.end, split?.test?.n_days],
  ]
  return (
    <section>
      <Heading>Dates used</Heading>
      <div className="overflow-x-auto">
        <table className={tableClass}>
          <thead>
            <tr className={rowClass}>
              <th scope="col" className={thClass}>
                <span className="sr-only">Window</span>
              </th>
              <th scope="col" className={thClass}>
                <span className="sr-only">Meaning</span>
              </th>
              <th scope="col" className={thClass}>
                From
              </th>
              <th scope="col" className={thClass}>
                To
              </th>
              <th scope="col" className={clsx(thClass, 'pr-0! text-right')}>
                Trading days
              </th>
            </tr>
          </thead>
          <tbody>
            {rows
              .filter(([, , from]) => from)
              .map(([name, meaning, from, to, days]) => (
                <tr key={name} className={rowClass}>
                  <th scope="row" className={clsx(tdClass, 'font-semibold')}>
                    {name}
                  </th>
                  <td className={clsx(tdClass, 'text-muted')}>{meaning}</td>
                  <td className={clsx(tdClass, 'whitespace-nowrap')}>{shortDay(from)}</td>
                  <td className={clsx(tdClass, 'whitespace-nowrap')}>{shortDay(to)}</td>
                  <td className={clsx(tdClass, 'pr-0! text-right')}>{int(days)}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}
