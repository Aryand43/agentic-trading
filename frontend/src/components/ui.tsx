import type { ReactNode } from 'react'
import { Hint } from './Hint'

export const inputClass =
  'box-border h-9 w-full min-w-0 max-w-full rounded-md border border-line bg-white px-2.5 font-mono text-[13px] text-ink outline-none transition placeholder:text-muted/50 focus:border-teal focus:ring-2 focus:ring-teal/25 disabled:cursor-not-allowed disabled:bg-mist disabled:text-muted'

/** A labelled control. Uses a real <label for> so the hit target and screen
 *  reader announcement cover the input, which the hover-hint span did not. */
export function Field({
  id,
  label,
  help,
  hint,
  children,
  className = '',
}: {
  id: string
  label: string
  help?: string
  hint?: string
  children: ReactNode
  className?: string
}) {
  return (
    <div className={`flex min-w-0 flex-col gap-1 ${className}`}>
      <label
        htmlFor={id}
        className="flex items-center gap-1 text-[11px] font-medium uppercase tracking-[0.08em] text-muted"
      >
        {label}
        {hint ? (
          <Hint text={hint}>
            <span
              aria-hidden
              className="inline-flex size-3.5 cursor-help items-center justify-center rounded-full border border-line text-[9px] leading-none text-muted"
            >
              ?
            </span>
          </Hint>
        ) : null}
      </label>
      {children}
      {help ? <p className="text-[11px] leading-snug text-muted">{help}</p> : null}
    </div>
  )
}

/** Percentages are entered as percentages. The API wants fractions, so the
 *  conversion happens here rather than asking anyone to type 0.15 for 15%. */
export function PercentInput({
  id,
  value,
  onChange,
  min = 0,
  max = 100,
  step = 1,
  placeholder,
  disabled,
}: {
  id: string
  value: number | null
  onChange: (v: number | null) => void
  min?: number
  max?: number
  step?: number
  placeholder?: string
  disabled?: boolean
}) {
  return (
    <div className="relative">
      <input
        id={id}
        type="number"
        inputMode="decimal"
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        placeholder={placeholder}
        value={value == null ? '' : Number((value * 100).toFixed(4))}
        onChange={(e) => {
          const raw = e.target.value
          onChange(raw === '' ? null : Number(raw) / 100)
        }}
        className={`${inputClass} pr-7`}
      />
      <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 font-mono text-xs text-muted">
        %
      </span>
    </div>
  )
}

export function NumberInput({
  id,
  value,
  onChange,
  min,
  max,
  step = 1,
  unit,
  placeholder,
  disabled,
}: {
  id: string
  value: number | null
  onChange: (v: number | null) => void
  min?: number
  max?: number
  step?: number
  unit?: string
  placeholder?: string
  disabled?: boolean
}) {
  return (
    <div className="relative">
      <input
        id={id}
        type="number"
        inputMode="decimal"
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        placeholder={placeholder}
        value={value == null ? '' : value}
        onChange={(e) => {
          const raw = e.target.value
          onChange(raw === '' ? null : Number(raw))
        }}
        className={`${inputClass} ${unit ? 'pr-12' : ''}`}
      />
      {unit ? (
        <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 font-mono text-[10px] uppercase text-muted">
          {unit}
        </span>
      ) : null}
    </div>
  )
}

export function Toggle({
  checked,
  onChange,
  label,
  hint,
}: {
  checked: boolean
  onChange: (v: boolean) => void
  label: string
  hint?: string
}) {
  const control = (
    <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-ink">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="size-4 accent-teal"
      />
      {label}
    </label>
  )
  return hint ? <Hint text={hint}>{control}</Hint> : control
}

/** Multi-select rendered as toggle chips — far quicker to scan and click than
 *  a native multiple-select, and it shows every available option at once. */
export function ChipGroup({
  options,
  selected,
  onToggle,
  labelFor,
  colorFor,
  ariaLabel,
}: {
  options: string[]
  selected: string[]
  onToggle: (value: string) => void
  labelFor?: (value: string) => string
  colorFor?: (value: string) => string | undefined
  ariaLabel: string
}) {
  return (
    <div className="flex flex-wrap gap-1.5" role="group" aria-label={ariaLabel}>
      {options.map((option) => {
        const on = selected.includes(option)
        const color = colorFor?.(option)
        return (
          <button
            key={option}
            type="button"
            aria-pressed={on}
            onClick={() => onToggle(option)}
            className={[
              'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition',
              on
                ? 'border-teal/40 bg-teal-soft/50 text-ink'
                : 'border-line bg-white text-muted hover:border-muted/40 hover:text-ink',
            ].join(' ')}
          >
            {color ? (
              <span
                aria-hidden
                className="size-2 rounded-full"
                style={{ background: on ? color : 'transparent', boxShadow: `inset 0 0 0 1.5px ${color}` }}
              />
            ) : null}
            {labelFor ? labelFor(option) : option}
          </button>
        )
      })}
    </div>
  )
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  size = 'md',
}: {
  options: { id: T; label: string; hint?: string }[]
  value: T
  onChange: (v: T) => void
  ariaLabel: string
  size?: 'sm' | 'md'
}) {
  return (
    <div
      className="inline-flex max-w-full flex-wrap rounded-lg bg-mist p-0.5"
      role="tablist"
      aria-label={ariaLabel}
    >
      {options.map((option) => {
        const active = value === option.id
        const button = (
          <button
            key={option.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(option.id)}
            className={[
              'rounded-md font-medium transition',
              size === 'sm' ? 'px-2.5 py-1 text-xs' : 'px-3.5 py-1.5 text-sm',
              active ? 'bg-white text-ink shadow-sm' : 'text-muted hover:text-ink',
            ].join(' ')}
          >
            {option.label}
          </button>
        )
        return option.hint ? (
          <Hint key={option.id} text={option.hint}>
            {button}
          </Hint>
        ) : (
          button
        )
      })}
    </div>
  )
}

type CalloutTone = 'warn' | 'info' | 'error'

const CALLOUT_STYLES: Record<CalloutTone, string> = {
  warn: 'border-amber-500/30 bg-amber-50/70 text-ink',
  info: 'border-line bg-mist/60 text-ink',
  error: 'border-rose/25 bg-rose-soft/40 text-ink',
}

const CALLOUT_ICONS: Record<CalloutTone, string> = {
  warn: '!',
  info: 'i',
  error: '×',
}

/** Tone is carried by an icon and a title, never by color alone. */
export function Callout({
  tone = 'info',
  title,
  children,
  action,
}: {
  tone?: CalloutTone
  title: string
  children?: ReactNode
  action?: ReactNode
}) {
  return (
    <div
      role={tone === 'error' ? 'alert' : undefined}
      className={`flex gap-3 rounded-lg border px-3.5 py-3 text-sm ${CALLOUT_STYLES[tone]}`}
    >
      <span
        aria-hidden
        className="mt-0.5 inline-flex size-4 shrink-0 items-center justify-center rounded-full border border-current font-mono text-[10px] leading-none opacity-70"
      >
        {CALLOUT_ICONS[tone]}
      </span>
      <div className="min-w-0 flex-1">
        <p className="font-medium">{title}</p>
        {children ? <div className="mt-0.5 text-[13px] leading-relaxed text-muted">{children}</div> : null}
        {action ? <div className="mt-2">{action}</div> : null}
      </div>
    </div>
  )
}

export function Panel({
  title,
  subtitle,
  hint,
  actions,
  children,
  id,
}: {
  title: string
  subtitle?: string
  hint?: string
  actions?: ReactNode
  children: ReactNode
  id?: string
}) {
  return (
    <section id={id} className="min-w-0 scroll-mt-20 space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 className="flex items-center gap-1.5 text-lg font-semibold tracking-tight text-ink">
            {title}
            {hint ? (
              <Hint text={hint}>
                <span
                  aria-hidden
                  className="inline-flex size-4 cursor-help items-center justify-center rounded-full border border-line text-[10px] leading-none font-normal text-muted"
                >
                  ?
                </span>
              </Hint>
            ) : null}
          </h2>
          {subtitle ? <p className="mt-0.5 text-sm text-muted">{subtitle}</p> : null}
        </div>
        {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
      {children}
    </section>
  )
}

export function GhostButton({
  onClick,
  children,
  disabled,
  title,
}: {
  onClick: () => void
  children: ReactNode
  disabled?: boolean
  title?: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      className="inline-flex h-8 items-center gap-1.5 rounded-md border border-line bg-white px-2.5 text-xs font-medium text-muted transition hover:border-muted/40 hover:text-ink disabled:cursor-not-allowed disabled:opacity-50"
    >
      {children}
    </button>
  )
}

/** Shown while a run is in flight, so the layout doesn't collapse to nothing. */
export function Skeleton({ className = '' }: { className?: string }) {
  return <div className={`animate-pulse rounded-md bg-mist ${className}`} />
}
