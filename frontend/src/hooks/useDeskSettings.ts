import { useCallback, useEffect, useState } from 'react'
import { HORIZONS, type DeskMeta, type RunMode } from '../types/pipeline'

export type HorizonExitSetting = { takeProfitPct: number | null; stopLossPct: number | null }

/** `primary: null` means the horizon's catalog strategy; `blend` adds an
 *  equal-weight second strategy (a two-member ensemble). */
export type HorizonStrategySetting = { primary: string | null; blend: string | null }

/** Everything the control panel can set, in one object.
 *
 *  Fractions are stored the way the API wants them (0.15 = 15%); the panel
 *  handles the percent display. `null` means "let the backend decide", which
 *  is different from zero for the trading-rule overrides.
 */
export type DeskSettings = {
  tickers: string[]
  period: string
  windowMode: 'preset' | 'custom'
  startDate: string | null
  endDate: string | null
  initialCapital: number
  maxPosition: number
  grossExposure: number
  targetVolatility: number
  includeBaselines: boolean
  includeSegments: boolean
  baselines: string[]
  takeProfitPct: number | null
  stopLossPct: number | null
  sideMode: string | null
  rebalanceEvery: number | null
  costBps: number | null
  slippageBps: number | null
  horizons: string[]
  perHorizonExits: boolean
  horizonExits: Record<string, HorizonExitSetting>
  horizonStrategies: Record<string, HorizonStrategySetting>
  warmupBars: number | null
  horizon: string
  iterations: number
  seedBaselines: boolean
}

export const DEFAULT_SETTINGS: DeskSettings = {
  tickers: ['AAPL', 'MSFT', 'NVDA'],
  period: '3y',
  windowMode: 'preset',
  startDate: null,
  endDate: null,
  initialCapital: 10_000,
  maxPosition: 0.15,
  grossExposure: 1.0,
  targetVolatility: 0.15,
  includeBaselines: true,
  includeSegments: true,
  baselines: ['buy_and_hold', 'sma_cross'],
  takeProfitPct: null,
  stopLossPct: null,
  sideMode: null,
  rebalanceEvery: null,
  costBps: null,
  slippageBps: null,
  horizons: [...HORIZONS],
  perHorizonExits: false,
  horizonExits: {},
  horizonStrategies: {},
  warmupBars: null,
  horizon: '10d',
  iterations: 2,
  seedBaselines: true,
}

const STORAGE_KEY = 'agentic-trading.settings.v1'

function load(): DeskSettings {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return DEFAULT_SETTINGS
    const parsed = JSON.parse(raw) as Partial<DeskSettings>
    // Merge over defaults so a settings blob written by an older build never
    // leaves a field undefined.
    return { ...DEFAULT_SETTINGS, ...parsed }
  } catch {
    return DEFAULT_SETTINGS
  }
}

function sameList(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i])
}

export function useDeskSettings(meta: DeskMeta | null) {
  const [settings, setSettings] = useState<DeskSettings>(load)

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings))
    } catch {
      /* private browsing — settings just won't persist */
    }
  }, [settings])

  // Drop anything this backend doesn't actually support (e.g. a baseline,
  // horizon or strategy saved by a build that had it).
  useEffect(() => {
    if (!meta) return
    setSettings((prev) => {
      const baselines = prev.baselines.filter((b) => meta.baselines.includes(b))
      const horizon = meta.horizons.includes(prev.horizon) ? prev.horizon : meta.horizons[0]
      const period = meta.periods.includes(prev.period) ? prev.period : meta.periods[0]
      const sideMode =
        prev.sideMode && !meta.side_modes.includes(prev.sideMode) ? null : prev.sideMode
      const horizons = prev.horizons.filter((h) => meta.horizons.includes(h))
      const known = meta.strategies?.length
        ? new Set(meta.strategies.map((s) => s.strategy_id))
        : null
      let strategiesChanged = false
      const horizonStrategies: Record<string, HorizonStrategySetting> = {}
      for (const [h, choice] of Object.entries(prev.horizonStrategies)) {
        const primary = known && choice.primary && !known.has(choice.primary) ? null : choice.primary
        const blend = known && choice.blend && !known.has(choice.blend) ? null : choice.blend
        if (primary !== choice.primary || blend !== choice.blend) strategiesChanged = true
        horizonStrategies[h] = { primary, blend }
      }
      if (
        baselines.length === prev.baselines.length &&
        horizon === prev.horizon &&
        period === prev.period &&
        sideMode === prev.sideMode &&
        sameList(horizons, prev.horizons) &&
        !strategiesChanged
      ) {
        return prev
      }
      return {
        ...prev,
        baselines: baselines.length ? baselines : meta.baselines.slice(0, 2),
        horizon,
        period,
        sideMode,
        horizons,
        horizonStrategies,
      }
    })
  }, [meta])

  const update = useCallback(<K extends keyof DeskSettings>(key: K, value: DeskSettings[K]) => {
    setSettings((prev) => ({ ...prev, [key]: value }))
  }, [])

  const reset = useCallback(() => setSettings(DEFAULT_SETTINGS), [])

  /** Which advanced knobs differ from the backend defaults — the panel badges
   *  the collapsed sections with this so an override is never invisible. */
  const overrideCount = useCallback(
    (mode: RunMode): number => {
      let n = 0
      if (settings.maxPosition !== DEFAULT_SETTINGS.maxPosition) n += 1
      if (settings.grossExposure !== DEFAULT_SETTINGS.grossExposure) n += 1
      if (settings.targetVolatility !== DEFAULT_SETTINGS.targetVolatility) n += 1
      if (mode !== 'backtest') return n
      if (settings.takeProfitPct !== null) n += 1
      if (settings.stopLossPct !== null) n += 1
      if (settings.sideMode !== null) n += 1
      if (settings.rebalanceEvery !== null) n += 1
      if (settings.costBps !== null) n += 1
      if (settings.slippageBps !== null) n += 1
      if (settings.warmupBars !== null) n += 1
      return n
    },
    [settings],
  )

  return { settings, update, reset, overrideCount }
}
