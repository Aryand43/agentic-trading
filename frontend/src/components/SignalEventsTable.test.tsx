import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { SignalEventsTable } from './SignalEventsTable'
import type { SignalEventRow } from '../types/pipeline'

const events: SignalEventRow[] = [
  {
    date: '2025-01-02',
    ticker: 'AAPL',
    horizon: '5d',
    signal_value: 0.4,
    signal_side: 'buy',
    status: 'traded',
    strategy_id: 'catalog_5d',
    strategy_name: 'Bollinger Band Volatility Squeeze',
    strategy_version: '1.0.0+aaaa',
    trade_id: 'bt-1-000001',
    bars_available: 400,
    min_history: 130,
  },
  {
    date: '2025-01-02',
    ticker: 'STFS',
    horizon: '5d',
    signal_value: 0,
    signal_side: 'neutral',
    status: 'suppressed_warmup',
    strategy_id: 'catalog_5d',
    strategy_name: 'Bollinger Band Volatility Squeeze',
    detail: '58 bars of own price history; warm-up needs 261',
    bars_available: 58,
    min_history: 130,
  },
]

describe('SignalEventsTable', () => {
  it('shows why each signal did or did not trade', () => {
    render(<SignalEventsTable events={events} />)
    const table = screen.getByTestId('signal-events-table')
    expect(table.textContent).toContain('Traded')
    expect(table.textContent).toContain('Suppressed: warm-up')
    expect(table.textContent).toContain('Bollinger Band Volatility Squeeze')

    const outcomes = screen.getByRole('group', { name: 'Signal outcomes' })
    fireEvent.click(within(outcomes).getByText('Suppressed: warm-up'))
    expect(table.textContent).toContain('STFS')
    expect(table.textContent).not.toContain('AAPL')

    fireEvent.click(within(table).getByText('STFS'))
    const detail = screen.getByTestId('signal-detail')
    expect(detail.textContent).toContain('warm-up needs 261')
    expect(detail.textContent).toContain('58 bars (strategy needs 130)')
  })
})
