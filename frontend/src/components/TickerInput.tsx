import clsx from 'clsx'
import { X } from 'lucide-react'
import { useState, type KeyboardEvent } from 'react'
import { normalizeTicker } from '../lib/tickers'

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

  const atCapacity = tickers.length >= max

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-line bg-white p-1.5 transition focus-within:border-ai focus-within:ring-3 focus-within:ring-ai/25">
        {tickers.map((ticker) => {
          const valid = isNormalized(ticker)
          return (
            <span
              key={ticker}
              title={valid ? undefined : 'Not a valid symbol, so remove it'}
              className={clsx(
                'inline-flex h-7 items-center gap-1 rounded-md pr-1 pl-2 text-[15px] font-semibold',
                valid ? 'bg-mist text-ink' : 'bg-rose-soft text-down ring-1 ring-down/40',
              )}
            >
              {ticker}
              <button
                type="button"
                onClick={() => remove(ticker)}
                aria-label={`Remove ${ticker}`}
                className="cursor-pointer rounded text-muted outline-none hover:text-down focus-visible:ring-2 focus-visible:ring-ai/50"
              >
                <X className="size-3.5" aria-hidden />
              </button>
            </span>
          )
        })}
        <input
          id={id}
          list={`${id}-list`}
          value={draft}
          disabled={atCapacity}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKeyDown}
          onBlur={() => draft.trim() && add(draft)}
          placeholder={atCapacity ? `Up to ${max}` : tickers.length ? 'Add a stock' : 'AAPL, MSFT, NVDA'}
          className="h-7 min-w-0 flex-1 basis-24 bg-transparent px-1.5 text-[15px] outline-none placeholder:text-muted"
        />
        <datalist id={`${id}-list`}>
          {universe.filter((t) => !tickers.includes(t)).map((t) => <option key={t} value={t} />)}
        </datalist>
      </div>

      {rejected.length ? (
        <p role="alert" className="text-sm leading-snug text-down">
          Not added. {rejected.map((r) => `${r.raw}: ${r.error}`).join('; ')}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
        {presets.map((preset) => (
          <button
            key={preset.label}
            type="button"
            onClick={() => onChange(preset.tickers.slice(0, max))}
            className="cursor-pointer rounded font-semibold text-ai outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ai/50"
          >
            {preset.label}
          </button>
        ))}
        {tickers.length ? (
          <button
            type="button"
            onClick={() => onChange([])}
            className="ml-auto cursor-pointer rounded font-semibold text-muted outline-none hover:text-ink hover:underline focus-visible:ring-2 focus-visible:ring-ai/50"
          >
            Clear
          </button>
        ) : (
          <span className="text-muted">The default stocks will be used.</span>
        )}
      </div>
    </div>
  )
}
