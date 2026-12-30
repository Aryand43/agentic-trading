import { useCallback, useEffect, useMemo, useState } from 'react'
import { AgentHistory } from './components/AgentHistory'
import { BacktestView } from './components/BacktestView'
import { ControlPanel } from './components/ControlPanel'
import { LiveBook } from './components/LiveBook'
import { Callout, Skeleton } from './components/ui'
import { useAgent, useBacktest, useDeskMeta, usePipeline } from './hooks/usePipeline'
import { useDeskSettings } from './hooks/useDeskSettings'
import { formatDeskError } from './lib/errors'
import { buildAgentRequest, buildBacktestRequest } from './lib/request'
import { validateSettings } from './lib/validation'
import type { RunMode } from './types/pipeline'

export default function ResearchDesk() {
  const { meta, reachable } = useDeskMeta()
  const { settings, update, reset, overrideCount } = useDeskSettings(meta)

  const pipeline = usePipeline()
  const backtest = useBacktest()
  const agent = useAgent()

  const [mode, setMode] = useState<RunMode>('backtest')

  const active = mode === 'live' ? pipeline : mode === 'agent' ? agent : backtest
  const error = formatDeskError(active.error)
  const minSampleDays = meta?.limits?.min_sample_days ?? 120

  const issues = useMemo(() => validateSettings(settings, mode, meta), [settings, mode, meta])

  const handleRun = useCallback(async () => {
    // The panel disables Run while issues exist; this guards the shortcut too.
    if (issues.length) return
    if (mode === 'live') {
      await pipeline.run({
        tickers: settings.tickers.length ? settings.tickers : null,
        max_position: settings.maxPosition,
        gross_exposure: settings.grossExposure,
        target_volatility: settings.targetVolatility,
      })
      return
    }
    if (mode === 'backtest') {
      await backtest.run(buildBacktestRequest(settings))
      return
    }
    await agent.run(buildAgentRequest(settings))
  }, [issues, mode, settings, pipeline, backtest, agent])

  // ⌘↵ / Ctrl+↵ runs from anywhere, including inside an input.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !active.loading) {
        e.preventDefault()
        void handleRun()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [handleRun, active.loading])

  return (
    <div className="flex flex-1 flex-col lg:h-[calc(100dvh-65px)] lg:flex-row lg:overflow-hidden">
      <div className="flex w-full shrink-0 flex-col border-line bg-side lg:w-[360px] lg:border-r">
        <ControlPanel
          mode={mode}
          onModeChange={setMode}
          settings={settings}
          onSettingChange={update}
          onReset={reset}
          overrideCount={overrideCount(mode)}
          meta={meta}
          loading={active.loading}
          onRun={handleRun}
          onCancel={active.cancel}
          elapsed={active.elapsed}
          issues={issues}
        />
      </div>

      <main className="min-w-0 flex-1 px-6 py-7 lg:overflow-y-auto lg:px-10">
        <div className="mx-auto max-w-[1360px] space-y-5">
          {reachable === false ? (
            <Callout tone="error" title="The backend isn’t running">
              This page connects by itself once it starts. To start it, run{' '}
              <code className="font-mono text-sm">uvicorn api.main:app --port 8000</code>. Live and Detailed work
              without it.
            </Callout>
          ) : null}
          {error ? (
            <Callout tone="error" title="That run didn’t work">
              {error}
            </Callout>
          ) : null}

          {active.loading ? (
            <LoadingState mode={mode} />
          ) : (
            <div>
              {mode === 'backtest' && backtest.data ? (
                <BacktestView
                  key={backtest.data.run_id}
                  bt={backtest.data}
                  meta={meta}
                  minSampleDays={minSampleDays}
                  askedForSegments={settings.includeSegments}
                />
              ) : null}
              {mode === 'agent' && agent.data ? <AgentHistory key={agent.data.run_dir} data={agent.data} /> : null}
              {mode === 'live' && pipeline.data ? <LiveBook data={pipeline.data} /> : null}
              {!active.data && !error ? <EmptyState mode={mode} /> : null}
            </div>
          )}
        </div>
      </main>
    </div>
  )
}

function LoadingState({ mode }: { mode: RunMode }) {
  return (
    <div aria-busy="true" aria-live="polite">
      <p className="text-[32px] leading-tight font-extrabold tracking-tight">
        {mode === 'agent' ? 'Trying strategies' : mode === 'live' ? 'Reading the latest prices' : 'Running the backtest'}
      </p>
      <p className="mt-1.5 text-lg text-muted">
        {mode === 'live' ? 'This usually takes a few seconds.' : 'This can take up to a minute.'}
      </p>
      <Skeleton className="mt-8 h-20" />
      <Skeleton className="mt-8 h-80" />
    </div>
  )
}

const EMPTY: Record<RunMode, { title: string; body: string }> = {
  backtest: {
    title: 'How would these strategies have done?',
    body: 'Pick stocks and a period on the left, then run it. You’ll see the account value against simple strategies, and every trade behind it.',
  },
  live: {
    title: 'What would it hold today?',
    body: 'Scores each stock over seven holding periods, then sizes a position in each one.',
  },
  agent: {
    title: 'Can the agent find something better?',
    body: 'It tries new strategies for one holding period, and ranks them on days they weren’t built on.',
  },
}

function EmptyState({ mode }: { mode: RunMode }) {
  return (
    <div className="max-w-2xl pt-[16vh]">
      <h1 className="text-4xl leading-tight font-extrabold tracking-tight text-balance">{EMPTY[mode].title}</h1>
      <p className="mt-3 text-lg leading-relaxed text-muted">{EMPTY[mode].body}</p>
    </div>
  )
}
