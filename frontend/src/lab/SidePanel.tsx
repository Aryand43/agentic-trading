import clsx from 'clsx'
import { Tabs } from 'radix-ui'
import { useEffect, useRef, useState } from 'react'
import { bestSoFar } from './contest'
import { dayMonth, signedPct, signedUsd } from './format'
import { describeIdea, EXIT_REASON, PLAYERS, SERIES, STARTERS, TOTAL_IDEAS } from './strategies'
import { TradeChart, tradeQuestion, tradeSteps } from './TradeStory'
import type { PlayerId } from './types'
import { Segmented } from './ui'
import type { Contest } from './useContest'

const TABS = [
  ['ideas', 'Ideas'],
  ['trades', 'Trades'],
  ['how', 'How it works'],
] as const

export function SidePanel({ contest }: { contest: Contest }) {
  const { state, dispatch } = contest
  const [tab, setTab] = useState<string>('ideas')

  // Clicking a dot on the chart, or starting a new run, brings the ideas back.
  useEffect(() => {
    if (state.idea != null || state.phase === 'searching') setTab('ideas')
  }, [state.idea, state.phase])

  return (
    <Tabs.Root value={tab} onValueChange={setTab} className="flex min-h-0 flex-col border-l border-line">
      <Tabs.List className="flex shrink-0 gap-6 border-b border-line px-5">
        {TABS.map(([id, label]) => (
          <Tabs.Trigger
            key={id}
            value={id}
            className="h-12 cursor-pointer border-b-3 border-transparent font-medium text-muted outline-none hover:text-ink focus-visible:text-ai data-[state=active]:border-ink data-[state=active]:font-bold data-[state=active]:text-ink"
          >
            {label}
          </Tabs.Trigger>
        ))}
      </Tabs.List>
      {tab !== 'how' ? (
        <div className="shrink-0 px-5 py-2.5">
          <Segmented<PlayerId>
            label="Player"
            value={state.player}
            onChange={(player) => dispatch({ type: 'player', player })}
            options={PLAYERS.map((p) => ({ value: p, label: SERIES[p].short }))}
          />
        </div>
      ) : null}
      <Tabs.Content value="ideas" className="min-h-0 flex-1 overflow-y-auto outline-none" tabIndex={-1}>
        <Ideas contest={contest} />
      </Tabs.Content>
      <Tabs.Content value="trades" className="min-h-0 flex-1 overflow-y-auto outline-none" tabIndex={-1}>
        <Trades contest={contest} />
      </Tabs.Content>
      <Tabs.Content value="how" className="min-h-0 flex-1 overflow-y-auto outline-none" tabIndex={-1}>
        <HowItWorks />
      </Tabs.Content>
    </Tabs.Root>
  )
}

const Empty = ({ children }: { children: string }) => <p className="px-5 py-6 text-muted">{children}</p>

function Ideas({ contest }: { contest: Contest }) {
  const { state, run, dispatch } = contest
  const top = useRef<HTMLDivElement>(null)
  const list = run[state.player].s.slice(0, state.shown)
  const done = state.shown === TOTAL_IDEAS
  const best = done ? run[state.player].w : bestSoFar(run, state.player, state.shown)
  const open = state.idea ?? (done ? run[state.player].w : null)
  useEffect(() => {
    top.current?.parentElement?.scrollTo?.({ top: 0 })
  }, [state.idea, state.player])
  if (!list.length) return <Empty>Nothing tried yet. Press Run to watch the ideas come in.</Empty>

  return (
    <div ref={top}>
      {open != null && list[open] ? <IdeaCard contest={contest} index={open} /> : null}
      {list
        .map((idea, i) => ({ idea, i }))
        .reverse()
        .map(({ idea, i }) => (
          <button
            key={i}
            type="button"
            onClick={() => dispatch({ type: 'idea', idea: i })}
            className={clsx(
              'grid w-full cursor-pointer grid-cols-[26px_minmax(0,1fr)_auto] gap-x-2 border-b border-line px-5 py-2 text-left outline-none hover:bg-side focus-visible:bg-soft',
              i === open && 'bg-soft hover:bg-soft',
            )}
          >
            <span className="text-[15px] text-muted">{i + 1}</span>
            <span className="text-[15px] leading-snug font-semibold">{describeIdea(idea).name}</span>
            <span className="text-[15px] font-bold">{idea[2].toFixed(3)}</span>
            {i === best || i < STARTERS || idea[7] === 0 ? (
              <span className="col-span-2 col-start-2 text-sm text-muted">
                {i === best ? (
                  <b style={{ color: SERIES[state.player].color }}>{done ? 'Picked' : 'Best so far'} </b>
                ) : null}
                {i < STARTERS ? 'Shared starter ' : ''}
                {idea[7] === 0 ? 'Never traded' : ''}
              </span>
            ) : null}
          </button>
        ))}
    </div>
  )
}

export function IdeaCard({ contest, index }: { contest: Contest; index: number }) {
  const { state, run } = contest
  const idea = run[state.player].s[index]
  const { name, detail } = describeIdea(idea)
  const note = state.player === 'llm' && index > STARTERS ? run.notes[index - 1] : ''
  const facts = [
    ['Score', idea[2].toFixed(3)],
    ['When chosen', idea[7] ? signedPct(idea[4] ?? 0) : 'No trades'],
    ['In the test', state.phase !== 'open' ? 'Sealed' : idea[6] ? signedPct(idea[5] ?? 0) : 'No trades'],
  ]
  return (
    <div className="border-b border-line bg-side px-5 py-4">
      <h3 className="text-xl leading-tight font-bold tracking-tight">{name}</h3>
      <p className="mt-1.5 text-[15px]">{detail}</p>
      {note ? (
        <>
          <p className="mt-3 text-sm text-muted">What the AI wrote before this idea</p>
          <blockquote className="mt-1 border-l-3 border-hatch pl-3 text-[15px]">{note}</blockquote>
        </>
      ) : null}
      <dl className="mt-3 grid grid-cols-3 gap-3">
        {facts.map(([k, v]) => (
          <div key={k}>
            <dt className="text-sm text-muted">{k}</dt>
            <dd className="text-lg font-bold">{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

function Trades({ contest }: { contest: Contest }) {
  const { state, run, data, dispatch } = contest
  const top = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (state.trade != null) top.current?.parentElement?.scrollTo?.({ top: 0 })
  }, [state.trade])
  if (state.phase !== 'open') return <Empty>Trades are sealed too. Press Run, then open the test.</Empty>
  const trades = data.curves[run[state.player].c].tr
  if (!trades.length) return <Empty>This strategy never traded in the test, because it needs more days of prices than the test allows.</Empty>
  const picked = state.trade != null ? trades[state.trade] : null

  return (
    <div ref={top}>
      {picked ? (
        <div className="border-b border-line bg-side px-5 py-4">
          <h3 className="text-xl font-bold tracking-tight">{tradeQuestion(picked)}</h3>
          <TradeChart contest={contest} trade={picked} className="mt-2 h-36" />
          {tradeSteps(contest, picked).map((s) => (
            <p key={s.title} className="mt-2 text-[15px]">
              <b>{s.day}. {s.title}.</b> {s.text}
            </p>
          ))}
          <p className={clsx('mt-2 text-2xl font-extrabold', picked[9] >= 0 ? 'text-up' : 'text-down')}>
            {signedUsd(picked[9])} <span className="text-[15px] font-normal text-muted">after fees</span>
          </p>
        </div>
      ) : (
        <p className="px-5 pt-2 pb-3 text-[15px] text-muted">
          {trades.length} trades, {trades.filter((t) => t[9] > 0).length} made money. Click one to see why it happened.
        </p>
      )}
      {trades.map((t, i) => (
        <button
          key={i}
          type="button"
          onClick={() => dispatch({ type: 'trade', trade: i })}
          className={clsx(
            'grid w-full cursor-pointer grid-cols-[56px_minmax(0,1fr)_auto] gap-x-2 border-b border-line px-5 py-2 text-left text-[15px] outline-none hover:bg-side focus-visible:bg-soft',
            i === state.trade && 'bg-soft hover:bg-soft',
          )}
        >
          <b>{t[0]}</b>
          <span>{t[1] > 0 ? 'Bought' : 'Sold short'} {dayMonth(t[4])}</span>
          <span className={clsx('font-semibold', t[9] >= 0 ? 'text-up' : 'text-down')}>{signedUsd(t[9])}</span>
          <span className="col-span-2 col-start-2 text-sm text-muted">
            {EXIT_REASON[t[8]]?.short ?? t[8]} on {dayMonth(t[6])}
          </span>
        </button>
      ))}
    </div>
  )
}

const HOW = [
  ['A fair contest', 'The AI agent is GPT-4o mini. It reads how its last idea did, then suggests a new one. The random picker uses the same six strategy types with random settings. The rule tweaker makes small changes to one standard strategy.'],
  ['Three sets of days', 'Ideas are first tried on 756 earlier days. The next 126 days decide which one gets picked. The last 63 days are sealed, and only count after both have picked.'],
  ['The score', 'Half comes from how often the strategy called the direction right, and half from its return. A strategy that never trades scores 0.25. Hollow dots are ideas that never traded.'],
  ['The market line', 'An equal amount in each of the 15 stocks, bought on the first test day and held.'],
]

function HowItWorks() {
  return HOW.map(([title, text]) => (
    <div key={title} className="border-b border-line px-5 py-4">
      <h3 className="text-lg font-bold tracking-tight">{title}</h3>
      <p className="mt-1 text-[15px]">{text}</p>
    </div>
  ))
}
