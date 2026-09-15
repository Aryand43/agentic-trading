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
  strategy: '#1baf7a',
  buy_and_hold: '#2a78d6',
  sma_cross: '#eb6834',
  rsi_mean_reversion: '#4a3aa7',
  momentum_20d: '#e87ba4',
}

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
  '#2a78d6',
  '#eb6834',
  '#1baf7a',
  '#eda100',
  '#e87ba4',
  '#008300',
  '#4a3aa7',
  '#e34948',
]

export const MAX_TICKER_SLOTS = TICKER_SLOTS.length
export const OTHER_COLOR = '#8b9490'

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
  return SERIES_COLORS[name] ?? '#5c6b66'
}

/** Semantic, not categorical: these mean gain / loss / neutral. */
export const TONE = {
  up: '#0f766e',
  down: '#be123c',
  neutral: '#5c6b66',
  grid: '#e2eae6',
  axis: '#5c6b66',
} as const
