import clsx from 'clsx'
import { statusText } from './contest'
import { signedPct } from './format'
import { IdeaChart } from './IdeaChart'
import { PriceChart } from './PriceChart'
import { Scoreboard } from './Scoreboard'
import { SidePanel } from './SidePanel'
import { PLAYERS, SERIES } from './strategies'
import type { SeriesId } from './types'
import type { Contest } from './useContest'

/** Everything on one screen, for exploring and answering questions. */
export function DetailedView({ contest }: { contest: Contest }) {
  const { state, data, run, period, dispatch } = contest
  const { title, detail } = statusText(state, data, run, period)
  const result = (id: SeriesId) => signedPct(id === 'market' ? period.market : run[id].r)

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="grid min-h-[520px] flex-1 grid-cols-[minmax(0,1fr)_minmax(320px,380px)]">
        <main className="flex min-h-0 flex-col px-6 pt-4 pb-2">
          <div aria-live="polite">
            <h1 className="text-[clamp(24px,2.1vw,32px)] leading-tight font-extrabold tracking-tight">{title}</h1>
            <p className="mt-0.5 text-muted">{detail}</p>
          </div>
          <div className="mt-2.5 mb-1.5 flex flex-wrap gap-2">
            {[...PLAYERS, 'market' as const].map((id) => (
              <button
                key={id}
                type="button"
                aria-pressed={state.visible[id]}
                onClick={() => dispatch({ type: 'toggle', series: id })}
                className={clsx(
                  'inline-flex h-9 cursor-pointer items-center gap-2 rounded-full border border-line px-3.5 text-[15px] outline-none hover:bg-side focus-visible:ring-3 focus-visible:ring-ai/40',
                  state.visible[id] ? 'font-semibold' : 'text-muted',
                )}
              >
                <i className="h-1 w-3.5 rounded-full" style={{ background: state.visible[id] ? SERIES[id].color : 'var(--color-hatch)' }} />
                {SERIES[id].name}
                {state.phase === 'open' ? <b className="font-bold">{result(id)}</b> : null}
              </button>
            ))}
          </div>
          <PriceChart contest={contest} onOpenTest={() => dispatch({ type: 'openTest' })} className="flex-1" />
          <div className="mt-2 flex items-baseline justify-between gap-4">
            <h2 className="font-bold">Every idea they tried</h2>
            <p className="text-sm text-muted">Higher is better. Click a dot to see the idea.</p>
          </div>
          <IdeaChart contest={contest} className="h-[148px] shrink-0" />
        </main>
        {/* The list scrolls inside the panel, so it never stretches the page. */}
        <div className="relative">
          <div className="absolute inset-0 grid">
            <SidePanel contest={contest} />
          </div>
        </div>
      </div>
      <Scoreboard contest={contest} />
    </div>
  )
}
