import clsx from 'clsx'
import { LockKeyhole } from 'lucide-react'
import { animate } from 'motion'
import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import { accountValues } from './contest'
import { dayMonth, monthName, usd } from './format'
import { reduceMotion } from './motion'
import { SERIES } from './strategies'
import type { SeriesId } from './types'
import { useSize } from './ui'
import type { Contest } from './useContest'

const DRAW_ORDER: SeriesId[] = ['market', 'rule_tweak', 'random_search', 'llm']
/** How long the seal takes to slide away. */
const REVEAL_SECONDS = 1.8
const STEPS = [50, 100, 200, 250, 500, 1000, 2000, 5000]

/** Value of $10,000. `test` shows only the test days; `full` also shows the days they chose on. */
export function PriceChart({
  contest,
  span = 'full',
  large = false,
  onOpenTest,
  className,
}: {
  contest: Contest
  span?: 'full' | 'test'
  large?: boolean
  onOpenTest?: () => void
  className?: string
}) {
  const { state, data, run } = contest
  const [box, { w, h }] = useSize<HTMLDivElement>()
  const open = state.phase === 'open'
  const picked = open || state.phase === 'picked'
  // The test-only chart appears at the moment of opening, so it always plays the reveal.
  const progress = useReveal(open ? 'open' : picked ? 'picked' : 'idle', open ? REVEAL_SECONDS : 0.7, span === 'test')
  const [hover, setHover] = useState<number | null>(null)

  const seal = span === 'full' ? data.val.length : 0
  const days = useMemo(() => (span === 'full' ? [...data.val, ...data.test] : data.test), [data, span])

  const lines = useMemo(() => {
    const out: Partial<Record<SeriesId, number[]>> = {}
    for (const id of DRAW_ORDER) {
      if (id !== 'market' && !picked) continue
      const { chosen, test } = accountValues(data, run, id)
      out[id] = [...(span === 'full' ? chosen : []), ...(open ? test : [])]
    }
    return out
  }, [data, run, open, picked, span])

  const shown = DRAW_ORDER.filter((id) => state.visible[id] && lines[id]?.length)
  const fs = large ? 17 : 14
  const pad = { l: large ? 74 : 62, r: large ? 150 : 14, t: span === 'full' ? 30 : 10, b: fs + 16 }
  let lo = 9_850
  let hi = 10_150
  for (const id of shown) for (const v of lines[id]!) [lo, hi] = [Math.min(lo, v), Math.max(hi, v)]
  const room = (hi - lo) * 0.06
  lo -= room
  hi += room
  const x = (i: number) => pad.l + ((w - pad.l - pad.r) * i) / (days.length - 1)
  const y = (v: number) => pad.t + ((h - pad.t - pad.b) * (hi - v)) / (hi - lo)
  const right = w - pad.r
  const bottom = h - pad.b
  const sealX = x(seal)

  const step = STEPS.find((s) => (hi - lo) / s <= Math.max(3, h / 52)) ?? 10_000
  const ticks: number[] = []
  for (let v = Math.ceil(lo / step) * step; v < hi; v += step) ticks.push(v)

  const months: { i: number; name: string }[] = []
  days.forEach((d, i) => {
    if (i && d.slice(5, 7) !== days[i - 1].slice(5, 7) && x(i) < right - 20) months.push({ i, name: monthName(d) })
  })

  const trade = open && state.trade != null ? data.curves[run[state.player].c].tr[state.trade] : null
  const revealFrom = open ? sealX : pad.l
  const revealTo = open ? right : sealX
  const wipe = revealFrom + (revealTo - revealFrom) * progress

  const labels = large && open ? spread(shown.map((id) => ({ id, y: y(lines[id]!.at(-1)!) })), fs * 1.55) : []

  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const i = Math.round(((e.clientX - e.currentTarget.getBoundingClientRect().left - pad.l) / (right - pad.l)) * (days.length - 1))
    setHover(i >= 0 && i < (open ? days.length : seal) && shown.length ? i : null)
  }

  return (
    <div ref={box} className={clsx('relative min-h-0', className)} onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
      {w > 0 && h > 0 ? (
        <svg width={w} height={h} className="absolute inset-0 overflow-visible" role="img" aria-label="Value of $10,000 over time">
          <defs>
            <pattern id="seal" width="11" height="11" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width="11" height="11" fill="var(--color-side)" />
              <rect width="4.5" height="11" fill="var(--color-hatch)" />
            </pattern>
            <clipPath id={`wipe-${span}`}>
              <rect x="0" y="0" width={picked ? wipe + (progress === 1 ? 12 : 0) : right + 12} height={h} />
            </clipPath>
          </defs>
          {span === 'full' ? <rect x={sealX} y={pad.t} width={right - sealX} height={bottom - pad.t} fill="var(--color-side)" /> : null}
          {ticks.map((v) => (
            <g key={v}>
              <line x1={pad.l} x2={right} y1={y(v)} y2={y(v)} stroke={v === 10_000 ? 'var(--color-muted)' : 'var(--color-line)'} />
              <text x={pad.l - 9} y={y(v) + fs * 0.35} textAnchor="end" fontSize={fs} fill="var(--color-muted)">
                {usd(v)}
              </text>
            </g>
          ))}
          {months.map((m) => (
            <text key={m.i} x={x(m.i)} y={h - 5} textAnchor="middle" fontSize={fs} fill="var(--color-muted)">
              {m.name}
            </text>
          ))}
          {trade ? (
            <rect
              x={x(seal + data.test.indexOf(trade[4]))}
              y={pad.t}
              width={Math.max(x(data.test.indexOf(trade[6])) - x(data.test.indexOf(trade[4])), 4)}
              height={bottom - pad.t}
              fill={SERIES[state.player].color}
              opacity=".18"
            />
          ) : null}
          <g clipPath={`url(#wipe-${span})`}>
            {shown.map((id) => (
              <path
                key={id}
                // The line breaks at the test, because that is a new account.
                d={lines[id]!.map((v, i) => `${i === 0 || i === seal ? 'M' : 'L'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join('')}
                fill="none"
                stroke={SERIES[id].color}
                strokeWidth={(id === 'llm' ? 3.4 : id === 'market' ? 1.8 : 2.6) * (large ? 1.3 : 1)}
                strokeLinejoin="round"
              />
            ))}
          </g>
          {!open ? <rect x={sealX} y={pad.t} width={right - sealX} height={bottom - pad.t} fill="url(#seal)" /> : null}
          {open && progress < 1 ? <rect x={wipe} y={pad.t} width={Math.max(right - wipe, 0)} height={bottom - pad.t} fill="url(#seal)" /> : null}
          {span === 'full' ? (
            <>
              <line x1={sealX} x2={sealX} y1={pad.t} y2={bottom} stroke="var(--color-ink)" strokeWidth="1.5" />
              <text x={sealX - 9} y={pad.t - 11} textAnchor="end" fontSize="14" fontWeight="600" fill="var(--color-muted)" className="chart-halo">
                Days they chose on
              </text>
              {open ? (
                <text x={sealX + 9} y={pad.t - 11} fontSize="14" fontWeight="600" fill="var(--color-muted)" className="chart-halo">
                  Test, from $10,000 again
                </text>
              ) : null}
            </>
          ) : null}
          {progress === 1
            ? labels.map(({ id, y: ly }) => (
                <g key={id}>
                  <circle cx={right} cy={y(lines[id]!.at(-1)!)} r="6" fill={SERIES[id].color} stroke="#fff" strokeWidth="2" />
                  <text x={right + 14} y={ly + 6} fontSize="18" fontWeight="700" fill={SERIES[id].color}>
                    {SERIES[id].name}
                  </text>
                </g>
              ))
            : null}
          {hover != null ? <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={bottom} stroke="var(--color-muted)" strokeDasharray="3 3" /> : null}
        </svg>
      ) : null}
      {!open && onOpenTest && w > 0 ? (
        <SealButton
          ready={state.phase === 'picked'}
          onClick={onOpenTest}
          style={{ left: (sealX + right) / 2, top: (pad.t + bottom) / 2, maxWidth: right - sealX - 16 }}
        />
      ) : null}
      {hover != null ? (
        <div
          className="pointer-events-none absolute top-5 z-10 rounded-lg bg-ink px-3 py-2 text-sm leading-relaxed whitespace-nowrap text-white"
          style={x(hover) > w / 2 ? { right: w - x(hover) + 14 } : { left: x(hover) + 14 }}
        >
          <b>{dayMonth(days[hover])} {days[hover].slice(0, 4)}</b>
          {[...shown].reverse().map((id) =>
            lines[id]![hover] != null ? (
              <div key={id} className="flex justify-between gap-5">
                <span>{SERIES[id].name}</span>
                <span>{usd(lines[id]![hover])}</span>
              </div>
            ) : null,
          )}
        </div>
      ) : null}
    </div>
  )
}

function SealButton({ ready, onClick, style }: { ready: boolean; onClick: () => void; style: object }) {
  return (
    <button
      type="button"
      disabled={!ready}
      onClick={onClick}
      style={style}
      className={clsx(
        'absolute inline-flex min-h-12 w-max -translate-x-1/2 -translate-y-1/2 items-center gap-2 rounded-xl px-4 py-2 text-left leading-tight outline-none focus-visible:ring-3 focus-visible:ring-ai/50',
        ready
          ? 'seal-ready cursor-pointer bg-ink text-base font-bold text-white hover:bg-[#26324d]'
          : 'border border-line bg-white text-sm font-medium text-muted',
      )}
    >
      <LockKeyhole className="size-4 shrink-0" aria-hidden />
      {ready ? 'Open the test' : 'Sealed until both have picked'}
    </button>
  )
}

/** Runs 0 → 1 whenever `stage` moves forward; jumps to 1 when motion is reduced. */
function useReveal(stage: 'idle' | 'picked' | 'open', seconds: number, onMount: boolean): number {
  const [value, setValue] = useState(onMount && !reduceMotion() ? 0 : 1)
  const last = useRef(onMount ? null : stage)
  useEffect(() => {
    if (last.current === stage) return
    last.current = stage
    if (stage === 'idle' || reduceMotion()) {
      setValue(1)
      return
    }
    const controls = animate(0, 1, { duration: seconds, ease: 'easeInOut', onUpdate: setValue })
    return () => {
      controls.stop()
      last.current = null
    }
  }, [stage, seconds])
  return value
}

/** Nudges end labels apart so they never overlap. */
function spread<T extends { y: number }>(items: T[], gap: number): T[] {
  const sorted = [...items].sort((a, b) => a.y - b.y).map((i) => ({ ...i }))
  for (let i = 1; i < sorted.length; i++) sorted[i].y = Math.max(sorted[i].y, sorted[i - 1].y + gap)
  return sorted
}
