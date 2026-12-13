"""Request / response shapes for the research control panel API."""

from __future__ import annotations

from datetime import date
from typing import Any

from pydantic import BaseModel, Field, field_validator, model_validator

from src.config import HORIZONS
from src.data.symbols import validate_symbols

MAX_TICKERS = 30
PERIODS = ("1y", "2y", "3y", "5y", "10y", "max")
MIN_WINDOW_CALENDAR_DAYS = 28


def _clean_tickers(value: list[str] | None) -> list[str] | None:
    """Normalize and de-duplicate symbols; empty means "use the backend default"."""
    if value is None:
        return None
    if len(value) > MAX_TICKERS:
        raise ValueError(f"At most {MAX_TICKERS} tickers per request (got {len(value)}).")
    symbols = validate_symbols(value)
    return symbols or None


def _parse_iso(name: str, value: str) -> date:
    try:
        return date.fromisoformat(value)
    except ValueError as exc:
        raise ValueError(f"{name} must be an ISO date (YYYY-MM-DD), got {value!r}.") from exc


def _check_window(start: str | None, end: str | None) -> None:
    if (start and not end) or (end and not start):
        raise ValueError("Provide both start_date and end_date, or neither (use period).")
    if not (start and end):
        return
    start_d = _parse_iso("start_date", start)
    end_d = _parse_iso("end_date", end)
    if start_d >= end_d:
        raise ValueError("start_date must be before end_date.")
    if end_d > date.today():
        raise ValueError(f"end_date {end} is in the future.")
    if (end_d - start_d).days < MIN_WINDOW_CALENDAR_DAYS:
        raise ValueError(
            f"The window must span at least {MIN_WINDOW_CALENDAR_DAYS} calendar days "
            "(about 20 trading days)."
        )


class RunRequest(BaseModel):
    tickers: list[str] | None = Field(
        default=None,
        description="Optional override; defaults to TRADING tickers in config.",
    )
    max_position: float = Field(default=0.15, ge=0.01, le=1.0)
    gross_exposure: float = Field(default=1.0, ge=0.01, le=5.0)
    target_volatility: float | None = Field(
        default=None,
        ge=0.001,
        le=2.0,
        description=(
            "Target portfolio volatility, ANNUALIZED (0.15 = 15%/yr), matching "
            "BacktestRequest. Converted to the per-bar units the live pipeline "
            "uses before sizing. Omit to use the pipeline default."
        ),
    )

    @field_validator("tickers")
    @classmethod
    def _tickers(cls, value: list[str] | None) -> list[str] | None:
        return _clean_tickers(value)


class RunResponse(BaseModel):
    tickers: list[str]
    horizons: list[str]
    signals: dict[str, dict[str, float]]
    conviction: dict[str, float]
    volatilities: dict[str, float]
    portfolio_volatility: float
    target_volatility: float
    weights: dict[str, float]
    # Units. `portfolio_volatility` / `target_volatility` are per-bar (daily);
    # `volatilities` are per-ticker sizing inputs on a different scaling than
    # either, so they are NOT comparable to the two above. The annualized
    # fields below are the ones safe to show side by side.
    portfolio_volatility_annualized: float = 0.0
    target_volatility_annualized: float = 0.0
    volatility_basis: str = ""
    gross_exposure: float = 0.0
    net_exposure: float = 0.0
    leverage_capped: bool = False


class EquityPoint(BaseModel):
    date: str
    equity: float
    series: str = "strategy"


class MetricsBlock(BaseModel):
    total_return: float = 0.0
    annualized_return: float = 0.0
    sharpe: float = 0.0
    max_drawdown: float = 0.0
    hit_rate: float = 0.0
    signal_hit_rate: float = 0.0
    utility: float = 0.0
    turnover: float = 0.0
    n_days: float = 0.0
    final_equity: float = 0.0
    start_equity: float = 0.0


class WindowInfo(BaseModel):
    start: str
    end: str
    n_days: int
    period_used: str | None = None
    # Signals need `warmup_days` of history before the book can trade, so the
    # window that actually produced trades starts at `effective_start`.
    warmup_days: int | None = None
    effective_start: str | None = None
    n_effective_days: int | None = None
    # When warm-up history is loaded before `start`, `history_start` is the
    # first bar fetched and the equity curve still begins at `start`.
    history_start: str | None = None
    warmup_prefetched: bool = False


class SplitWindow(BaseModel):
    start: str | None = None
    end: str | None = None
    n_days: int | None = None


class ResearchWindows(BaseModel):
    as_of: str | None = None
    train: SplitWindow | None = None
    val: SplitWindow | None = None
    test: SplitWindow | None = None


class HorizonParams(BaseModel):
    """Exit rules for one selected horizon. Both levels are required (0 disables)."""

    model_config = {"extra": "forbid"}

    take_profit_pct: float = Field(ge=0.0, le=1.0)
    stop_loss_pct: float = Field(ge=0.0, le=1.0)
    max_holding_bars: int | None = Field(default=None, ge=1, le=756)


class StrategySelectionIn(BaseModel):
    model_config = {"extra": "forbid"}

    strategy_id: str
    weight: float = Field(default=1.0, gt=0.0, le=100.0)
    params: dict[str, float] = Field(default_factory=dict)


class BacktestRequest(BaseModel):
    tickers: list[str] | None = Field(
        default=None,
        description="Research universe override; defaults to a liquid NASDAQ subset.",
    )
    period: str = Field(default="3y", description="yfinance period when dates omitted.")
    start_date: str | None = Field(default=None, description="ISO date YYYY-MM-DD")
    end_date: str | None = Field(default=None, description="ISO date YYYY-MM-DD")
    initial_capital: float = Field(default=10_000.0, ge=100.0)
    max_position: float = Field(default=0.15, ge=0.01, le=1.0)
    gross_exposure: float = Field(default=1.0, ge=0.01, le=5.0)
    target_volatility: float = Field(default=0.15, ge=0.01, le=1.0)
    include_baselines: bool = True
    include_segments: bool = True
    baselines: list[str] = Field(
        default_factory=lambda: ["buy_and_hold", "sma_cross"],
    )
    take_profit_pct: float | None = Field(default=None, ge=0.0, le=1.0)
    stop_loss_pct: float | None = Field(default=None, ge=0.0, le=1.0)
    side_mode: str | None = Field(default=None)
    rebalance_every: int | None = Field(default=None, ge=1, le=63)
    cost_bps: float | None = Field(default=None, ge=0.0, le=200.0)
    slippage_bps: float | None = Field(default=None, ge=0.0, le=200.0)
    horizons: list[str] | None = Field(
        default=None, description="Signal horizons to trade. Omit for all horizons."
    )
    horizon_params: dict[str, HorizonParams] | None = Field(
        default=None,
        description=(
            "Per-horizon take-profit / stop-loss. When given, every selected horizon "
            "must be present. Omit to apply take_profit_pct / stop_loss_pct to all."
        ),
    )
    strategies: dict[str, list[StrategySelectionIn]] | None = Field(
        default=None,
        description=(
            "Per-horizon strategy selection. Several entries form a weighted-mean "
            "ensemble. Horizons not listed use their catalog strategy."
        ),
    )
    warmup_bars: int | None = Field(
        default=None,
        ge=20,
        le=756,
        description="Bars of a ticker's own history required before its signals trade.",
    )
    warmup_prefetch: bool | None = Field(
        default=None,
        description=(
            "Load warm-up history before start_date so trading can begin at start_date. "
            "Defaults to true when dates are given; requires dates."
        ),
    )

    @field_validator("tickers")
    @classmethod
    def _tickers(cls, value: list[str] | None) -> list[str] | None:
        return _clean_tickers(value)

    @field_validator("period")
    @classmethod
    def _period(cls, value: str) -> str:
        if value not in PERIODS:
            raise ValueError(f"Unknown period {value!r}. Choose from {list(PERIODS)}.")
        return value

    @model_validator(mode="after")
    def _consistency(self) -> BacktestRequest:
        _check_window(self.start_date, self.end_date)
        if self.warmup_prefetch and not (self.start_date and self.end_date):
            raise ValueError("warmup_prefetch requires start_date and end_date.")

        if self.horizons is not None:
            if not self.horizons:
                raise ValueError("Select at least one horizon.")
            unknown = [h for h in self.horizons if h not in HORIZONS]
            if unknown:
                raise ValueError(f"Unknown horizon(s): {unknown}. Choose from {HORIZONS}.")
            if len(set(self.horizons)) != len(self.horizons):
                raise ValueError(f"Duplicate horizons: {self.horizons}.")
        selected = list(self.horizons or HORIZONS)

        if self.horizon_params is not None:
            extra = [h for h in self.horizon_params if h not in selected]
            if extra:
                raise ValueError(
                    f"horizon_params has entries for horizon(s) that are not selected: {extra}."
                )
            missing = [h for h in selected if h not in self.horizon_params]
            if missing:
                raise ValueError(
                    "Take-profit and stop-loss are required for every selected horizon; "
                    f"missing: {missing}."
                )

        if self.strategies is not None:
            from src.signals.base import build_strategy

            for horizon, selections in self.strategies.items():
                if horizon not in selected:
                    raise ValueError(
                        f"strategies has an entry for horizon {horizon!r}, which is not selected."
                    )
                if not selections:
                    raise ValueError(f"strategies[{horizon}] must list at least one strategy.")
                try:
                    build_strategy([s.model_dump() for s in selections])
                except ValueError as exc:
                    raise ValueError(f"strategies[{horizon}]: {exc}") from exc
        return self


class TradeAuditRow(BaseModel):
    trade_id: str
    ticker: str
    signal_date: str
    signal_horizon: str
    signal_value: float
    signal_side: str
    entry_date: str | None = None
    entry_price: float | None = None
    exit_date: str | None = None
    exit_price: float | None = None
    quantity: float = 0.0
    notional: float = 0.0
    position_direction: str = "flat"
    take_profit_threshold: float | None = None
    stop_loss_threshold: float | None = None
    exit_reason: str | None = None
    gross_pnl: float | None = None
    transaction_cost: float = 0.0
    net_pnl: float | None = None
    return_: float | None = Field(default=None, alias="return")
    portfolio_weight: float = 0.0
    price_source: str = "close"
    # Provenance (absent on runs recorded before trading_rules.v2).
    strategy_id: str | None = None
    strategy_name: str | None = None
    strategy_version: str | None = None
    strategy_params: dict[str, Any] = Field(default_factory=dict)
    aggregation_rule: str | None = None
    components: list[dict[str, Any]] = Field(default_factory=list)
    signal_diagnostics: dict[str, float] = Field(default_factory=dict)
    conviction: float | None = None
    sizing: dict[str, Any] = Field(default_factory=dict)
    take_profit_pct: float | None = None
    stop_loss_pct: float | None = None
    signal_lag_bars: int | None = None
    holding_bars: int | None = None
    planned_exit_date: str | None = None
    bars_held: int | None = None
    entry_price_source: str | None = None
    exit_price_source: str | None = None
    exit_decision_date: str | None = None
    exit_note: str | None = None
    net_return: float | None = None
    rejection_reason: str | None = None
    config_version: str | None = None

    model_config = {"populate_by_name": True}


class SignalEventRow(BaseModel):
    date: str
    ticker: str
    horizon: str
    signal_value: float
    signal_side: str
    conviction: float | None = None
    weight: float | None = None
    status: str | None = None
    strategy_id: str | None = None
    strategy_name: str | None = None
    strategy_version: str | None = None
    aggregation_rule: str | None = None
    components: list[dict[str, Any]] = Field(default_factory=list)
    diagnostics: dict[str, float] = Field(default_factory=dict)
    bars_available: int | None = None
    min_history: int | None = None
    detail: str | None = None
    trade_id: str | None = None


class PositionPoint(BaseModel):
    date: str
    ticker: str
    weight: float


class RiskComparisonRow(BaseModel):
    method: str
    horizon: str
    confidence: float | None = None
    predicted_risk: float | None = None
    realized_risk: float | None = None
    error: float | None = None
    error_metric: str | None = None
    breach_rate: float | None = None
    n_obs: int = 0
    sample_start: str | None = None
    sample_end: str | None = None
    low_sample: bool = False
    risk_type: str | None = None


class TickerCoverageRow(BaseModel):
    ticker: str
    status: str
    first_date: str | None = None
    last_date: str | None = None
    n_bars: int = 0
    n_panel_bars: int = 0
    message: str = ""


class BacktestDiagnostics(BaseModel):
    """Why trades exited, and why signals did or did not trade."""

    model_config = {"extra": "ignore"}

    exit_reason_counts: dict[str, int] = Field(default_factory=dict)
    rejection_reason_counts: dict[str, int] = Field(default_factory=dict)
    exit_reasons_by_half: dict[str, dict[str, int]] = Field(default_factory=dict)
    half_split_date: str | None = None
    signal_status_counts: dict[str, int] = Field(default_factory=dict)
    suppressed_by_ticker: dict[str, dict[str, int]] = Field(default_factory=dict)
    first_priced_date_by_ticker: dict[str, str | None] = Field(default_factory=dict)
    first_signal_date_by_ticker: dict[str, str] = Field(default_factory=dict)
    warmup_bars: int | None = None
    warmup_requested: int | None = None
    per_ticker_warmup: bool | None = None
    integrity_ok: bool | None = None
    integrity_errors: list[str] = Field(default_factory=list)


class BacktestResponse(BaseModel):
    tickers: list[str]
    initial_capital: float
    window: WindowInfo
    research_windows: ResearchWindows | None = None
    metrics: MetricsBlock
    baselines: dict[str, MetricsBlock] = Field(default_factory=dict)
    equity_curve: list[EquityPoint]
    baseline_curves: dict[str, list[EquityPoint]] = Field(default_factory=dict)
    segments: dict = Field(default_factory=dict)
    portfolios: dict = Field(default_factory=dict)
    run_id: str | None = None
    trading_rules: dict = Field(default_factory=dict)
    trades: list[TradeAuditRow] = Field(default_factory=list)
    trades_truncated: bool = False
    signal_events: list[SignalEventRow] = Field(default_factory=list)
    signal_events_truncated: bool = False
    position_history: list[PositionPoint] = Field(default_factory=list)
    position_history_downsampled: bool = False
    risk_comparison: list[RiskComparisonRow] = Field(default_factory=list)
    artifact_paths: dict[str, str] = Field(default_factory=dict)
    data_coverage: list[TickerCoverageRow] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)
    diagnostics: BacktestDiagnostics | None = None
    strategies: dict[str, dict[str, Any]] = Field(default_factory=dict)


class TradesResponse(BaseModel):
    run_id: str
    trades: list[TradeAuditRow]


class AuditResponse(BaseModel):
    run_id: str
    trading_rules: dict = Field(default_factory=dict)
    trades: list[TradeAuditRow] = Field(default_factory=list)
    signal_events: list[SignalEventRow] = Field(default_factory=list)
    artifact_paths: dict[str, str] = Field(default_factory=dict)


class RiskAuditResponse(BaseModel):
    run_id: str
    risk_comparison: list[RiskComparisonRow] = Field(default_factory=list)


class AgentRequest(BaseModel):
    tickers: list[str] | None = None
    period: str = "3y"
    start_date: str | None = None
    end_date: str | None = None
    horizon: str = Field(default="10d")
    n_iterations: int = Field(default=2, ge=1, le=5)
    initial_capital: float = Field(default=10_000.0, ge=100.0)
    seed_baselines: bool = True

    @field_validator("tickers")
    @classmethod
    def _tickers(cls, value: list[str] | None) -> list[str] | None:
        return _clean_tickers(value)

    @model_validator(mode="after")
    def _dates_pair(self) -> AgentRequest:
        _check_window(self.start_date, self.end_date)
        return self


class AgentIteration(BaseModel):
    iteration: int
    hypothesis: str
    template: str
    params: dict[str, float]
    name: str = ""
    train_sharpe: float | None = None
    val_sharpe: float | None = None
    test_sharpe: float | None = None
    utility: float | None = None
    insights: str = ""
    code_hash: str = ""
    portfolios: dict = Field(default_factory=dict)
    test_summary: dict = Field(default_factory=dict)
    source: str = ""


class LeaderboardRow(BaseModel):
    iteration: int
    name: str = ""
    template: str = ""
    val_utility: float | None = None
    test_utility: float | None = None
    test_sharpe: float | None = None
    test_hit: float | None = None
    code_hash: str = ""


class AgentResponse(BaseModel):
    horizon: str
    window: WindowInfo
    research_windows: ResearchWindows | None = None
    tickers: list[str]
    run_dir: str
    best_iteration: int
    best_test_sharpe: float
    best_test_utility: float = 0.0
    iterations: list[AgentIteration]
    leaderboard: list[LeaderboardRow] = Field(default_factory=list)
    utility_curve: list[dict] = Field(default_factory=list)
    catalog_path: str = ""
    n_iterations_requested: int = 0
    n_seeded: int = 0


class FieldSpec(BaseModel):
    """One tunable knob, described well enough for a UI to render it."""

    name: str
    label: str
    kind: str = "number"  # number | percent | integer | select | bool | text
    default: float | int | str | bool | None = None
    minimum: float | None = None
    maximum: float | None = None
    step: float | None = None
    unit: str | None = None
    choices: list[str] = Field(default_factory=list)
    help: str = ""
    modes: list[str] = Field(default_factory=list)  # backtest | live | agent


class StrategyMeta(BaseModel):
    model_config = {"extra": "ignore"}

    strategy_id: str
    name: str
    family: str
    version: str
    description: str = ""
    rule: str = ""
    min_history: int = 0
    recommended_horizons: list[str] = Field(default_factory=list)
    params: dict[str, float] = Field(default_factory=dict)
    param_specs: dict[str, dict[str, Any]] = Field(default_factory=dict)


class HorizonDefault(BaseModel):
    horizon: str
    holding_bars: int
    take_profit_pct: float
    stop_loss_pct: float
    strategy_id: str
    strategy_name: str
    min_history: int


class LabelInfo(BaseModel):
    id: str
    label: str
    description: str = ""
    category: str | None = None


class MetaResponse(BaseModel):
    """What this build of the backend can actually do.

    The control panel renders its inputs from this, so a knob can never drift
    out of sync with the engine that consumes it.
    """

    version: str
    horizons: list[str]
    baselines: list[str]
    side_modes: list[str]
    periods: list[str]
    default_tickers: dict[str, list[str]]
    universe: list[str]
    limits: dict[str, float]
    fields: list[FieldSpec] = Field(default_factory=list)
    llm_enabled: bool = False
    strategies: list[StrategyMeta] = Field(default_factory=list)
    horizon_defaults: list[HorizonDefault] = Field(default_factory=list)
    exit_reasons: list[LabelInfo] = Field(default_factory=list)
    signal_statuses: list[LabelInfo] = Field(default_factory=list)
    timing_notes: str = ""
