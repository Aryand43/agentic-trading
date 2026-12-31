import { dayMonth } from './format'
import { describeIdea, STARTERS, TOTAL_IDEAS } from './strategies'
import type { LabIndex, PeriodData, PeriodSummary, PlayerId, Run, SeriesId } from './types'

/** ready → searching → picked (test still sealed) → open */
export type Phase = 'ready' | 'searching' | 'picked' | 'open'

export type ContestState = {
  period: string
  fee: string
  run: string
  phase: Phase
  paused: boolean
  /** How many of the 24 ideas are on screen. */
  shown: number
  player: PlayerId
  idea: number | null
  trade: number | null
  visible: Record<SeriesId, boolean>
  /** Periods whose five-run average has been revealed on the scoreboard. */
  opened: string[]
}

export type ContestAction =
  | { type: 'set'; field: 'period' | 'fee' | 'run'; value: string }
  | { type: 'start' }
  | { type: 'pause'; paused: boolean }
  | { type: 'next' }
  | { type: 'finish' }
  | { type: 'openTest' }
  | { type: 'player'; player: PlayerId }
  | { type: 'idea'; idea: number | null; player?: PlayerId }
  | { type: 'trade'; trade: number | null }
  | { type: 'toggle'; series: SeriesId }
  | { type: 'reveal'; period: string }
  | { type: 'reseal' }

export const INITIAL: ContestState = {
  period: '2026-12-14',
  fee: '5',
  run: '1',
  phase: 'ready',
  paused: false,
  shown: 0,
  player: 'llm',
  idea: null,
  trade: null,
  visible: { llm: true, random_search: true, rule_tweak: false, market: true },
  opened: [],
}

const FRESH = { phase: 'ready', paused: false, shown: 0, idea: null, trade: null } as const

export function contestReducer(state: ContestState, action: ContestAction): ContestState {
  switch (action.type) {
    case 'set':
      return {
        ...state,
        ...FRESH,
        [action.field]: action.value,
        // Averages depend on the fee, so a new fee seals the scoreboard again.
        opened: action.field === 'fee' ? [] : state.opened,
      }
    case 'start':
      return { ...state, ...FRESH, phase: 'searching' }
    case 'pause':
      return state.phase === 'searching' ? { ...state, paused: action.paused } : state
    case 'next': {
      if (state.phase !== 'searching') return state
      const shown = state.shown + 1
      return shown >= TOTAL_IDEAS
        ? { ...state, shown: TOTAL_IDEAS, phase: 'picked', paused: false, idea: null }
        : { ...state, shown }
    }
    case 'finish':
      return state.phase === 'open'
        ? state
        : { ...state, shown: TOTAL_IDEAS, phase: 'picked', paused: false, idea: null }
    case 'openTest':
      // The test can only be opened once every idea has been tried.
      return state.phase === 'picked'
        ? { ...state, phase: 'open', opened: addOnce(state.opened, state.period) }
        : state
    case 'player':
      return {
        ...state,
        player: action.player,
        idea: null,
        trade: null,
        visible: { ...state.visible, [action.player]: true },
      }
    case 'idea':
      return { ...state, idea: action.idea, player: action.player ?? state.player, trade: null }
    case 'trade':
      return { ...state, trade: action.trade }
    case 'toggle':
      return {
        ...state,
        visible: { ...state.visible, [action.series]: !state.visible[action.series] },
      }
    case 'reveal':
      return { ...state, opened: addOnce(state.opened, action.period) }
    case 'reseal':
      return { ...state, ...FRESH, opened: [] }
  }
}

function addOnce(list: string[], item: string): string[] {
  return list.includes(item) ? list : [...list, item]
}

export const runKey = (state: Pick<ContestState, 'fee' | 'run'>) => `${state.fee}_${state.run}`

export function bestSoFar(run: Run, player: PlayerId, shown: number): number {
  let best = 0
  run[player].s.slice(0, shown).forEach((idea, i) => {
    if (idea[2] > run[player].s[best][2] + 1e-9) best = i
  })
  return best
}

export const neverTraded = (data: PeriodData, run: Run, player: PlayerId) =>
  data.curves[run[player].c].tr.length === 0

export type Tally = { ai: number; random: number; tied: number }

export function tally(periods: PeriodSummary[], fee: string): Tally {
  const out = { ai: 0, random: 0, tied: 0 }
  for (const p of periods) {
    const gap = p.avg[fee].llm - p.avg[fee].random_search
    if (Math.abs(gap) < 1e-6) out.tied += 1
    else if (gap > 0) out.ai += 1
    else out.random += 1
  }
  return out
}

/** The scoreboard headline follows the data, so a rerun can change it. */
export function verdict(t: Tally): string {
  if (t.ai > t.random + 2) return 'the AI came out ahead in most of them'
  if (t.random > t.ai + 2) return 'random guessing came out ahead in most of them'
  return 'there is no clear winner'
}

function moved(subject: string, value: number): string {
  if (Math.abs(value) < 5e-4) return `${subject} broke even`
  return `${subject} ${value > 0 ? 'made' : 'lost'} ${Math.abs(value * 100).toFixed(1)}%`
}

/** The one-sentence result, written from the numbers. */
export function resultHeadline(data: PeriodData, run: Run): string {
  const ai = run.llm
  const random = run.random_search
  const aiIdle = neverTraded(data, run, 'llm')
  const randomIdle = neverTraded(data, run, 'random_search')
  if (ai.c === random.c) {
    return aiIdle
      ? 'Both picked the same strategy, and it never traded'
      : moved('Both picked the same strategy and', ai.r)
  }
  if (aiIdle && randomIdle) return 'Neither strategy made a single trade'
  const part = (name: string, idle: boolean, r: number) => (idle ? `${name} never traded` : moved(name, r))
  return `${part('The AI', aiIdle, ai.r)}. ${part('Random guessing', randomIdle, random.r)}.`
}

/**
 * Account values for one series. The days they chose on and the test are separate
 * runs, so each part starts with its own $10,000 and nothing is rescaled to join them.
 */
export function accountValues(data: PeriodData, run: Run, id: SeriesId): { chosen: number[]; test: number[] } {
  if (id !== 'market') {
    const curve = data.curves[run[id].c]
    return { chosen: curve.v, test: curve.t }
  }
  const from10k = (values: number[]) => values.map((v) => (v / values[0]) * 10_000)
  const split = data.val.length
  return { chosen: from10k(data.market.slice(0, split)), test: from10k(data.market.slice(split)) }
}

export function resultDetail(data: PeriodData, run: Run, market: number): string {
  const lead =
    Math.abs(market) < 5e-4
      ? 'The market was flat.'
      : `The market ${market > 0 ? 'rose' : 'fell'} ${Math.abs(market * 100).toFixed(1)}%.`
  if (neverTraded(data, run, 'llm')) {
    return `${lead} The AI's strategy needs more days of prices than the test allows.`
  }
  const first = data.curves[run.llm.c].tr.map((t) => t[4]).sort()[0]
  return data.test.indexOf(first) > 18
    ? `${lead} The AI could not trade until ${dayMonth(first)}, because its strategy needs earlier prices first.`
    : lead
}

export function statusText(
  state: ContestState,
  data: PeriodData,
  run: Run,
  period: PeriodSummary,
): { title: string; detail: string } {
  if (state.phase === 'open') {
    return { title: resultHeadline(data, run), detail: resultDetail(data, run, period.market) }
  }
  if (state.phase === 'picked') {
    const ai = describeIdea(run.llm.s[run.llm.w]).name
    const random = describeIdea(run.random_search.s[run.random_search.w]).name
    return run.llm.c === run.random_search.c
      ? { title: 'Both picked the same strategy', detail: `It is “${ai}”. Open the test to see how it did.` }
      : {
          title: 'Both have picked. Open the test.',
          detail: `The AI chose “${ai}”. The random picker chose “${random}”.`,
        }
  }
  if (state.phase === 'searching') {
    if (state.shown <= STARTERS) {
      return {
        title: 'Starting with the same four strategies',
        detail: 'After these, each one comes up with its own ideas.',
      }
    }
    const top = (p: PlayerId) => run[p].s[bestSoFar(run, p, state.shown)][2]
    const gap = top('llm') - top('random_search')
    const lead = Math.abs(gap) < 5e-4 ? 'level so far' : gap > 0 ? 'the AI is ahead' : 'random is ahead'
    return {
      title: `Idea ${state.shown}: ${lead}`,
      detail: `The AI is trying “${describeIdea(run.llm.s[state.shown - 1]).name}”.`,
    }
  }
  return {
    title: 'Can an AI beat random guessing?',
    detail: 'Both get 24 tries on the same 15 stocks. The striped days stay sealed until they have picked.',
  }
}

export function idleNote(index: LabIndex): string {
  const pct = (p: PlayerId) => `${Math.round(index.idle[p] * 100)}%`
  return `In ${pct('llm')} of the AI's runs and ${pct('random_search')} of the random picker's, the chosen strategy never trades in the test.`
}

