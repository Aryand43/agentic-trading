import { HINTS } from '../content/hints'
import { num, pct, signedPct } from '../lib/format'
import type { PipelineResult } from '../types/pipeline'
import { ConvictionChart } from './ConvictionChart'
import { HorizonGrid } from './HorizonGrid'
import { WeightsChart } from './WeightsChart'
import { Callout } from './ui'
import { Hint } from './Hint'

function Stat({ label, value, hint, tone }: { label: string; value: string; hint: string; tone?: string }) {
  return (
    <div className="bg-white px-3 py-2.5">
      <Hint text={hint}>
        <p className="cursor-help text-[10px] font-medium uppercase tracking-wide text-muted">
          {label}
        </p>
      </Hint>
      <p className={`mt-0.5 font-mono text-base font-semibold tabular-nums ${tone ?? 'text-ink'}`}>
        {value}
      </p>
    </div>
  )
}

/** The live snapshot: what the book would hold right now.
 *
 *  Volatility numbers here come in two different units. Portfolio and target
 *  vol are per-bar figures the engine compares directly; the per-ticker values
 *  are sizing inputs on a different scaling. They used to sit in one flat row
 *  of four-decimal numbers that invited exactly the wrong comparison.
 */
export function LiveBook({ data }: { data: PipelineResult }) {
  const portAnn = data.portfolio_volatility_annualized
  const targetAnn = data.target_volatility_annualized
  const gross = data.gross_exposure ?? Object.values(data.weights).reduce((a, w) => a + Math.abs(w), 0)
  const net = data.net_exposure ?? Object.values(data.weights).reduce((a, w) => a + w, 0)
  const longs = Object.values(data.weights).filter((w) => w > 0).length
  const shorts = Object.values(data.weights).filter((w) => w < 0).length

  return (
    <div className="space-y-6">
      {data.leverage_capped ? (
        <Callout tone="warn" title="Book is at the 2× leverage cap">
          The target volatility is far above what this basket realizes, so sizing was clamped and
          gross exposure no longer follows your setting. Lower the target to size the book properly.
        </Callout>
      ) : null}

      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-4">
        <Stat
          label="Gross exposure"
          value={pct(gross)}
          hint="Sum of absolute weights — how much capital is deployed, longs and shorts together."
        />
        <Stat
          label="Net exposure"
          value={signedPct(net)}
          hint="Longs minus shorts — the book's directional tilt."
          tone={net >= 0 ? 'text-teal' : 'text-rose'}
        />
        <Stat
          label="Portfolio vol"
          value={portAnn != null ? pct(portAnn) : num(data.portfolio_volatility, 4)}
          hint={HINTS.portfolioVol}
        />
        <Stat
          label="Target vol"
          value={targetAnn != null ? pct(targetAnn) : num(data.target_volatility, 4)}
          hint={HINTS.targetVol}
        />
      </dl>

      <p className="font-mono text-[11px] text-muted">
        {longs} long
        {longs === 1 ? '' : 's'}
        <span className="mx-1.5 text-line">·</span>
        {shorts} short
        {shorts === 1 ? '' : 's'}
        {portAnn != null ? (
          <>
            <span className="mx-1.5 text-line">·</span>
            volatility shown annualized
          </>
        ) : null}
      </p>

      <div className="grid gap-6 lg:grid-cols-2">
        <div>
          <Hint text={HINTS.conviction}>
            <h3 className="mb-2 cursor-help text-xs font-medium uppercase tracking-wide text-muted">
              Conviction
            </h3>
          </Hint>
          <ConvictionChart conviction={data.conviction} />
        </div>
        <div>
          <Hint text={HINTS.weights}>
            <h3 className="mb-2 cursor-help text-xs font-medium uppercase tracking-wide text-muted">
              Weights
            </h3>
          </Hint>
          <WeightsChart weights={data.weights} />
        </div>
      </div>

      <div>
        <Hint text={HINTS.horizonSignals}>
          <h3 className="mb-2 cursor-help text-xs font-medium uppercase tracking-wide text-muted">
            Horizon votes
          </h3>
        </Hint>
        <HorizonGrid
          tickers={data.tickers}
          horizons={data.horizons}
          signals={data.signals}
        />
      </div>

      <div>
        <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">
          Per-ticker risk (sizing input)
        </h3>
        <div className="flex flex-wrap gap-x-8 gap-y-3">
          {Object.entries(data.volatilities).map(([ticker, vol]) => (
            <div key={ticker}>
              <Hint text={HINTS.tickerVol(ticker)}>
                <p className="cursor-help text-[11px] font-medium uppercase tracking-[0.14em] text-muted">
                  {ticker}
                </p>
              </Hint>
              <p className="mt-0.5 font-mono text-sm font-medium tabular-nums">{num(vol, 4)}</p>
            </div>
          ))}
        </div>
        {data.volatility_basis ? (
          <p className="mt-2 max-w-2xl text-[11px] leading-relaxed text-muted">
            {data.volatility_basis}
          </p>
        ) : null}
      </div>
    </div>
  )
}
