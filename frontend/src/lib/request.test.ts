import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '../hooks/useDeskSettings'
import { buildAgentRequest, buildBacktestRequest } from './request'
import { normalizeTicker } from './tickers'

describe('buildBacktestRequest', () => {
  it('sends dates only for a custom window', () => {
    const preset = buildBacktestRequest({ ...DEFAULT_SETTINGS, startDate: '2024-01-01', endDate: '2024-06-01' })
    expect(preset.start_date).toBeNull()
    expect(preset.period).toBe('3y')

    const custom = buildBacktestRequest({
      ...DEFAULT_SETTINGS,
      windowMode: 'custom',
      startDate: '2024-01-01',
      endDate: '2024-06-01',
    })
    expect(custom.start_date).toBe('2024-01-01')
    expect(custom.end_date).toBe('2024-06-01')
    expect(buildAgentRequest({ ...DEFAULT_SETTINGS, windowMode: 'custom', startDate: '2024-01-01', endDate: '2024-06-01' }).start_date).toBe('2024-01-01')
  })

  it('includes per-horizon exits only when enabled, for selected horizons only', () => {
    const base = {
      ...DEFAULT_SETTINGS,
      horizons: ['5d', '10d'],
      horizonExits: {
        '5d': { takeProfitPct: 0.03, stopLossPct: 0.02 },
        '10d': { takeProfitPct: 0.06, stopLossPct: 0.03 },
        '3m': { takeProfitPct: 0.2, stopLossPct: 0.1 },
      },
    }
    expect(buildBacktestRequest(base).horizon_params).toBeNull()
    expect(buildBacktestRequest({ ...base, perHorizonExits: true }).horizon_params).toEqual({
      '5d': { take_profit_pct: 0.03, stop_loss_pct: 0.02 },
      '10d': { take_profit_pct: 0.06, stop_loss_pct: 0.03 },
    })
  })

  it('builds strategy selections, defaulting the primary to the catalog strategy', () => {
    const request = buildBacktestRequest({
      ...DEFAULT_SETTINGS,
      horizons: ['5d', '10d', '1m'],
      horizonStrategies: {
        '5d': { primary: null, blend: 'zscore_mean_reversion' },
        '10d': { primary: 'ts_momentum_vol', blend: null },
        '1m': { primary: null, blend: null },
      },
    })
    expect(request.strategies).toEqual({
      '5d': [{ strategy_id: 'catalog_5d' }, { strategy_id: 'zscore_mean_reversion' }],
      '10d': [{ strategy_id: 'ts_momentum_vol' }],
    })
    expect(buildBacktestRequest(DEFAULT_SETTINGS).strategies).toBeNull()
  })
})

describe('normalizeTicker', () => {
  it('mirrors the backend normalization', () => {
    const ok = (raw: string) => {
      const parsed = normalizeTicker(raw)
      return parsed.ok ? parsed.symbol : `error: ${parsed.error}`
    }
    expect(ok('stfs')).toBe('STFS')
    expect(ok('$STFS')).toBe('STFS')
    expect(ok('NASDAQ:STFS')).toBe('STFS')
    expect(ok('STFS.O')).toBe('STFS')
    expect(ok('brk.b')).toBe('BRK-B')
    expect(ok('VOD.L')).toBe('VOD.L')
    expect(ok('LSE:VOD')).toMatch(/^error/)
    expect(ok('^GSPC')).toMatch(/^error/)
    expect(ok('TOOLONGSYM')).toMatch(/^error/)
    expect(ok('BTC-USD')).toMatch(/^error/)
  })
})
