export type RunMode = 'backtest' | 'live' | 'agent'

export type RunRequest = {
  tickers?: string[] | null
  max_position?: number
  gross_exposure?: number
  target_volatility?: number | null
}

export type PipelineResult = {
  tickers: string[]
  horizons: string[]
  signals: Record<string, Record<string, number>>
  conviction: Record<string, number>
  /** Per-ticker sizing inputs. NOT on the same scale as the portfolio/target
   *  figures below — see `volatility_basis`. */
  volatilities: Record<string, number>
  /** Per-bar (daily). */
  portfolio_volatility: number
  target_volatility: number
  weights: Record<string, number>
  portfolio_volatility_annualized?: number
  target_volatility_annualized?: number
  volatility_basis?: string
  gross_exposure?: number
  net_exposure?: number
  leverage_capped?: boolean
}

export type EquityPoint = {
  date: string
  equity: number
  series?: string
}

export type MetricsBlock = {
  total_return: number
  annualized_return: number
  sharpe: number
  max_drawdown: number
  hit_rate: number
  signal_hit_rate?: number
  utility?: number
  turnover: number
  n_days: number
  final_equity: number
  start_equity: number
  low_sample?: boolean
}

export type WindowInfo = {
  start: string
  end: string
  n_days: number
  period_used?: string | null
  /** Bars of history signals consume before the book can trade. */
  warmup_days?: number | null
  effective_start?: string | null
  n_effective_days?: number | null
  /** First bar fetched. Earlier than `start` when warm-up history was pre-loaded. */
  history_start?: string | null
  warmup_prefetched?: boolean
}

export type SplitWindow = {
  start?: string | null
  end?: string | null
  n_days?: number | null
}

export type ResearchWindows = {
  as_of?: string | null
  train?: SplitWindow | null
  val?: SplitWindow | null
  test?: SplitWindow | null
}

/** One constituent of an ensemble signal. */
export type StrategyComponent = {
  strategy_id: string
  strategy_name?: string
  strategy_version?: string
  weight: number
  score: number
  status: string
  contribution?: number
  detail?: string | null
}

/** How the engine turned a signal into a position size. */
export type TradeSizing = {
  method?: string
  conviction?: number | null
  horizons_used?: string[]
  volatility?: number
  raw_weight?: number
  max_position?: number
  position_cap_binding?: boolean
  gross_exposure?: number
  gross_scale?: number
  vol_target_applied?: boolean
  portfolio_volatility?: number | null
  target_volatility?: number | null
  vol_scale?: number
  leverage_capped?: boolean
  ticker_weight?: number
  sleeve_weight?: number
  sleeve_share_of_ticker?: number | null
  equity_at_signal?: number
  notional?: number
  quantity?: number
  n_tickers?: number
}

export type TradeAuditRow = {
  trade_id: string
  ticker: string
  signal_date: string
  signal_horizon: string
  signal_value: number
  signal_side: string
  entry_date?: string | null
  entry_price?: number | null
  exit_date?: string | null
  exit_price?: number | null
  quantity?: number
  notional?: number
  position_direction: string
  take_profit_threshold?: number | null
  stop_loss_threshold?: number | null
  exit_reason?: string | null
  gross_pnl?: number | null
  transaction_cost?: number
  net_pnl?: number | null
  return?: number | null
  portfolio_weight?: number
  price_source?: string
  strategy_id?: string | null
  strategy_name?: string | null
  strategy_version?: string | null
  strategy_params?: Record<string, unknown>
  aggregation_rule?: string | null
  components?: StrategyComponent[]
  signal_diagnostics?: Record<string, number>
  conviction?: number | null
  sizing?: TradeSizing
  take_profit_pct?: number | null
  stop_loss_pct?: number | null
  signal_lag_bars?: number | null
  holding_bars?: number | null
  planned_exit_date?: string | null
  bars_held?: number | null
  entry_price_source?: string | null
  exit_price_source?: string | null
  exit_decision_date?: string | null
  exit_note?: string | null
  net_return?: number | null
  rejection_reason?: string | null
  config_version?: string | null
}

export type SignalEventRow = {
  date: string
  ticker: string
  horizon: string
  signal_value: number
  signal_side: string
  conviction?: number | null
  weight?: number | null
  status?: string | null
  strategy_id?: string | null
  strategy_name?: string | null
  strategy_version?: string | null
  aggregation_rule?: string | null
  components?: StrategyComponent[]
  diagnostics?: Record<string, number>
  bars_available?: number | null
  min_history?: number | null
  detail?: string | null
  trade_id?: string | null
}

export type TickerCoverageRow = {
  ticker: string
  status: string
  first_date?: string | null
  last_date?: string | null
  n_bars: number
  n_panel_bars: number
  message: string
}

export type BacktestDiagnostics = {
  exit_reason_counts: Record<string, number>
  rejection_reason_counts: Record<string, number>
  exit_reasons_by_half: Record<string, Record<string, number>>
  half_split_date?: string | null
  signal_status_counts: Record<string, number>
  suppressed_by_ticker: Record<string, Record<string, number>>
  first_priced_date_by_ticker: Record<string, string | null>
  first_signal_date_by_ticker: Record<string, string>
  warmup_bars?: number | null
  warmup_requested?: number | null
  per_ticker_warmup?: boolean | null
  integrity_ok?: boolean | null
  integrity_errors: string[]
}

export type HorizonStrategyInfo = {
  strategy_id: string
  strategy_name: string
  strategy_version: string
  min_history: number
}

export type RiskComparisonRow = {
  method: string
  horizon: string
  confidence?: number | null
  predicted_risk?: number | null
  realized_risk?: number | null
  error?: number | null
  error_metric?: string | null
  breach_rate?: number | null
  n_obs: number
  sample_start?: string | null
  sample_end?: string | null
  low_sample?: boolean
  risk_type?: string | null
}

export type PositionPoint = {
  date: string
  ticker: string
  weight: number
}

export type BacktestRequest = {
  tickers?: string[] | null
  period?: string
  start_date?: string | null
  end_date?: string | null
  initial_capital?: number
  max_position?: number
  gross_exposure?: number
  target_volatility?: number
  include_baselines?: boolean
  include_segments?: boolean
  baselines?: string[]
  take_profit_pct?: number | null
  stop_loss_pct?: number | null
  side_mode?: string | null
  rebalance_every?: number | null
  cost_bps?: number | null
  slippage_bps?: number | null
  horizons?: string[] | null
  horizon_params?: Record<string, HorizonParamsRequest> | null
  strategies?: Record<string, StrategySelection[]> | null
  warmup_bars?: number | null
  warmup_prefetch?: boolean | null
}

export type HorizonParamsRequest = {
  take_profit_pct: number
  stop_loss_pct: number
  max_holding_bars?: number | null
}

export type StrategySelection = {
  strategy_id: string
  weight?: number
  params?: Record<string, number>
}

export type BacktestResult = {
  tickers: string[]
  initial_capital: number
  window: WindowInfo
  research_windows?: ResearchWindows | null
  metrics: MetricsBlock
  baselines: Record<string, MetricsBlock>
  equity_curve: EquityPoint[]
  baseline_curves: Record<string, EquityPoint[]>
  segments: {
    regime?: Record<string, MetricsBlock | Record<string, unknown>>
    volatility?: Record<string, MetricsBlock | Record<string, unknown>>
    industry?: Record<string, MetricsBlock | Record<string, unknown>>
  }
  portfolios?: Record<string, unknown>
  run_id?: string | null
  trading_rules?: Record<string, unknown>
  trades?: TradeAuditRow[]
  trades_truncated?: boolean
  signal_events?: SignalEventRow[]
  signal_events_truncated?: boolean
  position_history?: PositionPoint[]
  position_history_downsampled?: boolean
  risk_comparison?: RiskComparisonRow[]
  artifact_paths?: Record<string, string>
  data_coverage?: TickerCoverageRow[]
  warnings?: string[]
  diagnostics?: BacktestDiagnostics | null
  strategies?: Record<string, HorizonStrategyInfo>
}

export type AgentRequest = {
  tickers?: string[] | null
  period?: string
  start_date?: string | null
  end_date?: string | null
  horizon?: string
  n_iterations?: number
  initial_capital?: number
  seed_baselines?: boolean
}

export type AgentIteration = {
  iteration: number
  hypothesis: string
  template: string
  params: Record<string, number>
  name?: string
  train_sharpe: number | null
  val_sharpe?: number | null
  test_sharpe: number | null
  utility?: number | null
  insights: string
  code_hash: string
  portfolios?: Record<string, unknown>
  test_summary?: Record<string, number>
  source?: string
}

export type LeaderboardRow = {
  iteration: number
  name: string
  template: string
  val_utility?: number | null
  test_utility: number | null
  test_sharpe: number | null
  test_hit: number | null
  code_hash: string
}

export type AgentResult = {
  horizon: string
  window: WindowInfo
  research_windows?: ResearchWindows | null
  tickers: string[]
  run_dir: string
  best_iteration: number
  best_test_sharpe: number
  best_test_utility?: number
  iterations: AgentIteration[]
  leaderboard?: LeaderboardRow[]
  utility_curve?: { iteration: number; utility: number; name?: string; template?: string }[]
  catalog_path?: string
  n_iterations_requested?: number
  /** Seeded baseline runs included on top of the requested iterations. */
  n_seeded?: number
}

/** Fallback only. The live list comes from GET /api/meta. */
export const HORIZONS = ['1d', '3d', '5d', '10d', '15d', '1m', '3m'] as const

export type FieldKind = 'number' | 'percent' | 'integer' | 'select' | 'bool' | 'text'

export type FieldSpec = {
  name: string
  label: string
  kind: FieldKind
  default: number | string | boolean | null
  minimum?: number | null
  maximum?: number | null
  step?: number | null
  unit?: string | null
  choices: string[]
  help: string
  modes: RunMode[]
}

/** What this build of the backend can actually do. Controls are rendered from
 *  this, so a knob can never drift out of sync with the engine behind it. */
export type DeskMeta = {
  version: string
  horizons: string[]
  baselines: string[]
  side_modes: string[]
  periods: string[]
  default_tickers: Record<string, string[]>
  universe: string[]
  limits: Record<string, number>
  fields: FieldSpec[]
  llm_enabled: boolean
  strategies?: StrategyMeta[]
  horizon_defaults?: HorizonDefault[]
  exit_reasons?: LabelInfo[]
  signal_statuses?: LabelInfo[]
  timing_notes?: string
}

export type StrategyParamSpec = {
  default: number
  minimum: number
  maximum: number
  integer: boolean
  description: string
}

export type StrategyMeta = {
  strategy_id: string
  name: string
  family: string
  version: string
  description: string
  rule: string
  min_history: number
  recommended_horizons: string[]
  params: Record<string, number>
  param_specs: Record<string, StrategyParamSpec>
}

export type HorizonDefault = {
  horizon: string
  holding_bars: number
  take_profit_pct: number
  stop_loss_pct: number
  strategy_id: string
  strategy_name: string
  min_history: number
}

export type LabelInfo = {
  id: string
  label: string
  description: string
  category?: string | null
}

export type TradesResult = {
  run_id: string
  trades: TradeAuditRow[]
}

export type AuditResult = {
  run_id: string
  trading_rules?: Record<string, unknown>
  trades: TradeAuditRow[]
  signal_events: SignalEventRow[]
  artifact_paths?: Record<string, string>
}

export type RiskAuditResult = {
  run_id: string
  risk_comparison: RiskComparisonRow[]
}
