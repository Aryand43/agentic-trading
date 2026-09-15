import { useState, type ReactNode } from 'react'
import { HINTS } from '../content/hints'
import type {
  DeskSettings,
  HorizonExitSetting,
  HorizonStrategySetting,
} from '../hooks/useDeskSettings'
import { humanize } from '../lib/format'
import { seriesColor } from '../lib/palette'
import { buildBacktestRequest } from '../lib/request'
import { todayIso, type ValidationIssue } from '../lib/validation'
import { HORIZONS, type DeskMeta, type RunMode } from '../types/pipeline'
import { ConfigSummary } from './ConfigSummary'
import { TickerInput } from './TickerInput'
import {
  ChipGroup,
  Field,
  GhostButton,
  NumberInput,
  PercentInput,
  SegmentedControl,
  Toggle,
  inputClass,
} from './ui'

export type ControlPanelProps = {
  mode: RunMode
  onModeChange: (mode: RunMode) => void
  settings: DeskSettings
  onSettingChange: <K extends keyof DeskSettings>(key: K, value: DeskSettings[K]) => void
  onReset: () => void
  overrideCount: number
  meta: DeskMeta | null
  loading: boolean
  onRun: () => void
  onCancel: () => void
  elapsed: number
  /** Blocking problems with the current settings; Run stays disabled while any exist. */
  issues?: ValidationIssue[]
}

const MODES: { id: RunMode; label: string; hint: string }[] = [
  { id: 'backtest', label: 'Backtest', hint: HINTS.modeBacktest },
  { id: 'live', label: 'Live', hint: HINTS.modeLive },
  { id: 'agent', label: 'Agent', hint: HINTS.modeAgent },
]

const FALLBACK_PERIODS = ['1y', '3y', '5y']
const FALLBACK_HOLDING: Record<string, number> = {
  '1d': 1,
  '3d': 3,
  '5d': 5,
  '10d': 10,
  '15d': 15,
  '1m': 21,
  '3m': 63,
}

function Disclosure({
  title,
  badge,
  children,
  defaultOpen = false,
  forceOpen = false,
}: {
  title: string
  badge?: string
  children: ReactNode
  defaultOpen?: boolean
  /** Keep open while it contains an error the user has to see. */
  forceOpen?: boolean
}) {
  const [open, setOpen] = useState(defaultOpen)
  const expanded = open || forceOpen
  return (
    <div className="border-t border-line pt-3">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between gap-2 text-left text-xs font-medium text-muted transition hover:text-ink"
      >
        <span className="flex items-center gap-2">
          {title}
          {badge ? (
            <span className="rounded-full bg-teal-soft/60 px-1.5 py-0.5 font-mono text-[10px] text-teal">
              {badge}
            </span>
          ) : null}
        </span>
        <span aria-hidden className="font-mono text-sm leading-none">
          {expanded ? '−' : '+'}
        </span>
      </button>
      {expanded ? <div className="mt-3">{children}</div> : null}
    </div>
  )
}

function FieldError({ messages }: { messages: string[] }) {
  if (!messages.length) return null
  return (
    <p role="alert" className="text-[11px] leading-snug text-rose">
      {messages.join(' ')}
    </p>
  )
}

function shiftYears(iso: string, years: number): string {
  const [y, m, d] = iso.split('-').map(Number)
  return `${y + years}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

export function ControlPanel({
  mode,
  onModeChange,
  settings,
  onSettingChange,
  onReset,
  overrideCount,
  meta,
  loading,
  onRun,
  onCancel,
  elapsed,
  issues = [],
}: ControlPanelProps) {
  const research = mode === 'backtest' || mode === 'agent'
  const periods = meta?.periods ?? FALLBACK_PERIODS
  const horizons = meta?.horizons?.length ? meta.horizons : [...HORIZONS]
  const baselines = meta?.baselines ?? []
  const sideModes = meta?.side_modes ?? []
  const universe = meta?.universe ?? []
  const strategies = meta?.strategies ?? []
  const defaultWarmup = meta?.limits?.warmup_bars
  const warmup = settings.warmupBars ?? defaultWarmup
  const today = todayIso()
  const custom = settings.windowMode === 'custom'

  const errorsFor = (...prefixes: string[]) =>
    issues
      .filter((i) => prefixes.some((p) => i.field === p || i.field.startsWith(`${p}.`)))
      .map((i) => i.message)
  const blocked = issues.length > 0

  const horizonDefault = (h: string) => meta?.horizon_defaults?.find((d) => d.horizon === h)
  const strategyName = (id: string) => strategies.find((s) => s.strategy_id === id)?.name ?? id

  const presets = [
    { label: 'Live desk (3)', tickers: meta?.default_tickers?.live ?? ['AAPL', 'MSFT', 'NVDA'] },
    {
      label: 'Research (6)',
      tickers: meta?.default_tickers?.backtest ?? ['AAPL', 'MSFT', 'NVDA', 'AMZN', 'GOOGL', 'META'],
    },
    { label: `Full universe (${universe.length || 15})`, tickers: universe },
  ].filter((p) => p.tickers.length)

  const cta = { backtest: 'Run backtest', live: 'Run live snapshot', agent: 'Run discovery' }[mode]

  // A preset window shorter than the signal warmup produces a book that holds
  // almost nothing — flag it before the run, not after. Custom windows load
  // warm-up history before the start date, so they are not affected.
  const shortWindow =
    research && !custom && warmup != null && /^\d+y$/.test(settings.period)
      ? Number(settings.period.replace('y', '')) * 252 <= warmup * 1.2
      : false

  const toggleBaseline = (name: string) => {
    const on = settings.baselines.includes(name)
    onSettingChange(
      'baselines',
      on ? settings.baselines.filter((b) => b !== name) : [...settings.baselines, name],
    )
  }

  const toggleHorizon = (h: string) => {
    const next = new Set(settings.horizons)
    if (next.has(h)) next.delete(h)
    else next.add(h)
    onSettingChange(
      'horizons',
      horizons.filter((x) => next.has(x)),
    )
  }

  const exitFor = (h: string): HorizonExitSetting =>
    settings.horizonExits[h] ?? { takeProfitPct: null, stopLossPct: null }
  const setExit = (h: string, patch: Partial<HorizonExitSetting>) =>
    onSettingChange('horizonExits', { ...settings.horizonExits, [h]: { ...exitFor(h), ...patch } })

  const strategyFor = (h: string): HorizonStrategySetting =>
    settings.horizonStrategies[h] ?? { primary: null, blend: null }
  const setStrategy = (h: string, patch: Partial<HorizonStrategySetting>) =>
    onSettingChange('horizonStrategies', {
      ...settings.horizonStrategies,
      [h]: { ...strategyFor(h), ...patch },
    })

  const enablePerHorizonExits = (on: boolean) => {
    if (on) {
      // Start every selected horizon from the value it would otherwise use, so
      // switching the mode on never silently changes a run.
      const filled = { ...settings.horizonExits }
      for (const h of settings.horizons) {
        const d = horizonDefault(h)
        filled[h] = {
          takeProfitPct:
            filled[h]?.takeProfitPct ?? settings.takeProfitPct ?? d?.take_profit_pct ?? 0.08,
          stopLossPct: filled[h]?.stopLossPct ?? settings.stopLossPct ?? d?.stop_loss_pct ?? 0.04,
        }
      }
      onSettingChange('horizonExits', filled)
    }
    onSettingChange('perHorizonExits', on)
  }

  const chooseCustomWindow = () => {
    onSettingChange('windowMode', 'custom')
    if (!settings.endDate) onSettingChange('endDate', today)
    if (!settings.startDate) onSettingChange('startDate', shiftYears(settings.endDate ?? today, -3))
  }

  const horizonErrors = errorsFor('horizons', 'exit', 'strategy')

  return (
    <section className="relative z-10 w-full min-w-0 overflow-visible rounded-xl border border-line bg-white shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3 sm:px-5">
        <SegmentedControl options={MODES} value={mode} onChange={onModeChange} ariaLabel="Mode" />
        {research ? (
          <div className="flex shrink-0 flex-wrap items-center gap-1">
            <span className="mr-1 text-[11px] font-medium uppercase tracking-[0.08em] text-muted">
              Window
            </span>
            {periods.map((value) => {
              const on = !custom && settings.period === value
              return (
                <button
                  key={value}
                  type="button"
                  title={HINTS.period}
                  aria-pressed={on}
                  onClick={() => {
                    onSettingChange('windowMode', 'preset')
                    onSettingChange('period', value)
                  }}
                  className={[
                    'rounded-md px-2.5 py-1 font-mono text-xs transition',
                    on ? 'bg-teal text-fog' : 'bg-mist text-muted hover:text-ink',
                  ].join(' ')}
                >
                  {value}
                </button>
              )
            })}
            <button
              type="button"
              title={HINTS.customWindow}
              aria-pressed={custom}
              onClick={chooseCustomWindow}
              className={[
                'rounded-md px-2.5 py-1 text-xs transition',
                custom ? 'bg-teal text-fog' : 'bg-mist text-muted hover:text-ink',
              ].join(' ')}
            >
              Custom
            </button>
          </div>
        ) : null}
      </div>

      <div className="flex min-w-0 flex-col gap-5 px-4 py-4 sm:px-5">
        {mode === 'live' ? (
          <p className="text-sm text-muted">
            Point-in-time snapshot from recent daily history — conviction, weights and
            per-horizon votes as of the last close. Use <span className="text-ink">Backtest</span>{' '}
            for a dated equity curve.
          </p>
        ) : null}

        {research && custom ? (
          <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-3">
            <Field id="start-date" label="Start date" hint={HINTS.customWindow}>
              <input
                id="start-date"
                type="date"
                value={settings.startDate ?? ''}
                max={settings.endDate ?? today}
                aria-invalid={errorsFor('startDate').length > 0}
                onChange={(e) => onSettingChange('startDate', e.target.value || null)}
                className={inputClass}
              />
              <FieldError messages={errorsFor('startDate')} />
            </Field>
            <Field id="end-date" label="End date">
              <input
                id="end-date"
                type="date"
                value={settings.endDate ?? ''}
                min={settings.startDate ?? undefined}
                max={today}
                aria-invalid={errorsFor('endDate').length > 0}
                onChange={(e) => onSettingChange('endDate', e.target.value || null)}
                className={inputClass}
              />
              <FieldError messages={errorsFor('endDate')} />
            </Field>
            <p className="self-end text-[11px] leading-snug text-muted">
              {mode === 'backtest'
                ? 'Warm-up history is loaded before the start date, so trading can begin on it.'
                : 'The agent splits this window into train / validation / test.'}
            </p>
          </div>
        ) : null}

        <Field id="tickers" label="Universe" hint={HINTS.tickers}>
          <TickerInput
            id="tickers"
            tickers={settings.tickers}
            onChange={(t) => onSettingChange('tickers', t)}
            universe={universe}
            presets={presets}
          />
          <FieldError messages={errorsFor('tickers')} />
        </Field>

        {research ? (
          <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-3">
            <Field id="initial-capital" label="Starting capital" hint={HINTS.initialCapital}>
              <NumberInput
                id="initial-capital"
                value={settings.initialCapital}
                onChange={(v) => onSettingChange('initialCapital', v ?? 10_000)}
                min={100}
                step={500}
                unit="usd"
              />
            </Field>

            {mode === 'agent' ? (
              <>
                <Field id="agent-horizon" label="Horizon" hint={HINTS.agentHorizon}>
                  <select
                    id="agent-horizon"
                    value={settings.horizon}
                    onChange={(e) => onSettingChange('horizon', e.target.value)}
                    className={inputClass}
                  >
                    {horizons.map((h) => (
                      <option key={h} value={h}>
                        {h} — {(HINTS.horizons[h] ?? h).split('—')[1]?.trim() ?? h}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field
                  id="agent-iters"
                  label="Discovery loops"
                  hint={HINTS.agentIters}
                  help={
                    settings.seedBaselines
                      ? `${settings.iterations} proposed + seeded baselines`
                      : `${settings.iterations} proposed`
                  }
                >
                  <NumberInput
                    id="agent-iters"
                    value={settings.iterations}
                    onChange={(v) => onSettingChange('iterations', Math.max(1, Math.min(5, v ?? 2)))}
                    min={1}
                    max={5}
                  />
                </Field>
              </>
            ) : null}
          </div>
        ) : null}

        {mode === 'agent' ? (
          <Toggle
            checked={settings.seedBaselines}
            onChange={(v) => onSettingChange('seedBaselines', v)}
            label="Seed the leaderboard with baseline strategies"
            hint={HINTS.seedBaselines}
          />
        ) : null}

        {mode === 'backtest' ? (
          <Field id="baselines" label="Compare against" hint={HINTS.baselines}>
            <div className="space-y-2">
              <ChipGroup
                ariaLabel="Baseline strategies"
                options={baselines}
                selected={settings.includeBaselines ? settings.baselines : []}
                onToggle={(name) => {
                  if (!settings.includeBaselines) onSettingChange('includeBaselines', true)
                  toggleBaseline(name)
                }}
                labelFor={humanize}
                colorFor={seriesColor}
              />
              <div className="flex flex-wrap items-center gap-4">
                <Toggle
                  checked={settings.includeSegments}
                  onChange={(v) => onSettingChange('includeSegments', v)}
                  label="Segment report"
                  hint={HINTS.segments}
                />
                <FieldError messages={errorsFor('baselines')} />
              </div>
            </div>
          </Field>
        ) : null}

        {mode === 'backtest' ? (
          <Disclosure
            title="Horizons, exits & strategies"
            badge={`${settings.horizons.length}/${horizons.length} horizons${
              settings.perHorizonExits ? ' · per-horizon exits' : ''
            }`}
            forceOpen={horizonErrors.length > 0}
          >
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <ChipGroup
                  ariaLabel="Signal horizons"
                  options={horizons}
                  selected={settings.horizons}
                  onToggle={toggleHorizon}
                />
                <GhostButton onClick={() => onSettingChange('horizons', [...horizons])}>All</GhostButton>
              </div>
              <Toggle
                checked={settings.perHorizonExits}
                onChange={enablePerHorizonExits}
                label="Set take-profit and stop-loss per horizon"
                hint={HINTS.perHorizonExits}
              />
              {settings.horizons.length ? (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[720px] text-left text-sm" data-testid="horizon-table">
                    <thead>
                      <tr className="border-b border-line text-[10px] uppercase tracking-wide text-muted">
                        <th scope="col" className="pb-1.5 pr-3 font-medium">Horizon</th>
                        <th scope="col" className="pb-1.5 pr-3 font-medium">Strategy</th>
                        <th scope="col" className="pb-1.5 pr-3 font-medium">Blend with</th>
                        <th scope="col" className="pb-1.5 pr-3 text-right font-medium">Holding</th>
                        <th scope="col" className="pb-1.5 pr-3 font-medium">Take profit</th>
                        <th scope="col" className="pb-1.5 font-medium">Stop loss</th>
                      </tr>
                    </thead>
                    <tbody>
                      {settings.horizons.map((h) => {
                        const d = horizonDefault(h)
                        const choice = strategyFor(h)
                        const exits = exitFor(h)
                        const rowErrors = errorsFor(`exit.${h}`, `strategy.${h}`)
                        const tpPlaceholder = settings.takeProfitPct ?? d?.take_profit_pct
                        const slPlaceholder = settings.stopLossPct ?? d?.stop_loss_pct
                        return (
                          <tr key={h} className="border-b border-line/60 align-top last:border-0">
                            <td className="py-1.5 pr-3 font-mono text-[13px] text-ink">{h}</td>
                            <td className="py-1.5 pr-3">
                              <select
                                aria-label={`${h} strategy`}
                                value={choice.primary ?? ''}
                                onChange={(e) => setStrategy(h, { primary: e.target.value || null })}
                                className={`${inputClass} h-8`}
                              >
                                <option value="">
                                  Default — {d?.strategy_name ?? strategyName(`catalog_${h}`)}
                                </option>
                                {strategies.map((s) => (
                                  <option key={s.strategy_id} value={s.strategy_id}>
                                    {s.name} (needs {s.min_history} bars)
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="py-1.5 pr-3">
                              <select
                                aria-label={`${h} blend strategy`}
                                value={choice.blend ?? ''}
                                onChange={(e) => setStrategy(h, { blend: e.target.value || null })}
                                className={`${inputClass} h-8`}
                              >
                                <option value="">None</option>
                                {strategies.map((s) => (
                                  <option key={s.strategy_id} value={s.strategy_id}>
                                    {s.name}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="py-1.5 pr-3 text-right font-mono text-[12px] text-muted">
                              {d?.holding_bars ?? FALLBACK_HOLDING[h] ?? '—'} bars
                            </td>
                            <td className="w-28 py-1.5 pr-3">
                              <PercentInput
                                id={`tp-${h}`}
                                value={settings.perHorizonExits ? exits.takeProfitPct : null}
                                onChange={(v) => setExit(h, { takeProfitPct: v })}
                                disabled={!settings.perHorizonExits}
                                min={0}
                                max={100}
                                step={0.5}
                                placeholder={tpPlaceholder != null ? (tpPlaceholder * 100).toFixed(1) : ''}
                              />
                            </td>
                            <td className="w-28 py-1.5">
                              <PercentInput
                                id={`sl-${h}`}
                                value={settings.perHorizonExits ? exits.stopLossPct : null}
                                onChange={(v) => setExit(h, { stopLossPct: v })}
                                disabled={!settings.perHorizonExits}
                                min={0}
                                max={100}
                                step={0.5}
                                placeholder={slPlaceholder != null ? (slPlaceholder * 100).toFixed(1) : ''}
                              />
                              <FieldError messages={rowErrors} />
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              ) : null}
              <FieldError messages={errorsFor('horizons')} />
              <p className="text-[11px] leading-snug text-muted">
                {settings.perHorizonExits
                  ? 'Every selected horizon needs both levels; 0% disables that level.'
                  : 'Exit levels come from the global take profit / stop loss under Trading rules.'}{' '}
                A blend averages the two strategies' scores with equal weight.
              </p>
            </div>
          </Disclosure>
        ) : null}

        <Disclosure
          title="Sizing & risk"
          badge={overrideCount ? `${overrideCount} changed` : undefined}
        >
          <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-3">
            <Field id="max-position" label="Max position" hint={HINTS.maxPosition}>
              <PercentInput
                id="max-position"
                value={settings.maxPosition}
                onChange={(v) => onSettingChange('maxPosition', v ?? 0.15)}
                min={1}
                max={100}
              />
            </Field>
            <Field id="gross-exposure" label="Gross exposure" hint={HINTS.grossExposure}>
              <PercentInput
                id="gross-exposure"
                value={settings.grossExposure}
                onChange={(v) => onSettingChange('grossExposure', v ?? 1)}
                min={1}
                max={500}
                step={5}
              />
            </Field>
            <Field
              id="target-vol"
              label="Target vol"
              hint={HINTS.targetVol}
              help="Annualized"
            >
              <PercentInput
                id="target-vol"
                value={settings.targetVolatility}
                onChange={(v) => onSettingChange('targetVolatility', v ?? 0.15)}
                min={1}
                max={100}
              />
            </Field>
          </div>
        </Disclosure>

        {mode === 'backtest' ? (
          <Disclosure
            title="Trading rules"
            forceOpen={errorsFor('takeProfitPct', 'stopLossPct', 'warmupBars').length > 0}
          >
            <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-3">
              <Field
                id="take-profit"
                label="Take profit"
                hint={HINTS.takeProfit}
                help={settings.perHorizonExits ? 'Overridden per horizon' : 'Blank = engine default'}
              >
                <PercentInput
                  id="take-profit"
                  value={settings.takeProfitPct}
                  onChange={(v) => onSettingChange('takeProfitPct', v)}
                  disabled={settings.perHorizonExits}
                  min={0}
                  max={100}
                  step={0.5}
                  placeholder="default"
                />
                <FieldError messages={errorsFor('takeProfitPct')} />
              </Field>
              <Field
                id="stop-loss"
                label="Stop loss"
                hint={HINTS.stopLoss}
                help={settings.perHorizonExits ? 'Overridden per horizon' : 'Blank = engine default'}
              >
                <PercentInput
                  id="stop-loss"
                  value={settings.stopLossPct}
                  onChange={(v) => onSettingChange('stopLossPct', v)}
                  disabled={settings.perHorizonExits}
                  min={0}
                  max={100}
                  step={0.5}
                  placeholder="default"
                />
                <FieldError messages={errorsFor('stopLossPct')} />
              </Field>
              <Field id="side-mode" label="Sides" hint={HINTS.sideMode}>
                <select
                  id="side-mode"
                  value={settings.sideMode ?? ''}
                  onChange={(e) => onSettingChange('sideMode', e.target.value || null)}
                  className={inputClass}
                >
                  <option value="">Engine default</option>
                  {sideModes.map((m) => (
                    <option key={m} value={m}>
                      {humanize(m)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field id="rebalance" label="Rebalance every" hint={HINTS.rebalanceEvery}>
                <NumberInput
                  id="rebalance"
                  value={settings.rebalanceEvery}
                  onChange={(v) => onSettingChange('rebalanceEvery', v)}
                  min={1}
                  max={63}
                  unit="days"
                  placeholder="default"
                />
              </Field>
              <Field
                id="warmup-bars"
                label="Warm-up"
                hint={HINTS.warmupBars}
                help="Bars of each ticker's own history"
              >
                <NumberInput
                  id="warmup-bars"
                  value={settings.warmupBars}
                  onChange={(v) => onSettingChange('warmupBars', v)}
                  min={meta?.limits?.min_warmup_bars ?? 20}
                  max={meta?.limits?.max_warmup_bars ?? 756}
                  unit="bars"
                  placeholder={defaultWarmup != null ? String(defaultWarmup) : 'default'}
                />
                <FieldError messages={errorsFor('warmupBars')} />
              </Field>
              <Field id="cost-bps" label="Transaction cost" hint={HINTS.costBps}>
                <NumberInput
                  id="cost-bps"
                  value={settings.costBps}
                  onChange={(v) => onSettingChange('costBps', v)}
                  min={0}
                  max={200}
                  step={0.5}
                  unit="bps"
                  placeholder="default"
                />
              </Field>
              <Field id="slippage-bps" label="Slippage" hint={HINTS.slippageBps}>
                <NumberInput
                  id="slippage-bps"
                  value={settings.slippageBps}
                  onChange={(v) => onSettingChange('slippageBps', v)}
                  min={0}
                  max={200}
                  step={0.5}
                  unit="bps"
                  placeholder="default"
                />
              </Field>
            </div>
          </Disclosure>
        ) : null}

        {shortWindow ? (
          <p className="rounded-md border border-amber-500/30 bg-amber-50/70 px-3 py-2 text-[13px] leading-relaxed text-ink">
            <span className="font-medium">Heads up:</span> signals need {warmup} bars of warmup, so
            a {settings.period} window leaves little tradeable history. Results will look flat.
            Prefer 3y or longer, or a custom window (warm-up is then loaded before the start date).
          </p>
        ) : null}

        {mode === 'backtest' ? (
          <ConfigSummary request={buildBacktestRequest(settings)} meta={meta} />
        ) : null}
      </div>

      <div className="flex flex-col gap-2 border-t border-line bg-fog/50 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5">
        <div className="order-2 flex flex-wrap items-center gap-3 text-xs text-muted sm:order-1">
          {blocked && !loading ? (
            <span role="status" className="text-rose" data-testid="run-blocked">
              {issues.length === 1
                ? `Fix before running: ${issues[0].message}`
                : `${issues.length} issues to fix before running — first: ${issues[0].message}`}
            </span>
          ) : (
            <span>
              {loading
                ? mode === 'agent'
                  ? `Proposing & scoring strategies… ${elapsed}s`
                  : `Fetching history & simulating… ${elapsed}s`
                : mode === 'backtest'
                  ? 'Equity curve, trades, risk & segments'
                  : mode === 'live'
                    ? 'Current conviction & weights'
                    : 'Discover, rank and catalog strategies'}
            </span>
          )}
          {overrideCount && !loading ? (
            <GhostButton onClick={onReset} title="Restore every control to its default">
              Reset
            </GhostButton>
          ) : null}
        </div>
        <div className="order-1 flex items-center gap-2 sm:order-2">
          {loading ? (
            <GhostButton onClick={onCancel}>Cancel</GhostButton>
          ) : null}
          <button
            type="button"
            onClick={onRun}
            disabled={loading || blocked}
            title={blocked ? 'Fix the highlighted settings first' : 'Run (⌘↵)'}
            className="inline-flex h-10 min-w-0 items-center justify-center gap-2 rounded-md bg-ink px-5 text-sm font-semibold text-fog transition hover:bg-teal disabled:cursor-not-allowed disabled:opacity-50 sm:min-w-[9.5rem]"
          >
            {loading ? (
              <span className="size-3.5 animate-spin rounded-full border-2 border-fog/25 border-t-fog" />
            ) : null}
            {loading ? 'Running…' : cta}
          </button>
        </div>
      </div>
    </section>
  )
}
