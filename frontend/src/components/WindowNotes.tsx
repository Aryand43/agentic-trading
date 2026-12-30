import type { WindowInfo } from '../types/pipeline'
import { Callout } from './ui'

/** Says so when a run is too short to trust. */
export function WindowNotes({ window, minSampleDays = 120 }: { window: WindowInfo; minSampleDays?: number }) {
  const days = window.n_effective_days
  if (days != null && days < minSampleDays) {
    return (
      <Callout tone="warn" title={`Only ${days} days of trading`}>
        The first {window.warmup_days} days were used as warm-up, so these results don't say much. Choose 3y or
        longer.
      </Callout>
    )
  }
  if (window.n_days < minSampleDays) {
    return (
      <Callout tone="warn" title={`Only ${window.n_days} days of prices`}>
        Under {minSampleDays} days, luck has a big effect on these numbers.
      </Callout>
    )
  }
  return null
}
