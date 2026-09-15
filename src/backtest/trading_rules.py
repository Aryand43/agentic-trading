"""Typed trading configuration for auditable, point-in-time backtests.

Timing convention (no look-ahead) — full detail in docs/BACKTEST_SPEC.md
-----------------------------------------------------------------------
- A decision at bar T uses Close through T's close only.
- Entries and rebalance exits execute at the open of T + ``signal_lag_bars``
  (default 1); without Open data they use that bar's close and record it.
- Position size uses equity marked at T's close.
- A horizon of h sessions exits at the close of entry_bar + h − 1.
- Take-profit / stop-loss use the high/low of bars after the fill; an open
  fill may trigger on its own bar, a close fill from the next bar.
- Warm-up is counted per ticker from its first priced bar.
- Prices are never fabricated; every fill records its price source.
"""

from __future__ import annotations

from enum import Enum
from typing import Any, Optional

from pydantic import BaseModel, Field, field_validator, model_validator

from src.config import HORIZON_TRADING_DAYS, HORIZONS, RESEARCH

CONFIG_VERSION = "trading_rules.v2"

TIMING_NOTES = (
    "Decisions at bar T use Close through T only; sizing uses equity marked at T's close. "
    "Entries and rebalance exits execute at the open of T+signal_lag_bars (default T+1); "
    "without Open data the fill is that bar's close and the price source says so. "
    "A horizon of h sessions exits at the close of entry bar + h − 1. Take-profit and "
    "stop-loss use the high/low of bars after the fill (an open fill can trigger on its "
    "own bar, a close fill from the next bar); if the open gaps through a level the fill "
    "is the open, and if both levels trade on one bar the stop-loss is assumed. Warm-up "
    "is counted per ticker from its first priced bar. Positions still open on the final "
    "bar are liquidated at its close; no entry fills on the final bar."
)


class SideMode(str, Enum):
    long_only = "long_only"
    long_short = "long_short"


class HorizonRule(BaseModel):
    """Per-horizon exit overrides. ``None`` falls back to the global rule."""

    model_config = {"extra": "forbid"}

    take_profit_pct: Optional[float] = Field(default=None, ge=0.0, le=1.0)
    stop_loss_pct: Optional[float] = Field(default=None, ge=0.0, le=1.0)
    max_holding_bars: Optional[int] = Field(default=None, ge=1, le=756)


class StrategySelection(BaseModel):
    """One strategy (with optional params and ensemble weight) for a horizon."""

    model_config = {"extra": "forbid"}

    strategy_id: str
    weight: float = Field(default=1.0, gt=0.0, le=100.0)
    params: dict[str, float] = Field(default_factory=dict)


def default_strategy_id(horizon: str) -> str:
    return f"catalog_{horizon}"


class TradingRules(BaseModel):
    """Explicit, serializable trading rules for one backtest run."""

    model_config = {"extra": "forbid"}

    horizons: list[str] = Field(default_factory=lambda: list(HORIZONS))
    signal_lag_bars: int = Field(default=1, ge=1, le=5)
    entry_price_field: str = Field(default="open")
    take_profit_pct: float = Field(default=0.08, ge=0.0, le=1.0)
    stop_loss_pct: float = Field(default=0.04, ge=0.0, le=1.0)
    max_holding_bars: dict[str, int] = Field(default_factory=dict)
    horizon_rules: dict[str, HorizonRule] = Field(default_factory=dict)
    strategy_assignments: dict[str, list[StrategySelection]] = Field(default_factory=dict)
    side_mode: SideMode = Field(default=SideMode.long_short)
    rebalance_every: int = Field(default=5, ge=1, le=63)
    cost_bps: float = Field(default=5.0, ge=0.0, le=200.0)
    slippage_bps: float = Field(default=0.0, ge=0.0, le=200.0)
    long_threshold: float = Field(default=0.05, ge=0.0, le=1.0)
    short_threshold: float = Field(default=0.05, ge=0.0, le=1.0)
    max_position: float = Field(default=0.15, ge=0.01, le=1.0)
    gross_exposure: float = Field(default=1.0, ge=0.01, le=5.0)
    initial_capital: float = Field(default=10_000.0, ge=100.0)
    warmup_bars: int = Field(default=260, ge=5)
    per_ticker_warmup: bool = Field(default=True)
    target_volatility: Optional[float] = Field(default=0.15, ge=0.01, le=1.0)
    max_leverage: float = Field(default=2.0, ge=0.1, le=10.0)
    timing_notes: str = Field(default=TIMING_NOTES)

    @field_validator("horizons")
    @classmethod
    def _known_horizons(cls, value: list[str]) -> list[str]:
        if not value:
            raise ValueError("horizons must be non-empty.")
        unknown = [h for h in value if h not in HORIZONS]
        if unknown:
            raise ValueError(f"Unknown horizon(s): {unknown}. Choose from {HORIZONS}.")
        if len(set(value)) != len(value):
            raise ValueError(f"Duplicate horizons: {value}.")
        return list(value)

    @field_validator("horizon_rules")
    @classmethod
    def _known_rule_horizons(cls, value: dict[str, HorizonRule]) -> dict[str, HorizonRule]:
        unknown = [h for h in value if h not in HORIZONS]
        if unknown:
            raise ValueError(f"horizon_rules has unknown horizon(s): {unknown}.")
        return value

    @field_validator("strategy_assignments")
    @classmethod
    def _valid_assignments(
        cls, value: dict[str, list[StrategySelection]]
    ) -> dict[str, list[StrategySelection]]:
        from src.signals.base import build_strategy

        for horizon, selections in value.items():
            if horizon not in HORIZONS:
                raise ValueError(f"strategy_assignments has unknown horizon {horizon!r}.")
            if not selections:
                raise ValueError(f"strategy_assignments[{horizon}] must list at least one strategy.")
            build_strategy(selections)  # raises ValueError on bad ids / params
        return value

    @field_validator("entry_price_field")
    @classmethod
    def _entry_field(cls, value: str) -> str:
        allowed = {"open", "close"}
        if value not in allowed:
            raise ValueError(f"entry_price_field must be one of {allowed}.")
        return value

    @field_validator("side_mode", mode="before")
    @classmethod
    def _side_mode(cls, value: Any) -> Any:
        if isinstance(value, str):
            return value.strip().lower()
        return value

    @model_validator(mode="after")
    def _holding_defaults(self) -> TradingRules:
        holding = dict(self.max_holding_bars)
        for horizon in self.horizons:
            rule = self.horizon_rules.get(horizon)
            if rule is not None and rule.max_holding_bars is not None:
                holding[horizon] = int(rule.max_holding_bars)
            elif horizon not in holding:
                holding[horizon] = int(HORIZON_TRADING_DAYS[horizon])
            if holding[horizon] < 1:
                raise ValueError(f"max_holding_bars[{horizon}] must be >= 1.")
        self.max_holding_bars = holding
        return self

    def holding_bars(self, horizon: str) -> int:
        rule = self.horizon_rules.get(horizon)
        if rule is not None and rule.max_holding_bars is not None:
            return int(rule.max_holding_bars)
        if horizon in self.max_holding_bars:
            return int(self.max_holding_bars[horizon])
        if horizon not in HORIZON_TRADING_DAYS:
            raise ValueError(f"Unknown horizon: {horizon}")
        return int(HORIZON_TRADING_DAYS[horizon])

    def take_profit_for(self, horizon: str) -> float:
        rule = self.horizon_rules.get(horizon)
        if rule is not None and rule.take_profit_pct is not None:
            return float(rule.take_profit_pct)
        return float(self.take_profit_pct)

    def stop_loss_for(self, horizon: str) -> float:
        rule = self.horizon_rules.get(horizon)
        if rule is not None and rule.stop_loss_pct is not None:
            return float(rule.stop_loss_pct)
        return float(self.stop_loss_pct)

    def strategy_selection_for(self, horizon: str) -> list[StrategySelection]:
        return list(self.strategy_assignments.get(horizon) or []) or [
            StrategySelection(strategy_id=default_strategy_id(horizon))
        ]

    def strategy_for(self, horizon: str):
        from src.signals.base import build_strategy

        return build_strategy(self.strategy_selection_for(horizon))

    def cost_rate(self) -> float:
        return (self.cost_bps + self.slippage_bps) / 10_000.0

    def resolved_horizons(self) -> dict[str, dict[str, Any]]:
        """The effective exit and strategy configuration for each selected horizon."""
        out: dict[str, dict[str, Any]] = {}
        for horizon in self.horizons:
            strategy = self.strategy_for(horizon)
            out[horizon] = {
                "take_profit_pct": self.take_profit_for(horizon),
                "stop_loss_pct": self.stop_loss_for(horizon),
                "holding_bars": self.holding_bars(horizon),
                "take_profit_source": (
                    "horizon"
                    if (self.horizon_rules.get(horizon) or HorizonRule()).take_profit_pct is not None
                    else "global"
                ),
                "stop_loss_source": (
                    "horizon"
                    if (self.horizon_rules.get(horizon) or HorizonRule()).stop_loss_pct is not None
                    else "global"
                ),
                "strategy_id": strategy.strategy_id,
                "strategy_name": strategy.name,
                "strategy_version": strategy.version,
                "min_history": int(strategy.min_history),
            }
        return out

    def to_jsonable(self) -> dict[str, Any]:
        data = self.model_dump(mode="json")
        data["config_version"] = CONFIG_VERSION
        data["resolved_horizons"] = self.resolved_horizons()
        return data

    def with_overrides(self, **overrides: Any) -> TradingRules:
        """Copy with overrides, re-running validation (``model_copy`` does not)."""
        payload = self.model_dump()
        payload.update({k: v for k, v in overrides.items() if v is not None})
        return TradingRules.model_validate(payload)


def default_trading_rules(**overrides: Any) -> TradingRules:
    """Build rules from RESEARCH defaults plus optional overrides."""
    base: dict[str, Any] = {
        "horizons": list(HORIZONS),
        "rebalance_every": int(RESEARCH.get("rebalance_every", 5)),
        "cost_bps": float(RESEARCH.get("cost_bps", 5.0)),
        "slippage_bps": float(RESEARCH.get("slippage_bps", 0.0)),
        "take_profit_pct": float(RESEARCH.get("take_profit_pct", 0.08)),
        "stop_loss_pct": float(RESEARCH.get("stop_loss_pct", 0.04)),
        "side_mode": RESEARCH.get("side_mode", "long_short"),
        "long_threshold": float(RESEARCH.get("long_threshold", 0.05)),
        "short_threshold": float(RESEARCH.get("short_threshold", 0.05)),
        "initial_capital": float(RESEARCH.get("initial_capital", 10_000.0)),
        "warmup_bars": int(RESEARCH.get("warmup_bars", 260)),
    }
    base.update({k: v for k, v in overrides.items() if v is not None})
    return TradingRules(**base)
