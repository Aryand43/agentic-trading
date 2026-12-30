import clsx from 'clsx'
import { useState } from 'react'
import { HINTS } from '../content/hints'
import { describeStrategy } from '../lab/strategies'
import { humanize, int, num, pct, shortDay, signedPct } from '../lib/format'
import type { AgentIteration, AgentResult } from '../types/pipeline'
import { HelpIcon } from './Hint'
import { Callout, Heading, SegmentedControl, gain, rowClass, tableClass, tdClass, thClass } from './ui'

type Split = 'train' | 'val' | 'test'
type Stats = Partial<
  Record<
    | 'utility'
    | 'sharpe'
    | 'total_return'
    | 'annualized_return'
    | 'max_drawdown'
    | 'signal_hit_rate'
    | 'n_stocks_traded',
    number
  >
>
type Portfolio = Partial<Record<Split, Stats>> & { n_stocks?: number; tickers?: string[] }

const SPLITS: { id: Split; label: string }[] = [
  { id: 'train', label: 'Training' },
  { id: 'val', label: 'Validation' },
  { id: 'test', label: 'Test' },
]

const SETS: Record<string, string> = {
  P1: 'Every stock',
  P2: 'Top half',
  P3: 'Top 30%',
  P4: 'Top 10%',
}

/** P1 holds every stock, which is the portfolio the ranking uses. */
const statsOf = (it: AgentIteration, split: Split): Stats =>
  (it.portfolios?.P1 as Portfolio | undefined)?.[split] ?? {}
const idle = (s: Stats) => s.n_stocks_traded === 0
const isStarter = (it: AgentIteration) => it.source === 'baseline' || it.name?.startsWith('baseline_')

/** Every strategy the agent tried, ranked on validation. */
export function AgentHistory({ data }: { data: AgentResult }) {
  const [picked, setPicked] = useState<number | null>(null)
  const [split, setSplit] = useState<Split>('val')

  const byId = new Map(data.iterations.map((it) => [it.iteration, it]))
  const order = data.leaderboard?.map((r) => r.iteration) ?? data.iterations.map((it) => it.iteration)
  const ranked = order.map((id) => byId.get(id)).filter((it): it is AgentIteration => Boolean(it))
  const best = byId.get(data.best_iteration) ?? ranked[0]
  const shown = byId.get(picked ?? data.best_iteration) ?? best
  if (!best || !shown) return <p className="text-[15px] text-muted">The agent returned no strategies.</p>

  const plain = (it: AgentIteration) => describeStrategy(it.template, it.params ?? {}).name
  // Two ideas can round to the same settings, so say which attempt it was.
  const nameOf = (it: AgentIteration) =>
    data.iterations.filter((other) => plain(other) === plain(it)).length > 1
      ? `${plain(it)} (attempt ${data.iterations.indexOf(it) + 1})`
      : plain(it)
  const top = Math.max(...ranked.map((it) => statsOf(it, 'val').utility ?? 0), 0.001)
  const ideas = data.iterations.filter((it) => !isStarter(it))
  const testDays = data.research_windows?.test?.n_days
  const windows = SPLITS.map((s) => ({
    ...s,
    days: data.research_windows?.[s.id]?.n_days ?? 0,
    dates: data.research_windows?.[s.id],
  }))
  const detail = describeStrategy(shown.template, shown.params ?? {}).detail
  const settings = Object.entries(shown.params ?? {})
  const sets = Object.entries(shown.portfolios ?? {}) as [string, Portfolio][]

  let sub = `The agent tried ${ideas.length} new ${ideas.length === 1 ? 'idea' : 'ideas'}.`
  if (ideas.length && isStarter(best))
    sub +=
      ideas.length === 1
        ? ' It didn’t beat the starter strategies.'
        : ' None of them beat the best starter strategy.'
  else if (ideas.length && data.n_seeded) sub += ' One of them beat every starter strategy.'

  return (
    <>
      <h1 className="text-[32px] leading-tight font-extrabold tracking-tight text-balance">
        {nameOf(best)} wins on validation
      </h1>
      <p className="mt-1.5 text-lg text-muted">{sub}</p>

      <div className="mt-6 grid gap-x-10 gap-y-8 min-[1400px]:grid-cols-[minmax(0,1fr)_21rem]">
        <div className="min-w-0 space-y-9">
          <section>
            <Heading hint={HINTS.utility} aside="Ranked by validation score. Test is shown for reference.">
              Ranking
            </Heading>
            <table className={tableClass}>
              <thead>
                <tr className={rowClass}>
                  <th scope="col" className={clsx(thClass, 'w-10 pl-3')}>
                    <span className="sr-only">Rank</span>
                  </th>
                  <th scope="col" className={thClass}>
                    Strategy
                  </th>
                  <th scope="col" className={thClass}>
                    From
                  </th>
                  <th scope="col" className={thClass}>
                    Validation score
                  </th>
                  <th scope="col" className={clsx(thClass, 'text-right')}>
                    Training
                  </th>
                  <th scope="col" className={clsx(thClass, 'pr-3! text-right')}>
                    Test
                  </th>
                </tr>
              </thead>
              <tbody>
                {ranked.map((it, i) => {
                  const val = statsOf(it, 'val')
                  const test = statsOf(it, 'test')
                  const on = it === shown
                  return (
                    <tr
                      key={it.iteration}
                      onClick={() => setPicked(it.iteration)}
                      className={clsx(rowClass, 'cursor-pointer', on ? 'bg-soft' : 'hover:bg-side')}
                    >
                      <td className="py-3 pl-3 font-bold">{i + 1}</td>
                      <td className="py-3 pr-4">
                        <button
                          type="button"
                          aria-pressed={on}
                          className="cursor-pointer rounded text-left font-semibold outline-none focus-visible:ring-3 focus-visible:ring-ai/40"
                        >
                          {nameOf(it)}
                        </button>
                      </td>
                      <td className="py-3 pr-4 whitespace-nowrap text-muted">
                        {isStarter(it) ? 'Starter' : 'Agent idea'}
                      </td>
                      <td className="py-3 pr-4">
                        <span className="flex items-center gap-3">
                          <span
                            aria-hidden
                            className="h-2 w-20 2xl:w-32 overflow-hidden rounded-full bg-mist"
                          >
                            <span
                              className={clsx('block h-full rounded-full', idle(val) ? 'bg-hatch' : 'bg-ai')}
                              style={{ width: `${((val.utility ?? 0) / top) * 100}%` }}
                            />
                          </span>
                          <span className="font-bold">{num(val.utility, 3)}</span>
                        </span>
                        {idle(val) ? <span className="text-sm text-muted">No trades</span> : null}
                      </td>
                      <td className="py-3 pr-4 text-right text-muted">
                        {num(statsOf(it, 'train').utility, 3)}
                      </td>
                      <td className="py-3 pr-3 text-right whitespace-nowrap text-muted">
                        {idle(test) ? 'No trades' : num(test.utility, 3)}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </section>

          {sets.length ? (
            <section>
              <Heading
                hint={HINTS.sets}
                aside={
                  <SegmentedControl
                    ariaLabel="Days to show"
                    value={split}
                    onChange={setSplit}
                    options={SPLITS}
                  />
                }
              >
                {`${nameOf(shown)}, on fewer stocks`}
              </Heading>
              <div className="overflow-x-auto">
                <table className={tableClass}>
                  <thead>
                    <tr className={rowClass}>
                      {['Set', 'Stocks'].map((h) => (
                        <th key={h} scope="col" className={thClass}>
                          {h}
                        </th>
                      ))}
                      {['Score', 'Sharpe', 'Yearly return', 'Hit rate'].map((h) => (
                        <th key={h} scope="col" className={clsx(thClass, 'text-right last:pr-0!')}>
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {sets.map(([id, set]) => {
                      const stats = set[split] ?? {}
                      const none = idle(stats)
                      const held = set.tickers ?? []
                      return (
                        <tr key={id} className={rowClass}>
                          <th scope="row" className={clsx(tdClass, 'font-semibold whitespace-nowrap')}>
                            {SETS[id] ?? id} <span className="font-normal text-muted">{id}</span>
                          </th>
                          <td className={clsx(tdClass, 'text-muted')} title={held.join(', ')}>
                            {held.length && held.length <= 4
                              ? held.join(', ')
                              : `${set.n_stocks ?? held.length} stocks`}
                          </td>
                          <td className={clsx(tdClass, 'text-right font-semibold')}>
                            {num(stats.utility, 3)}
                          </td>
                          <td className={clsx(tdClass, 'text-right')}>{none ? '—' : num(stats.sharpe)}</td>
                          <td className={clsx(tdClass, 'text-right', !none && gain(stats.annualized_return))}>
                            {none ? '—' : signedPct(stats.annualized_return)}
                          </td>
                          <td className="py-2.5 text-right">
                            {none ? 'No trades' : pct(stats.signal_hit_rate)}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          ) : null}

          {windows.every((w) => w.days > 0) ? (
            <section>
              <Heading>How the days were split</Heading>
              <div className="flex gap-1">
                {windows.map((w) => (
                  <div
                    key={w.id}
                    className={clsx(
                      'h-8 min-w-1.5 rounded-sm',
                      w.id === 'train' ? 'bg-hatch' : w.id === 'val' ? 'bg-ai' : 'bg-random',
                    )}
                    style={{ flexGrow: w.days, flexBasis: 0 }}
                  />
                ))}
              </div>
              <ul className="mt-2.5 flex flex-wrap gap-x-6 gap-y-1 text-[15px]">
                {windows.map((w) => (
                  <li key={w.id} className="flex items-center gap-2">
                    <span
                      aria-hidden
                      className={clsx(
                        'size-3 rounded-sm',
                        w.id === 'train' ? 'bg-hatch' : w.id === 'val' ? 'bg-ai' : 'bg-random',
                      )}
                    />
                    <span className="font-bold">{w.label}</span>
                    <span className="text-muted">
                      {int(w.days)} days, {shortDay(w.dates?.start)} to {shortDay(w.dates?.end)}
                    </span>
                  </li>
                ))}
              </ul>
              {testDays != null && testDays < 60 ? (
                <div className="mt-5">
                  <Callout tone="warn" title={`The test covers only ${testDays} days`}>
                    That is too short to trust the test scores here.
                  </Callout>
                </div>
              ) : null}
            </section>
          ) : null}
        </div>

        <aside className="h-fit max-w-xl border-line min-[1400px]:border-l min-[1400px]:pl-9">
          <p className="text-[15px] text-muted">Attempt {data.iterations.indexOf(shown) + 1}</p>
          <h2 className="text-2xl leading-tight font-extrabold tracking-tight text-balance">
            {nameOf(shown)}
          </h2>
          <p className="mt-2 text-[15px] leading-relaxed text-muted">{detail}</p>

          <table className={clsx(tableClass, 'mt-5')}>
            <thead>
              <tr className={rowClass}>
                <th />
                {SPLITS.map((s) => (
                  <th key={s.id} scope="col" className={clsx(thClass, 'pr-0! pl-3 text-right')}>
                    {s.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(
                [
                  ['Score', (s) => num(s.utility, 3)],
                  ['Sharpe', (s) => num(s.sharpe)],
                  ['Return', (s) => signedPct(s.total_return)],
                  ['Worst drop', (s) => pct(s.max_drawdown)],
                  ['Hit rate', (s) => pct(s.signal_hit_rate)],
                ] as [string, (s: Stats) => string][]
              ).map(([label, show]) => (
                <tr key={label} className={rowClass}>
                  <th scope="row" className={clsx(tdClass, 'pr-0! font-normal whitespace-nowrap')}>
                    {label}
                  </th>
                  {SPLITS.map((s) => {
                    const stats = statsOf(shown, s.id)
                    return (
                      <td
                        key={s.id}
                        className={clsx(
                          'py-2.5 pl-3 text-right',
                          s.id === 'val' ? 'font-bold' : 'text-muted',
                        )}
                      >
                        {idle(stats) ? '—' : show(stats)}
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          {SPLITS.some((s) => idle(statsOf(shown, s.id))) ? (
            <p className="mt-2 text-sm text-muted">A dash means it made no trades then.</p>
          ) : null}

          <h3 className="mt-6 mb-1.5 text-base font-bold">Notes from the agent</h3>
          <div className="space-y-2 border-l-2 border-hatch pl-3 text-[15px] leading-relaxed wrap-anywhere">
            <p>{shown.hypothesis}</p>
            {shown.insights ? <p className="text-muted">{shown.insights}</p> : null}
          </div>

          {settings.length ? (
            <>
              <h3 className="mt-6 mb-1 text-base font-bold">Exact settings</h3>
              <dl className="text-[15px]">
                {settings.map(([key, value]) => (
                  <div key={key} className="flex justify-between border-b border-line py-1.5">
                    <dt className="text-muted">{humanize(key)}</dt>
                    <dd>{num(value, 3)}</dd>
                  </div>
                ))}
              </dl>
            </>
          ) : null}
          {data.run_dir ? (
            <p className="mt-6 flex items-center gap-1.5 text-sm text-muted">
              Saved on this computer <HelpIcon label="Saved files" text={data.run_dir} />
            </p>
          ) : null}
        </aside>
      </div>
    </>
  )
}
