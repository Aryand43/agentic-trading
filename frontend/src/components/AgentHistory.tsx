import { useState } from 'react'
import { humanize, num, pct, signedPct } from '../lib/format'
import { TONE } from '../lib/palette'
import type { AgentResult, LeaderboardRow, ResearchWindows } from '../types/pipeline'
import { Callout, SegmentedControl } from './ui'

type Split = 'train' | 'val' | 'test'

function WindowsStrip({ windows }: { windows?: ResearchWindows | null }) {
  if (!windows?.train) return null
  const cell = (label: string, w: { start?: string | null; end?: string | null; n_days?: number | null } | null | undefined) =>
    w?.start && w?.end ? (
      <span>
        <span className="text-muted">{label} </span>
        <span className="text-ink">
          {w.start}→{w.end}
        </span>
        {w.n_days ? <span className="text-muted"> ({w.n_days}d)</span> : null}
      </span>
    ) : null
  return (
    <p className="font-mono text-[11px] text-muted">
      {cell('Train', windows.train)}
      <span className="mx-1.5 text-line">·</span>
      {cell('Val', windows.val)}
      <span className="mx-1.5 text-line">·</span>
      {cell('Test', windows.test)}
    </p>
  )
}

/** Ranked hypotheses from one discovery run.
 *
 *  Each iteration carries train / val / test blocks per portfolio; only `test`
 *  was ever shown, which hid the overfitting the val split exists to expose.
 */
export function AgentHistory({ data }: { data: AgentResult }) {
  const [split, setSplit] = useState<Split>('test')

  const ranked: LeaderboardRow[] = data.leaderboard?.length
    ? data.leaderboard
    : [...data.iterations]
        .map((it) => ({
          iteration: it.iteration,
          name: it.name || `#${it.iteration}`,
          template: it.template,
          test_utility: it.utility ?? null,
          test_sharpe: it.test_sharpe,
          test_hit: it.test_summary?.signal_hit_rate ?? null,
          code_hash: it.code_hash,
        }))

  const curve = data.utility_curve ?? []
  const maxUtility = Math.max(0.001, ...curve.map((p) => p.utility ?? 0))
  const testDays = data.research_windows?.test?.n_days ?? null

  return (
    <div className="space-y-5">
      <div className="space-y-1.5">
        <p className="font-mono text-xs text-muted">
          <span className="text-ink">{data.horizon}</span>
          <span className="mx-2 text-line">·</span>
          {data.iterations.length} strategies
          {data.n_seeded ? ` (${data.n_seeded} seeded)` : ''}
          <span className="mx-2 text-line">·</span>
          best #{data.best_iteration}
          <span className="mx-2 text-line">·</span>
          test Sharpe <span className="text-ink">{num(data.best_test_sharpe, 3)}</span>
          <span className="mx-2 text-line">·</span>
          test utility <span className="text-ink">{num(data.best_test_utility, 3)}</span>
        </p>
        <WindowsStrip windows={data.research_windows} />
        {data.run_dir ? (
          <p className="truncate font-mono text-[11px] text-muted" title={data.run_dir}>
            <span className="text-muted">Artifacts </span>
            {data.run_dir}
          </p>
        ) : null}
      </div>

      {testDays != null && testDays < 60 ? (
        <Callout tone="warn" title={`Test scores cover only ${testDays} days`}>
          That is a short out-of-sample window — a Sharpe from it carries wide error bars. Treat the
          leaderboard as a shortlist, not a verdict.
        </Callout>
      ) : null}

      {ranked.length ? (
        <div>
          <h3 className="mb-2 text-[11px] font-medium uppercase tracking-wide text-muted">
            Leaderboard — ranked on validation, test shown for reference
          </h3>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] text-left text-sm">
              <thead>
                <tr className="border-b border-line text-[11px] uppercase tracking-wide text-muted">
                  <th scope="col" className="pb-2 pr-3 font-medium">#</th>
                  <th scope="col" className="pb-2 pr-3 font-medium">Strategy</th>
                  <th scope="col" className="pb-2 pr-3 font-medium">Template</th>
                  <th scope="col" className="pb-2 pr-3 text-right font-medium">Val utility</th>
                  <th scope="col" className="pb-2 pr-3 text-right font-medium">Test utility</th>
                  <th scope="col" className="pb-2 pr-3 text-right font-medium">Test Sharpe</th>
                  <th scope="col" className="pb-2 text-right font-medium">Test hit</th>
                </tr>
              </thead>
              <tbody className="font-mono text-[12px] tabular-nums">
                {ranked.map((r) => (
                  <tr
                    key={`${r.iteration}-${r.code_hash}`}
                    className={[
                      'border-b border-line/70 last:border-0',
                      r.iteration === data.best_iteration ? 'bg-teal-soft/20' : '',
                    ].join(' ')}
                  >
                    <td className="py-2 pr-3">{r.iteration}</td>
                    <td className="py-2 pr-3 font-sans text-ink">
                      {r.name || r.template}
                      {r.iteration === data.best_iteration ? (
                        <span className="ml-2 rounded bg-teal-soft/60 px-1 py-0.5 text-[10px] font-medium text-teal">
                          best
                        </span>
                      ) : null}
                    </td>
                    <td className="py-2 pr-3 text-muted">{humanize(r.template)}</td>
                    <td className="py-2 pr-3 text-right">{num(r.val_utility, 3)}</td>
                    <td className="py-2 pr-3 text-right">{num(r.test_utility, 3)}</td>
                    <td className="py-2 pr-3 text-right">{num(r.test_sharpe, 3)}</td>
                    <td className="py-2 text-right">{pct(r.test_hit)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {curve.length > 1 ? (
        <div>
          <h3 className="mb-2 text-[11px] font-medium uppercase tracking-wide text-muted">
            Utility by iteration
          </h3>
          <div className="flex h-20 items-end gap-1.5">
            {curve.map((p) => (
              <div key={p.iteration} className="flex flex-1 flex-col items-center gap-1">
                <div
                  title={`#${p.iteration} ${p.name ?? ''} — utility ${num(p.utility, 3)}`}
                  className="w-full rounded-t transition"
                  style={{
                    height: Math.max(4, ((p.utility ?? 0) / maxUtility) * 64),
                    background:
                      p.iteration === data.best_iteration ? TONE.up : 'rgba(15,118,110,0.35)',
                  }}
                />
                <span className="font-mono text-[9px] text-muted">{p.iteration}</span>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      <div>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-[11px] font-medium uppercase tracking-wide text-muted">
            Hypotheses
          </h3>
          <SegmentedControl
            size="sm"
            ariaLabel="Portfolio split"
            value={split}
            onChange={setSplit}
            options={[
              { id: 'train', label: 'Train', hint: 'In-sample fit — high numbers here mean little.' },
              { id: 'val', label: 'Val', hint: 'Selection window. Gaps against train show overfitting.' },
              { id: 'test', label: 'Test', hint: 'Held-out window the ranking is decided on.' },
            ]}
          />
        </div>

        <ol className="space-y-3">
          {data.iterations.map((it) => {
            const best = it.iteration === data.best_iteration
            const params = Object.entries(it.params ?? {})
            const books = Object.entries(it.portfolios ?? {})
            return (
              <li
                key={`${it.iteration}-${it.code_hash}`}
                className={[
                  'rounded-lg border px-4 py-3',
                  best ? 'border-teal/40 bg-teal-soft/10' : 'border-line bg-white/60',
                ].join(' ')}
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="text-sm font-semibold text-ink">
                    #{it.iteration}
                    {best ? <span className="ml-2 text-xs font-medium text-teal">best</span> : null}
                    <span className="ml-2 font-normal text-muted">{it.name || it.template}</span>
                    {it.source ? (
                      <span className="ml-2 rounded bg-mist px-1.5 py-0.5 font-mono text-[10px] font-normal text-muted">
                        {it.source}
                      </span>
                    ) : null}
                  </p>
                  <p className="font-mono text-[11px] tabular-nums text-muted">
                    train {num(it.train_sharpe, 2)}
                    {it.val_sharpe != null ? ` · val ${num(it.val_sharpe, 2)}` : ''}
                    {` · test ${num(it.test_sharpe, 2)}`}
                    {it.utility != null ? ` · util ${num(it.utility, 3)}` : ''}
                  </p>
                </div>

                <p className="mt-2 text-sm leading-snug text-ink/85">{it.hypothesis}</p>

                {params.length ? (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {params.map(([key, value]) => (
                      <span
                        key={key}
                        className="rounded bg-mist px-1.5 py-0.5 font-mono text-[10px] text-muted"
                      >
                        {key}={num(value, 3)}
                      </span>
                    ))}
                  </div>
                ) : null}

                {it.insights ? (
                  <p className="mt-2 text-xs leading-relaxed text-muted">{it.insights}</p>
                ) : null}

                {books.length ? (
                  <details className="mt-3">
                    <summary className="cursor-pointer text-[11px] font-medium text-muted hover:text-ink">
                      {books.length} portfolio {books.length === 1 ? 'variant' : 'variants'} ·{' '}
                      {split} split
                    </summary>
                    <div className="mt-2 overflow-x-auto">
                      <table className="w-full min-w-[380px] text-left font-mono text-[11px] tabular-nums">
                        <thead>
                          <tr className="text-muted">
                            <th scope="col" className="pb-1 pr-3 font-medium">Book</th>
                            <th scope="col" className="pb-1 pr-3 text-right font-medium">Hit</th>
                            <th scope="col" className="pb-1 pr-3 text-right font-medium">ARR</th>
                            <th scope="col" className="pb-1 pr-3 text-right font-medium">Sharpe</th>
                            <th scope="col" className="pb-1 text-right font-medium">Util</th>
                          </tr>
                        </thead>
                        <tbody>
                          {books.map(([bookName, block]) => {
                            const b = block as Record<string, unknown>
                            const stats = (b[split] ?? {}) as Record<string, number>
                            const nStocks = b.n_stocks as number | undefined
                            return (
                              <tr key={bookName} className="border-t border-line/50">
                                <td className="py-1 pr-3 font-sans text-ink">
                                  {bookName}
                                  {nStocks != null ? (
                                    <span className="text-muted"> ({nStocks})</span>
                                  ) : null}
                                </td>
                                <td className="py-1 pr-3 text-right">
                                  {pct(stats.signal_hit_rate)}
                                </td>
                                <td className="py-1 pr-3 text-right">
                                  {signedPct(stats.annualized_return)}
                                </td>
                                <td className="py-1 pr-3 text-right">{num(stats.sharpe)}</td>
                                <td className="py-1 text-right">{num(stats.utility, 3)}</td>
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                    </div>
                  </details>
                ) : null}
              </li>
            )
          })}
        </ol>
      </div>

      {data.catalog_path ? (
        <p className="truncate font-mono text-[11px] text-muted" title={data.catalog_path}>
          <span className="text-muted">Catalog </span>
          {data.catalog_path}
        </p>
      ) : null}
    </div>
  )
}
