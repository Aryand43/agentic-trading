"""Point-in-time trade execution: the shared backtest loop.

``run_signal_backtest`` (single horizon) and ``run_portfolio_backtest``
(multi-horizon book) both wrap :func:`simulate`.

Timing convention
-----------------
For a decision taken at bar T (one daily session):

1. Information — each strategy receives Close through T only.
2. Decision    — after T's close, horizons are scored, blended and sized.
                 Position size uses equity marked at T's close.
3. Orders      — new entries *and* rebalance exits execute at the open of
                 T+L (``signal_lag_bars``, default 1). Nothing fills at the
                 close that produced the decision. Without Open data the fill
                 is T+L's close and the price source says so.
4. Holding     — a horizon of h sessions exits at the close of
                 entry_bar + h − 1 (``horizon_end``).
5. Barriers    — take-profit / stop-loss use bars after the fill. An open
                 fill may trigger on its own bar (its high and low print after
                 the open); a close fill is first checked on the next bar.
                 Stop-loss wins if both levels trade on one bar.
6. Warm-up     — counted per ticker from its first priced bar. A late-listed
                 ticker is ``suppressed_warmup`` until it has ``warmup_bars``
                 of its own history.
7. End of data — lots open on the final bar are liquidated at its close
                 (``end_of_data``). No entry fills on the final bar.

Every run is checked by ``src.backtest.validation.audit_execution``; see
docs/BACKTEST_SPEC.md for the audit schema.
"""

from __future__ import annotations

import logging
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Callable

import numpy as np
import pandas as pd

from src.backtest.engine import BacktestResult
from src.backtest.trades import (
    SUPPRESSED_STATUSES,
    ExitReason,
    PositionDirection,
    RejectionReason,
    SignalEvent,
    SignalSide,
    SignalStatus,
    TradeRecord,
    classify_side,
    new_trade_id,
    write_run_artifacts,
)
from src.backtest.trading_rules import CONFIG_VERSION, TradingRules, default_trading_rules
from src.backtest.validation import audit_execution
from src.logging_utils import log_event
from src.portfolio.construction import (
    combine_horizon_signals,
    construct_portfolio,
    explain_portfolio,
)
from src.signals.base import (
    STATUS_INSUFFICIENT_HISTORY,
    STATUS_OK,
    FunctionStrategy,
    SignalOutput,
    Strategy,
)

logger = logging.getLogger(__name__)

SignalFn = Callable[[pd.Series], float]

FORCED_EXITS = frozenset({ExitReason.horizon_end, ExitReason.rebalance, ExitReason.end_of_data})


def _fmt(ts: Any) -> str:
    if hasattr(ts, "strftime"):
        return ts.strftime("%Y-%m-%d")
    return str(ts)[:10]


def _at(arr: np.ndarray | None, i: int, j: int) -> float | None:
    if arr is None:
        return None
    val = arr[i, j]
    if not np.isfinite(val) or val <= 0:
        return None
    return float(val)


def _aligned(frame: pd.DataFrame | None, close: pd.DataFrame) -> np.ndarray | None:
    """Reindex an OHLC panel onto the Close grid; ``None`` if it has no data."""
    if frame is None or getattr(frame, "empty", True):
        return None
    aligned = frame.copy()
    aligned.columns = [str(c) for c in aligned.columns]
    arr = (
        aligned.sort_index()
        .reindex(index=close.index, columns=close.columns)
        .astype(float)
        .to_numpy()
    )
    return arr if np.isfinite(arr).any() else None


def _vol_and_obs(returns: pd.Series, window: int = 63) -> tuple[float, int]:
    """Annualised vol from *observed* returns only (no zero-filled history)."""
    clean = returns.dropna()
    n_obs = int(len(clean))
    if n_obs < 5:
        return 0.20, n_obs
    vol = float(clean.tail(min(window, n_obs)).std() * np.sqrt(252))
    if not np.isfinite(vol):
        return 0.20, n_obs
    return vol, n_obs


def _daily_vol(returns: pd.Series, window: int = 63) -> float:
    return _vol_and_obs(returns, window)[0]


def _abs_portfolio_vol(weights: dict[str, float], returns: pd.DataFrame, window: int = 63) -> float:
    tickers = [t for t in weights if t in returns.columns]
    if not tickers:
        return 0.0
    w = np.array([weights[t] for t in tickers], dtype=float)
    sample = returns[tickers].dropna(how="all").tail(window)
    if len(sample) < 5:
        return float(np.sqrt(np.dot(w, w)) * 0.20)
    # Pairwise covariance: a ticker's pre-listing gap is missing, not zero.
    cov = sample.cov(min_periods=5).fillna(0.0).values
    var = float(np.dot(w, np.dot(cov, w)))
    return float(np.sqrt(max(var, 0.0)) * np.sqrt(252))


def make_run_id(prefix: str = "bt") -> str:
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    return f"{prefix}-{stamp}"


@dataclass
class _Lot:
    trade: TradeRecord
    j: int
    signal_idx: int
    fill_idx: int
    direction: int
    holding: int
    equity_at_signal: float
    tp_pct: float
    sl_pct: float
    pending: bool = True
    quantity: float = 0.0
    entry_idx: int | None = None
    planned_exit_idx: int | None = None
    barrier_start_idx: int | None = None
    exit_order_idx: int | None = None
    exit_decision_idx: int | None = None
    exit_delayed: bool = False


@dataclass
class ExecutionResult:
    equity: pd.Series
    returns: pd.Series
    positions: pd.Series
    per_ticker_positions: pd.DataFrame
    per_ticker_returns: pd.DataFrame
    weights_history: pd.DataFrame
    conviction_history: pd.DataFrame
    trades: list[TradeRecord] = field(default_factory=list)
    signal_events: list[SignalEvent] = field(default_factory=list)
    trading_rules: dict[str, Any] = field(default_factory=dict)
    run_id: str = ""
    artifact_paths: dict[str, str] = field(default_factory=dict)
    meta: dict[str, Any] = field(default_factory=dict)


def _tp_sl_prices(
    entry: float, direction: int, tp_pct: float, sl_pct: float
) -> tuple[float | None, float | None]:
    tp = entry * (1.0 + direction * tp_pct) if tp_pct > 0 else None
    sl = entry * (1.0 - direction * sl_pct) if sl_pct > 0 else None
    return tp, sl


def _intraday_exit(
    *,
    direction: int,
    open_px: float | None,
    high: float | None,
    low: float | None,
    close_px: float,
    tp: float | None,
    sl: float | None,
) -> tuple[float, ExitReason, str] | None:
    """Conservative one-bar TP/SL check. Stop-loss wins if both levels trade.

    ``open_px`` is None when the panel has no Open; ``high``/``low`` are None
    when it has no range. With neither, only the close is known: a crossed stop
    fills at the close (worse than the level) and a crossed target at the level.
    """
    close_only = open_px is None and (high is None or low is None)
    observed = [p for p in (open_px, close_px) if p is not None]
    bar_high = max(observed + ([high] if high is not None else []))
    bar_low = min(observed + ([low] if low is not None else []))
    range_source = (
        "intrabar_threshold" if (high is not None and low is not None) else "threshold_from_open_close"
    )

    hit_sl: tuple[float, str] | None = None
    hit_tp: tuple[float, str] | None = None
    if sl is not None:
        gapped = open_px is not None and (open_px <= sl if direction > 0 else open_px >= sl)
        crossed = bar_low <= sl if direction > 0 else bar_high >= sl
        if gapped:
            hit_sl = (float(open_px), "open_gap")
        elif crossed:
            hit_sl = (close_px, "close") if close_only else (sl, range_source)
    if tp is not None:
        gapped = open_px is not None and (open_px >= tp if direction > 0 else open_px <= tp)
        crossed = bar_high >= tp if direction > 0 else bar_low <= tp
        if gapped:
            hit_tp = (float(open_px), "open_gap")
        elif crossed:
            hit_tp = (tp, "threshold_from_close") if close_only else (tp, range_source)

    if hit_sl is not None:
        return float(hit_sl[0]), ExitReason.stop_loss, hit_sl[1]
    if hit_tp is not None:
        return float(hit_tp[0]), ExitReason.take_profit, hit_tp[1]
    return None


def _sleeve_weights(
    *,
    tickers: list[str],
    signals: dict[str, dict[str, float]],
    ticker_weights: dict[str, float],
    rules: TradingRules,
) -> dict[tuple[str, str], float]:
    """Split each ticker's constructed weight across active agreeing horizons."""
    sleeves: dict[tuple[str, str], float] = {}
    for ticker in tickers:
        tw = float(ticker_weights.get(ticker, 0.0))
        if abs(tw) < 1e-12:
            continue
        parts: list[tuple[str, float]] = []
        for horizon, score in (signals.get(ticker) or {}).items():
            side = classify_side(
                score,
                long_threshold=rules.long_threshold,
                short_threshold=rules.short_threshold,
                side_mode=rules.side_mode.value,
            )
            if side is SignalSide.neutral:
                continue
            signed = 1.0 if side is SignalSide.buy else -1.0
            if signed * tw < 0:
                continue
            parts.append((horizon, abs(float(score))))
        total = sum(p[1] for p in parts) or len(parts)
        for horizon, mag in parts:
            sleeves[(ticker, horizon)] = tw * (mag / total if total else 1.0)
    return sleeves


def _resolve_strategies(
    rules: TradingRules,
    *,
    use_multi_horizon: bool,
    horizon: str | None,
    signal_fn: SignalFn | None,
    strategy: Strategy | None,
) -> tuple[list[str], dict[str, Strategy]]:
    if use_multi_horizon:
        horizons = list(rules.horizons)
        return horizons, {h: rules.strategy_for(h) for h in horizons}
    h0 = horizon or (rules.horizons[0] if rules.horizons else "10d")
    if strategy is not None:
        chosen = strategy
    elif isinstance(signal_fn, Strategy):
        chosen = signal_fn
    elif signal_fn is not None:
        chosen = FunctionStrategy(signal_fn)
    else:
        chosen = rules.strategy_for(h0)
    return [h0], {h0: chosen}


def simulate(
    close: pd.DataFrame,
    *,
    rules: TradingRules | None = None,
    signal_fn: SignalFn | None = None,
    horizon: str | None = None,
    open_px: pd.DataFrame | None = None,
    high: pd.DataFrame | None = None,
    low: pd.DataFrame | None = None,
    use_multi_horizon: bool = False,
    run_id: str | None = None,
    label: str = "",
    write_artifacts: bool = False,
    data_version: str | None = None,
    strategy: Strategy | None = None,
    evaluation_start: str | None = None,
) -> ExecutionResult:
    """Walk daily bars under the timing convention in the module docstring.

    ``evaluation_start`` (ISO date): bars before it are history only — they
    feed warm-up and indicators but produce no signals, trades or equity
    points. Use it to pre-load warm-up data before a requested window.
    """
    if close is None or close.empty:
        raise ValueError("prices panel is empty")

    close = close.sort_index().astype(float)
    close.columns = [str(c) for c in close.columns]
    tickers = list(close.columns)
    col = {t: j for j, t in enumerate(tickers)}
    n = len(tickers)
    rules = rules or default_trading_rules()
    run_id = run_id or make_run_id()
    long_only = rules.side_mode.value == "long_only"
    lag = int(rules.signal_lag_bars)
    thresholds = dict(
        long_threshold=rules.long_threshold,
        short_threshold=rules.short_threshold,
        side_mode=rules.side_mode.value,
    )

    open_arr = _aligned(open_px, close)
    high_arr = _aligned(high, close)
    low_arr = _aligned(low, close)
    has_open = open_arr is not None
    price_source_default = "open" if has_open else "close"
    close_arr = close.to_numpy(dtype=float)
    valid = np.isfinite(close_arr) & (close_arr > 0)
    own_bars = np.cumsum(valid, axis=0)

    horizons, strategies = _resolve_strategies(
        rules,
        use_multi_horizon=use_multi_horizon,
        horizon=horizon,
        signal_fn=signal_fn,
        strategy=strategy,
    )
    tp_pct = {h: rules.take_profit_for(h) for h in horizons}
    sl_pct = {h: rules.stop_loss_for(h) for h in horizons}
    holding = {h: rules.holding_bars(h) for h in horizons}

    dates = list(close.index)
    n_bars = len(dates)
    last_idx = n_bars - 1
    warmup_requested = int(rules.warmup_bars)
    warmup = min(warmup_requested, max(5, n_bars - 3))
    if n_bars <= warmup + 2:
        raise ValueError(
            f"Need more history than warmup ({warmup}); only have {n_bars} bars."
        )
    if warmup < warmup_requested:
        log_event(
            logger,
            logging.WARNING,
            "warmup_clamped",
            run_id=run_id,
            requested=warmup_requested,
            applied=warmup,
            n_bars=n_bars,
        )

    eval_idx = 0
    if evaluation_start is not None:
        eval_idx = int(close.index.searchsorted(pd.Timestamp(evaluation_start), side="left"))
        if eval_idx >= last_idx:
            raise ValueError(
                f"evaluation_start={evaluation_start} leaves no bars to trade "
                f"(data ends {_fmt(dates[-1])})."
            )
    record_start = max(1, eval_idx)
    signal_start = max(warmup, eval_idx)
    if signal_start >= last_idx:
        raise ValueError("No bars left to trade after warm-up and evaluation_start.")

    first_valid_idx = [
        int(np.argmax(valid[:, j])) if valid[:, j].any() else None for j in range(n)
    ]
    log_ret = np.log(close / close.shift(1)).replace([np.inf, -np.inf], np.nan)

    cost_rate = rules.cost_rate()
    initial = float(rules.initial_capital)
    cash = initial
    ticker_cash = np.zeros(n)
    last_mark = np.full(n, np.nan)
    lots: list[_Lot] = []
    closed: list[TradeRecord] = []
    events: list[SignalEvent] = []
    seq = 0

    equity_vals: list[float] = []
    ret_vals: list[float] = []
    pos_vals: list[float] = []
    pos_matrix: list[np.ndarray] = []
    ret_matrix: list[np.ndarray] = []
    w_hist: list[dict[str, Any]] = []
    conv_hist: list[dict[str, Any]] = []
    equity_index: list[Any] = []
    prev_equity = initial
    prev_ticker_pnl = np.zeros(n)
    last_conviction: dict[str, float] = {t: 0.0 for t in tickers}

    status_counts: Counter[str] = Counter()
    suppressed_by_ticker: dict[str, Counter[str]] = defaultdict(Counter)
    first_signal_date: dict[str, str] = {}
    reported_errors: set[tuple[str, str]] = set()

    def open_or_close(i: int, j: int) -> tuple[float | None, str | None]:
        if has_open:
            px = _at(open_arr, i, j)
            if px is not None:
                return px, "open"
        px = _at(close_arr, i, j)
        if px is not None:
            return px, "close"
        return None, None

    def position_value(lot: _Lot) -> float:
        px = last_mark[lot.j]
        if not np.isfinite(px):
            px = float(lot.trade.entry_price or 0.0)
        return lot.quantity * float(px)

    def reject(trade: TradeRecord, idx: int, reason: RejectionReason) -> None:
        trade.exit_reason = ExitReason.rejected
        trade.rejection_reason = reason
        trade.exit_date = _fmt(dates[idx])
        trade.gross_pnl = 0.0
        trade.net_pnl = 0.0
        trade.return_ = 0.0
        trade.net_return = 0.0
        trade.transaction_cost = 0.0
        closed.append(trade)
        log_event(
            logger,
            logging.WARNING,
            "entry_rejected",
            run_id=run_id,
            trade_id=trade.trade_id,
            ticker=trade.ticker,
            horizon=trade.signal_horizon,
            strategy_id=trade.strategy_id,
            signal_date=trade.signal_date,
            on_date=trade.exit_date,
            reason=reason.value,
        )

    def fill_exit(
        lot: _Lot,
        idx: int,
        price: float,
        reason: ExitReason,
        source: str,
        note: str | None = None,
    ) -> None:
        nonlocal cash
        trade = lot.trade
        qty = lot.quantity
        exit_cost = cost_rate * abs(qty * price)
        flow = qty * price - exit_cost
        cash += flow
        ticker_cash[lot.j] += flow
        entry = float(trade.entry_price)
        gross = qty * (price - entry)
        trade.exit_date = _fmt(dates[idx])
        trade.exit_price = float(price)
        trade.exit_reason = reason
        trade.exit_price_source = source
        trade.price_source = source
        trade.gross_pnl = float(gross)
        trade.transaction_cost = float(trade.transaction_cost + exit_cost)
        trade.net_pnl = float(gross - trade.transaction_cost)
        denom = abs(float(trade.notional)) or abs(qty * entry)
        trade.return_ = float(gross / denom) if denom else 0.0
        trade.net_return = float(trade.net_pnl / denom) if denom else 0.0
        trade.bars_held = int(idx - int(lot.entry_idx) + 1)
        if note:
            trade.exit_note = note
        if reason is ExitReason.rebalance and lot.exit_decision_idx is not None:
            trade.exit_decision_date = _fmt(dates[lot.exit_decision_idx])
        closed.append(trade)
        if reason in FORCED_EXITS:
            log_event(
                logger,
                logging.DEBUG,
                "forced_exit",
                run_id=run_id,
                trade_id=trade.trade_id,
                ticker=trade.ticker,
                horizon=trade.signal_horizon,
                strategy_id=trade.strategy_id,
                reason=reason.value,
                entry_date=trade.entry_date,
                exit_date=trade.exit_date,
                planned_exit_date=trade.planned_exit_date,
                bars_held=trade.bars_held,
                price_source=source,
                note=note,
            )

    for i in range(n_bars):
        dt = dates[i]
        bar = _fmt(dt)
        last_bar = i == last_idx

        if i > 0:
            # 1. Discretionary (rebalance) exits at this bar's open.
            keep: list[_Lot] = []
            for lot in lots:
                if lot.pending or lot.exit_order_idx is None or lot.exit_order_idx > i:
                    keep.append(lot)
                    continue
                price, source = open_or_close(i, lot.j)
                if price is None:
                    lot.exit_order_idx = i + 1
                    lot.exit_delayed = True
                    log_event(
                        logger,
                        logging.DEBUG,
                        "exit_delayed_missing_price",
                        run_id=run_id,
                        trade_id=lot.trade.trade_id,
                        ticker=lot.trade.ticker,
                        date=bar,
                    )
                    keep.append(lot)
                    continue
                fill_exit(
                    lot,
                    i,
                    price,
                    ExitReason.rebalance,
                    str(source),
                    note="rebalance exit delayed: no price on scheduled bar"
                    if lot.exit_delayed
                    else None,
                )
            lots = keep

            # 2. Entries at this bar's open (sized on equity at the signal close).
            keep = []
            for lot in lots:
                if not lot.pending or lot.fill_idx != i:
                    keep.append(lot)
                    continue
                trade = lot.trade
                price, source = open_or_close(i, lot.j)
                if price is None:
                    reject(trade, i, RejectionReason.no_price_at_fill)
                    continue
                notional = abs(trade.portfolio_weight) * max(lot.equity_at_signal, 0.0)
                if notional <= 0:
                    reject(trade, i, RejectionReason.zero_notional)
                    continue
                qty = lot.direction * notional / price
                entry_cost = cost_rate * notional
                flow = -qty * price - entry_cost
                cash += flow
                ticker_cash[lot.j] += flow
                lot.pending = False
                lot.quantity = qty
                lot.entry_idx = i
                lot.planned_exit_idx = min(i + lot.holding - 1, last_idx)
                lot.barrier_start_idx = i if source == "open" else i + 1
                tp, sl = _tp_sl_prices(price, lot.direction, lot.tp_pct, lot.sl_pct)
                trade.entry_date = bar
                trade.entry_price = price
                trade.quantity = qty
                trade.notional = notional
                trade.take_profit_threshold = tp
                trade.stop_loss_threshold = sl
                trade.transaction_cost = entry_cost
                trade.entry_price_source = source
                trade.price_source = str(source)
                trade.planned_exit_date = _fmt(dates[lot.planned_exit_idx])
                trade.sizing["notional"] = notional
                trade.sizing["quantity"] = qty
                keep.append(lot)
            lots = keep

            # 3. Take-profit / stop-loss on bars after the fill.
            keep = []
            for lot in lots:
                trade = lot.trade
                if (
                    lot.pending
                    or i < int(lot.barrier_start_idx)
                    or (trade.take_profit_threshold is None and trade.stop_loss_threshold is None)
                ):
                    keep.append(lot)
                    continue
                c = _at(close_arr, i, lot.j)
                if c is None:
                    keep.append(lot)
                    continue
                hit = _intraday_exit(
                    direction=lot.direction,
                    open_px=_at(open_arr, i, lot.j),
                    high=_at(high_arr, i, lot.j),
                    low=_at(low_arr, i, lot.j),
                    close_px=c,
                    tp=trade.take_profit_threshold,
                    sl=trade.stop_loss_threshold,
                )
                if hit is None:
                    keep.append(lot)
                    continue
                price, reason, source = hit
                fill_exit(lot, i, price, reason, source)
            lots = keep

            # 4. Time exits, and end-of-backtest liquidation, at the close.
            keep = []
            for lot in lots:
                if lot.pending:
                    if last_bar:
                        reject(lot.trade, i, RejectionReason.no_bars_after_signal)
                    else:
                        keep.append(lot)
                    continue
                c = _at(close_arr, i, lot.j)
                if last_bar:
                    if c is not None:
                        fill_exit(lot, i, c, ExitReason.end_of_data, "close")
                    elif np.isfinite(last_mark[lot.j]):
                        fill_exit(
                            lot,
                            i,
                            float(last_mark[lot.j]),
                            ExitReason.end_of_data,
                            "last_valid_close",
                            note="no close on the final bar; liquidated at the last valid close",
                        )
                    else:
                        fill_exit(
                            lot,
                            i,
                            float(lot.trade.entry_price),
                            ExitReason.end_of_data,
                            "entry_price",
                            note="no valid close after entry; closed flat at the entry price",
                        )
                    continue
                if i >= int(lot.planned_exit_idx):
                    if c is not None:
                        note = (
                            "time exit delayed: no close on the planned bar"
                            if i > int(lot.planned_exit_idx)
                            else None
                        )
                        fill_exit(lot, i, c, ExitReason.horizon_end, "close", note=note)
                    else:
                        keep.append(lot)
                    continue
                keep.append(lot)
            lots = keep

        # 5. Mark to market at the close.
        last_mark = np.where(valid[i], close_arr[i], last_mark)
        value = np.zeros(n)
        for lot in lots:
            if not lot.pending:
                value[lot.j] += position_value(lot)
        equity = float(cash + value.sum())
        ticker_pnl = ticker_cash + value
        if i >= record_start:
            weights_now = value / equity if equity > 0 else np.zeros(n)
            daily_pnl = ticker_pnl - prev_ticker_pnl
            equity_vals.append(equity)
            ret_vals.append(float(equity / prev_equity - 1.0) if prev_equity else 0.0)
            pos_vals.append(float(weights_now.sum()))
            pos_matrix.append(weights_now.copy())
            ret_matrix.append(daily_pnl / prev_equity if prev_equity else daily_pnl)
            equity_index.append(dt)
            w_hist.append({"date": dt, **{t: float(weights_now[j]) for j, t in enumerate(tickers)}})
            conv_hist.append({"date": dt, **last_conviction})
        prev_equity = equity
        prev_ticker_pnl = ticker_pnl

        # 6. Decide after the close, using data through bar i only.
        if last_bar or i < signal_start or (i - signal_start) % rules.rebalance_every != 0:
            continue

        outputs: dict[tuple[str, str], SignalOutput] = {}
        statuses: dict[tuple[str, str], SignalStatus] = {}
        details: dict[tuple[str, str], str | None] = {}
        ready: dict[str, dict[str, float]] = {t: {} for t in tickers}
        vols: dict[str, float] = {}
        for j, t in enumerate(tickers):
            priced = bool(valid[i, j])
            bars_own = int(own_bars[i, j])
            warmed_up = (not rules.per_ticker_warmup) or bars_own >= warmup + 1
            series: pd.Series | None = None
            for h in horizons:
                key = (t, h)
                if not priced:
                    statuses[key] = SignalStatus.suppressed_no_price
                    details[key] = "no valid close on the signal bar"
                    continue
                if not warmed_up:
                    statuses[key] = SignalStatus.suppressed_warmup
                    details[key] = (
                        f"{bars_own} bars of own price history; warm-up needs {warmup + 1}"
                    )
                    continue
                if series is None:
                    series = close.iloc[: i + 1, j].dropna()
                out = strategies[h].evaluate(series)
                outputs[key] = out
                if out.status == STATUS_OK:
                    score = out.score
                    if long_only and score < 0:
                        score = 0.0
                    ready[t][h] = score
                elif out.status == STATUS_INSUFFICIENT_HISTORY:
                    statuses[key] = SignalStatus.suppressed_insufficient_history
                    details[key] = out.detail
                else:
                    statuses[key] = SignalStatus.suppressed_error
                    details[key] = out.detail
                    if key not in reported_errors:
                        reported_errors.add(key)
                        log_event(
                            logger,
                            logging.WARNING,
                            "signal_error",
                            run_id=run_id,
                            ticker=t,
                            horizon=h,
                            strategy_id=out.strategy_id,
                            date=bar,
                            status=out.status,
                            detail=out.detail,
                        )
            if use_multi_horizon:
                vols[t] = _vol_and_obs(log_ret.iloc[: i + 1, j])[0]
            if ready[t] and t not in first_signal_date:
                first_signal_date[t] = bar
                fv = first_valid_idx[j]
                log_event(
                    logger,
                    logging.INFO,
                    "ticker_signals_ready",
                    run_id=run_id,
                    ticker=t,
                    date=bar,
                    bars_of_history=bars_own,
                    first_priced=_fmt(dates[fv]) if fv is not None else None,
                    delayed_by_listing=bool(fv),
                )

        last_conviction = {t: float(combine_horizon_signals(ready[t])) for t in tickers}
        equity_at_signal = equity

        sizing: dict[str, dict[str, Any]]
        if use_multi_horizon:
            prelim = construct_portfolio(
                ready,
                vols,
                max_position=rules.max_position,
                gross_exposure=rules.gross_exposure,
            )
            port_vol = _abs_portfolio_vol(prelim, log_ret.iloc[: i + 1])
            use_target = port_vol > 0 and rules.target_volatility is not None
            ticker_weights, sizing = explain_portfolio(
                ready,
                vols,
                max_position=rules.max_position,
                gross_exposure=rules.gross_exposure,
                portfolio_volatility=port_vol if use_target else None,
                target_volatility=rules.target_volatility if use_target else None,
                max_leverage=rules.max_leverage,
            )
        else:
            h0 = horizons[0]
            ticker_weights = {}
            sizing = {}
            for t in tickers:
                s = ready[t].get(h0)
                w = float(np.clip(s, -1.0, 1.0)) / n if s is not None else 0.0
                if long_only:
                    w = max(w, 0.0)
                ticker_weights[t] = w
                sizing[t] = {
                    "method": "score_over_n_tickers",
                    "conviction": s,
                    "n_tickers": n,
                    "ticker_weight": w,
                }

        sleeves = _sleeve_weights(
            tickers=tickers, signals=ready, ticker_weights=ticker_weights, rules=rules
        )

        # Sleeves no longer wanted: exit at the next open, never at this close.
        desired = set(sleeves)
        keep = []
        for lot in lots:
            key = (lot.trade.ticker, lot.trade.signal_horizon)
            if key in desired:
                if lot.exit_order_idx is not None:
                    log_event(
                        logger,
                        logging.DEBUG,
                        "exit_order_cancelled",
                        run_id=run_id,
                        trade_id=lot.trade.trade_id,
                        date=bar,
                    )
                    lot.exit_order_idx = None
                    lot.exit_decision_idx = None
                keep.append(lot)
                continue
            if lot.pending:
                reject(lot.trade, i, RejectionReason.superseded)
                continue
            if lot.exit_order_idx is None:
                lot.exit_order_idx = i + lag
                lot.exit_decision_idx = i
            keep.append(lot)
        lots = keep
        held = {(lot.trade.ticker, lot.trade.signal_horizon): lot.trade.trade_id for lot in lots}

        created: dict[tuple[str, str], TradeRecord] = {}
        for key, weight in sleeves.items():
            if key in held or abs(weight) < 1e-12:
                continue
            t, h = key
            out = outputs[key]
            strat = strategies[h]
            score = ready[t][h]
            direction = 1 if weight > 0 else -1
            seq += 1
            fill_idx = i + lag
            planned = min(fill_idx + holding[h] - 1, last_idx) if fill_idx <= last_idx else None
            tw = float(ticker_weights.get(t, 0.0))
            trade = TradeRecord(
                trade_id=new_trade_id(run_id, seq),
                ticker=t,
                signal_date=bar,
                signal_horizon=h,
                signal_value=float(score),
                signal_side=classify_side(score, **thresholds),
                position_direction=PositionDirection.long if direction > 0 else PositionDirection.short,
                portfolio_weight=float(weight),
                data_version=data_version,
                config_version=CONFIG_VERSION,
                price_source=price_source_default,
                **strat.provenance(),
                aggregation_rule=out.aggregation_rule,
                components=list(out.components),
                signal_diagnostics=dict(out.diagnostics),
                conviction=last_conviction[t],
                sizing={
                    **sizing.get(t, {}),
                    "sleeve_weight": float(weight),
                    "sleeve_share_of_ticker": float(weight / tw) if abs(tw) > 1e-12 else None,
                    "equity_at_signal": float(equity_at_signal),
                },
                take_profit_pct=tp_pct[h],
                stop_loss_pct=sl_pct[h],
                signal_lag_bars=lag,
                holding_bars=holding[h],
                planned_exit_date=_fmt(dates[planned]) if planned is not None else None,
            )
            created[key] = trade
            if fill_idx >= last_idx:
                reject(
                    trade,
                    i,
                    RejectionReason.entry_on_final_bar
                    if fill_idx == last_idx
                    else RejectionReason.no_bars_after_signal,
                )
                continue
            lots.append(
                _Lot(
                    trade=trade,
                    j=col[t],
                    signal_idx=i,
                    fill_idx=fill_idx,
                    direction=direction,
                    holding=holding[h],
                    equity_at_signal=float(equity_at_signal),
                    tp_pct=tp_pct[h],
                    sl_pct=sl_pct[h],
                )
            )

        for j, t in enumerate(tickers):
            for h in horizons:
                key = (t, h)
                strat = strategies[h]
                out = outputs.get(key)
                status = statuses.get(key)
                detail = details.get(key)
                trade_id = None
                score = ready[t].get(h)
                if status is None:
                    side = classify_side(float(score), **thresholds)
                    # An open lot whose sleeve was just dropped is not "held":
                    # its exit fills at the next open.
                    exiting = key in held and key not in sleeves
                    if side is SignalSide.neutral:
                        status = SignalStatus.neutral
                        if exiting:
                            trade_id = held[key]
                            detail = "score inside thresholds; the open position exits at the next open"
                    elif key in held and not exiting:
                        status = SignalStatus.held
                        trade_id = held[key]
                    elif key in created:
                        trade_id = created[key].trade_id
                        status = (
                            SignalStatus.entry_rejected
                            if created[key].exit_reason is ExitReason.rejected
                            else SignalStatus.traded
                        )
                    else:
                        status = SignalStatus.filtered
                        tw = float(ticker_weights.get(t, 0.0))
                        detail = (
                            f"blended ticker weight is zero (conviction {last_conviction[t]:+.3f})"
                            if abs(tw) < 1e-12
                            else f"{side.value} vote disagrees with blended ticker weight {tw:+.4f}"
                        )
                        if exiting:
                            trade_id = held[key]
                            detail += "; the open position exits at the next open"
                else:
                    side = SignalSide.neutral
                    score = 0.0
                events.append(
                    SignalEvent(
                        date=bar,
                        ticker=t,
                        horizon=h,
                        signal_value=float(score),
                        signal_side=side,
                        conviction=last_conviction[t],
                        weight=float(sleeves.get(key, 0.0)),
                        status=status,
                        strategy_id=strat.strategy_id,
                        strategy_name=strat.name,
                        strategy_version=strat.version,
                        aggregation_rule=out.aggregation_rule if out else None,
                        components=list(out.components) if out else [],
                        diagnostics=dict(out.diagnostics) if out else {},
                        bars_available=int(own_bars[i, j]),
                        min_history=int(strat.min_history),
                        detail=detail,
                        trade_id=trade_id,
                    )
                )
                status_counts[status.value] += 1
                if status in SUPPRESSED_STATUSES:
                    suppressed_by_ticker[t][status.value] += 1
                    log_event(
                        logger,
                        logging.DEBUG,
                        "signal_suppressed",
                        run_id=run_id,
                        ticker=t,
                        horizon=h,
                        date=bar,
                        status=status.value,
                        detail=detail,
                    )

    closed.sort(key=lambda tr: tr.trade_id)
    final_equity = equity_vals[-1] if equity_vals else initial
    integrity = audit_execution(
        closed, initial_capital=initial, final_equity=final_equity, cost_rate=cost_rate
    )
    if not integrity.ok:
        log_event(
            logger,
            logging.ERROR,
            "execution_integrity_failed",
            run_id=run_id,
            n_errors=len(integrity.errors),
            first_errors=integrity.errors[:5],
        )

    split_idx = signal_start + (last_idx - signal_start) // 2
    split_date = _fmt(dates[split_idx])
    by_half: dict[str, Counter[str]] = {"first_half": Counter(), "second_half": Counter()}
    for tr in closed:
        if tr.exit_reason is None:
            continue
        stamp = tr.exit_date or tr.signal_date
        by_half["first_half" if stamp < split_date else "second_half"][tr.exit_reason.value] += 1

    diagnostics = {
        "exit_reason_counts": dict(
            Counter(tr.exit_reason.value for tr in closed if tr.exit_reason is not None)
        ),
        "rejection_reason_counts": dict(
            Counter(tr.rejection_reason.value for tr in closed if tr.rejection_reason is not None)
        ),
        "exit_reasons_by_half": {k: dict(v) for k, v in by_half.items()},
        "half_split_date": split_date,
        "signal_status_counts": dict(status_counts),
        "suppressed_by_ticker": {t: dict(c) for t, c in suppressed_by_ticker.items()},
        "first_priced_date_by_ticker": {
            t: (_fmt(dates[first_valid_idx[j]]) if first_valid_idx[j] is not None else None)
            for j, t in enumerate(tickers)
        },
        "first_signal_date_by_ticker": dict(first_signal_date),
        "warmup_bars": warmup,
        "warmup_requested": warmup_requested,
        "per_ticker_warmup": bool(rules.per_ticker_warmup),
    }
    log_event(
        logger,
        logging.INFO,
        "backtest_summary",
        run_id=run_id,
        label=label,
        n_trades=len(closed),
        exit_reasons=diagnostics["exit_reason_counts"],
        rejections=diagnostics["rejection_reason_counts"],
        signal_statuses=diagnostics["signal_status_counts"],
        integrity_ok=integrity.ok,
    )

    trading_rules_json = rules.to_jsonable()
    if not use_multi_horizon:
        trading_rules_json["resolved_horizons"] = {
            h: {
                **trading_rules_json.get("resolved_horizons", {}).get(h, {}),
                "take_profit_pct": tp_pct[h],
                "stop_loss_pct": sl_pct[h],
                "holding_bars": holding[h],
                "strategy_id": s.strategy_id,
                "strategy_name": s.name,
                "strategy_version": s.version,
                "min_history": int(s.min_history),
            }
            for h, s in strategies.items()
        }

    idx = pd.DatetimeIndex(equity_index)
    artifacts: dict[str, str] = {}
    if write_artifacts:
        artifacts = write_run_artifacts(
            run_id,
            trades=closed,
            config=trading_rules_json,
            extra={
                "label": label,
                "tickers": tickers,
                "n_signal_events": len(events),
                "diagnostics": diagnostics,
                "integrity": integrity.to_dict(),
            },
        )

    return ExecutionResult(
        equity=pd.Series(equity_vals, index=idx, name="equity"),
        returns=pd.Series(ret_vals, index=idx, name="returns"),
        positions=pd.Series(pos_vals, index=idx, name="net_exposure"),
        per_ticker_positions=pd.DataFrame(pos_matrix, index=idx, columns=tickers),
        per_ticker_returns=pd.DataFrame(ret_matrix, index=idx, columns=tickers),
        weights_history=pd.DataFrame(w_hist).set_index("date") if w_hist else pd.DataFrame(),
        conviction_history=pd.DataFrame(conv_hist).set_index("date") if conv_hist else pd.DataFrame(),
        trades=closed,
        signal_events=events,
        trading_rules=trading_rules_json,
        run_id=run_id,
        artifact_paths=artifacts,
        meta={
            "horizon": horizons[0] if len(horizons) == 1 else "multi",
            "horizons": horizons,
            "initial_capital": rules.initial_capital,
            "cost_bps": rules.cost_bps,
            "slippage_bps": rules.slippage_bps,
            "warmup": warmup,
            "warmup_requested": warmup_requested,
            "per_ticker_warmup": bool(rules.per_ticker_warmup),
            "signal_lag_bars": lag,
            "rebalance_every": rules.rebalance_every,
            "max_position": rules.max_position,
            "gross_exposure": rules.gross_exposure,
            "target_volatility": rules.target_volatility,
            "tickers": tickers,
            "run_id": run_id,
            "price_source": price_source_default,
            "n_trades": len(closed),
            "history_start": _fmt(dates[0]),
            "evaluation_start": _fmt(dates[record_start]),
            "signal_start": _fmt(dates[signal_start]),
            "end": _fmt(dates[-1]),
            "strategies": {
                h: {
                    "strategy_id": s.strategy_id,
                    "strategy_name": s.name,
                    "strategy_version": s.version,
                    "min_history": int(s.min_history),
                }
                for h, s in strategies.items()
            },
            "diagnostics": diagnostics,
            "integrity": integrity.to_dict(),
        },
    )


def result_from_execution(ex: ExecutionResult, prices: pd.DataFrame, label: str = "") -> BacktestResult:
    return BacktestResult(
        equity=ex.equity,
        returns=ex.returns,
        positions=ex.positions,
        per_ticker_positions=ex.per_ticker_positions,
        per_ticker_returns=ex.per_ticker_returns,
        prices=prices,
        label=label,
        meta=ex.meta,
        trades=ex.trades,
        signal_events=ex.signal_events,
        trading_rules=ex.trading_rules,
        run_id=ex.run_id,
        artifact_paths=ex.artifact_paths,
        weights_history=ex.weights_history,
    )
