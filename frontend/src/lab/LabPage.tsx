import { useState } from 'react'
import { monthYear } from './format'
import { DetailedView } from './DetailedView'
import { StoryView, type Step } from './StoryView'
import { Button, Select } from './ui'
import { useContest, type Contest } from './useContest'
import type { ReactNode } from 'react'

const FEES = [
  { value: '0', label: 'None' },
  { value: '5', label: '0.05%' },
  { value: '10', label: '0.10%' },
  { value: '20', label: '0.20%' },
]
const RUNS = [0, 1, 2, 3, 4].map((n) => ({ value: String(n), label: `${n + 1} of 5` }))

/** Both views share one contest, so you can switch between them mid-run. */
export function LabPage({ view, header }: { view: 'live' | 'detailed'; header: (controls: ReactNode) => ReactNode }) {
  const load = useContest(view === 'live' ? 'slow' : 'fast')
  const [step, setStep] = useState<Step>(0)
  const [last, setLast] = useState<Contest | null>(null)
  // Keep the controls on screen while another period loads.
  if (load.status === 'ready' && load.contest !== last) setLast(load.contest)
  const contest = load.status === 'ready' ? load.contest : last

  return (
    <div className={`lab flex min-h-screen min-w-[1080px] flex-col bg-white text-base text-ink lg:h-screen ${view === 'live' ? 'lg:min-h-[640px]' : 'lg:min-h-[780px]'}`}>
      {header(contest ? <Controls contest={contest} showRun={view === 'detailed'} /> : null)}
      {load.status === 'ready' ? (
        view === 'live' ? (
          <StoryView contest={load.contest} step={step} onStep={setStep} />
        ) : (
          <DetailedView contest={load.contest} />
        )
      ) : (
        <p className="p-10 text-lg text-muted" role="status">
          {load.status === 'loading'
            ? 'Loading saved runs'
            : 'The saved runs could not be loaded. Run examples/export_lab_data.py, then reload this page.'}
        </p>
      )}
    </div>
  )
}

function Controls({ contest, showRun }: { contest: Contest; showRun: boolean }) {
  const { index, state, dispatch } = contest
  const set = (field: 'period' | 'fee' | 'run') => (value: string) => dispatch({ type: 'set', field, value })
  return (
    <>
      <Select
        label="Period"
        value={state.period}
        onChange={set('period')}
        options={[...index.periods].reverse().map((p) => ({ value: p.end, label: `${monthYear(p.start)} to ${monthYear(p.end)}` }))}
      />
      <Select label="Fee" value={state.fee} onChange={set('fee')} options={FEES} />
      <Select label="Run" value={state.run} onChange={set('run')} options={RUNS} />
      {showRun ? (
        <Button
          className="h-10 min-w-[118px] px-4"
          onClick={() => dispatch(state.phase === 'searching' ? { type: 'finish' } : { type: 'start' })}
        >
          {state.phase === 'searching' ? 'Skip ahead' : state.phase === 'ready' ? 'Run' : 'Run again'}
        </Button>
      ) : null}
    </>
  )
}
