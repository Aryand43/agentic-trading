/** Client-side mirror of `src/data/symbols.py`, so a malformed symbol is
 *  caught while typing instead of after a round trip. The backend repeats the
 *  check; existence and data availability are only known server-side. */

const US_EXCHANGE_PREFIXES = new Set([
  'NASDAQ', 'NASDAQGS', 'NASDAQGM', 'NASDAQCM', 'NMS', 'NGM', 'NCM', 'NYSE', 'NYSEARCA',
  'NYSEAMERICAN', 'NYSEMKT', 'AMEX', 'ARCA', 'BATS', 'CBOE', 'IEX',
])
const REUTERS_NASDAQ_SUFFIXES = new Set(['O', 'OQ'])
const YAHOO_EXCHANGE_SUFFIXES = new Set([
  'L', 'TO', 'V', 'CN', 'NE', 'AX', 'HK', 'DE', 'F', 'PA', 'AS', 'MI', 'SW', 'T', 'KS', 'KQ',
  'NS', 'BO', 'SS', 'SZ', 'SA', 'MX', 'ST', 'OL', 'CO', 'HE', 'IR', 'MC', 'BR', 'LS', 'VI',
  'WA', 'TW', 'SI', 'NZ', 'JK', 'KL', 'BK', 'TA', 'JO', 'IS',
])

export type TickerParse = { ok: true; symbol: string } | { ok: false; raw: string; error: string }

export function normalizeTicker(raw: string): TickerParse {
  const fail = (error: string): TickerParse => ({ ok: false, raw, error })
  const ok = (symbol: string): TickerParse => ({ ok: true, symbol })

  let s = raw.trim().toUpperCase().replace(/\s+/g, '')
  if (s.startsWith('$')) s = s.slice(1)
  if (!s) return fail('empty symbol')

  const colon = s.indexOf(':')
  if (colon >= 0) {
    const prefix = s.slice(0, colon)
    if (!US_EXCHANGE_PREFIXES.has(prefix)) return fail(`exchange prefix ${prefix} is not supported`)
    s = s.slice(colon + 1)
    if (!s) return fail('exchange prefix without a symbol')
  }
  if (s.startsWith('^')) return fail('indices cannot be traded; use an ETF such as SPY or QQQ')
  if (!/^[A-Z0-9./-]+$/.test(s)) return fail("only letters, digits, '.', '-' and '/' are allowed")
  s = s.replace('/', '.')

  const match = /^([A-Z0-9]+)([.-])([A-Z]{1,3})$/.exec(s)
  const root = match ? match[1] : s
  if (!/^[A-Z0-9]{1,6}$/.test(root)) return fail('symbol root must be 1–6 letters or digits')
  if (!match) return /[A-Z]/.test(root) ? ok(root) : fail('symbol must contain a letter')

  const [, , sep, suffix] = match
  if (sep === '.' && REUTERS_NASDAQ_SUFFIXES.has(suffix)) return ok(root)
  if (sep === '.' && YAHOO_EXCHANGE_SUFFIXES.has(suffix)) return ok(`${root}.${suffix}`)
  if (suffix.length <= 2 && /[A-Z]/.test(root)) return ok(`${root}-${suffix}`)
  return fail(`unrecognised suffix ${sep}${suffix}`)
}
