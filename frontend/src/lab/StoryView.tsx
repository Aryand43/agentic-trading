import NumberFlow from '@number-flow/react'
import clsx from 'clsx'
import { LockKeyhole, LockKeyholeOpen, Pause, Play, SkipForward } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { bestSoFar, neverTraded, resultDetail, resultHeadline, statusText, verdict } from './contest'
import { dayMonth, monthYear, signedUsd } from './format'
import { IdeaChart } from './IdeaChart'
import { reduceMotion } from './motion'
import { PriceChart } from './PriceChart'
import { BigTally, PeriodChart, useTally } from './Scoreboard'
import { describeIdea, SERIES, STARTERS, TOTAL_IDEAS } from './strategies'
import { TradeChart, tradeQuestion, tradeSteps } from './TradeStory'
import { Button, Segmented } from './ui'
import type { Contest } from './useContest'

const STEPS = ['Question', 'Search', 'Reveal', 'Luck', 'Look inside'] as const
export type Step = 0 | 1 | 2 | 3 | 4

/** One point per screen, for people seeing the project for the first time. */
export function StoryView({ contest, step, onStep }: { contest: Contest; step: Step; onStep: (step: Step) => void }) {
  const { state, dispatch, revealAll } = contest
  const { phase } = state

  // Any step can be opened at any time, and a new period or fee can be picked on any
  // of them. This brings the contest to the point that the step needs.
  useEffect(() => {
    if (step === 1 && phase === 'ready') dispatch({ type: 'start' })
    if (step >= 2 && (phase === 'ready' || phase === 'searching')) dispatch({ type: 'finish' })
    if (step >= 2 && phase === 'picked') dispatch({ type: 'openTest' })
  }, [step, phase, dispatch])

  useEffect(() => {
    if (step === 3) revealAll()
    // Only when the step is entered or the fee changes; sealing again must stay possible.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, state.fee])

  const go = useCallback((to: number) => onStep(Math.max(0, Math.min(4, to)) as Step), [onStep])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null
      if (el?.closest?.('input, select, textarea, [role=listbox], [role=radiogroup], [role=group] [role=radio]')) return
      if (e.key === 'ArrowRight') go(step + 1)
      if (e.key === 'ArrowLeft') go(step - 1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [go, step])

  const screens = [Question, Search, Reveal, Luck, Inside]
  const Screen = screens[step]
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <main className="mx-auto flex min-h-[500px] w-full max-w-[1760px] flex-1 flex-col px-[clamp(24px,4.5vw,80px)] pt-[clamp(20px,3.4vh,44px)] pb-5">
        <Screen contest={contest} go={go} />
      </main>
      <nav aria-label="Live" className="border-t border-line">
        <div className="mx-auto flex max-w-[1760px] items-center gap-8 px-[clamp(24px,4.5vw,80px)]">
          {STEPS.map((name, i) => (
            <button
              key={name}
              type="button"
              aria-current={i === step ? 'step' : undefined}
              onClick={() => go(i)}
              className={clsx(
                'h-16 cursor-pointer border-t-4 text-lg outline-none focus-visible:text-ai',
                i === step ? 'border-ink font-bold' : 'border-transparent font-medium text-muted hover:text-ink',
              )}
            >
              {name}
            </button>
          ))}
          <NextButton contest={contest} step={step} go={go} />
        </div>
      </nav>
    </div>
  )
}

type ScreenProps = { contest: Contest; go: (step: number) => void }

function NextButton({ contest, step, go }: { contest: Contest; step: Step; go: (step: number) => void }) {
  const { state, dispatch } = contest
  if (step === 0) return null
  if (step === 1 && state.phase !== 'open') {
    return state.phase === 'picked' ? (
      <Button className="ml-auto" onClick={() => go(2)}>Open the test</Button>
    ) : (
      <Button tone="line" className="ml-auto" onClick={() => dispatch({ type: 'finish' })}>
        <SkipForward className="size-[18px]" aria-hidden /> Skip to the picks
      </Button>
    )
  }
  const next = ['', 'See the result', 'Was it just luck?', 'Look inside a trade', 'Back to the start'][step]
  return <Button className="ml-auto" onClick={() => go(step === 4 ? 0 : step + 1)}>{next}</Button>
}

const Title = ({ children }: { children: ReactNode }) => (
  <h1 className="max-w-[26ch] text-[clamp(34px,3.7vw,60px)] leading-[1.06] font-extrabold tracking-[-0.024em] text-balance sm:max-w-none">{children}</h1>
)
const Lead = ({ children }: { children: ReactNode }) => (
  <p className="mt-2.5 text-[clamp(18px,1.5vw,24px)] leading-snug text-pretty text-muted">{children}</p>
)

/** Learn, choose, test. The last box stays sealed until both have picked. */
function DataStrip({ contest, onOpen }: { contest: Contest; onOpen?: () => void }) {
  const { state, data } = contest
  const open = state.phase === 'open'
  const ready = state.phase === 'picked' && onOpen
  const Lock = open ? LockKeyholeOpen : LockKeyhole
  const cell = 'flex flex-col justify-center rounded-xl px-5 py-3 leading-snug'
  return (
    <div className="mt-5 grid shrink-0 grid-cols-[2.1fr_1.1fr_1fr] gap-2 text-[17px]">
      <div className={clsx(cell, 'bg-side')}>
        <b>Learn</b>
        <span className="text-muted">756 earlier days</span>
      </div>
      <div className={clsx(cell, 'bg-soft', state.phase === 'searching' && 'ring-3 ring-ai')}>
        <b>Choose</b>
        <span className="text-muted">126 days, to {monthYear(data.val[data.val.length - 1])}</span>
      </div>
      <button
        type="button"
        disabled={!ready}
        onClick={onOpen}
        className={clsx(
          'flex items-stretch rounded-xl p-2 text-left outline-none focus-visible:ring-3 focus-visible:ring-ai/50',
          open ? 'ring-3 ring-ink ring-inset' : 'sealed',
          ready && 'seal-ready cursor-pointer',
        )}
      >
        <span className={clsx('flex w-full items-center gap-3 rounded-lg px-3 py-1', ready ? 'bg-ink text-white' : 'bg-white')}>
          <Lock className="size-6 shrink-0" aria-hidden />
          <span className="leading-snug">
            <b className="block">{open ? 'Test, now open' : ready ? 'Open the test' : 'Test, sealed'}</b>
            <span className={ready ? 'text-white/80' : 'text-muted'}>63 days, to {monthYear(state.period)}</span>
          </span>
        </span>
      </button>
    </div>
  )
}

function Question({ contest, go }: ScreenProps) {
  const start = () => {
    contest.dispatch({ type: 'start' })
    go(1)
  }
  return (
    <>
      <div className="grid flex-1 grid-cols-[minmax(0,2fr)_minmax(0,1fr)] content-center gap-[clamp(32px,5vw,96px)]">
        <div>
          <h1 className="text-[clamp(42px,min(5.1vw,9.4vh),92px)] leading-[1.02] font-extrabold tracking-[-0.03em] text-balance">
            Can an AI find a trading strategy that beats random guessing?
          </h1>
          <p className="mt-6 max-w-[46ch] text-[clamp(20px,1.7vw,28px)] leading-snug text-pretty text-muted">
            The AI gets 24 tries on 15 large US stocks. So does a random picker. Then both face days that neither has seen.
          </p>
          <Button size="lg" className="mt-8" onClick={start}>
            <Play className="size-5 fill-current" aria-hidden /> Start the contest
          </Button>
        </div>
        <div className="grid content-center gap-9">
          {(
            [
              ['llm', 'GPT-4o mini', 'Reads how its last idea did, then proposes a better one.'],
              ['random_search', 'No thinking at all', 'Picks from the same strategy types, with random settings.'],
            ] as const
          ).map(([id, tag, text]) => (
            <div key={id} className="grid grid-cols-[14px_1fr] gap-x-5">
              <i className="row-span-3 rounded-full" style={{ background: SERIES[id].color }} />
              <h2 className="text-[clamp(26px,2.3vw,38px)] leading-tight font-bold tracking-tight">{SERIES[id].name}</h2>
              <p className="text-[clamp(17px,1.3vw,21px)] font-semibold" style={{ color: SERIES[id].color }}>{tag}</p>
              <p className="mt-1 text-[clamp(18px,1.45vw,24px)] leading-snug text-muted">{text}</p>
            </div>
          ))}
        </div>
      </div>
      <DataStrip contest={contest} />
    </>
  )
}

function Search({ contest, go }: ScreenProps) {
  const { state, data, run, period, dispatch } = contest
  const searching = state.phase === 'searching'
  const { title } = statusText(searching ? state : { ...state, phase: 'picked' }, data, run, period)
  const current = state.idea ?? (state.shown === TOTAL_IDEAS ? run[state.player].w : Math.max(state.shown - 1, 0))
  const player = state.idea != null || !searching ? state.player : 'llm'
  const idea = run[player].s[current]
  const text = describeIdea(idea)
  const note = player === 'llm' && current > STARTERS ? run.notes[current - 1] : ''
  const isBest = current === bestSoFar(run, player, state.shown)
  return (
    <>
      <div className="flex items-start justify-between gap-6">
        <Title>{state.shown ? title : 'Starting the contest'}</Title>
        <div className="flex gap-2.5 pt-1">
          {searching ? (
            <>
              <Button tone="line" onClick={() => dispatch({ type: 'pause', paused: !state.paused })}>
                {state.paused ? <Play className="size-[18px]" aria-hidden /> : <Pause className="size-[18px]" aria-hidden />}
                {state.paused ? 'Carry on' : 'Pause'}
              </Button>
              <Button tone="line" onClick={() => dispatch({ type: 'next' })}>Next idea</Button>
            </>
          ) : (
            <Button tone="line" onClick={() => dispatch({ type: 'start' })}>Run again</Button>
          )}
        </div>
      </div>
      <div className="mt-4 grid min-h-0 flex-1 grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)] gap-[clamp(28px,3.6vw,68px)]">
        <div className="flex min-h-0 flex-col">
          <p className="flex flex-wrap gap-x-7 text-[17px] font-bold">
            <span className="text-ai">AI agent</span>
            <span className="text-random">Random picker</span>
            <span className="font-normal text-muted">Hollow dots never traded. Lines show the best score so far.</span>
          </p>
          <IdeaChart contest={contest} large className="flex-1" />
        </div>
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={`${player}${current}`}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.14 }}
            className="min-h-0 self-start overflow-hidden"
          >
            {note ? (
              <>
                <p className="text-[17px] font-semibold text-muted">What the AI wrote after idea {current}</p>
                <blockquote className="mt-1.5 mb-5 line-clamp-4 border-l-4 border-hatch pl-5 text-[clamp(17px,1.35vw,22px)] leading-snug">{note}</blockquote>
              </>
            ) : null}
            <p className="text-[17px] font-semibold" style={{ color: SERIES[player].color }}>
              {current < STARTERS ? 'Shared starter' : `${SERIES[player].name}, idea ${current + 1}`}
              {!searching && current === run[player].w ? ': the pick' : isBest && searching ? ': best so far' : ''}
            </p>
            <h2 className="mt-1 text-[clamp(25px,2.2vw,37px)] leading-[1.14] font-bold tracking-tight text-balance">{text.name}</h2>
            <p className="mt-2 text-[clamp(17px,1.35vw,22px)] leading-snug text-muted">{text.detail}</p>
            <p className="mt-4 text-[17px] text-muted">Score</p>
            <p className="text-[clamp(34px,2.9vw,48px)] leading-none font-extrabold tracking-tight">
              {idea[2].toFixed(3)}
              {idea[7] === 0 ? <span className="ml-3 text-lg font-semibold tracking-normal text-muted">never traded</span> : null}
            </p>
          </motion.div>
        </AnimatePresence>
      </div>
      <DataStrip contest={contest} onOpen={() => go(2)} />
    </>
  )
}

function Reveal({ contest }: ScreenProps) {
  const { state } = contest
  if (state.phase !== 'open') return null
  // A new period, fee or run is a new result, so it gets its own reveal.
  return <RevealResult key={`${state.period}${state.fee}${state.run}`} contest={contest} />
}

function RevealResult({ contest }: { contest: Contest }) {
  const { data, run, period } = contest
  const [told, setTold] = useState(reduceMotion)
  useEffect(() => {
    if (told) return
    const id = window.setTimeout(() => setTold(true), 1_900)
    return () => clearTimeout(id)
  }, [told])
  const rows = [
    ['llm', run.llm.r, neverTraded(data, run, 'llm')],
    ['random_search', run.random_search.r, neverTraded(data, run, 'random_search')],
    ['market', period.market, false],
  ] as const
  return (
    <>
      <div aria-live="polite">
        <Title>{told ? resultHeadline(data, run) : 'Opening the sealed days'}</Title>
        <Lead>{told ? resultDetail(data, run, period.market) : 'Neither the AI nor the random picker has seen these prices.'}</Lead>
      </div>
      <div className="mt-4 grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_minmax(200px,270px)] gap-[clamp(20px,2.6vw,48px)]">
        <PriceChart contest={contest} span="test" large className="h-full" />
        <dl className="self-center">
          {rows.map(([id, value, idle]) => (
            <div key={id} className="mb-5">
              <dt className="text-[19px] text-muted">{id === 'market' ? 'The market' : SERIES[id].name}</dt>
              <dd className="text-[clamp(40px,3.7vw,60px)] leading-[1.06] font-extrabold tracking-tight" style={{ color: id === 'market' ? 'var(--color-muted)' : SERIES[id].color }}>
                {!told ? (
                  <span className="text-hatch">?</span>
                ) : idle ? (
                  <span className="text-[clamp(24px,2vw,32px)]">Never traded</span>
                ) : (
                  <NumberFlow value={Math.abs(value) < 5e-4 ? 0 : value} format={{ style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1, signDisplay: 'exceptZero' }} />
                )}
              </dd>
            </div>
          ))}
          <p className="text-[17px] leading-snug text-muted">The market is an equal mix of the 15 stocks.</p>
        </dl>
      </div>
      <DataStrip contest={contest} />
    </>
  )
}

function Luck({ contest, go }: ScreenProps) {
  const { state, dispatch } = contest
  const { all, score } = useTally(contest)
  const idle = Math.round(contest.index.idle.llm * 100)
  return (
    <>
      <Title>{all ? `Across 12 periods, ${verdict(score)}` : 'Was it just luck?'}</Title>
      <Lead>One result can be luck, so the same contest was run in 12 periods, five times each.</Lead>
      <div className="mt-5 grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_minmax(250px,350px)] gap-[clamp(28px,3.4vw,64px)]">
        <div className="flex min-h-0 flex-col">
          <PeriodChart
            contest={contest}
            className="flex-1"
            onPick={(value) => {
              if (value !== state.period) dispatch({ type: 'set', field: 'period', value })
              go(2)
            }}
          />
          <p className="mt-3 text-[17px] text-muted">Average return in each 63-day test, after fees. Click a period to open it.</p>
        </div>
        <div className="self-center">
          <BigTally contest={contest} />
          <p className="mt-6 rounded-xl bg-side px-5 py-4 text-[17px] leading-snug text-muted">
            Early results. In {idle}% of the AI's runs, its strategy never traded in the test.
          </p>
        </div>
      </div>
    </>
  )
}

function Inside({ contest, go }: ScreenProps) {
  const { state, data, run, dispatch } = contest
  if (state.phase !== 'open') return null
  const trades = data.curves[run[state.player].c].tr
  const best = trades.reduce((top, t, i) => (t[9] > trades[top][9] ? i : top), 0)
  const at = state.trade ?? best
  const trade = trades[at]
  const who = (
    <Segmented
      label="Player"
      value={state.player === 'rule_tweak' ? 'llm' : state.player}
      onChange={(player) => dispatch({ type: 'player', player })}
      options={[
        { value: 'llm', label: 'AI agent' },
        { value: 'random_search', label: 'Random' },
      ]}
    />
  )
  if (!trade) {
    return (
      <>
        <div className="flex items-start justify-between gap-6">
          <Title>{SERIES[state.player].name}: no trades to look at</Title>
          {who}
        </div>
        <Lead>Its strategy needs more days of prices than the test allows. Pick another period or run at the top.</Lead>
        <Button className="mt-6 self-start" onClick={() => go(3)}>See all 12 periods</Button>
      </>
    )
  }
  return (
    <>
      <div className="flex items-start justify-between gap-6">
        <Title>{tradeQuestion(trade)}</Title>
        {who}
      </div>
      <Lead>Pick any trade to see what the strategy saw, what it did and how it ended.</Lead>
      <div className="mt-4 grid min-h-0 flex-1 grid-cols-[minmax(170px,210px)_minmax(0,1fr)_minmax(260px,370px)] gap-[clamp(20px,2.6vw,48px)]">
        <div className="relative">
          <ul className="absolute inset-0 overflow-y-auto rounded-xl border border-line">
            {trades.map((t, i) => (
              <li key={i}>
                <button
                  type="button"
                  aria-pressed={i === at}
                  onClick={() => dispatch({ type: 'trade', trade: i })}
                  className={clsx(
                    'flex w-full cursor-pointer items-baseline justify-between gap-2 border-b border-line px-4 py-2 text-left text-[17px] outline-none focus-visible:bg-soft',
                    i === at ? 'bg-soft' : 'hover:bg-side',
                  )}
                >
                  <span><b>{t[0]}</b> <span className="block text-sm text-muted">{dayMonth(t[4])}</span></span>
                  <span className={clsx('text-base font-semibold', t[9] >= 0 ? 'text-up' : 'text-down')}>{signedUsd(t[9])}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
        <TradeChart key={`${state.player}${at}`} contest={contest} trade={trade} large className="min-h-0" />
        <div className="self-center">
          {tradeSteps(contest, trade).map((s) => (
            <div key={s.title} className="mb-5 grid grid-cols-[72px_1fr] gap-x-2">
              <span className="pt-1 text-[17px] text-muted">{s.day}</span>
              <div>
                <h2 className="text-[clamp(21px,1.6vw,27px)] leading-tight font-bold tracking-tight">{s.title}</h2>
                <p className="mt-0.5 text-[17px] leading-snug text-muted">{s.text}</p>
              </div>
            </div>
          ))}
          <p className={clsx('text-[clamp(38px,3.2vw,54px)] leading-none font-extrabold tracking-tight', trade[9] >= 0 ? 'text-up' : 'text-down')}>
            {signedUsd(trade[9])} <span className="text-lg font-normal tracking-normal text-muted">after fees</span>
          </p>
        </div>
      </div>
    </>
  )
}
