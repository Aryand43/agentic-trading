import { Play } from 'lucide-react'
import { HINTS } from '../content/hints'
import type {
  DeskSettings,
  HorizonExitSetting,
  HorizonStrategySetting,
} from '../hooks/useDeskSettings'
import { horizonName, humanize } from '../lib/format'
import { seriesColor, seriesName } from '../lib/palette'
import { buildBacktestRequest } from '../lib/request'
import { todayIso, type ValidationIssue } from '../lib/validation'
import { HORIZONS, type DeskMeta, type RunMode } from '../types/pipeline'
import { ConfigSummary } from './ConfigSummary'
import { TickerInput } from './TickerInput'
import { Button } from '../lab/ui'
import {
  ChipGroup,
  DialogRow,
  Disclosure,
  Field,
  NumberInput,
  PercentInput,
  SegmentedControl,
  Toggle,
  inputClass,
  rowClass,
  tableClass,
  thClass,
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
  { id: 'live', label: 'Live book', hint: HINTS.modeLive },
  { id: 'agent', label: 'Discovery', hint: HINTS.modeAgent },
]

const FALLBACK_PERIODS = ['1y', '3y', '5y']
function FieldError({ messages }: { messages: string[] }) {
  if (!messages.length) return null
  return (
    <p role="alert" className="text-sm leading-snug text-down">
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
    { label: '3 stocks', tickers: meta?.default_tickers?.live ?? ['AAPL', 'MSFT', 'NVDA'] },
    {
      label: '6 stocks',
      tickers: meta?.default_tickers?.backtest ?? ['AAPL', 'MSFT', 'NVDA', 'AMZN', 'GOOGL', 'META'],
    },
    { label: `All ${universe.length || 15}`, tickers: universe },
  ].filter((p) => p.tickers.length)

  const cta = { backtest: 'Run backtest', live: 'Refresh live book', agent: 'Find strategies' }[mode]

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
  const ruleOverrides = [
    settings.takeProfitPct,
    settings.stopLossPct,
    settings.sideMode,
    settings.rebalanceEvery,
    settings.costBps,
    settings.slippageBps,
    settings.warmupBars,
  ].filter((v) => v != null).length

  return (
    <section aria-label="Settings" className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto px-6 pt-5">
        <SegmentedControl options={MODES} value={mode} onChange={onModeChange} ariaLabel="Mode" fill />

        <div className="mt-6 mb-6 flex flex-col gap-5">
          <Field
            id="tickers"
            label="Stocks"
            hint={HINTS.tickers}
            aside={`${settings.tickers.length} of ${meta?.limits?.max_tickers ?? 30}`}
          >
            <TickerInput
              id="tickers"
              tickers={settings.tickers}
              onChange={(t) => onSettingChange('tickers', t)}
              universe={universe}
              presets={presets}
              max={meta?.limits?.max_tickers ?? 30}
            />
            <FieldError messages={errorsFor('tickers')} />
          </Field>

          {research ? (
            <div className="flex flex-col gap-1.5">
              <p className="text-[15px] font-semibold">Period</p>
              <SegmentedControl
                fill
                ariaLabel="Period"
                value={custom ? 'custom' : settings.period}
                onChange={(id) => {
                  if (id === 'custom') return chooseCustomWindow()
                  onSettingChange('windowMode', 'preset')
                  onSettingChange('period', id)
                }}
                options={[
                  ...periods.map((id) => ({ id, label: id, hint: HINTS.period })),
                  { id: 'custom', label: 'Dates', hint: HINTS.customWindow },
                ]}
              />
              {custom ? (
                <div className="mt-2 grid grid-cols-2 gap-3">
                  {(
                    [
                      ['start-date', 'From', 'startDate', undefined, settings.endDate ?? today],
                      ['end-date', 'To', 'endDate', settings.startDate ?? undefined, today],
                    ] as const
                  ).map(([id, label, key, min, max]) => (
                    <div key={id}>
                      <label htmlFor={id} className="mb-1 block text-sm text-muted">
                        {label}
                      </label>
                      <input
                        id={id}
                        type="date"
                        value={settings[key] ?? ''}
                        min={min}
                        max={max}
                        aria-invalid={errorsFor(key).length > 0}
                        onChange={(e) => onSettingChange(key, e.target.value || null)}
                        className={`${inputClass} px-2!`}
                      />
                    </div>
                  ))}
                  <div className="col-span-2">
                    <FieldError messages={errorsFor('startDate', 'endDate')} />
                  </div>
                </div>
              ) : null}
              {shortWindow ? (
                <p className="text-sm leading-snug text-[#7a5a0c]">
                  Strategies need {warmup} days of prices before they can trade, so little of this
                  period is left. Choose 3y or longer.
                </p>
              ) : null}
            </div>
          ) : (
            <p className="text-[15px] leading-snug text-muted">
              Shows what the strategies would hold today, from each stock's latest closing price.
            </p>
          )}

          {research ? (
            <Field id="initial-capital" label="Starting capital" hint={HINTS.initialCapital}>
              <NumberInput
                id="initial-capital"
                value={settings.initialCapital}
                onChange={(v) => onSettingChange('initialCapital', v ?? 10_000)}
                min={100}
                step={500}
                unit="USD"
              />
            </Field>
          ) : null}

          {mode === 'agent' ? (
            <>
              <Field id="agent-horizon" label="Holding period" hint={HINTS.agentHorizon}>
                <select
                  id="agent-horizon"
                  value={settings.horizon}
                  onChange={(e) => onSettingChange('horizon', e.target.value)}
                  className={inputClass}
                >
                  {horizons.map((h) => (
                    <option key={h} value={h}>
                      {horizonName(h)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field id="agent-iters" label="New ideas to try" hint={HINTS.agentIters} aside="up to 5">
                <NumberInput
                  id="agent-iters"
                  value={settings.iterations}
                  onChange={(v) => onSettingChange('iterations', Math.max(1, Math.min(5, v ?? 2)))}
                  min={1}
                  max={5}
                />
              </Field>
              <Toggle
                checked={settings.seedBaselines}
                onChange={(v) => onSettingChange('seedBaselines', v)}
                label="Include starter strategies"
                hint={HINTS.seedBaselines}
              />
            </>
          ) : null}

          {mode === 'backtest' ? (
            <fieldset className="flex flex-col gap-2.5">
              <legend className="mb-2 text-[15px] font-semibold">Compare against</legend>
              {baselines.map((name) => (
                <Toggle
                  key={name}
                  checked={settings.includeBaselines && settings.baselines.includes(name)}
                  onChange={() => {
                    if (!settings.includeBaselines) onSettingChange('includeBaselines', true)
                    toggleBaseline(name)
                  }}
                  label={seriesName(name)}
                  color={seriesColor(name)}
                  hint={name === 'buy_and_hold' ? HINTS.buyAndHold : undefined}
                />
              ))}
              <FieldError messages={errorsFor('baselines')} />
            </fieldset>
          ) : null}
        </div>

        {mode === 'backtest' ? (
          <>
            <DialogRow
              title="Holding periods"
              value={
                settings.perHorizonExits
                  ? `${settings.horizons.length} of ${horizons.length}, own exits`
                  : settings.horizons.length === horizons.length
                    ? `All ${horizons.length}`
                    : `${settings.horizons.length} of ${horizons.length}`
              }
              description="Each holding period runs its own strategy, and the results are blended into one portfolio."
            >
              <div className="space-y-5">
                <ChipGroup
                  ariaLabel="Holding periods"
                  options={horizons}
                  selected={settings.horizons}
                  onToggle={toggleHorizon}
                  labelFor={horizonName}
                />
                <Toggle
                  checked={settings.perHorizonExits}
                  onChange={enablePerHorizonExits}
                  label="Set take-profit and stop-loss for each one"
                  hint={HINTS.perHorizonExits}
                />
                {settings.horizons.length ? (
                  <table className={tableClass} data-testid="horizon-table">
                    <thead>
                      <tr className={rowClass}>
                        <th scope="col" className={thClass}>Held for</th>
                        <th scope="col" className={thClass}>Strategy</th>
                        <th scope="col" className={thClass}>Blend with</th>
                        <th scope="col" className={thClass}>Take-profit</th>
                        <th scope="col" className={thClass}>Stop-loss</th>
                      </tr>
                    </thead>
                    <tbody>
                      {settings.horizons.map((h) => {
                        const d = horizonDefault(h)
                        const choice = strategyFor(h)
                        const exits = exitFor(h)
                        const tp = settings.takeProfitPct ?? d?.take_profit_pct
                        const sl = settings.stopLossPct ?? d?.stop_loss_pct
                        return (
                          <tr key={h} className={`${rowClass} align-top`}>
                            <td className="py-3 pr-4 font-semibold whitespace-nowrap">{horizonName(h)}</td>
                            <td className="w-[34%] py-2 pr-3">
                              <select
                                aria-label={`${h} strategy`}
                                value={choice.primary ?? ''}
                                onChange={(e) => setStrategy(h, { primary: e.target.value || null })}
                                className={inputClass}
                              >
                                <option value="">
                                  Default: {d?.strategy_name ?? strategyName(`catalog_${h}`)}
                                </option>
                                {strategies.map((s) => (
                                  <option key={s.strategy_id} value={s.strategy_id}>
                                    {s.name} (needs {s.min_history} days)
                                  </option>
                                ))}
                              </select>
                              <FieldError messages={errorsFor(`exit.${h}`, `strategy.${h}`)} />
                            </td>
                            <td className="w-[26%] py-2 pr-3">
                              <select
                                aria-label={`${h} blend strategy`}
                                value={choice.blend ?? ''}
                                onChange={(e) => setStrategy(h, { blend: e.target.value || null })}
                                className={inputClass}
                              >
                                <option value="">None</option>
                                {strategies.map((s) => (
                                  <option key={s.strategy_id} value={s.strategy_id}>
                                    {s.name}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="w-28 py-2 pr-3">
                              <PercentInput
                                id={`tp-${h}`}
                                ariaLabel={`${h} take-profit`}
                                value={settings.perHorizonExits ? exits.takeProfitPct : null}
                                onChange={(v) => setExit(h, { takeProfitPct: v })}
                                disabled={!settings.perHorizonExits}
                                step={0.5}
                                placeholder={tp != null ? (tp * 100).toFixed(1) : ''}
                              />
                            </td>
                            <td className="w-28 py-2">
                              <PercentInput
                                id={`sl-${h}`}
                                ariaLabel={`${h} stop-loss`}
                                value={settings.perHorizonExits ? exits.stopLossPct : null}
                                onChange={(v) => setExit(h, { stopLossPct: v })}
                                disabled={!settings.perHorizonExits}
                                step={0.5}
                                placeholder={sl != null ? (sl * 100).toFixed(1) : ''}
                              />
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                ) : null}
                <FieldError messages={errorsFor('horizons')} />
                <p className="text-sm leading-snug text-muted">
                  {settings.perHorizonExits
                    ? 'Every holding period needs both levels. 0% turns a level off.'
                    : 'Take-profit and stop-loss come from Trading rules.'}{' '}
                  A blend averages the two strategies with equal weight.
                </p>
              </div>
            </DialogRow>
            <FieldError messages={horizonErrors} />
          </>
        ) : null}

        {mode !== 'agent' ? (
          <Disclosure title="Position sizing" value={`${Math.round(settings.maxPosition * 100)}% max`}>
            <div className="flex flex-col gap-4">
              <Field id="max-position" label="Largest position" hint={HINTS.maxPosition}>
                <PercentInput
                  id="max-position"
                  value={settings.maxPosition}
                  onChange={(v) => onSettingChange('maxPosition', v ?? 0.15)}
                  min={1}
                />
              </Field>
              <Field id="gross-exposure" label="Total invested" hint={HINTS.grossExposure}>
                <PercentInput
                  id="gross-exposure"
                  value={settings.grossExposure}
                  onChange={(v) => onSettingChange('grossExposure', v ?? 1)}
                  min={1}
                  max={500}
                  step={5}
                />
              </Field>
              <Field id="target-vol" label="Target volatility a year" hint={HINTS.targetVol}>
                <PercentInput
                  id="target-vol"
                  value={settings.targetVolatility}
                  onChange={(v) => onSettingChange('targetVolatility', v ?? 0.15)}
                  min={1}
                />
              </Field>
            </div>
          </Disclosure>
        ) : null}

        {mode === 'backtest' ? (
          <>
            <Disclosure
              title="Trading rules"
              value={ruleOverrides ? `${ruleOverrides} changed` : 'Defaults'}
              forceOpen={errorsFor('takeProfitPct', 'stopLossPct', 'warmupBars').length > 0}
            >
              <div className="grid grid-cols-2 gap-x-3 gap-y-4">
                <Field id="take-profit" label="Take-profit" hint={HINTS.takeProfit}>
                  <PercentInput
                    id="take-profit"
                    value={settings.takeProfitPct}
                    onChange={(v) => onSettingChange('takeProfitPct', v)}
                    disabled={settings.perHorizonExits}
                    step={0.5}
                    placeholder="Default"
                  />
                  <FieldError messages={errorsFor('takeProfitPct')} />
                </Field>
                <Field id="stop-loss" label="Stop-loss" hint={HINTS.stopLoss}>
                  <PercentInput
                    id="stop-loss"
                    value={settings.stopLossPct}
                    onChange={(v) => onSettingChange('stopLossPct', v)}
                    disabled={settings.perHorizonExits}
                    step={0.5}
                    placeholder="Default"
                  />
                  <FieldError messages={errorsFor('stopLossPct')} />
                </Field>
                <Field id="cost-bps" label="Trading fee" hint={HINTS.costBps}>
                  <NumberInput
                    id="cost-bps"
                    value={settings.costBps}
                    onChange={(v) => onSettingChange('costBps', v)}
                    min={0}
                    max={200}
                    step={0.5}
                    unit="bps"
                    placeholder="Default"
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
                    placeholder="Default"
                  />
                </Field>
                <Field id="rebalance" label="Rebalance" hint={HINTS.rebalanceEvery}>
                  <NumberInput
                    id="rebalance"
                    value={settings.rebalanceEvery}
                    onChange={(v) => onSettingChange('rebalanceEvery', v)}
                    min={1}
                    max={63}
                    unit="days"
                    placeholder="Default"
                  />
                </Field>
                <Field id="warmup-bars" label="Warm-up" hint={HINTS.warmupBars}>
                  <NumberInput
                    id="warmup-bars"
                    value={settings.warmupBars}
                    onChange={(v) => onSettingChange('warmupBars', v)}
                    min={meta?.limits?.min_warmup_bars ?? 20}
                    max={meta?.limits?.max_warmup_bars ?? 756}
                    unit="days"
                    placeholder={defaultWarmup != null ? String(defaultWarmup) : 'Default'}
                  />
                </Field>
                <div className="col-span-2 empty:hidden">
                  <FieldError messages={errorsFor('warmupBars')} />
                </div>
                <div className="col-span-2">
                  <Toggle
                    checked={settings.includeSegments}
                    onChange={(v) => onSettingChange('includeSegments', v)}
                    label="Split results by market conditions"
                  />
                </div>
                <div className="col-span-2">
                  <Field id="side-mode" label="Direction" hint={HINTS.sideMode}>
                    <select
                      id="side-mode"
                      value={settings.sideMode ?? ''}
                      onChange={(e) => onSettingChange('sideMode', e.target.value || null)}
                      className={inputClass}
                    >
                      <option value="">Default</option>
                      {sideModes.map((m) => (
                        <option key={m} value={m}>
                          {humanize(m)}
                        </option>
                      ))}
                    </select>
                  </Field>
                </div>
              </div>
            </Disclosure>
            <DialogRow
              title="Full setup"
              value="Check"
              description="Exactly what will be sent when you press Run, with the defaults filled in."
            >
              <ConfigSummary request={buildBacktestRequest(settings)} meta={meta} />
            </DialogRow>
          </>
        ) : null}
        <div className="border-t border-line pb-4" />
      </div>

      <div className="border-t border-line px-6 py-4">
        {blocked && !loading ? (
          <p role="status" className="mb-3 text-sm leading-snug text-down" data-testid="run-blocked">
            {issues[0].message}
            {issues.length > 1 ? ` (${issues.length - 1} more to fix)` : ''}
          </p>
        ) : null}
        <Button
          onClick={loading ? onCancel : onRun}
          disabled={!loading && blocked}
          tone={loading ? 'line' : 'solid'}
          className="h-12 w-full"
        >
          {loading ? null : <Play className="size-4" fill="currentColor" aria-hidden />}
          {loading ? 'Cancel' : cta}
        </Button>
        <p className="mt-2 flex justify-between text-sm text-muted">
          <span>{loading ? `Running, ${elapsed}s` : 'Ctrl + Enter'}</span>
          {overrideCount && !loading ? (
            <button
              type="button"
              onClick={onReset}
              className="cursor-pointer rounded font-semibold outline-none hover:text-ink hover:underline focus-visible:ring-2 focus-visible:ring-ai/50"
            >
              Reset to defaults
            </button>
          ) : null}
        </p>
      </div>
    </section>
  )
}
