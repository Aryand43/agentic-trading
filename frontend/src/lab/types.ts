/** Saved contest data written by examples/export_lab_data.py. */
export type PlayerId = 'llm' | 'random_search' | 'rule_tweak'
export type SeriesId = PlayerId | 'market'

/** template, params, val score, val Sharpe, val return, test return, names traded in test, names traded in val */
export type Idea = [
  template: string,
  params: Record<string, number>,
  score: number,
  valSharpe: number | null,
  valReturn: number | null,
  testReturn: number | null,
  testNames: number,
  valNames: number,
]

/** ticker, side, signal date, signal, entry date, entry price, exit date, exit price, exit reason, profit */
export type Trade = [
  ticker: string,
  side: 1 | -1,
  signalDate: string,
  signal: number,
  entryDate: string,
  entryPrice: number,
  exitDate: string,
  exitPrice: number,
  reason: string,
  profit: number,
]

export type PlayerRun = { c: number; w: number; r: number; s: Idea[] }
export type Run = Record<PlayerId, PlayerRun> & { notes: string[] }
export type Curve = { v: number[]; t: number[]; tr: Trade[] }

export type PeriodData = {
  val: string[]
  test: string[]
  market: number[]
  px: Record<string, number[]>
  curves: Curve[]
  runs: Record<string, Run>
}

export type PeriodSummary = {
  end: string
  start: string
  market: number
  avg: Record<string, Record<PlayerId, number>>
}

export type LabIndex = {
  periods: PeriodSummary[]
  /** Share of runs whose chosen strategy never traded in the test. */
  idle: Record<PlayerId, number>
}
