import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ControlPanel } from './ControlPanel'
import { DEFAULT_SETTINGS, type DeskSettings } from '../hooks/useDeskSettings'
import { validateSettings } from '../lib/validation'
import type { DeskMeta } from '../types/pipeline'

afterEach(cleanup)

const meta: DeskMeta = {
  version: '0.5.0',
  horizons: ['5d', '10d'],
  baselines: ['buy_and_hold'],
  side_modes: ['long_only', 'long_short'],
  periods: ['1y', '3y', '5y'],
  default_tickers: { live: ['AAPL'], backtest: ['AAPL'] },
  universe: ['AAPL', 'MSFT'],
  limits: { warmup_bars: 260, min_warmup_bars: 20, max_warmup_bars: 756, min_window_calendar_days: 28 },
  fields: [],
  llm_enabled: false,
  strategies: [
    {
      strategy_id: 'catalog_5d',
      name: 'Bollinger Band Volatility Squeeze',
      family: 'horizon_catalog',
      version: '1.0.0+a',
      description: '',
      rule: '',
      min_history: 130,
      recommended_horizons: ['5d'],
      params: {},
      param_specs: {},
    },
    {
      strategy_id: 'ts_momentum_vol',
      name: 'Time-series momentum (vol-scaled)',
      family: 'momentum',
      version: '1.0.0+b',
      description: '',
      rule: '',
      min_history: 148,
      recommended_horizons: ['10d'],
      params: {},
      param_specs: {},
    },
  ],
  horizon_defaults: [
    {
      horizon: '5d',
      holding_bars: 5,
      take_profit_pct: 0.08,
      stop_loss_pct: 0.04,
      strategy_id: 'catalog_5d',
      strategy_name: 'Bollinger Band Volatility Squeeze',
      min_history: 130,
    },
    {
      horizon: '10d',
      holding_bars: 10,
      take_profit_pct: 0.08,
      stop_loss_pct: 0.04,
      strategy_id: 'catalog_10d',
      strategy_name: 'SMA(10)/SMA(50) Momentum + RSI(14)',
      min_history: 50,
    },
  ],
}

function renderPanel(patch: Partial<DeskSettings>) {
  const settings = { ...DEFAULT_SETTINGS, horizons: ['5d', '10d'], ...patch }
  const issues = validateSettings(settings, 'backtest', meta, new Date('2025-06-15T12:00:00'))
  const onRun = vi.fn()
  render(
    <ControlPanel
      mode="backtest"
      onModeChange={() => {}}
      settings={settings}
      onSettingChange={() => {}}
      onReset={() => {}}
      overrideCount={0}
      meta={meta}
      loading={false}
      onRun={onRun}
      onCancel={() => {}}
      elapsed={0}
      issues={issues}
    />,
  )
  return { issues, onRun, run: screen.getByRole('button', { name: 'Run backtest' }) as HTMLButtonElement }
}

describe('ControlPanel', () => {
  it('blocks the run and explains an inverted date range', () => {
    const { run } = renderPanel({ windowMode: 'custom', startDate: '2024-06-01', endDate: '2024-01-01' })
    expect(screen.getAllByText('End date must be after the start date.').length).toBeGreaterThan(0)
    expect(run.disabled).toBe(true)
    expect(screen.getByTestId('run-blocked').textContent).toContain('End date must be after')
  })

  it('explains a holding period that is missing its exit levels', () => {
    const { run } = renderPanel({
      perHorizonExits: true,
      horizonExits: { '5d': { takeProfitPct: 0.03, stopLossPct: 0.02 } },
    })
    expect(screen.getByTestId('run-blocked').textContent).toContain('10d: take profit')
    fireEvent.click(screen.getByRole('button', { name: /Holding periods/ }))
    const table = screen.getByTestId('horizon-table')
    expect(within(table).getByText('10d: take profit and stop loss required.')).toBeTruthy()
    expect(run.disabled).toBe(true)
  })

  it('summarises the configuration that will be sent', () => {
    const { run, issues } = renderPanel({
      windowMode: 'custom',
      startDate: '2024-01-02',
      endDate: '2024-12-31',
      perHorizonExits: true,
      horizonExits: {
        '5d': { takeProfitPct: 0.03, stopLossPct: 0.02 },
        '10d': { takeProfitPct: 0, stopLossPct: 0.05 },
      },
      horizonStrategies: { '10d': { primary: 'ts_momentum_vol', blend: null } },
      warmupBars: 120,
    })
    expect(issues).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: /Full setup/ }))
    const summary = screen.getByTestId('config-summary')
    expect(summary.textContent).toContain('2024-01-02 to 2024-12-31')
    expect(summary.textContent).toContain('120 days per stock, loaded before start')
    expect(summary.textContent).toContain('Time-series momentum (vol-scaled)')
    expect(summary.textContent).toContain('3.0%')
    expect(summary.textContent).toContain('off')
    expect(run.disabled).toBe(false)
  })
})
