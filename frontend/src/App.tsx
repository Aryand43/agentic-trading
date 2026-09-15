import { useCallback, useEffect, useMemo, useState } from 'react'
import { AgentHistory } from './components/AgentHistory'
import { BaselineTable } from './components/BaselineTable'
import { ControlPanel } from './components/ControlPanel'
import { DataCoverage } from './components/DataCoverage'
import { EquityChart } from './components/EquityChart'
import { ExitBreakdown } from './components/ExitBreakdown'
import { ExposureChart } from './components/ExposureChart'
import { LiveBook } from './components/LiveBook'
import { MetricTiles } from './components/MetricTiles'
import { RiskComparisonTable } from './components/RiskComparisonTable'
import { RunManifest } from './components/RunManifest'
import { SegmentReport } from './components/SegmentReport'
import { SignalEventsTable } from './components/SignalEventsTable'
import { TradeAuditTable } from './components/TradeAuditTable'
import { WindowStrip } from './components/WindowStrip'
import { Callout, Panel, Skeleton } from './components/ui'
import { HINTS } from './content/hints'
import { useAgent, useBacktest, useDeskMeta, usePipeline } from './hooks/usePipeline'
import { useDeskSettings } from './hooks/useDeskSettings'
import { DESK_VERSION, formatDeskError } from './lib/errors'
import { buildAgentRequest, buildBacktestRequest } from './lib/request'
import { validateSettings } from './lib/validation'
import type { RunMode } from './types/pipeline'

type Section = { id: string; label: string }

export default function App() {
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

  const bt = backtest.data
  const hasTrades = Boolean(bt?.trades?.length)
  const hasPositions = Boolean(bt?.position_history?.length)
  const hasSignals = Boolean(bt?.signal_events?.length)
  const hasRisk = Boolean(bt?.risk_comparison?.length)
  const hasSegments = Boolean(bt?.segments && Object.keys(bt.segments).length)

  const sections = useMemo<Section[]>(() => {
    if (mode === 'backtest' && bt) {
      return [
        { id: 'performance', label: 'Performance' },
        ...(hasPositions ? [{ id: 'exposure', label: 'Exposure' }] : []),
        ...(hasTrades ? [{ id: 'trades', label: 'Trades' }] : []),
        ...(hasSignals ? [{ id: 'signals', label: 'Signals' }] : []),
        ...(hasRisk ? [{ id: 'risk', label: 'Risk' }] : []),
        ...(hasSegments ? [{ id: 'segments', label: 'Segments' }] : []),
        { id: 'manifest', label: 'Run setup' },
      ]
    }
    if (mode === 'agent' && agent.data) return [{ id: 'agent', label: 'Discovery' }]
    if (mode === 'live' && pipeline.data) return [{ id: 'live', label: 'Live book' }]
    return []
  }, [mode, bt, agent.data, pipeline.data, hasPositions, hasTrades, hasSignals, hasRisk, hasSegments])

  const industrySuppressed =
    mode === 'backtest' &&
    bt != null &&
    settings.includeSegments &&
    bt.tickers.length > 10 &&
    !Object.keys(bt.segments?.industry ?? {}).length

  return (
    <div className="relative isolate mx-auto flex min-h-screen w-full max-w-3xl min-w-0 flex-col gap-8 px-4 py-8 sm:max-w-5xl sm:px-6 sm:py-10 lg:max-w-6xl">
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-line/80 pb-5">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-teal">
            Agentic Trading
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
            Research desk
          </h1>
        </div>
        <p className="font-mono text-[11px] text-muted">
          {DESK_VERSION}
          {meta ? <span className="ml-2 text-line">api {meta.version}</span> : null}
        </p>
      </header>

      {reachable === false ? (
        <Callout tone="error" title="Can't reach the API">
          Start it with{' '}
          <code className="rounded bg-white/70 px-1 font-mono text-[12px]">
            uvicorn api.main:app --reload --port 8000
          </code>
          . Controls below fall back to built-in defaults until it responds.
        </Callout>
      ) : null}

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

      {error ? (
        <Callout tone="error" title="Run failed">
          {error}
        </Callout>
      ) : null}

      {sections.length > 1 ? (
        <nav
          aria-label="Results"
          className="sticky top-0 z-20 -mx-4 flex gap-1 overflow-x-auto border-b border-line bg-fog/90 px-4 py-2 backdrop-blur sm:-mx-6 sm:px-6"
        >
          {sections.map((section) => (
            <a
              key={section.id}
              href={`#${section.id}`}
              className="shrink-0 rounded-md px-2.5 py-1 text-xs font-medium text-muted transition hover:bg-mist hover:text-ink"
            >
              {section.label}
            </a>
          ))}
        </nav>
      ) : null}

      {active.loading && !active.data ? <LoadingState mode={mode} /> : null}

      {!active.loading && !active.data && !error ? <EmptyState mode={mode} /> : null}

      {mode === 'backtest' && bt ? (
        <div className="min-w-0 space-y-10 animate-[fadeIn_0.35s_ease-out]">
          <Panel
            id="performance"
            title="Performance"
            subtitle="Multi-horizon book against classic baselines"
            hint={HINTS.equityCurve}
          >
            <div className="space-y-5">
              <WindowStrip
                window={bt.window}
                researchWindows={bt.research_windows}
                initialCapital={bt.initial_capital}
                tickers={bt.tickers}
                minSampleDays={minSampleDays}
              />
              <DataCoverage coverage={bt.data_coverage} warnings={bt.warnings} />
              <MetricTiles
                metrics={bt.metrics}
                initialCapital={bt.initial_capital}
                nTrades={
                  // The inline trade list is capped; diagnostics count every fill.
                  bt.diagnostics
                    ? Object.entries(bt.diagnostics.exit_reason_counts)
                        .filter(([reason]) => reason !== 'rejected')
                        .reduce((acc, [, n]) => acc + n, 0)
                    : bt.trades?.length
                }
              />
              <div className="min-w-0 overflow-hidden rounded-lg border border-line bg-white p-3 sm:p-4">
                <EquityChart
                  equityCurve={bt.equity_curve}
                  baselineCurves={bt.baseline_curves}
                  initialCapital={bt.initial_capital}
                  trades={bt.trades}
                  effectiveStart={bt.window.effective_start}
                />
              </div>
              {Object.keys(bt.baselines).length ? (
                <BaselineTable metrics={bt.metrics} baselines={bt.baselines} />
              ) : (
                <p className="text-sm text-muted">
                  No baselines were run — turn one on in <em>Compare against</em> to see whether the
                  book beat buy-and-hold.
                </p>
              )}
            </div>
          </Panel>

          {hasPositions ? (
            <Panel
              id="exposure"
              title="Exposure"
              subtitle="Where the capital actually sat, day by day"
              hint={HINTS.exposure}
            >
              <div className="min-w-0 overflow-hidden rounded-lg border border-line bg-white p-3 sm:p-4">
                <ExposureChart
                  positions={bt.position_history ?? []}
                  downsampled={bt.position_history_downsampled}
                />
              </div>
            </Panel>
          ) : null}

          {hasTrades ? (
            <Panel
              id="trades"
              title="Trade audit"
              subtitle="Every fill with its strategy, sizing decision, exit reason and net PnL"
              hint={HINTS.tradeAudit}
            >
              <div className="space-y-5">
                <ExitBreakdown diagnostics={bt.diagnostics} meta={meta} />
                <TradeAuditTable
                  trades={bt.trades ?? []}
                  signalEvents={bt.signal_events}
                  truncated={bt.trades_truncated}
                  runId={bt.run_id}
                  meta={meta}
                />
              </div>
            </Panel>
          ) : null}

          {hasSignals ? (
            <Panel
              id="signals"
              title="Signal events"
              subtitle="What the engine saw, including signals that never became a trade"
              hint={HINTS.signalEvents}
            >
              <SignalEventsTable
                events={bt.signal_events ?? []}
                truncated={bt.signal_events_truncated}
                runId={bt.run_id}
                meta={meta}
              />
            </Panel>
          ) : null}

          {hasRisk ? (
            <Panel
              id="risk"
              title="Risk comparison"
              subtitle="Predicted against realized — no method is ranked without these numbers"
              hint={HINTS.riskComparison}
            >
              <RiskComparisonTable
                rows={bt.risk_comparison ?? []}
                minSampleDays={minSampleDays}
              />
            </Panel>
          ) : null}

          {hasSegments ? (
            <Panel
              id="segments"
              title="Segments"
              subtitle="Where the strategy wins and loses"
              hint={HINTS.segments}
            >
              <div className="space-y-3">
                <SegmentReport segments={bt.segments} />
                {industrySuppressed ? (
                  <p className="text-[11px] text-muted">
                    Industry segmentation is skipped above 10 tickers — run a smaller universe to
                    see it.
                  </p>
                ) : null}
              </div>
            </Panel>
          ) : null}

          <Panel
            id="manifest"
            title="Run setup"
            subtitle="The rules this run executed under, and where its artifacts landed"
            hint={HINTS.runManifest}
          >
            <RunManifest
              runId={bt.run_id}
              tradingRules={bt.trading_rules}
              artifactPaths={bt.artifact_paths}
            />
          </Panel>
        </div>
      ) : null}

      {mode === 'agent' && agent.data ? (
        <Panel
          id="agent"
          title="Discovery"
          subtitle="Hypotheses ranked by out-of-sample utility"
          hint={HINTS.agentHistory}
        >
          <div className="animate-[fadeIn_0.35s_ease-out]">
            <AgentHistory data={agent.data} />
          </div>
        </Panel>
      ) : null}

      {mode === 'live' && pipeline.data ? (
        <Panel
          id="live"
          title="Live book"
          subtitle="Conviction, weights and horizon votes as of the last close"
          hint={HINTS.modeLive}
        >
          <div className="animate-[fadeIn_0.35s_ease-out]">
            <LiveBook data={pipeline.data} />
          </div>
        </Panel>
      ) : null}
    </div>
  )
}

function LoadingState({ mode }: { mode: RunMode }) {
  return (
    <div className="space-y-5" aria-busy="true" aria-live="polite">
      <Skeleton className="h-4 w-72" />
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-5">
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="space-y-2 bg-white px-4 py-3">
            <Skeleton className="h-2.5 w-14" />
            <Skeleton className="h-5 w-16" />
          </div>
        ))}
      </div>
      <Skeleton className="h-72 w-full rounded-lg" />
      <p className="text-center text-sm text-muted">
        {mode === 'agent'
          ? 'Proposing strategies, backtesting each across train / val / test…'
          : mode === 'live'
            ? 'Scoring every horizon and sizing the book…'
            : 'Downloading history, simulating fills, scoring risk…'}
      </p>
    </div>
  )
}

function EmptyState({ mode }: { mode: RunMode }) {
  const copy = {
    backtest: {
      title: 'Run a backtest',
      body: 'Pick a universe and a window, then run. You get an equity curve against baselines, every fill with its exit reason, exposure over time, and a risk-model comparison.',
    },
    live: {
      title: 'Take a live snapshot',
      body: 'Scores each ticker across all seven horizons from the latest close, blends them into conviction, and sizes a book against your risk target.',
    },
    agent: {
      title: 'Run discovery',
      body: 'The agent proposes strategies for one horizon, backtests each on train / val / test, and ranks them by out-of-sample utility. Artifacts land under runs/.',
    },
  }[mode]

  return (
    <div className="rounded-xl border border-dashed border-line bg-white/50 px-6 py-10 text-center">
      <p className="text-sm font-medium text-ink">{copy.title}</p>
      <p className="mx-auto mt-1.5 max-w-md text-sm leading-relaxed text-muted">{copy.body}</p>
      <p className="mt-3 font-mono text-[11px] text-muted">⌘↵ to run</p>
    </div>
  )
}
