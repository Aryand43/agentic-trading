import { horizonName, pct } from '../lib/format'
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
    ? 'Set for each holding period'
    : request.take_profit_pct != null || request.stop_loss_pct != null
      ? 'Same for all'
      : 'Default'

  const facts: [string, string][] = [
    ['Window', custom ? `${request.start_date} to ${request.end_date}` : `last ${request.period}`],
    ['Warm-up', `${warmup} days per stock${custom ? ', loaded before start' : ', taken from the window'}`],
    ['Stocks', request.tickers?.length ? request.tickers.join(', ') : 'Default'],
    ['Execution', 'Signal at the close, trade at the next open'],
    ['Sides', request.side_mode ?? 'Default'],
    ['Rebalance', request.rebalance_every ? `every ${request.rebalance_every} days` : 'Default'],
    [
      'Costs',
      request.cost_bps == null && request.slippage_bps == null
        ? 'Default'
        : `${request.cost_bps ?? 'default'} bps + ${request.slippage_bps ?? 'default'} bps slippage`,
    ],
    ['Exits', exitSource],
  ]

  return (
    <div className="" data-testid="config-summary">
      <dl className="mt-2 grid grid-cols-1 gap-x-4 gap-y-3 text-[15px] sm:grid-cols-2 lg:grid-cols-4">
        {facts.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-sm text-muted">{label}</dt>
            <dd className="font-semibold text-ink" title={value}>
              {value}
            </dd>
          </div>
        ))}
      </dl>
      {horizons.length ? (
        <div className="mt-6 overflow-x-auto">
          <table className="w-full min-w-[540px] text-left text-[15px]">
            <thead>
              <tr className="border-b border-line text-sm text-muted">
                <th scope="col" className="pb-1 pr-3 font-medium">
                  Held for
                </th>
                <th scope="col" className="pb-1 pr-3 font-medium">
                  Strategy
                </th>
                <th scope="col" className="pb-1 pr-3 text-right font-medium">
                  Days held
                </th>
                <th scope="col" className="pb-1 pr-3 text-right font-medium">
                  Take profit
                </th>
                <th scope="col" className="pb-1 text-right font-medium">
                  Stop loss
                </th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {horizons.map((h) => {
                const d = defaults.get(h)
                const selected = request.strategies?.[h]
                const strategy = selected?.length
                  ? selected.map((s) => strategyName(s.strategy_id)).join(' + ')
                  : strategyName(d?.strategy_id ?? defaultStrategyId(h))
                const tp =
                  request.horizon_params?.[h]?.take_profit_pct ??
                  request.take_profit_pct ??
                  d?.take_profit_pct
                const sl =
                  request.horizon_params?.[h]?.stop_loss_pct ?? request.stop_loss_pct ?? d?.stop_loss_pct
                return (
                  <tr key={h} className="border-b border-line last:border-0">
                    <td className="py-1 pr-3 text-ink">{horizonName(h)}</td>
                    <td className="max-w-[18rem] truncate py-1 pr-3" title={strategy}>
                      {strategy}
                    </td>
                    <td className="py-1 pr-3 text-right">{d?.holding_bars ?? FALLBACK_HOLDING[h] ?? '—'}</td>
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
