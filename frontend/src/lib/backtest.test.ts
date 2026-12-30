import { expect, it } from 'vitest'
import type { BacktestResult, MetricsBlock, TradeAuditRow } from '../types/pipeline'
import { exitTotals, headline, subline } from './backtest'

const metrics = (total_return: number) =>
  ({ total_return, start_equity: 10_000, final_equity: 10_000 * (1 + total_return) }) as MetricsBlock
const run = (own: number, ...others: number[]) => ({
  metrics: metrics(own),
  baselines: Object.fromEntries(others.map((r, i) => [`b${i}`, metrics(r)])),
})
const trade = (exit_reason: string, net_pnl: number) => ({ exit_reason, net_pnl }) as TradeAuditRow

it('says how the run compares', () => {
  expect(headline(run(-0.228, -0.224, -0.018))).toBe('Down 22.8%, and behind both comparisons')
  expect(headline(run(0.1, 0.05))).toBe('Up 10.0%, and ahead of the comparison')
  expect(headline(run(0.1, 0.05, 0.2, 0.3))).toBe('Up 10.0%, and ahead of 1 of 3 comparisons')
  expect(headline(run(0))).toBe('Flat')
})

it('totals profit by exit, leaving out orders that never filled', () => {
  const totals = exitTotals([trade('stop_loss', -30), trade('take_profit', 10), trade('stop_loss', -5), trade('rejected', 0)])
  expect(totals.map((t) => [t.reason, t.count, t.profit])).toEqual([
    ['stop_loss', 2, -35],
    ['take_profit', 1, 10],
  ])
})

it('only blames stop-losses when every trade is loaded', () => {
  const bt = {
    ...run(-0.1),
    window: { start: '2024-01-02', end: '2024-12-31', n_days: 250 },
    trades: [trade('stop_loss', -1500), trade('take_profit', 500)],
  } as unknown as BacktestResult
  expect(subline(bt)).toContain('Stop-losses cost $1,500, more than every other exit earned.')
  expect(subline({ ...bt, trades_truncated: true })).not.toContain('Stop-losses')
})
