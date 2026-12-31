import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchMeta, runAgent, runBacktest, runPipeline } from '../api/client'
import type {
  AgentRequest,
  AgentResult,
  BacktestRequest,
  BacktestResult,
  DeskMeta,
  PipelineResult,
  RunRequest,
} from '../types/pipeline'

export type AsyncState<T> = {
  data: T | null
  loading: boolean
  error: string | null
  /** Seconds the in-flight request has been running, for honest progress copy. */
  elapsed: number
}

export type AsyncAction<TReq, TRes> = AsyncState<TRes> & {
  run: (request?: TReq) => Promise<TRes | null>
  cancel: () => void
  clear: () => void
  clearError: () => void
}

function useAsyncAction<TReq, TRes>(
  action: (req: TReq, signal?: AbortSignal) => Promise<TRes>,
): AsyncAction<TReq, TRes> {
  const [data, setData] = useState<TRes | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [elapsed, setElapsed] = useState(0)
  const controller = useRef<AbortController | null>(null)

  // Long runs (the agent loop takes ~10s+) need a visible clock, otherwise a
  // slow response is indistinguishable from a hung one.
  useEffect(() => {
    if (!loading) return
    setElapsed(0)
    const started = Date.now()
    const id = window.setInterval(() => {
      setElapsed(Math.floor((Date.now() - started) / 1000))
    }, 1000)
    return () => window.clearInterval(id)
  }, [loading])

  // Drop an in-flight request if the component goes away.
  useEffect(() => () => controller.current?.abort(), [])

  const run = useCallback(
    async (request: TReq = {} as TReq): Promise<TRes | null> => {
      controller.current?.abort()
      const next = new AbortController()
      controller.current = next
      setLoading(true)
      setError(null)
      try {
        const result = await action(request, next.signal)
        if (next.signal.aborted) return null
        setData(result)
        return result
      } catch (err) {
        if (next.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
          return null
        }
        setData(null)
        setError(err instanceof Error ? err.message : 'Unknown error')
        return null
      } finally {
        if (controller.current === next) {
          controller.current = null
          setLoading(false)
        }
      }
    },
    [action],
  )

  const cancel = useCallback(() => {
    controller.current?.abort()
    controller.current = null
    setLoading(false)
    setError(null)
  }, [])

  const clear = useCallback(() => {
    setData(null)
    setError(null)
  }, [])

  const clearError = useCallback(() => setError(null), [])

  return { data, loading, error, elapsed, run, cancel, clear, clearError }
}

export function usePipeline() {
  return useAsyncAction<RunRequest, PipelineResult>(runPipeline)
}

export function useBacktest() {
  return useAsyncAction<BacktestRequest, BacktestResult>(runBacktest)
}

export function useAgent() {
  return useAsyncAction<AgentRequest, AgentResult>(runAgent)
}

/** Backend capabilities, loaded once. Until it resolves the panel renders
 *  from built-in fallbacks rather than blocking. */
export function useDeskMeta() {
  const [meta, setMeta] = useState<DeskMeta | null>(null)
  const [reachable, setReachable] = useState<boolean | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    let retry: number | undefined
    const load = () => {
      fetchMeta(controller.signal)
        .then((m) => {
          setMeta(m)
          setReachable(true)
        })
        .catch(() => {
          if (controller.signal.aborted) return
          setReachable(false)
          // The backend may still be starting, so keep looking for it.
          retry = window.setTimeout(load, 3000)
        })
    }
    load()
    return () => {
      controller.abort()
      window.clearTimeout(retry)
    }
  }, [])

  return { meta, reachable }
}
