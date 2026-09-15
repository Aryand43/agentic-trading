"""Post-run integrity checks for the execution engine.

``simulate`` runs these on every backtest and stores the report in
``meta["integrity"]``. They are also what the unit tests assert on:

- chronology: signal date < entry date <= exit date;
- horizon bounds: time exits land on the planned exit bar, every other exit
  on or before it, and bars held never exceed the horizon;
- discretionary exits fill strictly after the bar that decided them;
- cost arithmetic: cost = (cost_bps + slippage_bps) × (entry + exit notional);
- PnL: gross = qty × (exit − entry), net = gross − cost;
- reconciliation: Σ net PnL equals the change in equity.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Iterable

from src.backtest.trades import ExitReason, TradeRecord


@dataclass
class IntegrityReport:
    ok: bool
    n_trades: int
    n_filled: int
    n_rejected: int
    errors: list[str] = field(default_factory=list)
    reconciliation: dict[str, float] = field(default_factory=dict)

    def to_dict(self) -> dict:
        return asdict(self)


def _close(a: float, b: float, *, rel: float = 1e-9, abs_tol: float = 1e-6) -> bool:
    return abs(a - b) <= max(abs_tol, rel * max(abs(a), abs(b)))


def audit_execution(
    trades: Iterable[TradeRecord],
    *,
    initial_capital: float,
    final_equity: float,
    cost_rate: float,
    max_errors: int = 50,
) -> IntegrityReport:
    errors: list[str] = []
    trade_list = list(trades)

    def fail(trade: TradeRecord, message: str) -> None:
        if len(errors) < max_errors:
            errors.append(f"{trade.trade_id} ({trade.ticker} {trade.signal_horizon}): {message}")

    n_filled = 0
    n_rejected = 0
    total_net = 0.0
    total_cost = 0.0

    for trade in trade_list:
        if trade.exit_reason is ExitReason.rejected:
            n_rejected += 1
            if trade.entry_date is not None:
                fail(trade, "rejected trade has an entry fill")
            if abs(trade.net_pnl or 0.0) > 1e-12 or abs(trade.transaction_cost) > 1e-12:
                fail(trade, "rejected trade carries PnL or cost")
            continue
        if trade.entry_date is None or trade.entry_price is None:
            fail(trade, "trade never filled and was not marked rejected")
            continue
        if trade.exit_date is None or trade.exit_price is None or trade.exit_reason is None:
            fail(trade, "filled trade has no exit")
            continue
        n_filled += 1

        if not trade.signal_date < trade.entry_date:
            fail(trade, f"entry {trade.entry_date} is not after signal {trade.signal_date}")
        if trade.exit_date < trade.entry_date:
            fail(trade, f"exit {trade.exit_date} precedes entry {trade.entry_date}")
        if trade.planned_exit_date and trade.exit_note is None:
            if (
                trade.exit_reason is ExitReason.horizon_end
                and trade.exit_date != trade.planned_exit_date
            ):
                fail(
                    trade,
                    f"time exit on {trade.exit_date}, planned {trade.planned_exit_date}",
                )
            if trade.exit_date > trade.planned_exit_date:
                fail(trade, f"exit {trade.exit_date} after planned {trade.planned_exit_date}")
        if (
            trade.holding_bars is not None
            and trade.bars_held is not None
            and trade.exit_note is None
            and trade.bars_held > trade.holding_bars
        ):
            fail(trade, f"held {trade.bars_held} bars, horizon allows {trade.holding_bars}")
        if trade.exit_decision_date is not None and not trade.exit_decision_date < trade.exit_date:
            fail(trade, "discretionary exit filled on or before the bar that decided it")

        qty = float(trade.quantity)
        gross = qty * (float(trade.exit_price) - float(trade.entry_price))
        if not _close(gross, float(trade.gross_pnl or 0.0)):
            fail(trade, f"gross PnL {trade.gross_pnl} != qty × Δprice {gross}")
        expected_cost = cost_rate * (
            abs(qty * float(trade.entry_price)) + abs(qty * float(trade.exit_price))
        )
        if not _close(expected_cost, float(trade.transaction_cost)):
            fail(trade, f"cost {trade.transaction_cost} != expected {expected_cost}")
        if not _close(float(trade.gross_pnl or 0.0) - trade.transaction_cost, float(trade.net_pnl or 0.0)):
            fail(trade, "net PnL != gross − cost")
        total_net += float(trade.net_pnl or 0.0)
        total_cost += float(trade.transaction_cost)

    equity_change = float(final_equity) - float(initial_capital)
    difference = equity_change - total_net
    tolerance = 1e-7 * max(1.0, abs(float(initial_capital)))
    if abs(difference) > tolerance:
        errors.append(
            f"reconciliation: equity change {equity_change:.6f} != Σ net PnL {total_net:.6f}"
        )

    return IntegrityReport(
        ok=not errors,
        n_trades=len(trade_list),
        n_filled=n_filled,
        n_rejected=n_rejected,
        errors=errors,
        reconciliation={
            "initial_capital": float(initial_capital),
            "final_equity": float(final_equity),
            "equity_change": equity_change,
            "sum_net_pnl": total_net,
            "sum_transaction_cost": total_cost,
            "difference": difference,
        },
    )
