/** Short hover blurbs for dashboard features. */
export const HINTS = {
  tickers:
    'Any NASDAQ / NYSE symbol, including small caps such as STFS. Share classes as BRK.B; exchange prefixes like NASDAQ:STFS are accepted. Data availability is checked when the run starts.',
  customWindow:
    'Pick exact start and end dates. The engine loads warm-up history before the start date, so the equity curve and trades begin on it.',
  perHorizonExits:
    'Give each horizon its own take-profit and stop-loss. When on, every selected horizon needs both (0% disables a level).',
  warmupBars:
    "Bars of each ticker's own price history required before its signals may trade. Counted per ticker, so a recent listing waits for its own warm-up instead of trading on a few days of data.",
  maxPosition:
    'Cap on how big any single name can be (as a fraction of the book). Stops one stock from dominating.',
  grossExposure: 'Sum of absolute weights after sizing. 1.0 ≈ full capital; higher allows leverage.',
  runPipeline:
    'Fetches live prices, scores each ticker across 7 horizons, measures risk, then sizes long/short weights.',
  conviction:
    'One blended buy/sell score per ticker (−1 to +1). Horizons that disagree damp the score toward flat.',
  weights:
    'Final portfolio allocation. Positive = long, negative = short. Sized down for jumpy names and scaled to target risk.',
  horizonSignals:
    'Raw signal from each holding-period strategy before blending. Teal leans buy, rose leans sell.',
  portfolioVol: 'How jumpy the equal-weight basket is right now — used to scale the whole book.',
  targetVol:
    'Annualized risk the book is scaled toward. Too wild and positions shrink; too calm and they grow — scale-up stops at 2× leverage.',
  equityCurve:
    'Simulated capital path: multi-horizon portfolio vs classic TA baselines over your chosen window.',
  backtest:
    'Walks daily history: rebalance from blended signals + risk, chart capital, report Sharpe / drawdown / hit rate.',
  modeBacktest: 'Multi-year capital curve, baselines, and segmented performance — Rui demo path.',
  modeLive: 'Point-in-time pipeline snapshot (conviction, weights, horizon votes).',
  modeAgent:
    'One horizon agent loop: hypothesize → backtest → insights → next hypothesis (artifacts under runs/).',
  period: 'How much daily history to pull. Signals burn the first ~260 bars as warmup, so 3y or longer gives the book real room to trade.',
  initialCapital: 'Starting portfolio value for equity curve and metrics (default $10,000).',
  seedBaselines:
    'Run classic TA strategies first so the leaderboard has a bar to clear. They appear as extra iterations.',
  baselines:
    'Classic TA strategies simulated on the same panel, with the same costs, so the comparison is fair.',
  takeProfit: 'Close a lot once it gains this much. Checked against each bar high after entry — never a future bar.',
  stopLoss: 'Close a lot once it loses this much. Checked against each bar low after entry.',
  sideMode: 'Long only ignores negative conviction; long/short opens shorts from it.',
  rebalanceEvery: 'Trading days between rebalances. Longer means fewer trades and lower cost drag.',
  costBps: 'Round-trip transaction cost charged on traded notional, in basis points.',
  slippageBps: 'Adverse fill assumption on top of transaction cost, in basis points.',
  exposure:
    'Share of equity held per name over the run — longs stack up, shorts stack down, and the dashed line is the net.',
  signalEvents:
    'Every signal the engine evaluated and what happened to it: traded, held, neutral, filtered by sizing, or suppressed (warm-up, missing history, missing price). Click a row for details.',
  runManifest:
    'The exact trading rules this run executed under, plus the CSV and JSON artifacts it wrote to disk.',
  agentHorizon: 'Which holding-period strategy agent to run (one horizon = one agent).',
  agentIters:
    'Hypotheses the agent proposes and tests (1–5). Seeded baselines run on top of these, so the leaderboard is longer than this number.',
  segments: 'Where the strategy wins/loses: bull vs bear, vol buckets, industry groups.',
  tradeAudit:
    'One row per order: the strategy (and version) that signalled it, horizon, entry and exit with price sources, exit reason, and net PnL. Click a row for the ensemble constituents and the sizing decision.',
  riskComparison:
    'Walk-forward comparison of historical std, historical VaR, and EWMA/Cornish-Fisher. Missing values show as dashes, not zeros.',
  agentHistory: 'Each hypothesis iteration with train/test Sharpe and analytical insights.',
  windowStrip: 'Actual data range used for this run after download and filters.',
  tickerVol: (ticker: string) =>
    `How volatile ${ticker} is. Higher vol → smaller position for the same conviction.`,
  horizons: {
    '1d': '1d — VWAP breakout momentum (price vs 20-bar mean, vol-scaled, RSI confirm).',
    '3d': '3d — ConnorsRSI mean reversion (RSI + streak + percent rank).',
    '5d': '5d — Bollinger squeeze breakout (band width × direction vs mid).',
    '10d': '10d — SMA(10)/SMA(50) momentum blended with RSI(14).',
    '15d': '15d — residual / overreaction reversal (z-score of 15d return).',
    '1m': '1m — short-term reversal on z-scored 21d return.',
    '3m': '3m — Jegadeesh–Titman momentum (63d form, skip last month).',
  } as Record<string, string>,
} as const
