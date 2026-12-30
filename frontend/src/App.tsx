import clsx from 'clsx'
import { ChartLine } from 'lucide-react'
import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react'
import { LabPage } from './lab/LabPage'

const ResearchDesk = lazy(() => import('./ResearchDesk'))

const VIEWS = [
  { id: 'live', label: 'Live' },
  { id: 'detailed', label: 'Detailed' },
  { id: 'desk', label: 'Research desk' },
] as const
type View = (typeof VIEWS)[number]['id']

/** The hosted preview has no API behind it, so it leaves the research desk out. */
const LAB_ONLY = import.meta.env.VITE_LAB_ONLY === '1'
const views = VIEWS.filter((v) => !LAB_ONLY || v.id !== 'desk')

/** Links made before the rename still say #story. */
const fromHash = () =>
  window.location.hash === '#story' ? 'live' : views.find((v) => `#${v.id}` === window.location.hash)?.id

export default function App() {
  const [view, setView] = useState<View>(() => fromHash() ?? 'live')
  useEffect(() => {
    // The research desk links to its own sections, so an unknown hash keeps the view.
    const onHash = () => setView((now) => fromHash() ?? now)
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  const header = (controls: ReactNode) => (
    <header className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-line bg-side px-6 py-3">
      <span className="mr-3 inline-flex items-center gap-2.5 text-lg font-extrabold tracking-tight">
        <span className="grid size-8 place-items-center rounded-lg bg-ink text-white">
          <ChartLine className="size-[18px]" aria-hidden />
        </span>
        Agentic Trading
      </span>
      <nav aria-label="Views" className="mr-auto inline-flex rounded-lg bg-[#e6eaf1] p-1">
        {views.map((v) => (
          <a
            key={v.id}
            href={`#${v.id}`}
            aria-current={v.id === view ? 'page' : undefined}
            className={clsx(
              'inline-flex h-8 items-center rounded-md px-3.5 text-[15px] outline-none focus-visible:ring-3 focus-visible:ring-ai/40',
              v.id === view ? 'bg-white font-bold shadow-[0_1px_2px_rgb(16_24_43/0.18)]' : 'font-medium text-muted hover:text-ink',
            )}
          >
            {v.label}
          </a>
        ))}
      </nav>
      {controls}
    </header>
  )

  if (view === 'desk') {
    return (
      <>
        {header(null)}
        <Suspense fallback={<p className="p-10 text-muted">Loading the research desk</p>}>
          <ResearchDesk />
        </Suspense>
      </>
    )
  }
  return <LabPage view={view} header={header} />
}
