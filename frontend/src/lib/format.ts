/** Shared number formatting. Every table and tile reads from here so a value
 *  never renders as "0.00" in one place and "—" in another. */

/** Tables line up better with a real minus sign than with a hyphen. */
const minus = (text: string) => text.replace('-', '−')

const HORIZON_NAMES: Record<string, string> = { '1m': '1 month', '3m': '3 months', '1d': '1 day' }

/** "10d" → "10 days". */
export const horizonName = (id: string) => HORIZON_NAMES[id] ?? id.replace(/^(\d+)d$/, '$1 days')

export function isNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v)
}

/** Percentage from a fraction: 0.152 → "15.2%". */
export function pct(v: number | null | undefined, digits = 1): string {
  if (!isNum(v)) return '—'
  return minus(`${(v * 100).toFixed(digits)}%`)
}

/** Signed percentage, for anything that can go either way. */
export function signedPct(v: number | null | undefined, digits = 1): string {
  if (!isNum(v)) return '—'
  return minus(`${v >= 0 ? '+' : ''}${(v * 100).toFixed(digits)}%`)
}

export function num(v: number | null | undefined, digits = 2): string {
  if (!isNum(v)) return '—'
  return minus(v.toFixed(digits))
}

export function signedNum(v: number | null | undefined, digits = 2): string {
  if (!isNum(v)) return '—'
  const text = v.toFixed(digits)
  if (Number(text) === 0) return text.replace('-', '')
  return minus(`${v >= 0 ? '+' : ''}${text}`)
}

export function money(v: number | null | undefined, digits = 0): string {
  if (!isNum(v)) return '—'
  return `$${v.toLocaleString(undefined, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}`
}

export function signedMoney(v: number | null | undefined, digits = 2): string {
  if (!isNum(v)) return '—'
  return `${v >= 0 ? '+' : '−'}${money(Math.abs(v), digits)}`
}

export function compactMoney(v: number | null | undefined): string {
  if (!isNum(v)) return '—'
  const abs = Math.abs(v)
  if (abs >= 1_000_000) return `$${(v / 1_000_000).toFixed(1)}M`
  if (abs >= 10_000) return `$${(v / 1_000).toFixed(0)}k`
  return money(v)
}

export function int(v: number | null | undefined): string {
  if (!isNum(v)) return '—'
  return Math.round(v).toLocaleString()
}

/** snake_case / kebab-case → "Sentence case" for labels from the API. */
export function humanize(raw: string): string {
  const spaced = raw.replace(/[_-]+/g, ' ').trim()
  if (!spaced) return raw
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

export function shortDate(iso: string | null | undefined): string {
  if (!iso) return '—'
  return iso.slice(0, 10)
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "14 Dec 2026" */
export function shortDay(iso: string | null | undefined): string {
  if (!iso) return '—'
  return `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`
}

/** "Dec 2026", for chart axes. */
export const monthYear = (iso: string) => `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`

/** "2y 3m" from a trading-day count — more legible than "751 days". */
export function tradingSpan(days: number | null | undefined): string {
  if (!isNum(days) || days <= 0) return '—'
  let years = Math.floor(days / 252)
  let months = Math.round((days % 252) / 21)
  if (months === 12) {
    years += 1
    months = 0
  }
  if (years && months) return `${years}y ${months}m`
  if (years) return `${years}y`
  return `${Math.max(1, months)}m`
}

export function downloadCsv(filename: string, rows: Record<string, unknown>[]): void {
  if (!rows.length) return
  const columns = Array.from(new Set(rows.flatMap((r) => Object.keys(r))))
  const escape = (value: unknown): string => {
    if (value == null) return ''
    const text = String(value)
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
  }
  const csv = [
    columns.join(','),
    ...rows.map((row) => columns.map((c) => escape(row[c])).join(',')),
  ].join('\n')

  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  URL.revokeObjectURL(url)
}
