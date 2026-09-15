import { useState } from 'react'
import { humanize, num, pct } from '../lib/format'
import { GhostButton } from './ui'

const RULE_ORDER = [
  'side_mode',
  'rebalance_every',
  'take_profit_pct',
  'stop_loss_pct',
  'cost_bps',
  'slippage_bps',
  'signal_lag_bars',
  'entry_price_field',
  'long_threshold',
  'short_threshold',
  'max_position',
  'gross_exposure',
  'target_volatility',
  'max_leverage',
  'warmup_bars',
  'per_ticker_warmup',
  'initial_capital',
  'config_version',
]

/** Rendered as the per-horizon table instead of the generic grid. */
const STRUCTURED_RULES = new Set([
  'timing_notes',
  'horizons',
  'horizon_rules',
  'strategy_assignments',
  'resolved_horizons',
  'max_holding_bars',
])

type ResolvedHorizon = {
  take_profit_pct?: number
  stop_loss_pct?: number
  take_profit_source?: string
  stop_loss_source?: string
  holding_bars?: number
  strategy_id?: string
  strategy_name?: string
  strategy_version?: string
  min_history?: number
}

const PERCENT_RULES = new Set([
  'take_profit_pct',
  'stop_loss_pct',
  'long_threshold',
  'short_threshold',
  'max_position',
  'gross_exposure',
  'target_volatility',
])

function formatRule(key: string, value: unknown): string {
  if (value == null) return '—'
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  if (typeof value === 'number') {
    if (PERCENT_RULES.has(key)) return pct(value, 1)
    return Number.isInteger(value) ? String(value) : num(value)
  }
  if (Array.isArray(value)) return value.join(', ')
  if (typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>)
      .map(([k, v]) => `${k}:${v}`)
      .join(' ')
  }
  return humanize(String(value))
}

/** The rules the engine actually ran under, plus where it wrote its artifacts.
 *
 *  All of this came back on every response and was never displayed, so a run
 *  with defaulted trading rules was indistinguishable from one with overrides.
 */
export function RunManifest({
  runId,
  tradingRules = {},
  artifactPaths = {},
}: {
  runId?: string | null
  tradingRules?: Record<string, unknown>
  artifactPaths?: Record<string, string>
}) {
  const [copied, setCopied] = useState<string | null>(null)

  const copy = async (label: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(label)
      window.setTimeout(() => setCopied(null), 1500)
    } catch {
      /* clipboard blocked — the path is on screen either way */
    }
  }

  const keys = [
    ...RULE_ORDER.filter((k) => k in tradingRules),
    ...Object.keys(tradingRules).filter((k) => !RULE_ORDER.includes(k) && !STRUCTURED_RULES.has(k)),
  ]
  const timing = tradingRules.timing_notes as string | undefined
  const horizons = tradingRules.horizons as string[] | undefined
  const resolved = (tradingRules.resolved_horizons ?? {}) as Record<string, ResolvedHorizon>
  const paths = Object.entries(artifactPaths).filter(([k]) => k !== 'run_id')

  return (
    <div className="space-y-4">
      {runId ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-medium uppercase tracking-wide text-muted">Run ID</span>
          <code className="rounded bg-mist px-1.5 py-0.5 font-mono text-xs text-ink">{runId}</code>
          <GhostButton onClick={() => copy('run', runId)}>
            {copied === 'run' ? 'Copied' : 'Copy'}
          </GhostButton>
        </div>
      ) : null}

      {horizons?.length ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-medium uppercase tracking-wide text-muted">
            Horizons
          </span>
          {horizons.map((h) => (
            <span key={h} className="rounded bg-mist px-1.5 py-0.5 font-mono text-[11px] text-ink">
              {h}
            </span>
          ))}
        </div>
      ) : null}

      {Object.keys(resolved).length ? (
        <div className="overflow-x-auto" data-testid="resolved-horizons">
          <table className="w-full min-w-[640px] text-left text-[12px]">
            <thead>
              <tr className="border-b border-line text-[10px] uppercase tracking-wide text-muted">
                <th scope="col" className="pb-1 pr-3 font-medium">Horizon</th>
                <th scope="col" className="pb-1 pr-3 font-medium">Strategy</th>
                <th scope="col" className="pb-1 pr-3 font-medium">Version</th>
                <th scope="col" className="pb-1 pr-3 text-right font-medium">Holding</th>
                <th scope="col" className="pb-1 pr-3 text-right font-medium">Take profit</th>
                <th scope="col" className="pb-1 pr-3 text-right font-medium">Stop loss</th>
                <th scope="col" className="pb-1 text-right font-medium">Min history</th>
              </tr>
            </thead>
            <tbody className="font-mono tabular-nums">
              {Object.entries(resolved).map(([h, row]) => (
                <tr key={h} className="border-b border-line/60 last:border-0">
                  <td className="py-1 pr-3 text-ink">{h}</td>
                  <td className="py-1 pr-3 font-sans text-ink">{row.strategy_name ?? row.strategy_id ?? '—'}</td>
                  <td className="py-1 pr-3 text-muted">{row.strategy_version ?? '—'}</td>
                  <td className="py-1 pr-3 text-right">{row.holding_bars ?? '—'}</td>
                  <td className="py-1 pr-3 text-right">
                    {pct(row.take_profit_pct, 1)}
                    {row.take_profit_source ? <span className="text-muted"> ({row.take_profit_source})</span> : null}
                  </td>
                  <td className="py-1 pr-3 text-right">
                    {pct(row.stop_loss_pct, 1)}
                    {row.stop_loss_source ? <span className="text-muted"> ({row.stop_loss_source})</span> : null}
                  </td>
                  <td className="py-1 text-right">{row.min_history ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {keys.length ? (
        <dl className="grid grid-cols-2 gap-x-6 gap-y-2 sm:grid-cols-3 lg:grid-cols-4">
          {keys.map((key) => (
            <div key={key} className="min-w-0">
              <dt className="truncate text-[11px] uppercase tracking-wide text-muted">
                {humanize(key)}
              </dt>
              <dd className="font-mono text-[13px] tabular-nums text-ink">
                {formatRule(key, tradingRules[key])}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}

      {paths.length ? (
        <div>
          <p className="mb-1.5 text-[11px] font-medium uppercase tracking-wide text-muted">
            Artifacts on disk
          </p>
          <ul className="space-y-1">
            {paths.map(([key, path]) => (
              <li key={key} className="flex flex-wrap items-center gap-2 text-[12px]">
                <span className="w-24 shrink-0 text-muted">{humanize(key)}</span>
                <code className="min-w-0 flex-1 truncate font-mono text-[11px] text-ink" title={path}>
                  {path}
                </code>
                <GhostButton onClick={() => copy(key, path)}>
                  {copied === key ? 'Copied' : 'Copy'}
                </GhostButton>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {timing ? (
        <details className="rounded-lg border border-line bg-mist/40 px-3 py-2">
          <summary className="cursor-pointer text-xs font-medium text-muted hover:text-ink">
            Execution timing & look-ahead rules
          </summary>
          <p className="mt-2 text-[12px] leading-relaxed text-muted">{timing}</p>
        </details>
      ) : null}
    </div>
  )
}
