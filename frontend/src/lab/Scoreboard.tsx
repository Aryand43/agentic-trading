import NumberFlow from '@number-flow/react'
import clsx from 'clsx'
import { LockKeyhole } from 'lucide-react'
import { motion } from 'motion/react'
import { idleNote, tally, verdict } from './contest'
import { monthName, monthYear, signedPct } from './format'
import { Button, useSize } from './ui'
import type { Contest } from './useContest'

export function useTally({ index, state }: Contest) {
  const opened = index.periods.filter((p) => state.opened.includes(p.end))
  return { opened, all: opened.length === index.periods.length, score: tally(opened, state.fee) }
}

/** The 12 periods as small tiles: AI against random, averaged over five runs. */
export function Scoreboard({ contest }: { contest: Contest }) {
  const { index, state, dispatch, revealAll, revealing } = contest
  const { opened, all, score } = useTally(contest)
  const top = 0.13
  const mid = 21
  return (
    <section aria-label="All 12 periods" className="border-t border-line bg-side px-6 pt-3 pb-3.5">
      <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-2">
        <h2 className="text-lg font-bold tracking-tight">
          {all ? `Across 12 periods, ${verdict(score)}` : 'Is it luck? Check all 12 periods'}
        </h2>
        <p className="mr-auto text-[15px] text-muted">
          {opened.length
            ? `AI ahead in ${score.ai}, random ahead in ${score.random}, tied in ${score.tied}.`
            : 'One good result can be luck.'}
        </p>
        <Button tone="line" className="h-10" disabled={revealing} onClick={() => (all ? dispatch({ type: 'reseal' }) : revealAll())}>
          {all ? 'Seal them again' : 'Open all 12'}
        </Button>
      </div>
      <div className="grid grid-cols-6 gap-2 lg:grid-cols-12">
        {index.periods.map((p) => {
          const isOpen = state.opened.includes(p.end)
          const { llm, random_search } = p.avg[state.fee]
          const bar = (v: number, x: number, color: string) => {
            const size = Math.max((Math.abs(v) / top) * 19, 1.5)
            return (
              <motion.rect
                initial={{ height: 0, y: mid }}
                animate={{ height: size, y: v >= 0 ? mid - size : mid }}
                x={x}
                width="15"
                rx="1.5"
                fill={color}
              />
            )
          }
          return (
            <button
              key={p.end}
              type="button"
              aria-pressed={p.end === state.period}
              aria-label={`${monthYear(p.end)}: ${isOpen ? `AI ${signedPct(llm)}, random ${signedPct(random_search)}` : 'sealed'}`}
              onClick={() => dispatch({ type: 'set', field: 'period', value: p.end })}
              className={clsx(
                'flex h-[74px] cursor-pointer flex-col items-center justify-between rounded-lg border bg-white pt-1.5 pb-1 text-sm outline-none hover:border-muted focus-visible:ring-3 focus-visible:ring-ai/40',
                p.end === state.period ? 'border-ink ring-1 ring-ink' : 'border-line',
              )}
            >
              {isOpen ? (
                <svg viewBox="0 0 60 42" className="h-[42px]" aria-hidden>
                  <line x1="6" x2="54" y1={mid} y2={mid} stroke="var(--color-muted)" />
                  {bar(llm, 13, 'var(--color-ai)')}
                  {bar(random_search, 32, 'var(--color-random)')}
                </svg>
              ) : (
                <span className="grid h-[42px] place-items-center">
                  <LockKeyhole className="size-[18px] text-muted" aria-hidden />
                </span>
              )}
              <span>
                <b className="font-semibold">{monthName(p.end)}</b> <span className="text-muted">{p.end.slice(0, 4)}</span>
              </span>
            </button>
          )
        })}
      </div>
      <p className="mt-2 text-sm text-muted">
        Average of five runs each. Saved backtests on 15 large US stocks, not live trading. {idleNote(index)}
      </p>
    </section>
  )
}

/** Large version for the story: every period as a pair of dots. */
export function PeriodChart({ contest, onPick, className }: { contest: Contest; onPick: (period: string) => void; className?: string }) {
  const { index, state } = contest
  const [box, { w, h }] = useSize<HTMLDivElement>()
  const values = index.periods.flatMap((p) => [p.avg[state.fee].llm, p.avg[state.fee].random_search])
  const hi = Math.ceil((Math.max(...values, 0.02) + 0.01) * 20) / 20
  const lo = Math.floor((Math.min(...values, -0.02) - 0.01) * 20) / 20
  const pad = { l: 72, r: 8, t: 12, b: 62 }
  const col = (w - pad.l - pad.r) / index.periods.length
  const x = (i: number) => pad.l + col * (i + 0.5)
  const y = (v: number) => pad.t + ((h - pad.t - pad.b) * (hi - v)) / (hi - lo)
  const ticks: number[] = []
  for (let v = Math.round(lo * 20); v <= Math.round(hi * 20); v++) ticks.push(v / 20)
  return (
    <div ref={box} className={clsx('relative min-h-0', className)}>
      {w > 0 && h > 0 ? (
        <svg width={w} height={h} className="absolute inset-0 overflow-visible" role="group" aria-label="Average return in each test period">
          {ticks.map((v) => (
            <g key={v}>
              <line x1={pad.l} x2={w - pad.r} y1={y(v)} y2={y(v)} stroke={v === 0 ? 'var(--color-muted)' : 'var(--color-line)'} />
              <text x={pad.l - 12} y={y(v) + 6} textAnchor="end" fontSize="17" fill="var(--color-muted)">
                {signedPct(v, 0)}
              </text>
            </g>
          ))}
          {index.periods.map((p, i) => {
            const { llm, random_search: rnd } = p.avg[state.fee]
            const isOpen = state.opened.includes(p.end)
            const near = Math.abs(y(llm) - y(rnd)) < 18 ? 9 : 0
            const newYear = i === 0 || index.periods[i - 1].end.slice(0, 4) !== p.end.slice(0, 4)
            return (
              <g key={p.end}>
                {p.end === state.period ? <rect x={x(i) - col / 2 + 3} y={pad.t} width={col - 6} height={h - pad.t - 2} rx="10" fill="var(--color-soft)" /> : null}
                {isOpen ? (
                  <>
                    <line x1={x(i)} x2={x(i)} y1={y(llm)} y2={y(rnd)} stroke="var(--color-hatch)" strokeWidth="5" />
                    {(
                      [
                        [rnd, near, 'var(--color-random)'],
                        [llm, -near, 'var(--color-ai)'],
                      ] as const
                    ).map(([v, dx, color]) => (
                      <motion.circle key={color} initial={{ r: 0 }} animate={{ r: 10 }} transition={{ type: 'spring', stiffness: 380, damping: 20 }} cx={x(i) + dx} cy={y(v)} fill={color} stroke="#fff" strokeWidth="2.5" />
                    ))}
                  </>
                ) : (
                  <g transform={`translate(${x(i) - 11} ${y(0) - 12})`} fill="none" stroke="var(--color-muted)" strokeWidth="2" strokeLinecap="round">
                    <rect x="1" y="10" width="20" height="14" rx="3" fill="var(--color-side)" />
                    <path d="M5 10V6.5a6 6 0 0 1 12 0V10" />
                  </g>
                )}
                <text x={x(i)} y={h - 32} textAnchor="middle" fontSize="17" fill="var(--color-muted)">
                  {monthName(p.end)}
                </text>
                {newYear ? (
                  <text x={x(i)} y={h - 9} textAnchor="middle" fontSize="17" fontWeight="700" fill="var(--color-ink)">
                    {p.end.slice(0, 4)}
                  </text>
                ) : null}
                <rect
                  x={x(i) - col / 2}
                  y={pad.t}
                  width={col}
                  height={h - pad.t}
                  fill="transparent"
                  className="period-hit cursor-pointer outline-none"
                  role="button"
                  tabIndex={0}
                  aria-label={`See ${monthYear(p.end)}`}
                  onClick={() => onPick(p.end)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') onPick(p.end)
                  }}
                />
              </g>
            )
          })}
        </svg>
      ) : null}
    </div>
  )
}

export function BigTally({ contest }: { contest: Contest }) {
  const { score } = useTally(contest)
  return (
    <dl className="grid grid-cols-[auto_1fr] items-baseline gap-x-5">
      {(
        [
          [score.ai, 'AI ahead', 'text-ai'],
          [score.random, 'Random ahead', 'text-random'],
          [score.tied, 'Tied', 'text-muted'],
        ] as const
      ).map(([n, label, color]) => (
        <div key={label} className="contents">
          <dt className={clsx('min-w-[1.2ch] text-[clamp(52px,4.6vw,76px)] leading-[1.12] font-extrabold tracking-tight', color)}>
            <NumberFlow value={n} />
          </dt>
          <dd className="text-[clamp(19px,1.5vw,24px)] font-semibold">{label}</dd>
        </div>
      ))}
    </dl>
  )
}
