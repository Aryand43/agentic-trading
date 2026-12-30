import { Fragment, useMemo, useState } from 'react'
import { formatDiagnostics, isSuppressed, signalStatusInfo, strategyLabel } from '../lib/audit'
import { downloadCsv, horizonName, humanize, pct, shortDay, signedNum } from '../lib/format'
import type { DeskMeta, SignalEventRow } from '../types/pipeline'
import { ComponentsTable, DetailList } from './AuditDetail'
import { GhostButton, filterClass } from './ui'

const PAGE_SIZE = 20

const STATUS_CLASS: Record<string, string> = {
  traded: 'text-ai',
  held: 'text-ink',
  neutral: 'text-muted',
  filtered: 'text-[#8a5a00]',
  entry_rejected: 'text-down',
}

function eventKey(e: SignalEventRow): string {
  return `${e.date}|${e.ticker}|${e.horizon}`
}

/** Every signal the engine emitted, including the ones that never became a
 *  trade — and why: neutral, filtered by sizing, or suppressed for warm-up,
 *  missing history or missing prices. */
export function SignalEventsTable({
  events,
  truncated,
  runId,
  meta,
}: {
  events: SignalEventRow[]
  truncated?: boolean
  runId?: string | null
  meta?: DeskMeta | null
}) {
  const [ticker, setTicker] = useState('')
  const [horizon, setHorizon] = useState('')
  const [status, setStatus] = useState('')
  const [page, setPage] = useState(0)
  const [expanded, setExpanded] = useState<string | null>(null)

  const tickers = useMemo(
    () => Array.from(new Set(events.map((e) => e.ticker))).sort(),
    [events],
  )
  const horizons = useMemo(
    () => Array.from(new Set(events.map((e) => e.horizon))).sort(),
    [events],
  )

  const beforeStatus = useMemo(
    () => events.filter((e) => (!ticker || e.ticker === ticker) && (!horizon || e.horizon === horizon)),
    [events, ticker, horizon],
  )

  const statusCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const e of beforeStatus) {
      const key = e.status ?? 'unknown'
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1])
  }, [beforeStatus])

  const filtered = useMemo(
    () =>
      beforeStatus
        .filter((e) => !status || (e.status ?? 'unknown') === status)
        .sort((a, b) => b.date.localeCompare(a.date)),
    [beforeStatus, status],
  )

  if (!events.length) {
    return <p className="text-sm text-muted">No signal events recorded for this run.</p>
  }

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const safePage = Math.min(page, pageCount - 1)
  const visible = filtered.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE)
  const hasStatus = events.some((e) => e.status)

  const exportCsv = () =>
    downloadCsv(
      `${runId ?? 'signals'}-signals.csv`,
      filtered.map((e) => ({
        ...e,
        components: JSON.stringify(e.components ?? []),
        diagnostics: JSON.stringify(e.diagnostics ?? {}),
      })),
    )

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label="Filter signal ticker"
          className={filterClass}
          value={ticker}
          onChange={(e) => {
            setTicker(e.target.value)
            setPage(0)
          }}
        >
          <option value="">All stocks</option>
          {tickers.map((t) => (
            <option key={t} value={t}>{t}</option>
          ))}
        </select>
        <select
          aria-label="Filter signal horizon"
          className={filterClass}
          value={horizon}
          onChange={(e) => {
            setHorizon(e.target.value)
            setPage(0)
          }}
        >
          <option value="">All holding periods</option>
          {horizons.map((h) => (
            <option key={h} value={h}>{horizonName(h)}</option>
          ))}
        </select>
        {hasStatus ? (
          <select
            aria-label="Filter signal status"
            className={filterClass}
            value={status}
            onChange={(e) => {
              setStatus(e.target.value)
              setPage(0)
            }}
          >
            <option value="">All outcomes</option>
            {statusCounts.map(([s]) => (
              <option key={s} value={s}>{signalStatusInfo(s, meta).label}</option>
            ))}
          </select>
        ) : null}
        <span className="text-sm text-muted">{filtered.length} signals</span>
        <div className="ml-auto">
          <GhostButton onClick={exportCsv} disabled={!filtered.length}>
            Export CSV
          </GhostButton>
        </div>
      </div>

      {hasStatus ? (
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Signal outcomes">
          {statusCounts.map(([s, count]) => {
            const info = signalStatusInfo(s, meta)
            const on = status === s
            return (
              <button
                key={s}
                type="button"
                aria-pressed={on}
                title={info.description}
                onClick={() => {
                  setStatus(on ? '' : s)
                  setPage(0)
                }}
                className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-sm transition ${
                  on ? 'border-ai bg-soft' : 'border-line bg-white hover:border-muted/40'
                }`}
              >
                <span className={isSuppressed(s) ? 'text-muted' : STATUS_CLASS[s] ?? 'text-ink'}>
                  {info.label}
                </span>
                <span className="text-muted">{count}</span>
              </button>
            )
          })}
        </div>
      ) : null}

      <div className="overflow-x-auto">
        <table className="w-full min-w-[860px] text-left text-[15px]" data-testid="signal-events-table">
          <thead>
            <tr className="border-b border-line text-sm text-muted">
              <th scope="col" className="pb-2 pr-3 font-medium">Date</th>
              <th scope="col" className="pb-2 pr-3 font-medium">Stock</th>
              <th scope="col" className="pb-2 pr-3 font-medium">Held for</th>
              <th scope="col" className="pb-2 pr-3 font-medium">Strategy</th>
              <th scope="col" className="pb-2 pr-3 font-medium">Outcome</th>
              <th scope="col" className="pb-2 pr-3 font-medium">Side</th>
              <th scope="col" className="pb-2 pr-3 text-right font-medium">Score</th>
              <th scope="col" className="pb-2 pr-3 text-right font-medium">Conviction</th>
              <th scope="col" className="pb-2 text-right font-medium">Position</th>
            </tr>
          </thead>
          <tbody className="text-sm">
            {visible.map((e) => {
              const key = eventKey(e)
              const open = expanded === key
              const suppressed = isSuppressed(e.status)
              const info = e.status ? signalStatusInfo(e.status, meta) : null
              return (
                <Fragment key={key}>
                  <tr
                    tabIndex={0}
                    aria-expanded={open}
                    className={`cursor-pointer border-b border-line transition last:border-0 hover:bg-side focus:bg-side focus:outline-none ${
                      open ? 'bg-soft' : ''
                    } ${suppressed ? 'text-muted' : ''}`}
                    onClick={() => setExpanded(open ? null : key)}
                    onKeyDown={(ev) => {
                      if (ev.key === 'Enter' || ev.key === ' ') {
                        ev.preventDefault()
                        setExpanded(open ? null : key)
                      }
                    }}
                  >
                    <td className="py-2 pr-3 whitespace-nowrap">{shortDay(e.date)}</td>
                    <td className="py-2 pr-3 font-medium text-ink">{e.ticker}</td>
                    <td className="py-2 pr-3 whitespace-nowrap">{horizonName(e.horizon)}</td>
                    <td className="max-w-[12rem] truncate py-2 pr-3" title={e.strategy_version ?? undefined}>
                      {strategyLabel(e)}
                      {e.components?.length ? (
                        <span className="ml-1 text-sm text-muted">×{e.components.length}</span>
                      ) : null}
                    </td>
                    <td className="py-2 pr-3" title={e.detail ?? info?.description}>
                      <span className={suppressed ? 'text-muted' : STATUS_CLASS[e.status ?? ''] ?? 'text-ink'}>
                        {info?.label ?? '—'}
                      </span>
                    </td>
                    <td className="py-2 pr-3">{humanize(e.signal_side).toLowerCase()}</td>
                    <td
                      className={`py-2 pr-3 text-right ${
                        suppressed ? '' : e.signal_value >= 0 ? 'text-up' : 'text-down'
                      }`}
                    >
                      {suppressed ? '—' : signedNum(e.signal_value, 3)}
                    </td>
                    <td className="py-2 pr-3 text-right">{signedNum(e.conviction, 3)}</td>
                    <td className="py-2 text-right">{pct(e.weight, 2)}</td>
                  </tr>
                  {open ? (
                    <tr className="border-b border-line bg-side">
                      <td colSpan={9} className="px-3 py-3" data-testid="signal-detail">
                        <div className="space-y-3">
                          {info ? (
                            <p className="text-sm leading-relaxed text-muted">
                              <span className="text-ink">{info.label}:</span> {info.description}
                              {e.detail ? ` — ${e.detail}` : ''}
                            </p>
                          ) : null}
                          <DetailList
                            title="Signal provenance"
                            rows={[
                              ['Strategy', strategyLabel(e)],
                              ['Strategy ID', e.strategy_id ?? '—'],
                              ['Version', e.strategy_version ?? '—'],
                              [
                                'History',
                                e.bars_available != null
                                  ? `${e.bars_available} bars (strategy needs ${e.min_history ?? '—'})`
                                  : '—',
                              ],
                              ['Diagnostics', formatDiagnostics(e.diagnostics)],
                              ['Trade', e.trade_id ?? '—'],
                            ]}
                          />
                          {e.components?.length ? (
                            <ComponentsTable components={e.components} rule={e.aggregation_rule} />
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ) : null}
                </Fragment>
              )
            })}
          </tbody>
        </table>
      </div>

      {pageCount > 1 ? (
        <div className="flex items-center justify-between gap-3 text-sm text-muted">
          <span >
            {safePage * PAGE_SIZE + 1}–{Math.min(filtered.length, (safePage + 1) * PAGE_SIZE)} of{' '}
            {filtered.length}
          </span>
          <div className="flex items-center gap-2">
            <GhostButton onClick={() => setPage((p) => Math.max(0, p - 1))} disabled={safePage === 0}>
              Previous
            </GhostButton>
            <span >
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

      {truncated ? (
        <p className="text-sm text-muted">
          Response capped at {events.length} events — see signals.json in the run directory for
          the rest.
        </p>
      ) : null}
    </div>
  )
}
