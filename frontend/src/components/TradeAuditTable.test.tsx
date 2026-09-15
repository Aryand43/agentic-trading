import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { TradeAuditTable } from './TradeAuditTable'
import type { TradeAuditRow } from '../types/pipeline'

afterEach(cleanup)

const trades: TradeAuditRow[] = [
  {
    trade_id: 'a',
    ticker: 'AAPL',
    signal_date: '2024-01-02',
    signal_horizon: '5d',
    signal_value: 0.4,
    signal_side: 'buy',
    entry_date: '2024-01-03',
    entry_price: 10,
    exit_date: '2024-01-08',
    exit_price: 11,
    position_direction: 'long',
    exit_reason: 'horizon_end',
    net_pnl: 1,
    return: 0.1,
  },
  {
    trade_id: 'b',
    ticker: 'NVDA',
    signal_date: '2024-01-02',
    signal_horizon: '10d',
    signal_value: -0.5,
    signal_side: 'sell',
    entry_date: '2024-01-03',
    entry_price: 20,
    exit_date: '2024-01-06',
    exit_price: 18,
    position_direction: 'short',
    exit_reason: 'take_profit',
    net_pnl: 2,
    return: 0.1,
  },
]

const provenanceTrade: TradeAuditRow = {
  trade_id: 'c',
  ticker: 'STFS',
  signal_date: '2025-10-29',
  signal_horizon: '5d',
  signal_value: 0.3,
  signal_side: 'buy',
  entry_date: '2025-10-30',
  entry_price: 4.1,
  entry_price_source: 'open',
  exit_date: '2025-11-05',
  exit_price: 4.3,
  exit_price_source: 'close',
  position_direction: 'long',
  exit_reason: 'end_of_data',
  net_pnl: 3.2,
  return: 0.05,
  strategy_id: 'ensemble(ts_momentum_vol+zscore_mean_reversion)',
  strategy_name: 'Ensemble: Time-series momentum (vol-scaled) + Z-score mean reversion (Bollinger)',
  strategy_version: '1.0.0+abcd1234',
  aggregation_rule: 'weighted_mean',
  components: [
    {
      strategy_id: 'ts_momentum_vol',
      strategy_name: 'Time-series momentum (vol-scaled)',
      weight: 0.5,
      score: 0.7,
      status: 'ok',
      contribution: 0.35,
    },
    {
      strategy_id: 'zscore_mean_reversion',
      strategy_name: 'Z-score mean reversion (Bollinger)',
      weight: 0.5,
      score: -0.1,
      status: 'ok',
      contribution: -0.05,
    },
  ],
  holding_bars: 5,
  planned_exit_date: '2025-11-05',
  bars_held: 5,
  signal_lag_bars: 1,
  take_profit_pct: 0.03,
  stop_loss_pct: 0.02,
  sizing: {
    method: 'inverse_vol_target_vol',
    volatility: 1.2,
    position_cap_binding: true,
    max_position: 0.15,
    vol_scale: 0.8,
    leverage_capped: false,
    sleeve_weight: 0.06,
    equity_at_signal: 10_500,
  },
}

describe('TradeAuditTable', () => {
  it('renders trade rows and filters by ticker', () => {
    render(<TradeAuditTable trades={trades} />)
    const table = screen.getByTestId('trade-audit-table')
    expect(table.textContent).toContain('AAPL')
    expect(table.textContent).toContain('NVDA')
    fireEvent.change(screen.getByLabelText('Filter ticker'), { target: { value: 'AAPL' } })
    expect(table.textContent).toContain('AAPL')
    expect(table.textContent).not.toContain('NVDA')
  })

  it('labels exit reasons distinctly and filters from the breakdown chips', () => {
    render(<TradeAuditTable trades={[...trades, provenanceTrade]} />)
    const table = screen.getByTestId('trade-audit-table')
    expect(table.textContent).toContain('Horizon (time) exit')
    expect(table.textContent).toContain('Take-profit')
    expect(table.textContent).toContain('End-of-backtest liquidation')
    const chips = screen.getByRole('group', { name: 'Exits by reason' })
    fireEvent.click(within(chips).getByText('Take-profit'))
    expect(table.textContent).toContain('NVDA')
    expect(table.textContent).not.toContain('AAPL')
  })

  it('shows strategy provenance, ensemble constituents and the sizing decision', () => {
    render(<TradeAuditTable trades={[...trades, provenanceTrade]} />)
    fireEvent.change(screen.getByLabelText('Filter strategy'), {
      target: { value: 'ensemble(ts_momentum_vol+zscore_mean_reversion)' },
    })
    const table = screen.getByTestId('trade-audit-table')
    expect(table.textContent).toContain('STFS')
    expect(table.textContent).not.toContain('NVDA')

    fireEvent.click(within(table).getByText('STFS'))
    const detail = screen.getByTestId('trade-detail')
    expect(detail.textContent).toContain('1.0.0+abcd1234')
    expect(detail.textContent).toContain('Weighted mean')
    expect(detail.textContent).toContain('15% · binding')
    expect(detail.textContent).toContain('$10,500.00')
    expect(detail.textContent).toContain('3.0% → —')
    const components = within(detail).getByTestId('signal-components')
    expect(components.textContent).toContain('Time-series momentum (vol-scaled)')
    expect(components.textContent).toContain('Z-score mean reversion (Bollinger)')
    expect(components.textContent).toContain('+0.350')
  })
})
