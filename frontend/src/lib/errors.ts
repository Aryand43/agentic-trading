/** Map raw API errors into short, actionable desk messages.
 *
 *  The backend separates three failure kinds and so does this function:
 *  invalid input (bad symbol or configuration — fix the form), no data for the
 *  symbols (delisted, unknown, or no history in the window), and the provider
 *  itself being unreachable (retry later). */
export function formatDeskError(raw: string | null | undefined): string | null {
  if (!raw) return null
  const t = raw.trim()
  if (!t) return null

  const lower = t.toLowerCase()
  const clip = (text: string) => (text.length > 280 ? `${text.slice(0, 280)}…` : text)

  if (lower.includes('failed to fetch') || lower.includes('networkerror') || lower.includes('load failed')) {
    return "Can't reach the API. Start: uvicorn api.main:app --reload --port 8000"
  }

  if (lower.includes('invalid ticker symbol')) {
    return clip(t)
  }

  if (lower.includes('could not reach the market data provider') || lower.includes('yahoo finance request failed')) {
    return (
      'Yahoo Finance is unreachable and no cached data covers this request. ' +
      'Check network access and try again — the symbols themselves were not rejected.'
    )
  }

  if (
    lower.includes('yfinance returned no data') ||
    lower.includes('no price data') ||
    lower.includes('no usable price data')
  ) {
    return clip(
      `${t} Check the symbols (unknown or delisted?) or choose a window in which they traded.`,
    )
  }

  if (lower.includes('5d/1m') || lower.includes('failed to perform') || lower.includes('could not resolve')) {
    return (
      "Couldn't fetch prices from Yahoo. Try the 3y window (daily bars, cache-backed) " +
      'and check that the tickers exist.'
    )
  }

  if (lower.includes('not enough price history')) {
    return `${t} Try a longer window (3y or 5y) or drop any thinly-traded tickers.`
  }

  return clip(t)
}

export const DESK_VERSION = 'v0.9'
