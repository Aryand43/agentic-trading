import type { DeskSettings } from '../hooks/useDeskSettings'
import type {
  AgentRequest,
  BacktestRequest,
  HorizonParamsRequest,
  StrategySelection,
} from '../types/pipeline'
import { defaultStrategyId } from './validation'

function windowFields(settings: DeskSettings) {
  const custom = settings.windowMode === 'custom'
  return {
    period: settings.period,
    start_date: custom ? settings.startDate : null,
    end_date: custom ? settings.endDate : null,
  }
}

export function horizonParamsFor(settings: DeskSettings): Record<string, HorizonParamsRequest> | null {
  if (!settings.perHorizonExits) return null
  return Object.fromEntries(
    settings.horizons.map((h) => [
      h,
      {
        take_profit_pct: settings.horizonExits[h]?.takeProfitPct ?? 0,
        stop_loss_pct: settings.horizonExits[h]?.stopLossPct ?? 0,
      },
    ]),
  )
}

export function strategiesFor(settings: DeskSettings): Record<string, StrategySelection[]> | null {
  const entries: [string, StrategySelection[]][] = []
  for (const horizon of settings.horizons) {
    const choice = settings.horizonStrategies[horizon]
    if (!choice || (!choice.primary && !choice.blend)) continue
    const primary = choice.primary ?? defaultStrategyId(horizon)
    const selections: StrategySelection[] = [{ strategy_id: primary }]
    if (choice.blend && choice.blend !== primary) selections.push({ strategy_id: choice.blend })
    entries.push([horizon, selections])
  }
  return entries.length ? Object.fromEntries(entries) : null
}

/** The exact payload POST /api/backtest receives — also what the config
 *  summary renders, so the screen and the request cannot disagree. */
export function buildBacktestRequest(settings: DeskSettings): BacktestRequest {
  return {
    tickers: settings.tickers.length ? settings.tickers : null,
    ...windowFields(settings),
    initial_capital: settings.initialCapital,
    max_position: settings.maxPosition,
    gross_exposure: settings.grossExposure,
    target_volatility: settings.targetVolatility,
    include_baselines: settings.includeBaselines,
    include_segments: settings.includeSegments,
    baselines: settings.baselines,
    take_profit_pct: settings.takeProfitPct,
    stop_loss_pct: settings.stopLossPct,
    side_mode: settings.sideMode,
    rebalance_every: settings.rebalanceEvery,
    cost_bps: settings.costBps,
    slippage_bps: settings.slippageBps,
    horizons: settings.horizons,
    horizon_params: horizonParamsFor(settings),
    strategies: strategiesFor(settings),
    warmup_bars: settings.warmupBars,
  }
}

export function buildAgentRequest(settings: DeskSettings): AgentRequest {
  return {
    tickers: settings.tickers.length ? settings.tickers : null,
    ...windowFields(settings),
    horizon: settings.horizon,
    n_iterations: settings.iterations,
    initial_capital: settings.initialCapital,
    seed_baselines: settings.seedBaselines,
  }
}
