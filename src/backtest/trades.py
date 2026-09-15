"""Trade-level audit trail models and artifact writers."""

from __future__ import annotations

import csv
import json
from datetime import datetime, timezone
from enum import Enum
from pathlib import Path
from typing import Any, Iterable, Optional

from pydantic import BaseModel, Field

from src.config import REPORTS_DIR


class ExitReason(str, Enum):
    """Why a position closed. Values are stable API / CSV identifiers."""

    take_profit = "take_profit"
    stop_loss = "stop_loss"
    horizon_end = "horizon_end"
    end_of_data = "end_of_data"
    rebalance = "rebalance"
    rejected = "rejected"


EXIT_REASON_INFO: dict[str, dict[str, str]] = {
    "take_profit": {
        "label": "Take-profit",
        "category": "barrier",
        "description": "Price reached the horizon's take-profit level on a bar after the fill.",
    },
    "stop_loss": {
        "label": "Stop-loss",
        "category": "barrier",
        "description": "Price reached the horizon's stop-loss level on a bar after the fill.",
    },
    "horizon_end": {
        "label": "Horizon (time) exit",
        "category": "time",
        "description": "Holding period elapsed; closed at the close of entry bar + h − 1.",
    },
    "rebalance": {
        "label": "Rebalance exit",
        "category": "discretionary",
        "description": (
            "A later rebalance dropped this sleeve; closed at the next open after that decision."
        ),
    },
    "end_of_data": {
        "label": "End-of-backtest liquidation",
        "category": "liquidation",
        "description": "Still open on the final bar; liquidated at that close.",
    },
    "rejected": {
        "label": "Rejected (never filled)",
        "category": "not_filled",
        "description": "The entry order could not be filled; see rejection_reason.",
    },
}


class RejectionReason(str, Enum):
    no_price_at_fill = "no_price_at_fill"
    zero_notional = "zero_notional"
    entry_on_final_bar = "entry_on_final_bar"
    no_bars_after_signal = "no_bars_after_signal"
    superseded = "superseded"


REJECTION_REASON_INFO: dict[str, str] = {
    "no_price_at_fill": "No valid open or close on the fill bar (missing data).",
    "zero_notional": "Equity at the signal bar was not positive, so the order had no size.",
    "entry_on_final_bar": (
        "The fill bar is the last bar; the position would be liquidated at the same close."
    ),
    "no_bars_after_signal": "The signal was generated too close to the end of the data to fill.",
    "superseded": "A later rebalance removed the sleeve before the order filled.",
}


class SignalSide(str, Enum):
    buy = "buy"
    neutral = "neutral"
    sell = "sell"


class PositionDirection(str, Enum):
    long = "long"
    short = "short"
    flat = "flat"


class SignalStatus(str, Enum):
    """What happened to one (ticker, horizon) signal at a rebalance bar."""

    traded = "traded"
    held = "held"
    neutral = "neutral"
    filtered = "filtered"
    entry_rejected = "entry_rejected"
    suppressed_warmup = "suppressed_warmup"
    suppressed_insufficient_history = "suppressed_insufficient_history"
    suppressed_no_price = "suppressed_no_price"
    suppressed_error = "suppressed_error"


SIGNAL_STATUS_INFO: dict[str, dict[str, str]] = {
    "traded": {"label": "Traded", "description": "Opened a new position (fills at the next open)."},
    "held": {"label": "Held", "description": "A position for this sleeve was already open."},
    "neutral": {"label": "Neutral", "description": "Score inside the buy/sell thresholds."},
    "filtered": {
        "label": "Filtered by sizing",
        "description": (
            "Directional vote, but the blended ticker weight was zero or pointed the other way."
        ),
    },
    "entry_rejected": {
        "label": "Entry rejected",
        "description": "An order was created but could not be filled (see the trade).",
    },
    "suppressed_warmup": {
        "label": "Suppressed: warm-up",
        "description": "The ticker has fewer than warmup_bars of its own price history.",
    },
    "suppressed_insufficient_history": {
        "label": "Suppressed: strategy history",
        "description": "The strategy needs more bars than the ticker has.",
    },
    "suppressed_no_price": {
        "label": "Suppressed: no price",
        "description": "No valid close for the ticker on the signal bar.",
    },
    "suppressed_error": {
        "label": "Suppressed: strategy error",
        "description": "The strategy raised or produced a non-finite score.",
    },
}

SUPPRESSED_STATUSES = frozenset(s for s in SignalStatus if s.value.startswith("suppressed_"))


class SignalEvent(BaseModel):
    """Point-in-time signal recorded at T (no future bars)."""

    date: str
    ticker: str
    horizon: str
    signal_value: float
    signal_side: SignalSide
    conviction: Optional[float] = None
    weight: Optional[float] = None
    status: Optional[SignalStatus] = None
    strategy_id: Optional[str] = None
    strategy_name: Optional[str] = None
    strategy_version: Optional[str] = None
    aggregation_rule: Optional[str] = None
    components: list[dict[str, Any]] = Field(default_factory=list)
    diagnostics: dict[str, float] = Field(default_factory=dict)
    bars_available: Optional[int] = None
    min_history: Optional[int] = None
    detail: Optional[str] = None
    trade_id: Optional[str] = None

    def to_audit_dict(self) -> dict[str, Any]:
        return self.model_dump(mode="json")


class TradeRecord(BaseModel):
    """One opened (or rejected) position with full audit fields."""

    trade_id: str
    ticker: str
    signal_date: str
    signal_horizon: str
    signal_value: float
    signal_side: SignalSide
    entry_date: Optional[str] = None
    entry_price: Optional[float] = None
    exit_date: Optional[str] = None
    exit_price: Optional[float] = None
    quantity: float = 0.0
    notional: float = 0.0
    position_direction: PositionDirection = PositionDirection.flat
    take_profit_threshold: Optional[float] = None
    stop_loss_threshold: Optional[float] = None
    exit_reason: Optional[ExitReason] = None
    gross_pnl: Optional[float] = None
    transaction_cost: float = 0.0
    net_pnl: Optional[float] = None
    return_: Optional[float] = Field(default=None, alias="return")
    portfolio_weight: float = 0.0
    price_source: str = "open"
    data_version: Optional[str] = None
    config_version: Optional[str] = None

    # --- Strategy provenance ---
    strategy_id: Optional[str] = None
    strategy_name: Optional[str] = None
    strategy_version: Optional[str] = None
    strategy_params: dict[str, Any] = Field(default_factory=dict)
    aggregation_rule: Optional[str] = None
    components: list[dict[str, Any]] = Field(default_factory=list)
    signal_diagnostics: dict[str, float] = Field(default_factory=dict)
    conviction: Optional[float] = None

    # --- Risk / sizing decision ---
    sizing: dict[str, Any] = Field(default_factory=dict)
    take_profit_pct: Optional[float] = None
    stop_loss_pct: Optional[float] = None

    # --- Execution timing ---
    signal_lag_bars: Optional[int] = None
    holding_bars: Optional[int] = None
    planned_exit_date: Optional[str] = None
    bars_held: Optional[int] = None
    entry_price_source: Optional[str] = None
    exit_price_source: Optional[str] = None
    exit_decision_date: Optional[str] = None
    exit_note: Optional[str] = None
    net_return: Optional[float] = None
    rejection_reason: Optional[RejectionReason] = None

    model_config = {"populate_by_name": True}

    def to_audit_dict(self) -> dict[str, Any]:
        return self.model_dump(by_alias=True, mode="json")


TRADE_CSV_FIELDS = [
    "trade_id",
    "ticker",
    "strategy_id",
    "strategy_name",
    "strategy_version",
    "strategy_params",
    "aggregation_rule",
    "components",
    "signal_date",
    "signal_horizon",
    "signal_value",
    "signal_side",
    "conviction",
    "entry_date",
    "entry_price",
    "entry_price_source",
    "exit_date",
    "exit_price",
    "exit_price_source",
    "exit_reason",
    "rejection_reason",
    "exit_decision_date",
    "exit_note",
    "planned_exit_date",
    "holding_bars",
    "bars_held",
    "signal_lag_bars",
    "quantity",
    "notional",
    "position_direction",
    "take_profit_pct",
    "stop_loss_pct",
    "take_profit_threshold",
    "stop_loss_threshold",
    "gross_pnl",
    "transaction_cost",
    "net_pnl",
    "return",
    "net_return",
    "portfolio_weight",
    "sizing",
    "signal_diagnostics",
    "price_source",
    "data_version",
    "config_version",
]


def _csv_cell(value: Any) -> Any:
    if value is None:
        return ""
    if isinstance(value, (dict, list)):
        return json.dumps(value, default=str, sort_keys=True)
    return value


def classify_side(
    score: float,
    *,
    long_threshold: float = 0.05,
    short_threshold: float = 0.05,
    side_mode: str = "long_short",
) -> SignalSide:
    """Map a continuous score in [-1, 1] to buy / neutral / sell."""
    if score >= float(long_threshold):
        return SignalSide.buy
    mode = side_mode.value if isinstance(side_mode, Enum) else str(side_mode)
    if mode != "long_only" and score <= -float(short_threshold):
        return SignalSide.sell
    return SignalSide.neutral


def new_trade_id(run_id: str, seq: int) -> str:
    return f"{run_id}-{seq:06d}"


def write_run_artifacts(
    run_id: str,
    *,
    trades: Iterable[TradeRecord],
    config: dict[str, Any],
    extra: dict[str, Any] | None = None,
    directory: Path | None = None,
) -> dict[str, str]:
    """Write trades.csv, trades.json, config.json, and manifest.json."""
    root = Path(directory or REPORTS_DIR) / run_id
    root.mkdir(parents=True, exist_ok=True)

    records = [t.to_audit_dict() if isinstance(t, TradeRecord) else dict(t) for t in trades]
    trades_json = root / "trades.json"
    trades_csv = root / "trades.csv"
    config_path = root / "config.json"
    manifest_path = root / "manifest.json"

    trades_json.write_text(json.dumps(records, indent=2, default=str))
    config_path.write_text(json.dumps(config, indent=2, default=str))

    with trades_csv.open("w", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=TRADE_CSV_FIELDS, extrasaction="ignore")
        writer.writeheader()
        for row in records:
            writer.writerow({k: _csv_cell(row.get(k)) for k in TRADE_CSV_FIELDS})

    manifest = {
        "run_id": run_id,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "n_trades": len(records),
        "paths": {
            "trades_csv": str(trades_csv),
            "trades_json": str(trades_json),
            "config_json": str(config_path),
        },
    }
    if extra:
        manifest.update(extra)
    manifest_path.write_text(json.dumps(manifest, indent=2, default=str))

    return {
        "run_id": run_id,
        "trades_csv": str(trades_csv),
        "trades_json": str(trades_json),
        "config_json": str(config_path),
        "manifest_json": str(manifest_path),
        "directory": str(root),
    }


def load_run_trades(run_id: str, directory: Path | None = None) -> list[dict[str, Any]]:
    path = Path(directory or REPORTS_DIR) / run_id / "trades.json"
    if not path.exists():
        raise FileNotFoundError(f"No trade audit for run_id={run_id!r}")
    payload = json.loads(path.read_text())
    if not isinstance(payload, list):
        raise ValueError(f"trades.json for {run_id} is not a list")
    return payload


def load_run_manifest(run_id: str, directory: Path | None = None) -> dict[str, Any]:
    path = Path(directory or REPORTS_DIR) / run_id / "manifest.json"
    if not path.exists():
        raise FileNotFoundError(f"No audit manifest for run_id={run_id!r}")
    payload = json.loads(path.read_text())
    if not isinstance(payload, dict):
        raise ValueError(f"manifest.json for {run_id} is not an object")
    return payload
