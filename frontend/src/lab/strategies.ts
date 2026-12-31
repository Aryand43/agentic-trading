import type { Idea, PlayerId, SeriesId } from './types'

export const PLAYERS: PlayerId[] = ['llm', 'random_search', 'rule_tweak']

export const SERIES: Record<SeriesId, { name: string; short: string; color: string }> = {
  llm: { name: 'AI agent', short: 'AI agent', color: 'var(--color-ai)' },
  random_search: { name: 'Random picker', short: 'Random', color: 'var(--color-random)' },
  rule_tweak: { name: 'Rule tweaker', short: 'Rule tweaker', color: 'var(--color-tweak)' },
  market: { name: 'Market', short: 'Market', color: 'var(--color-market)' },
}

/** The first four ideas are the same for every player. */
export const STARTERS = 4
export const TOTAL_IDEAS = 24

type Describe = (p: Record<string, number>) => { name: string; detail: string }

/** Plain-language names for the strategy templates in src/agents/horizon_agent.py. */
const TEMPLATES: Record<string, Describe> = {
  buy_and_hold: () => ({ name: 'Buy and hold', detail: 'Buy every stock and keep it.' }),
  sma_cross: () => ({
    name: 'Average crossover',
    detail: 'Buy when the 10-day average is above the 50-day average, and sell when it is below.',
  }),
  rsi_mean_reversion: () => ({
    name: 'Oversold bounce',
    detail: 'Buy stocks that look oversold on RSI, and sell ones that look overbought.',
  }),
  momentum_20d: () => ({ name: '20-day trend', detail: 'Follow the direction of the last 20 days.' }),
  sma_rsi: (p) => ({
    name: `${p.fast} and ${p.slow}-day averages with RSI`,
    detail: `Follow the trend when the ${p.fast}-day average crosses the ${p.slow}-day one, adjusted by a ${p.rsi_period}-day RSI.`,
  }),
  bollinger_squeeze: (p) => ({
    name: `Breakout after a quiet ${p.window} days`,
    detail: 'Wait for prices to go unusually calm, then follow the breakout.',
  }),
  reversal: (p) => ({
    name: `Bet against the last ${p.lookback} days`,
    detail: `Buy what just fell unusually far and sell what just rose, compared with its normal moves over ${p.z_window} days.`,
  }),
  momentum_skip: (p) => ({
    name: `${p.form}-day trend, skipping the last ${p.skip}`,
    detail: `Follow the ${p.form}-day trend, but ignore the most recent ${p.skip} days.`,
  }),
  ts_momentum_vol: (p) => ({
    name: `${p.lookback}-day trend, scaled by volatility`,
    detail: `Follow the ${p.lookback}-day trend, with smaller bets on jumpy stocks.`,
  }),
  zscore_mean_reversion: (p) => ({
    name: `Snap back to the ${p.window}-day average`,
    detail: `Buy what fell far below its ${p.window}-day average, and sell what rose far above it.`,
  }),
}

export const describeIdea = (idea: Idea) => describeStrategy(idea[0], idea[1])

export function describeStrategy(
  template: string,
  params: Record<string, number>,
): { name: string; detail: string } {
  const rounded = Object.fromEntries(
    Object.entries(params).map(([k, v]) => [k, Math.abs(v) >= 5 ? Math.round(v) : v]),
  )
  return TEMPLATES[template]?.(rounded) ?? { name: template.replaceAll('_', ' '), detail: '' }
}

export const EXIT_REASON: Record<string, { short: string; long: string }> = {
  stop_loss: { short: 'hit its stop-loss', long: 'it hit its stop-loss' },
  take_profit: { short: 'hit its profit target', long: 'it hit its profit target' },
  horizon_end: { short: 'held for the planned 10 days', long: 'it reached its planned 10 days' },
  rebalance: { short: 'closed when the signal changed', long: 'the signal changed' },
  end_of_data: { short: 'closed on the last day', long: 'the test ended' },
}
