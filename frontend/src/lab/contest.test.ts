import { describe, expect, it } from 'vitest'
import { accountValues, bestSoFar, contestReducer, INITIAL, resultHeadline, tally, verdict } from './contest'
import { signedPct } from './format'
import type { Idea, PeriodData, PeriodSummary, PlayerRun, Run, Trade } from './types'

const idea = (score: number): Idea => ['reversal', { lookback: 10, z_window: 80 }, score, 1, 0.01, 0.01, 5, 5]
const player = (c: number, r: number): PlayerRun => ({ c, w: 1, r, s: [idea(0.3), idea(0.6), idea(0.6), idea(0.5)] })
const trade: Trade = ['AMD', 1, '2026-11-24', 0.9, '2026-11-25', 406, '2026-12-01', 438, 'take_profit', 50]

const run = (ai: PlayerRun, random: PlayerRun): Run => ({ llm: ai, random_search: random, rule_tweak: player(1, 0), notes: [] })
const data = { curves: [{ v: [], t: [], tr: [trade] }, { v: [], t: [], tr: [trade] }, { v: [], t: [], tr: [] }] } as unknown as PeriodData

describe('contestReducer', () => {
  it('keeps the test sealed until every idea has been tried', () => {
    const searching = contestReducer(INITIAL, { type: 'start' })
    expect(contestReducer(INITIAL, { type: 'openTest' }).phase).toBe('ready')
    expect(contestReducer(searching, { type: 'openTest' }).phase).toBe('searching')
  })

  it('moves from searching to picked on the last idea, then opens', () => {
    let state = contestReducer(INITIAL, { type: 'start' })
    for (let i = 0; i < 24; i++) state = contestReducer(state, { type: 'next' })
    expect(state).toMatchObject({ phase: 'picked', shown: 24 })
    state = contestReducer(state, { type: 'openTest' })
    expect(state).toMatchObject({ phase: 'open', opened: ['2026-12-14'] })
  })

  it('seals the test again when the period, fee or run changes', () => {
    const open = contestReducer(contestReducer(INITIAL, { type: 'finish' }), { type: 'openTest' })
    const next = contestReducer(open, { type: 'set', field: 'run', value: '3' })
    expect(next).toMatchObject({ phase: 'ready', run: '3', opened: ['2026-12-14'] })
    expect(contestReducer(open, { type: 'set', field: 'fee', value: '20' }).opened).toEqual([])
  })
})

describe('results in words', () => {
  it('takes the first idea when two share the best score', () => {
    expect(bestSoFar(run(player(0, 0), player(1, 0)), 'llm', 3)).toBe(1)
  })

  it('writes the headline from the numbers', () => {
    expect(resultHeadline(data, run(player(0, 0.0108), player(1, -0.011)))).toBe('The AI made 1.1%. Random guessing lost 1.1%.')
    expect(resultHeadline(data, run(player(0, 0.0001), player(2, 0)))).toBe('The AI broke even. Random guessing never traded.')
    expect(resultHeadline(data, run(player(0, -0.02), player(0, -0.02)))).toBe('Both picked the same strategy and lost 2.0%')
    expect(resultHeadline(data, run(player(2, 0), player(2, 0)))).toBe('Both picked the same strategy, and it never traded')
  })

  it('counts wins and only names a winner when the gap is clear', () => {
    const at = (llm: number, random_search: number) =>
      ({ end: '', start: '', market: 0, avg: { 5: { llm, random_search, rule_tweak: 0 } } }) as PeriodSummary
    expect(tally([at(0.02, 0.01), at(0, 0.01), at(0.01, 0.01)], '5')).toEqual({ ai: 1, random: 1, tied: 1 })
    expect(verdict({ ai: 4, random: 6, tied: 2 })).toBe('there is no clear winner')
    expect(verdict({ ai: 8, random: 3, tied: 1 })).toContain('AI came out ahead')
  })

  it('never prints a sign in front of zero', () => {
    expect(signedPct(-0.0001)).toBe('0.0%')
    expect(signedPct(-0.0108)).toBe('−1.1%')
  })
})

it('shows real account values, with each part starting at $10,000', () => {
  const data = {
    val: ['a', 'b'],
    test: ['c', 'd'],
    market: [8000, 8800, 10_000, 9900],
    curves: [{ v: [10_000, 10_100], t: [10_000, 10_050], tr: [] }],
  } as unknown as PeriodData
  const run = { llm: { c: 0 } } as unknown as Run
  expect(accountValues(data, run, 'llm')).toEqual({ chosen: [10_000, 10_100], test: [10_000, 10_050] })
  const market = accountValues(data, run, 'market')
  expect(market.chosen.map(Math.round)).toEqual([10_000, 11_000])
  expect(market.test.map(Math.round)).toEqual([10_000, 9900])
})
