const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export const monthName = (iso: string) => MONTHS[Number(iso.slice(5, 7)) - 1]
export const monthYear = (iso: string) => `${monthName(iso)} ${iso.slice(0, 4)}`
export const dayMonth = (iso: string) => `${Number(iso.slice(8, 10))} ${monthName(iso)}`

/** +1.1%, −1.1%, 0.0% with a real minus sign. */
export function signedPct(value: number, digits = 1): string {
  const text = Math.abs(value * 100).toFixed(digits)
  if (Number(text) === 0) return `${text}%`
  return `${value < 0 ? '−' : '+'}${text}%`
}

export const usd = (value: number) => `$${Math.round(value).toLocaleString('en-US')}`

export function signedUsd(value: number): string {
  return `${value < 0 ? '−' : '+'}$${Math.abs(value).toFixed(2)}`
}
