import clsx from 'clsx'
import { motion } from 'motion/react'
import { useState } from 'react'
import { bestSoFar } from './contest'
import { describeIdea, PLAYERS, SERIES, STARTERS, TOTAL_IDEAS } from './strategies'
import type { PlayerId } from './types'
import { useSize } from './ui'
import type { Contest } from './useContest'

const LO = 0.21
const HI = 0.62

/** One dot per idea, with a line for the best score so far. */
export function IdeaChart({ contest, large = false, className }: { contest: Contest; large?: boolean; className?: string }) {
  const { state, run, dispatch } = contest
  const [box, { w, h }] = useSize<HTMLDivElement>()
  const [tip, setTip] = useState<{ player: PlayerId; i: number } | null>(null)
  const fs = large ? 17 : 14
  const pad = { l: large ? 52 : 62, r: 14, t: large ? 22 : 10, b: fs + 14 }
  const inset = large ? 20 : 14
  const x = (i: number) => pad.l + inset + ((w - pad.l - pad.r - inset * 2) * i) / (TOTAL_IDEAS - 1)
  const y = (v: number) => pad.t + ((h - pad.t - pad.b) * (HI - Math.min(HI, Math.max(LO, v)))) / (HI - LO)
  const players = [...PLAYERS].reverse().filter((p) => state.visible[p])
  const r = large ? 8 : 5.5
  const done = state.shown === TOTAL_IDEAS

  return (
    <div ref={box} className={clsx('relative min-h-0', className)} onPointerLeave={() => setTip(null)}>
      {w > 0 && h > 0 ? (
        <svg width={w} height={h} className="absolute inset-0 overflow-visible" role="group" aria-label="Score of each idea, in the order they were tried">
          {[0.3, 0.4, 0.5, 0.6].map((v) => (
            <g key={v}>
              <line x1={pad.l} x2={w - pad.r} y1={y(v)} y2={y(v)} stroke="var(--color-line)" />
              <text x={pad.l - 9} y={y(v) + fs * 0.35} textAnchor="end" fontSize={fs} fill="var(--color-muted)">
                {v.toFixed(1)}
              </text>
            </g>
          ))}
          {[0, 5, 11, 17, 23].map((i) => (
            <text key={i} x={x(i)} y={h - 4} textAnchor="middle" fontSize={fs} fill="var(--color-muted)">
              {i ? i + 1 : 'Idea 1'}
            </text>
          ))}
          {players.map((p) => {
            let best = -1
            const d = run[p].s
              .slice(0, state.shown)
              .map((idea, i) => {
                best = Math.max(best, idea[2])
                return i ? `H${x(i)}V${y(best)}` : `M${x(0)} ${y(best)}`
              })
              .join('')
            return d ? <path key={p} d={d} fill="none" stroke={SERIES[p].color} strokeWidth={large ? 4 : 2} opacity=".5" strokeLinejoin="round" /> : null
          })}
          {players.map((p, k) =>
            run[p].s.slice(0, state.shown).map((idea, i) => {
              // Starters are shared, so draw them once.
              if (i < STARTERS && k !== players.length - 1) return null
              const color = i < STARTERS ? 'var(--color-market)' : SERIES[p].color
              const idle = idea[7] === 0
              const leader = i === (done ? run[p].w : bestSoFar(run, p, state.shown)) && i >= STARTERS
              const selected = state.idea === i && (state.player === p || i < STARTERS)
              return (
                <g
                  key={`${p}${i}`}
                  role="button"
                  tabIndex={0}
                  aria-label={`${SERIES[p].name}, idea ${i + 1}: ${describeIdea(idea).name}, score ${idea[2].toFixed(3)}`}
                  className="idea-dot cursor-pointer outline-none"
                  onClick={() => dispatch({ type: 'idea', idea: i, player: p })}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      dispatch({ type: 'idea', idea: i, player: p })
                    }
                  }}
                  onPointerEnter={() => setTip({ player: p, i })}
                >
                  {selected ? <circle cx={x(i)} cy={y(idea[2])} r={r + 7} fill="none" stroke="var(--color-ink)" strokeWidth="2" /> : null}
                  <motion.circle
                    initial={{ r: 0 }}
                    animate={{ r: leader ? r * 1.45 : r }}
                    transition={{ type: 'spring', stiffness: 420, damping: 24 }}
                    cx={x(i)}
                    cy={y(idea[2])}
                    fill={idle ? '#fff' : color}
                    stroke={idle ? color : '#fff'}
                    strokeWidth={large ? 2.5 : 2}
                  />
                  <circle cx={x(i)} cy={y(idea[2])} r={Math.max(r + 6, 13)} fill="transparent" />
                </g>
              )
            }),
          )}
          {!state.shown ? (
            <text x={(pad.l + w) / 2} y={y(0.42)} textAnchor="middle" fontSize={fs + 2} fill="var(--color-muted)">
              Ideas appear here as they are tried
            </text>
          ) : null}
        </svg>
      ) : null}
      {tip && tip.i < state.shown ? (
        <div
          className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full rounded-lg bg-ink px-3 py-1.5 text-sm whitespace-nowrap text-white"
          style={{ left: Math.min(Math.max(x(tip.i), 150), w - 150), top: y(run[tip.player].s[tip.i][2]) - 16 }}
        >
          {tip.i + 1}. {describeIdea(run[tip.player].s[tip.i]).name}, {run[tip.player].s[tip.i][2].toFixed(3)}
        </div>
      ) : null}
    </div>
  )
}
