import clsx from 'clsx'
import { HINTS } from '../content/hints'
import { horizonName, num, pct, signedNum, signedPct } from '../lib/format'
import type { PipelineResult } from '../types/pipeline'
import { Callout, Heading, SplitBar, StatRow, rowClass, tableClass, thClass } from './ui'

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0)

/** Green for buy, red for sell, stronger with the vote. Text flips to white on dark cells. */
function voteStyle(v: number) {
  const strength = Math.round(Math.min(1, Math.abs(v)) * 100)
  if (strength < 5) return { background: 'var(--color-mist)' }
  const base = v > 0 ? 'var(--color-up)' : 'var(--color-down)'
  return {
    background: `color-mix(in srgb, ${base} ${Math.max(12, strength)}%, white)`,
    color: strength > 62 ? '#fff' : 'var(--color-ink)',
  }
}

/** What the strategies would hold as of the last close. */
export function LiveBook({ data }: { data: PipelineResult }) {
  const weights = Object.values(data.weights)
  const gross = data.gross_exposure ?? sum(weights.map(Math.abs))
  const net = data.net_exposure ?? sum(weights)
  const vol = data.portfolio_volatility_annualized
  const target = data.target_volatility_annualized

  const lean =
    gross < 0.005
      ? null
      : Math.abs(net) < 0.02
        ? 'evenly balanced'
        : `${Math.abs(net) < gross / 2 ? 'slightly' : 'mostly'} ${net > 0 ? 'long' : 'short'}`
  const title = lean ? `${pct(gross, 0)} invested, and ${lean}` : 'Nothing to hold today'
  let sub = ''
  if (vol != null && target != null && lean) {
    const moving = `These stocks are moving at ${pct(vol)} a year against a target of ${pct(target)}`
    sub =
      vol > target * 1.02
        ? `${moving}, so positions are smaller.`
        : vol < target * 0.98
          ? `${moving}, so positions are larger.`
          : `${moving}.`
  }
  const widest = Math.max(...weights.map(Math.abs), 0.0001)

  return (
    <>
      <h1 className="text-[32px] leading-tight font-extrabold tracking-tight text-balance">{title}</h1>
      <p className="mt-1.5 text-lg text-muted">{sub}</p>
      {data.leverage_capped ? (
        <div className="mt-4">
          <Callout tone="warn" title="Positions are at the 2× limit">
            The target volatility is far above how much these stocks move. Lower it to size positions
            properly.
          </Callout>
        </div>
      ) : null}

      <div className="mt-6 space-y-9">
        <StatRow
          stats={[
            { label: 'Total invested', value: pct(gross), sub: 'Longs plus shorts' },
            { label: 'Net position', value: signedPct(net), sub: 'Longs minus shorts' },
            { label: 'Current volatility', value: pct(vol), sub: 'A year', hint: HINTS.portfolioVol },
            { label: 'Target volatility', value: pct(target), sub: 'A year', hint: HINTS.targetVol },
          ]}
        />

        <section>
          <Heading aside="Bars to the right mean buy, to the left mean sell">Positions</Heading>
          <table className={tableClass}>
            <thead>
              <tr className={rowClass}>
                <th scope="col" className={thClass}>
                  Stock
                </th>
                <th scope="col" className={clsx(thClass, 'text-right')}>
                  Volatility*
                </th>
                <th scope="col" className={thClass} colSpan={2} title={HINTS.conviction}>
                  Conviction, from −1 to +1
                </th>
                <th scope="col" className={clsx(thClass, 'pl-8')} colSpan={2}>
                  Share of the account
                </th>
              </tr>
            </thead>
            <tbody>
              {data.tickers.map((t) => {
                const weight = data.weights[t] ?? 0
                const conviction = data.conviction[t] ?? 0
                return (
                  <tr key={t} className={rowClass}>
                    <th scope="row" className="py-3 pr-4 text-base font-bold">
                      {t}
                    </th>
                    <td className="w-24 py-3 pr-4 text-right">{num(data.volatilities[t], 3)}</td>
                    <td className="w-[28%] py-3">
                      <SplitBar share={conviction} />
                    </td>
                    <td className="w-20 py-3 text-right">{signedNum(conviction)}</td>
                    <td className="w-[30%] py-3 pl-8">
                      <SplitBar share={weight / widest} />
                    </td>
                    <td className="w-32 py-3 text-right">
                      <span className="font-bold">{signedPct(weight)}</span>{' '}
                      <span className="inline-block w-11 text-muted">
                        {weight > 0 ? 'Long' : weight < 0 ? 'Short' : 'None'}
                      </span>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          <p className="mt-2.5 text-sm text-muted">
            * Used to size each position: the higher it is, the smaller the position. It&apos;s on a different
            scale from the yearly figures above, so only compare stocks with each other.
          </p>
        </section>

        <section>
          <Heading hint={HINTS.votes} aside="Green is buy, red is sell">
            How each holding period votes
          </Heading>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] border-separate border-spacing-1 text-center text-[15px]">
              <thead>
                <tr>
                  <th />
                  {data.horizons.map((h) => (
                    <th key={h} scope="col" className="pb-1 text-sm font-medium whitespace-nowrap text-muted">
                      {horizonName(h)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.tickers.map((t) => (
                  <tr key={t}>
                    <th scope="row" className="pr-4 text-left text-base font-bold">
                      {t}
                    </th>
                    {data.horizons.map((h) => {
                      const v = (data.signals[t]?.[h] ?? 0) + 0
                      return (
                        <td key={h} className="h-12 min-w-20 rounded-md font-semibold" style={voteStyle(v)}>
                          {Math.abs(v) < 0.005 ? '0.00' : signedNum(v)}
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </>
  )
}
