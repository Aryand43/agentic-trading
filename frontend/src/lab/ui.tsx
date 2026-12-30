/** Small wrappers around Radix primitives, styled once so both views match. */
import clsx from 'clsx'
import { Check, ChevronDown } from 'lucide-react'
import { Select as RSelect, ToggleGroup as RToggle } from 'radix-ui'
import { useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type RefObject } from 'react'

const focus =
  'outline-none focus-visible:ring-3 focus-visible:ring-ai/40 focus-visible:ring-offset-2 focus-visible:ring-offset-white'

export function Button({
  tone = 'solid',
  size = 'md',
  className,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: 'solid' | 'line'; size?: 'md' | 'lg' }) {
  return (
    <button
      type="button"
      {...rest}
      className={clsx(
        'inline-flex shrink-0 cursor-pointer items-center justify-center gap-2.5 rounded-lg font-bold transition-colors disabled:cursor-default disabled:opacity-45',
        size === 'lg' ? 'h-14 px-7 text-xl' : 'h-11 px-5 text-base',
        tone === 'solid'
          ? 'bg-ink text-white hover:bg-[#26324d]'
          : 'border border-line bg-white text-ink hover:bg-side',
        focus,
        className,
      )}
    />
  )
}

export function Select({
  label,
  value,
  onChange,
  options,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  options: { value: string; label: string }[]
}) {
  return (
    <RSelect.Root value={value} onValueChange={onChange}>
      <RSelect.Trigger
        aria-label={label}
        className={clsx(
          'inline-flex h-10 cursor-pointer items-center gap-2 rounded-lg border border-line bg-white px-3 text-[15px] hover:bg-side',
          focus,
        )}
      >
        <span className="text-muted">{label}</span>
        <span className="font-semibold">
          <RSelect.Value />
        </span>
        <ChevronDown className="size-4 text-muted" aria-hidden />
      </RSelect.Trigger>
      <RSelect.Portal>
        <RSelect.Content
          position="popper"
          sideOffset={6}
          className="z-50 max-h-96 min-w-(--radix-select-trigger-width) overflow-y-auto rounded-lg border border-line bg-white p-1 shadow-[0_14px_34px_-12px_rgb(16_24_43/0.35)]"
        >
          <RSelect.Viewport>
            {options.map((o) => (
              <RSelect.Item
                key={o.value}
                value={o.value}
                className="flex h-10 cursor-pointer items-center justify-between gap-6 rounded-md px-3 text-[15px] outline-none data-highlighted:bg-soft data-[state=checked]:font-bold"
              >
                <RSelect.ItemText>{o.label}</RSelect.ItemText>
                <RSelect.ItemIndicator>
                  <Check className="size-4" aria-hidden />
                </RSelect.ItemIndicator>
              </RSelect.Item>
            ))}
          </RSelect.Viewport>
        </RSelect.Content>
      </RSelect.Portal>
    </RSelect.Root>
  )
}

export function Segmented<T extends string>({
  label,
  value,
  onChange,
  options,
}: {
  label: string
  value: T
  onChange: (value: T) => void
  options: { value: T; label: string }[]
}) {
  return (
    <RToggle.Root
      type="single"
      aria-label={label}
      value={value}
      onValueChange={(next) => next && onChange(next as T)}
      className="inline-flex shrink-0 rounded-lg bg-[#e6eaf1] p-1"
    >
      {options.map((o) => (
        <RToggle.Item
          key={o.value}
          value={o.value}
          className={clsx(
            'h-8 cursor-pointer rounded-md px-3 text-[15px] font-medium text-muted hover:text-ink data-[state=on]:bg-white data-[state=on]:font-bold data-[state=on]:text-ink data-[state=on]:shadow-[0_1px_2px_rgb(16_24_43/0.18)]',
            focus,
          )}
        >
          {o.label}
        </RToggle.Item>
      ))}
    </RToggle.Root>
  )
}

/** Charts are drawn at their real pixel size, so text never scales. */
export function useSize<T extends HTMLElement>(): [RefObject<T | null>, { w: number; h: number }] {
  const ref = useRef<T | null>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const read = () => setSize({ w: el.clientWidth, h: el.clientHeight })
    read()
    const observer = new ResizeObserver(read)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  return [ref, size]
}
