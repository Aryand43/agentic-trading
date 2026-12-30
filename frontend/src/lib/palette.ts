import { humanize } from './format'

/** Chart colors.
 *
 *  Both sets were checked with the data-viz validator (lightness band, chroma
 *  floor, adjacent-pair CVD separation, normal-vision floor, contrast) rather
 *  than picked by eye. The previous baseline colors were two near-identical
 *  stones (#78716c / #57534e) that were indistinguishable in the legend.
 *
 *  Colors follow the *entity*, not its rank, so filtering series never
 *  repaints the survivors.
 */

/** Equity-curve series: strategy first, then baselines. Passes all checks. */
export const SERIES_COLORS: Record<string, string> = {
  strategy: '#1559c7',
  buy_and_hold: '#c07a14',
  sma_cross: '#8e4b9e',
  rsi_mean_reversion: '#0f8f7e',
  momentum_20d: '#a33a1e',
}

/** The same names the trading lab uses for these strategies. */
const SERIES_NAMES: Record<string, string> = {
  strategy: 'Strategy',
  buy_and_hold: 'Buy and hold',
  sma_cross: 'Average crossover',
  rsi_mean_reversion: 'Oversold bounce',
  momentum_20d: '20-day trend',
}

export const seriesName = (id: string) => SERIES_NAMES[id] ?? humanize(id)

export const SERIES_ORDER = [
  'strategy',
  'buy_and_hold',
  'sma_cross',
  'rsi_mean_reversion',
  'momentum_20d',
]

/** Eight-slot categorical ramp for per-ticker exposure. Assigned in fixed
 *  order; a ninth ticker folds into `OTHER_COLOR` rather than cycling. */
const TICKER_SLOTS = [
  '#1559c7',
  '#c07a14',
  '#0f8f7e',
  '#8e4b9e',
  '#5b9bd5',
  '#a33a1e',
  '#6f8f2f',
  '#d9607a',
]

export const MAX_TICKER_SLOTS = TICKER_SLOTS.length
export const OTHER_COLOR = '#8b93a3'

/** Stable ticker → color map. Pass the same ordered list every render so a
 *  name keeps its color across filters. */
export function tickerColors(tickers: string[]): Record<string, string> {
  const out: Record<string, string> = {}
  tickers.forEach((t, i) => {
    out[t] = i < TICKER_SLOTS.length ? TICKER_SLOTS[i] : OTHER_COLOR
  })
  return out
}

export function seriesColor(name: string): string {
  return SERIES_COLORS[name] ?? '#56617a'
}

/** Semantic, not categorical: these mean gain / loss / neutral. */
export const TONE = {
  up: '#14794f',
  down: '#b4232f',
  neutral: '#56617a',
  grid: '#e3e8f0',
  axis: '#56617a',
} as const
