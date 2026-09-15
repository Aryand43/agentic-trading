import type {
  AgentRequest,
  AgentResult,
  AuditResult,
  BacktestRequest,
  BacktestResult,
  DeskMeta,
  PipelineResult,
  RiskAuditResult,
  RunRequest,
  TradesResult,
} from '../types/pipeline'

async function readError(response: Response): Promise<string> {
  let detail = `Request failed (${response.status})`
  try {
    const payload = (await response.json()) as {
      detail?: string | { msg?: string; loc?: (string | number)[] }[]
    }
    if (typeof payload.detail === 'string') {
      detail = payload.detail
    } else if (Array.isArray(payload.detail)) {
      detail = payload.detail
        .map((d) => {
          const field = d.loc?.filter((p) => p !== 'body').join('.')
          // Pydantic prefixes messages from custom validators with "Value error, ".
          const msg = (d.msg ?? '').replace(/^Value error,\s*/, '')
          return field ? `${field}: ${msg}`.trim() : msg || JSON.stringify(d)
        })
        .join('; ')
    }
  } catch {
    /* non-JSON error body — keep the status line */
  }
  return detail
}

async function postJson<T>(url: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  })
  if (!response.ok) throw new Error(await readError(response))
  return response.json() as Promise<T>
}

async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal })
  if (!response.ok) throw new Error(await readError(response))
  return response.json() as Promise<T>
}

/** Capabilities of the running backend. Controls render from this. */
export async function fetchMeta(signal?: AbortSignal): Promise<DeskMeta> {
  return getJson<DeskMeta>('/api/meta', signal)
}

export async function runPipeline(
  body: RunRequest = {},
  signal?: AbortSignal,
): Promise<PipelineResult> {
  return postJson<PipelineResult>('/api/run', body, signal)
}

export async function runBacktest(
  body: BacktestRequest = {},
  signal?: AbortSignal,
): Promise<BacktestResult> {
  return postJson<BacktestResult>('/api/backtest', body, signal)
}

export async function runAgent(
  body: AgentRequest = {},
  signal?: AbortSignal,
): Promise<AgentResult> {
  return postJson<AgentResult>('/api/agent', body, signal)
}

/** Full trade list from the run's artifacts on disk — the inline response is
 *  capped, so this is how the UI shows every fill. */
export async function fetchBacktestTrades(
  runId: string,
  signal?: AbortSignal,
): Promise<TradesResult> {
  return getJson<TradesResult>(`/api/backtest/${encodeURIComponent(runId)}/trades`, signal)
}

export async function fetchBacktestAudit(
  runId: string,
  signal?: AbortSignal,
): Promise<AuditResult> {
  return getJson<AuditResult>(`/api/backtest/${encodeURIComponent(runId)}/audit`, signal)
}

export async function fetchBacktestRisk(
  runId: string,
  signal?: AbortSignal,
): Promise<RiskAuditResult> {
  return getJson<RiskAuditResult>(`/api/backtest/${encodeURIComponent(runId)}/risk`, signal)
}
