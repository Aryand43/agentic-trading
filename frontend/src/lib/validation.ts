import type { DeskSettings } from '../hooks/useDeskSettings'
import type { DeskMeta, RunMode } from '../types/pipeline'
import { normalizeTicker } from './tickers'

export type ValidationIssue = { field: string; message: string }

const DAY_MS = 86_400_000

/** Strict YYYY-MM-DD → UTC midnight, or null (rejects 2024-02-30). */
export function parseIsoDate(value: string | null | undefined): Date | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const parsed = new Date(`${value}T00:00:00Z`)
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) return null
  return parsed
}

export function todayIso(now: Date = new Date()): string {
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${now.getFullYear()}-${month}-${day}`
}

export function defaultStrategyId(horizon: string): string {
  return `catalog_${horizon}`
}

function checkFraction(
  issues: ValidationIssue[],
  field: string,
  label: string,
  value: number | null | undefined,
) {
  if (value == null) return
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    issues.push({ field, message: `${label} must be between 0% and 100%.` })
  }
}

/** Same rules as `BacktestRequest` / `AgentRequest` on the backend, checked
 *  before the request is sent so the run button can explain itself. */
export function validateSettings(
  settings: DeskSettings,
  mode: RunMode,
  meta: DeskMeta | null,
  now: Date = new Date(),
): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  const push = (field: string, message: string) => issues.push({ field, message })

  const invalid = settings.tickers.filter((t) => {
    const parsed = normalizeTicker(t)
    return !parsed.ok || parsed.symbol !== t
  })
  if (invalid.length) push('tickers', `Invalid ticker symbol(s): ${invalid.join(', ')}.`)
  const maxTickers = meta?.limits?.max_tickers ?? 30
  if (settings.tickers.length > maxTickers) push('tickers', `At most ${maxTickers} tickers per run.`)

  if (mode !== 'live' && settings.windowMode === 'custom') {
    const start = parseIsoDate(settings.startDate)
    const end = parseIsoDate(settings.endDate)
    if (!settings.startDate) push('startDate', 'Choose a start date.')
    else if (!start) push('startDate', 'Start date must be a valid date (YYYY-MM-DD).')
    if (!settings.endDate) push('endDate', 'Choose an end date.')
    else if (!end) push('endDate', 'End date must be a valid date (YYYY-MM-DD).')
    if (start && end) {
      const minDays = meta?.limits?.min_window_calendar_days ?? 28
      if (start.getTime() >= end.getTime()) {
        push('endDate', 'End date must be after the start date.')
      } else if ((end.getTime() - start.getTime()) / DAY_MS < minDays) {
        push('endDate', `The window must span at least ${minDays} calendar days.`)
      }
      if ((settings.endDate as string) > todayIso(now)) {
        push('endDate', 'End date cannot be in the future.')
      }
    }
  }

  if (mode !== 'backtest') return issues

  if (!settings.horizons.length) push('horizons', 'Select at least one horizon.')
  if (settings.includeBaselines && !settings.baselines.length) {
    push('baselines', 'Select at least one baseline, or turn baselines off.')
  }
  checkFraction(issues, 'takeProfitPct', 'Take profit', settings.takeProfitPct)
  checkFraction(issues, 'stopLossPct', 'Stop loss', settings.stopLossPct)

  if (settings.perHorizonExits) {
    for (const horizon of settings.horizons) {
      const exits = settings.horizonExits[horizon]
      const missing = [
        exits?.takeProfitPct == null ? 'take profit' : null,
        exits?.stopLossPct == null ? 'stop loss' : null,
      ].filter(Boolean)
      if (missing.length) {
        push(`exit.${horizon}`, `${horizon}: ${missing.join(' and ')} required.`)
        continue
      }
      checkFraction(issues, `exit.${horizon}`, `${horizon} take profit`, exits?.takeProfitPct)
      checkFraction(issues, `exit.${horizon}`, `${horizon} stop loss`, exits?.stopLossPct)
    }
  }

  if (settings.warmupBars != null) {
    const min = meta?.limits?.min_warmup_bars ?? 20
    const max = meta?.limits?.max_warmup_bars ?? 756
    if (!Number.isInteger(settings.warmupBars) || settings.warmupBars < min || settings.warmupBars > max) {
      push('warmupBars', `Warm-up must be a whole number of bars between ${min} and ${max}.`)
    }
  }

  const known = meta?.strategies?.length ? new Set(meta.strategies.map((s) => s.strategy_id)) : null
  for (const horizon of settings.horizons) {
    const choice = settings.horizonStrategies[horizon]
    if (!choice) continue
    const primary = choice.primary ?? defaultStrategyId(horizon)
    if (known && !known.has(primary)) push(`strategy.${horizon}`, `${horizon}: unknown strategy ${primary}.`)
    if (choice.blend) {
      if (known && !known.has(choice.blend)) {
        push(`strategy.${horizon}`, `${horizon}: unknown strategy ${choice.blend}.`)
      } else if (choice.blend === primary) {
        push(`strategy.${horizon}`, `${horizon}: the blend must differ from the primary strategy.`)
      }
    }
  }

  return issues
}
