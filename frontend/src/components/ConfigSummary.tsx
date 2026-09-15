import { pct } from '../lib/format'
import { defaultStrategyId } from '../lib/validation'
import type { BacktestRequest, DeskMeta } from '../types/pipeline'

const FALLBACK_HOLDING: Record<string, number> = {
  '1d': 1,
  '3d': 3,
  '5d': 5,
  '10d': 10,
  '15d': 15,
  '1m': 21,
  '3m': 63,
}

function level(value: number | null | undefined): string {
  if (value == null) return '—'
  return value === 0 ? 'off' : pct(value, 1)
}

/** Renders the request that Run will send, so what is on screen is exactly
 *  what the engine receives — including values the backend fills in. */
export function ConfigSummary({ request, meta }: { request: BacktestRequest; meta: DeskMeta | null }) {
  const horizons = request.horizons ?? meta?.horizons ?? []
  const defaults = new Map((meta?.horizon_defaults ?? []).map((d) => [d.horizon, d]))
  const names = new Map((meta?.strategies ?? []).map((s) => [s.strategy_id, s.name]))
  const strategyName = (id: string) => names.get(id) ?? id
  const custom = Boolean(request.start_date && request.end_date)
  const warmup = request.warmup_bars ?? meta?.limits?.warmup_bars ?? 260
  const exitSource = request.horizon_params
    ? 'per horizon'
    : request.take_profit_pct != null || request.stop_loss_pct != null
      ? 'global override'
      : 'engine default'

  const facts: [string, string][] = [
    ['Window', custom ? `${request.start_date} → ${request.end_date}` : `last ${request.period}`],
    [
      'Warm-up',
      `${warmup} bars per ticker${custom ? ', loaded before start' : ', taken from the window'}`,
    ],
    ['Universe', request.tickers?.length ? request.tickers.join(', ') : 'backend default'],
    ['Execution', 'signal at close T → fill at T+1 open'],
    ['Sides', request.side_mode ?? 'engine default'],
    ['Rebalance', request.rebalance_every ? `every ${request.rebalance_every} days` : 'engine default'],
    [
      'Costs',
      request.cost_bps == null && request.slippage_bps == null
        ? 'engine default'
        : `${request.cost_bps ?? 'default'} bps + ${request.slippage_bps ?? 'default'} bps slippage`,
    ],
    ['Exits', exitSource],
  ]

  return (
    <div className="rounded-lg border border-line bg-fog/40 px-3 py-3" data-testid="config-summary">
      <p className="text-[11px] font-medium uppercase tracking-[0.08em] text-muted">
        Active configuration
      </p>
      <dl className="mt-2 grid grid-cols-1 gap-x-4 gap-y-1 text-[12px] sm:grid-cols-2 lg:grid-cols-4">
        {facts.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-[10px] uppercase tracking-wide text-muted">{label}</dt>
            <dd className="truncate font-mono text-ink" title={value}>
              {value}
            </dd>
          </div>
        ))}
      </dl>
      {horizons.length ? (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[540px] text-left text-[12px]">
            <thead>
              <tr className="border-b border-line text-[10px] uppercase tracking-wide text-muted">
                <th scope="col" className="pb-1 pr-3 font-medium">Horizon</th>
                <th scope="col" className="pb-1 pr-3 font-medium">Strategy</th>
                <th scope="col" className="pb-1 pr-3 text-right font-medium">Holding</th>
                <th scope="col" className="pb-1 pr-3 text-right font-medium">Take profit</th>
                <th scope="col" className="pb-1 text-right font-medium">Stop loss</th>
              </tr>
            </thead>
            <tbody className="font-mono tabular-nums">
              {horizons.map((h) => {
                const d = defaults.get(h)
                const selected = request.strategies?.[h]
                const strategy = selected?.length
                  ? selected.map((s) => strategyName(s.strategy_id)).join(' + ')
                  : strategyName(d?.strategy_id ?? defaultStrategyId(h))
                const tp = request.horizon_params?.[h]?.take_profit_pct ?? request.take_profit_pct ?? d?.take_profit_pct
                const sl = request.horizon_params?.[h]?.stop_loss_pct ?? request.stop_loss_pct ?? d?.stop_loss_pct
                return (
                  <tr key={h} className="border-b border-line/60 last:border-0">
                    <td className="py-1 pr-3 text-ink">{h}</td>
                    <td className="max-w-[18rem] truncate py-1 pr-3 font-sans" title={strategy}>
                      {strategy}
                    </td>
                    <td className="py-1 pr-3 text-right">
                      {d?.holding_bars ?? FALLBACK_HOLDING[h] ?? '—'} bars
                    </td>
                    <td className="py-1 pr-3 text-right">{level(tp)}</td>
                    <td className="py-1 text-right">{level(sl)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  )
}
