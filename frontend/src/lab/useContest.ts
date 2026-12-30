import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { bestSoFar, contestReducer, INITIAL, runKey, type ContestAction, type ContestState } from './contest'
import { reduceMotion } from './motion'
import { STARTERS } from './strategies'
import type { LabIndex, PeriodData, PeriodSummary, Run } from './types'

const BASE = `${import.meta.env.BASE_URL}lab/`
const cache = new Map<string, Promise<PeriodData>>()

async function getJson<T>(file: string): Promise<T> {
  const response = await fetch(BASE + file)
  if (!response.ok) throw new Error(`${file}: ${response.status}`)
  return (await response.json()) as T
}

function loadPeriod(period: string): Promise<PeriodData> {
  let hit = cache.get(period)
  if (!hit) {
    hit = getJson<PeriodData>(`${period}.json`)
    // A failed load must not stick, so the next try fetches again.
    hit.catch(() => cache.delete(period))
    cache.set(period, hit)
  }
  return hit
}

export type Contest = {
  state: ContestState
  dispatch: (action: ContestAction) => void
  index: LabIndex
  period: PeriodSummary
  data: PeriodData
  run: Run
  revealAll: () => void
  revealing: boolean
}

export type ContestLoad = { status: 'loading' | 'error' } | { status: 'ready'; contest: Contest }

/** `slow` leaves time to talk over each idea and lingers on a new best. */
export function useContest(pace: 'slow' | 'fast' = 'fast'): ContestLoad {
  const [state, dispatch] = useReducer(contestReducer, INITIAL)
  const [index, setIndex] = useState<LabIndex | null>(null)
  const [loaded, setLoaded] = useState<{ period: string; data: PeriodData } | null>(null)
  const [failed, setFailed] = useState(false)
  const [revealing, setRevealing] = useState(false)
  const timers = useRef<number[]>([])

  useEffect(() => {
    getJson<LabIndex>('periods.json').then(setIndex, () => setFailed(true))
    const pending = timers.current
    return () => pending.forEach(clearTimeout)
  }, [])

  useEffect(() => {
    let live = true
    loadPeriod(state.period).then(
      (data) => {
        if (!live) return
        setLoaded({ period: state.period, data })
        setFailed(false)
      },
      () => live && setFailed(true),
    )
    return () => {
      live = false
    }
  }, [state.period])

  // One idea at a time while searching.
  const { phase, paused, shown, fee, run: seed } = state
  const dataReady = loaded?.period === state.period
  useEffect(() => {
    if (phase !== 'searching' || paused || !dataReady || !loaded) return
    const run = loaded.data.runs[runKey({ fee, run: seed })]
    const newBest = shown > STARTERS && bestSoFar(run, 'llm', shown) === shown - 1
    const wait = pace === 'fast' ? (shown < STARTERS ? 260 : 340) : shown < STARTERS ? 420 : newBest ? 2600 : 950
    const id = window.setTimeout(() => dispatch({ type: 'next' }), wait)
    return () => clearTimeout(id)
  }, [phase, paused, shown, dataReady, loaded, fee, seed, pace])

  const revealAll = useCallback(() => {
    if (!index || revealing) return
    const todo = index.periods.filter((p) => !state.opened.includes(p.end))
    if (!todo.length) return
    setRevealing(true)
    const gap = reduceMotion() ? 0 : 170
    todo.forEach((p, i) => {
      timers.current.push(window.setTimeout(() => dispatch({ type: 'reveal', period: p.end }), i * gap))
    })
    timers.current.push(window.setTimeout(() => setRevealing(false), todo.length * gap))
  }, [index, revealing, state.opened])

  return useMemo<ContestLoad>(() => {
    if (failed) return { status: 'error' }
    if (!index || !loaded) return { status: 'loading' }
    // While the next period loads, keep the last one out of view rather than mix the two.
    if (loaded.period !== state.period) return { status: 'loading' }
    const period = index.periods.find((p) => p.end === state.period) ?? index.periods[0]
    return {
      status: 'ready',
      contest: {
        state,
        dispatch,
        index,
        period,
        data: loaded.data,
        run: loaded.data.runs[runKey(state)],
        revealAll,
        revealing,
      },
    }
  }, [failed, index, loaded, state, revealAll, revealing])
}
