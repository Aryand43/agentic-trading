import { useState, type KeyboardEvent } from 'react'
import { normalizeTicker } from '../lib/tickers'
import { inputClass } from './ui'

type Props = {
  id: string
  tickers: string[]
  onChange: (tickers: string[]) => void
  universe?: string[]
  presets?: { label: string; tickers: string[] }[]
  max?: number
}

function tokens(raw: string): string[] {
  return raw
    .split(/[\s,]+/)
    .map((t) => t.trim())
    .filter(Boolean)
}

function isNormalized(ticker: string): boolean {
  const parsed = normalizeTicker(ticker)
  return parsed.ok && parsed.symbol === ticker
}

/** Tickers as removable chips.
 *
 *  Symbols are normalized as they are added (`nasdaq:stfs` → `STFS`,
 *  `brk.b` → `BRK-B`) and malformed ones are refused with the reason, so a typo
 *  never reaches the run. Whether a symbol actually has data is checked by the
 *  backend and reported under the results.
 */
export function TickerInput({ id, tickers, onChange, universe = [], presets = [], max = 30 }: Props) {
  const [draft, setDraft] = useState('')
  const [rejected, setRejected] = useState<{ raw: string; error: string }[]>([])

  const add = (raw: string) => {
    const next = [...tickers]
    const refused: { raw: string; error: string }[] = []
    for (const token of tokens(raw)) {
      const parsed = normalizeTicker(token)
      if (!parsed.ok) {
        refused.push({ raw: token, error: parsed.error })
        continue
      }
      if (!next.includes(parsed.symbol) && next.length < max) next.push(parsed.symbol)
    }
    onChange(next)
    setRejected(refused)
    setDraft('')
  }

  const remove = (ticker: string) => onChange(tickers.filter((t) => t !== ticker))

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',' || e.key === ' ') {
      if (draft.trim()) {
        e.preventDefault()
        add(draft)
      }
      return
    }
    // Backspace on an empty box removes the last chip, the usual chip idiom.
    if (e.key === 'Backspace' && !draft && tickers.length) {
      e.preventDefault()
      remove(tickers[tickers.length - 1])
    }
  }

  const suggestions = universe.filter((t) => !tickers.includes(t)).slice(0, 8)
  const atCapacity = tickers.length >= max

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1.5 rounded-md border border-line bg-white px-2 py-1.5 transition focus-within:border-teal focus-within:ring-2 focus-within:ring-teal/25">
        {tickers.map((ticker) => {
          const valid = isNormalized(ticker)
          return (
            <span
              key={ticker}
              title={valid ? undefined : 'Not a valid symbol — remove it'}
              className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-xs font-medium ${
                valid ? 'bg-mist text-ink' : 'bg-rose-soft/60 text-rose ring-1 ring-rose/40'
              }`}
            >
              {ticker}
              <button
                type="button"
                onClick={() => remove(ticker)}
                aria-label={`Remove ${ticker}`}
                className="text-muted transition hover:text-rose"
              >
                ×
              </button>
            </span>
          )
        })}
        <input
          id={id}
          value={draft}
          disabled={atCapacity}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKeyDown}
          onBlur={() => draft.trim() && add(draft)}
          placeholder={
            atCapacity ? `Max ${max} tickers` : tickers.length ? 'Add…' : 'AAPL, MSFT, STFS'
          }
          className={`${inputClass} h-7 flex-1 basis-24 border-0 px-1 focus:ring-0`}
        />
      </div>

      {rejected.length ? (
        <p role="alert" className="text-[11px] leading-snug text-rose">
          Not added — {rejected.map((r) => `${r.raw}: ${r.error}`).join('; ')}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
        {presets.map((preset) => (
          <button
            key={preset.label}
            type="button"
            onClick={() => onChange(preset.tickers.slice(0, max))}
            className="font-medium text-teal hover:underline"
          >
            {preset.label}
          </button>
        ))}
        {tickers.length ? (
          <button
            type="button"
            onClick={() => onChange([])}
            className="font-medium text-muted hover:text-rose hover:underline"
          >
            Clear
          </button>
        ) : null}
        <span className="text-muted">
          {tickers.length} selected{tickers.length === 0 ? ' — backend default will be used' : ''}
        </span>
      </div>

      {suggestions.length ? (
        <div className="flex flex-wrap items-center gap-1">
          <span className="text-[11px] text-muted">Add:</span>
          {suggestions.map((ticker) => (
            <button
              key={ticker}
              type="button"
              disabled={atCapacity}
              onClick={() => add(ticker)}
              className="rounded border border-line bg-white px-1.5 py-0.5 font-mono text-[11px] text-muted transition hover:border-teal/40 hover:text-ink disabled:opacity-40"
            >
              +{ticker}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}
