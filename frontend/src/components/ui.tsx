import clsx from 'clsx'
import { CircleAlert, ChevronRight, Info, TriangleAlert, X } from 'lucide-react'
import { Dialog } from 'radix-ui'
import { useState, type ReactNode } from 'react'
import { HelpIcon, Hint } from './Hint'

const focus = 'outline-none focus-visible:ring-3 focus-visible:ring-ai/40'

export const inputClass =
  'box-border h-10 w-full min-w-0 max-w-full rounded-lg border border-line bg-white px-3 text-[15px] text-ink outline-none transition placeholder:text-muted focus:border-ai focus:ring-3 focus:ring-ai/25 disabled:cursor-not-allowed disabled:bg-mist disabled:text-muted'

/** A smaller select for the filter rows above tables. */
export const filterClass = clsx(inputClass, 'h-9! w-auto! cursor-pointer pr-2!')

/** One table style for the whole desk. */
export const tableClass = 'w-full text-left text-[15px]'
export const thClass = 'pb-2 pr-4 text-sm font-medium whitespace-nowrap text-muted'
export const tdClass = 'py-2.5 pr-4'
export const rowClass = 'border-b border-line'

export const gain = (v: number | null | undefined) =>
  v == null || v === 0 ? '' : v > 0 ? 'text-up' : 'text-down'

export function Field({
  id,
  label,
  help,
  hint,
  aside,
  children,
}: {
  id: string
  label: string
  help?: string
  hint?: string
  aside?: ReactNode
  children: ReactNode
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex items-center gap-1.5 text-[15px]">
        <label htmlFor={id} className="font-semibold">
          {label}
        </label>
        {hint ? <HelpIcon label={label} text={hint} /> : null}
        {aside ? <span className="ml-auto text-sm text-muted">{aside}</span> : null}
      </div>
      {children}
      {help ? <p className="text-sm leading-snug text-muted">{help}</p> : null}
    </div>
  )
}

type NumericProps = {
  id: string
  value: number | null
  onChange: (v: number | null) => void
  min?: number
  max?: number
  step?: number
  unit?: string
  placeholder?: string
  disabled?: boolean
  ariaLabel?: string
}

export function NumberInput({ id, value, onChange, unit, ariaLabel, step = 1, ...rest }: NumericProps) {
  return (
    <div className="relative">
      <input
        id={id}
        type="number"
        inputMode="decimal"
        aria-label={ariaLabel}
        step={step}
        value={value ?? ''}
        onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))}
        className={clsx(
          inputClass,
          'appearance-none [&::-webkit-inner-spin-button]:appearance-none',
          unit && (unit.length > 2 ? 'pr-13' : 'pr-8'),
        )}
        {...rest}
      />
      {unit ? (
        <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-sm text-muted">
          {unit}
        </span>
      ) : null}
    </div>
  )
}

/** Typed as a percentage, stored as the fraction the API wants. */
export function PercentInput({ value, onChange, min = 0, max = 100, ...rest }: Omit<NumericProps, 'unit'>) {
  return (
    <NumberInput
      {...rest}
      min={min}
      max={max}
      unit="%"
      value={value == null ? null : Number((value * 100).toFixed(4))}
      onChange={(v) => onChange(v == null ? null : v / 100)}
    />
  )
}

export function Toggle({
  checked,
  onChange,
  label,
  hint,
  color,
}: {
  checked: boolean
  onChange: (v: boolean) => void
  label: string
  hint?: string
  /** Matches the box to a line on the chart. */
  color?: string
}) {
  return (
    <div className="flex items-center gap-1.5">
      <label className="inline-flex cursor-pointer items-center gap-2.5 text-[15px]">
        <input
          type="checkbox"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          className={clsx('size-4.5 cursor-pointer rounded', focus)}
          style={{ accentColor: color ?? 'var(--color-ink)' }}
        />
        {label}
      </label>
      {hint ? <HelpIcon label={label} text={hint} /> : null}
    </div>
  )
}

export function ChipGroup({
  options,
  selected,
  onToggle,
  labelFor,
  ariaLabel,
}: {
  options: string[]
  selected: string[]
  onToggle: (value: string) => void
  labelFor?: (value: string) => string
  ariaLabel: string
}) {
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label={ariaLabel}>
      {options.map((option) => (
        <button
          key={option}
          type="button"
          aria-pressed={selected.includes(option)}
          onClick={() => onToggle(option)}
          className={clsx(
            'h-9 cursor-pointer rounded-lg border px-3 text-[15px] transition-colors',
            focus,
            selected.includes(option)
              ? 'border-ai bg-soft font-semibold text-ink'
              : 'border-line bg-white text-muted hover:text-ink',
          )}
        >
          {labelFor ? labelFor(option) : option}
        </button>
      ))}
    </div>
  )
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  fill = false,
}: {
  options: { id: T; label: string; hint?: string }[]
  value: T | null
  onChange: (v: T) => void
  ariaLabel: string
  /** Stretch to the full width of a panel. */
  fill?: boolean
}) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={clsx('rounded-lg bg-[#e6eaf1] p-1', fill ? 'flex w-full' : 'inline-flex max-w-full shrink-0')}
    >
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          role="tab"
          title={option.hint}
          aria-selected={value === option.id}
          onClick={() => onChange(option.id)}
          className={clsx(
            'h-8 cursor-pointer rounded-md text-[15px] whitespace-nowrap',
            fill ? 'flex-auto px-1.5' : 'px-3',
            focus,
            value === option.id
              ? 'bg-white font-bold text-ink shadow-[0_1px_2px_rgb(16_24_43/0.18)]'
              : 'font-medium text-muted hover:text-ink',
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

const CALLOUTS = {
  warn: { style: 'bg-[#fdf3dd] text-[#5b4309]', Icon: TriangleAlert },
  info: { style: 'bg-side text-ink', Icon: Info },
  error: { style: 'bg-rose-soft text-[#7d1620]', Icon: CircleAlert },
}

export function Callout({
  tone = 'info',
  title,
  children,
  action,
}: {
  tone?: keyof typeof CALLOUTS
  title: string
  children?: ReactNode
  action?: ReactNode
}) {
  const { style, Icon } = CALLOUTS[tone]
  return (
    <div role={tone === 'error' ? 'alert' : undefined} className={clsx('flex gap-3 rounded-lg px-4 py-3 text-[15px]', style)}>
      <Icon className="mt-0.5 size-5 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{title}</p>
        {children ? <div className="mt-0.5 leading-relaxed">{children}</div> : null}
        {action ? <div className="mt-2">{action}</div> : null}
      </div>
    </div>
  )
}

export function Heading({ children, hint, aside }: { children: string; hint?: string; aside?: ReactNode }) {
  return (
    <div className="mb-3 flex flex-wrap items-center gap-x-1.5 gap-y-2">
      <h2 className="text-lg font-bold tracking-tight">{children}</h2>
      {hint ? <HelpIcon label={children} text={hint} /> : null}
      {aside ? <div className="ml-auto text-[15px] text-muted">{aside}</div> : null}
    </div>
  )
}

/** A row of headline numbers, split by thin rules. */
export function StatRow({
  stats,
}: {
  stats: { label: string; value: string; hint?: string; tone?: string; sub?: ReactNode }[]
}) {
  return (
    <dl className="flex flex-wrap border-y border-line">
      {stats.map((s) => (
        <div key={s.label} className="min-w-40 flex-1 border-l border-line py-3.5 pl-5 first:border-l-0 first:pl-0">
          <dt className="flex items-center gap-1.5 text-[15px] text-muted">
            {s.label}
            {s.hint ? <HelpIcon label={s.label} text={s.hint} /> : null}
          </dt>
          <dd className={clsx('mt-0.5 text-[26px] leading-tight font-extrabold tracking-tight', s.tone)}>
            {s.value}
          </dd>
          {s.sub ? <dd className="mt-1 text-sm text-muted">{s.sub}</dd> : null}
        </div>
      ))}
    </dl>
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
      className={clsx(
        'inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-line bg-white px-3 text-[15px] font-semibold hover:bg-side disabled:cursor-default disabled:opacity-45',
        focus,
      )}
    >
      {children}
    </button>
  )
}

const rowButton = clsx(
  'flex h-12 w-full cursor-pointer items-center gap-2 rounded text-left text-[15px]',
  focus,
)

/** A settings row that shows its current value and opens in place. */
export function Disclosure({
  title,
  value,
  children,
  forceOpen = false,
}: {
  title: string
  value?: string
  children: ReactNode
  /** Keep open while it holds an error the person has to see. */
  forceOpen?: boolean
}) {
  const [open, setOpen] = useState(false)
  const expanded = open || forceOpen
  return (
    <div className="border-t border-line">
      <button type="button" aria-expanded={expanded} onClick={() => setOpen((v) => !v)} className={rowButton}>
        <span className="font-semibold">{title}</span>
        <span className="ml-auto text-muted">{value}</span>
        <ChevronRight className={clsx('size-4 text-muted transition-transform', expanded && 'rotate-90')} aria-hidden />
      </button>
      {expanded ? <div className="pt-1 pb-5">{children}</div> : null}
    </div>
  )
}

/** A settings row whose contents need more width than the panel has. */
export function DialogRow({
  title,
  value,
  description,
  children,
}: {
  title: string
  value?: string
  description: string
  children: ReactNode
}) {
  return (
    <Dialog.Root>
      <div className="border-t border-line">
        <Dialog.Trigger className={rowButton}>
          <span className="font-semibold">{title}</span>
          <span className="ml-auto text-muted">{value}</span>
          <ChevronRight className="size-4 text-muted" aria-hidden />
        </Dialog.Trigger>
      </div>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-ink/35" />
        <Dialog.Content className="fixed top-1/2 left-1/2 z-50 flex max-h-[88dvh] w-[min(1040px,94vw)] -translate-1/2 flex-col rounded-2xl bg-white shadow-2xl outline-none">
          <div className="flex items-start gap-6 px-7 pt-6 pb-4">
            <div>
              <Dialog.Title className="text-2xl font-extrabold tracking-tight">{title}</Dialog.Title>
              <Dialog.Description className="mt-1 text-[15px] text-muted">{description}</Dialog.Description>
            </div>
            <Dialog.Close
              aria-label="Close"
              className={clsx('ml-auto cursor-pointer rounded-md p-1.5 text-muted hover:bg-side hover:text-ink', focus)}
            >
              <X className="size-5" aria-hidden />
            </Dialog.Close>
          </div>
          <div className="min-h-0 overflow-y-auto px-7 pb-7">{children}</div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

/** A bar that grows right for gains and left for losses. `share` runs from −1 to 1. */
export function SplitBar({ share, className }: { share: number; className?: string }) {
  const width = `${Math.min(1, Math.abs(share)) * 50}%`
  return (
    <span aria-hidden className={clsx('relative block h-5', className)}>
      <span className="absolute inset-y-0 left-1/2 w-px bg-muted/50" />
      <span
        className={clsx('absolute inset-y-0.5', share < 0 ? 'rounded-l bg-down' : 'rounded-r bg-up')}
        style={share < 0 ? { right: '50%', width } : { left: '50%', width }}
      />
    </span>
  )
}

export function Skeleton({ className = '' }: { className?: string }) {
  return <div className={`animate-pulse rounded-md bg-mist ${className}`} />
}

export { Hint }
