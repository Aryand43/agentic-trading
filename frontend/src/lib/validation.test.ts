import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, type DeskSettings } from '../hooks/useDeskSettings'
import type { DeskMeta } from '../types/pipeline'
import { parseIsoDate, validateSettings } from './validation'

const NOW = new Date('2025-06-15T12:00:00')

const meta = {
  limits: { min_warmup_bars: 20, max_warmup_bars: 756, min_window_calendar_days: 28, max_tickers: 30 },
  strategies: [
    { strategy_id: 'catalog_5d' },
    { strategy_id: 'catalog_10d' },
    { strategy_id: 'ts_momentum_vol' },
  ],
} as unknown as DeskMeta

function settings(patch: Partial<DeskSettings>): DeskSettings {
  return { ...DEFAULT_SETTINGS, horizons: ['5d', '10d'], ...patch }
}

function messages(s: DeskSettings, mode: 'backtest' | 'agent' | 'live' = 'backtest') {
  return validateSettings(s, mode, meta, NOW).map((i) => `${i.field}: ${i.message}`)
}

describe('parseIsoDate', () => {
  it('rejects impossible and malformed dates', () => {
    expect(parseIsoDate('2024-02-29')).not.toBeNull()
    expect(parseIsoDate('2023-02-29')).toBeNull()
    expect(parseIsoDate('06/01/2024')).toBeNull()
    expect(parseIsoDate(null)).toBeNull()
  })
})

describe('validateSettings', () => {
  it('accepts the defaults', () => {
    expect(messages(settings({}))).toEqual([])
  })

  it('checks the custom window', () => {
    expect(messages(settings({ windowMode: 'custom', startDate: null, endDate: null }))).toEqual([
      'startDate: Choose a start date.',
      'endDate: Choose an end date.',
    ])
    expect(
      messages(settings({ windowMode: 'custom', startDate: '2024-06-01', endDate: '2024-01-01' })),
    ).toContain('endDate: End date must be after the start date.')
    expect(
      messages(settings({ windowMode: 'custom', startDate: '2024-06-01', endDate: '2024-06-10' })),
    ).toContain('endDate: The window must span at least 28 calendar days.')
    expect(
      messages(settings({ windowMode: 'custom', startDate: '2025-01-01', endDate: '2025-07-01' })),
    ).toContain('endDate: End date cannot be in the future.')
    expect(
      messages(settings({ windowMode: 'custom', startDate: '2024-13-01', endDate: '2025-01-01' })),
    ).toContain('startDate: Start date must be a valid date (YYYY-MM-DD).')
  })

  it('ignores the window in preset mode and live mode', () => {
    expect(messages(settings({ windowMode: 'preset', startDate: 'garbage' }))).toEqual([])
    expect(
      messages(settings({ windowMode: 'custom', startDate: null, endDate: null }), 'live'),
    ).toEqual([])
  })

  it('applies the window rules to the agent too', () => {
    expect(
      messages(settings({ windowMode: 'custom', startDate: '2024-06-01', endDate: '2024-01-01' }), 'agent'),
    ).toEqual(['endDate: End date must be after the start date.'])
  })

  it('requires horizons and complete per-horizon exits', () => {
    expect(messages(settings({ horizons: [] }))).toContain('horizons: Select at least one horizon.')
    expect(
      messages(
        settings({
          perHorizonExits: true,
          horizonExits: { '5d': { takeProfitPct: 0.03, stopLossPct: 0.02 }, '10d': { takeProfitPct: 0.05, stopLossPct: null } },
        }),
      ),
    ).toEqual(['exit.10d: 10d: stop loss required.'])
    expect(
      messages(settings({ perHorizonExits: true, horizonExits: {} })),
    ).toEqual([
      'exit.5d: 5d: take profit and stop loss required.',
      'exit.10d: 10d: take profit and stop loss required.',
    ])
    expect(
      messages(
        settings({
          perHorizonExits: true,
          horizonExits: { '5d': { takeProfitPct: 2, stopLossPct: 0.02 }, '10d': { takeProfitPct: 0, stopLossPct: 0 } },
        }),
      ),
    ).toEqual(['exit.5d: 5d take profit must be between 0% and 100%.'])
  })

  it('checks warm-up bounds, strategies and tickers', () => {
    expect(messages(settings({ warmupBars: 5 }))).toEqual([
      'warmupBars: Warm-up must be a whole number of bars between 20 and 756.',
    ])
    expect(
      messages(settings({ horizonStrategies: { '5d': { primary: null, blend: 'catalog_5d' } } })),
    ).toEqual(['strategy.5d: 5d: the blend must differ from the primary strategy.'])
    expect(
      messages(settings({ horizonStrategies: { '10d': { primary: 'nope', blend: null } } })),
    ).toEqual(['strategy.10d: 10d: unknown strategy nope.'])
    expect(messages(settings({ tickers: ['AAPL', 'bad!'] }))).toEqual([
      'tickers: Invalid ticker symbol(s): bad!.',
    ])
    expect(messages(settings({ includeBaselines: true, baselines: [] }))).toEqual([
      'baselines: Select at least one baseline, or turn baselines off.',
    ])
  })
})
