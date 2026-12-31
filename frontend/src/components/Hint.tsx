import { CircleHelp } from 'lucide-react'
import { Tooltip } from 'radix-ui'
import type { ReactNode } from 'react'

/** Explains a control on hover or focus. Drawn above everything, so a scrolling panel never cuts it off. */
export function Hint({ text, children }: { text: string; children: ReactNode }) {
  return (
    <Tooltip.Provider delayDuration={250}>
      <Tooltip.Root>
        <Tooltip.Trigger asChild>
          <span className="inline-flex max-w-full">{children}</span>
        </Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Content
            sideOffset={6}
            collisionPadding={12}
            className="z-60 max-w-72 rounded-lg bg-ink px-3 py-2 text-sm leading-snug text-white shadow-lg"
          >
            {text}
            <Tooltip.Arrow className="fill-ink" />
          </Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
    </Tooltip.Provider>
  )
}

export function HelpIcon({ label, text }: { label: string; text: string }) {
  return (
    <Hint text={text}>
      <button
        type="button"
        aria-label={`About ${label.toLowerCase()}`}
        className="cursor-help rounded-full text-muted outline-none hover:text-ink focus-visible:ring-3 focus-visible:ring-ai/40"
      >
        <CircleHelp className="size-4" aria-hidden />
      </button>
    </Hint>
  )
}
