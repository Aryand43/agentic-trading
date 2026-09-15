"""Execution semantics: no look-ahead, chronology, horizon exits, accounting, warm-up,
forced-exit labelling and strategy provenance. Synthetic data only (no network)."""

from __future__ import annotations

import csv
import json
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from src.backtest.engine import run_signal_backtest  # noqa: E402
from src.backtest.execution import simulate  # noqa: E402
from src.backtest.portfolio_sim import run_portfolio_backtest  # noqa: E402
from src.backtest.trades import ExitReason, SignalStatus, write_run_artifacts  # noqa: E402
from src.backtest.trading_rules import default_trading_rules  # noqa: E402
from src.signals.base import FunctionStrategy  # noqa: E402
from tests.fixtures.synthetic_market import flat_ohlc, random_ohlc  # noqa: E402


def _fmt(ts) -> str:
    return ts.strftime("%Y-%m-%d")


def _const(value: float = 1.0) -> FunctionStrategy:
    return FunctionStrategy(lambda p: value, strategy_id="const")


def _filled(trades):
    return [t for t in trades if t.exit_reason is not ExitReason.rejected]


class TestNoLookAhead(unittest.TestCase):
    def test_strategy_only_receives_history_through_the_decision_bar(self):
        panel = random_ohlc(n=80, tickers=("AAA", "BBB"))
        seen: list[tuple[str, int]] = []

        def recorder(prices: pd.Series) -> float:
            seen.append((_fmt(prices.index[-1]), len(prices)))
            return 0.5

        res = run_signal_backtest(
            panel["Close"],
            signal_fn=recorder,
            horizon="5d",
            warmup=20,
            rebalance_every=3,
            open_px=panel["Open"],
            high=panel["High"],
            low=panel["Low"],
        )
        decision_dates = sorted({e.date for e in res.signal_events})
        self.assertEqual(sorted({d for d, _ in seen}), decision_dates)
        position = {_fmt(d): i for i, d in enumerate(panel["Close"].index)}
        for last_date, length in seen:
            self.assertEqual(length, position[last_date] + 1)

    def test_changing_future_bars_leaves_past_decisions_and_trades_identical(self):
        panel = random_ohlc(n=420, tickers=("AAA", "BBB", "CCC"), seed=3)
        cut = 340
        cut_date = _fmt(panel["Close"].index[cut])

        def run(p):
            return run_portfolio_backtest(
                p["Close"], open_px=p["Open"], high=p["High"], low=p["Low"], rebalance_every=5,
                run_id="lookahead",
            )

        base = run(panel)
        shocked = {k: v.copy() for k, v in panel.items()}
        for frame in shocked.values():
            frame.iloc[cut:] = frame.iloc[cut:] * 1.37
        alt = run(shocked)

        def events_before(res):
            return [
                (e.date, e.ticker, e.horizon, e.signal_value, e.weight, e.status, e.trade_id)
                for e in res.signal_events
                if e.date < cut_date
            ]

        self.assertTrue(events_before(base))
        self.assertEqual(events_before(base), events_before(alt))

        def trades_closed_before(res):
            return [
                t.to_audit_dict()
                for t in res.trades
                if t.exit_date is not None and t.exit_date < cut_date
            ]

        self.assertTrue(trades_closed_before(base))
        self.assertEqual(trades_closed_before(base), trades_closed_before(alt))

    def test_position_size_uses_equity_at_signal_close_not_fill_bar_close(self):
        panel = flat_ohlc(n=40)
        rules = default_trading_rules(
            horizons=["10d"], warmup_bars=10, rebalance_every=50,
            take_profit_pct=0.0, stop_loss_pct=0.0, cost_bps=0.0,
        )

        def run(p):
            return simulate(p["Close"], rules=rules, strategy=_const(), horizon="10d",
                            open_px=p["Open"], high=p["High"], low=p["Low"])

        base = _filled(run(panel).trades)[0]
        shocked = {k: v.copy() for k, v in panel.items()}
        shocked["Close"].iloc[11] = 150.0  # fill bar's close; open stays 100
        alt = _filled(run(shocked).trades)[0]
        self.assertEqual(base.entry_date, alt.entry_date)
        self.assertAlmostEqual(base.quantity, alt.quantity, places=12)
        self.assertAlmostEqual(base.notional, 10_000.0, places=9)
        self.assertAlmostEqual(base.sizing["equity_at_signal"], 10_000.0, places=9)


class TestChronology(unittest.TestCase):
    def _check(self, lag: int):
        panel = random_ohlc(n=160, tickers=("AAA", "BBB"), seed=11)
        rules = default_trading_rules(
            horizons=["5d"], warmup_bars=30, rebalance_every=2, signal_lag_bars=lag,
            take_profit_pct=0.03, stop_loss_pct=0.02, cost_bps=5.0,
        )
        res = simulate(panel["Close"], rules=rules, strategy=_const(0.8), horizon="5d",
                       open_px=panel["Open"], high=panel["High"], low=panel["Low"])
        dates = [_fmt(d) for d in panel["Close"].index]
        filled = _filled(res.trades)
        self.assertTrue(filled)
        for t in filled:
            self.assertLess(t.signal_date, t.entry_date)
            self.assertLessEqual(t.entry_date, t.exit_date)
            self.assertEqual(dates.index(t.entry_date), dates.index(t.signal_date) + lag)
            self.assertEqual(t.entry_price_source, "open")
        self.assertTrue(res.meta["integrity"]["ok"], res.meta["integrity"]["errors"])

    def test_lag_one(self):
        self._check(1)

    def test_lag_two(self):
        self._check(2)


class TestHorizonExits(unittest.TestCase):
    def test_time_exit_lands_on_entry_plus_h_minus_one(self):
        for horizon, h in (("1d", 1), ("5d", 5), ("10d", 10), ("1m", 21)):
            with self.subTest(horizon=horizon):
                panel = flat_ohlc(n=40 + h)
                rules = default_trading_rules(
                    horizons=[horizon], warmup_bars=10, rebalance_every=63,
                    take_profit_pct=0.0, stop_loss_pct=0.0, cost_bps=0.0,
                )
                res = simulate(panel["Close"], rules=rules, strategy=_const(), horizon=horizon,
                               open_px=panel["Open"], high=panel["High"], low=panel["Low"])
                trade = _filled(res.trades)[0]
                dates = [_fmt(d) for d in panel["Close"].index]
                entry_idx = dates.index(trade.entry_date)
                self.assertEqual(trade.exit_reason, ExitReason.horizon_end)
                self.assertEqual(trade.bars_held, h)
                self.assertEqual(trade.exit_date, dates[entry_idx + h - 1])
                self.assertEqual(trade.exit_date, trade.planned_exit_date)

    def test_barrier_exits_never_after_planned_exit(self):
        panel = random_ohlc(n=300, tickers=("AAA", "BBB", "CCC"), seed=5, vol=0.03)
        res = run_portfolio_backtest(
            panel["Close"], open_px=panel["Open"], high=panel["High"], low=panel["Low"],
            warmup=60, take_profit_pct=0.03, stop_loss_pct=0.02,
            horizons=["5d", "10d", "1m"],
            strategy_assignments={h: [{"strategy_id": "zscore_mean_reversion"}] for h in ("5d", "10d", "1m")},
        )
        barrier = [t for t in res.trades if t.exit_reason in (ExitReason.take_profit, ExitReason.stop_loss)]
        self.assertTrue(barrier)
        for t in _filled(res.trades):
            self.assertLessEqual(t.exit_date, t.planned_exit_date)
            self.assertLessEqual(t.bars_held, t.holding_bars)

    def test_close_fill_is_not_barrier_checked_on_its_own_bar(self):
        panel = flat_ohlc(n=40)
        panel["High"].iloc[11] = 200.0  # spike on the fill bar
        rules = default_trading_rules(
            horizons=["10d"], warmup_bars=10, rebalance_every=63,
            take_profit_pct=0.05, stop_loss_pct=0.0, cost_bps=0.0,
        )
        close_only = simulate(panel["Close"], rules=rules, strategy=_const(), horizon="10d",
                              high=panel["High"], low=panel["Low"])
        trade = _filled(close_only.trades)[0]
        self.assertEqual(trade.entry_price_source, "close")
        self.assertEqual(trade.exit_reason, ExitReason.horizon_end)

        with_open = simulate(panel["Close"], rules=rules, strategy=_const(), horizon="10d",
                             open_px=panel["Open"], high=panel["High"], low=panel["Low"])
        trade = _filled(with_open.trades)[0]
        self.assertEqual(trade.exit_reason, ExitReason.take_profit)
        self.assertEqual(trade.exit_date, trade.entry_date)

    def test_horizon_specific_take_profit_and_stop_loss(self):
        panel = flat_ohlc(n=40)
        res = run_signal_backtest(
            panel["Close"], strategy=_const(), horizon="5d", warmup=10, rebalance_every=63,
            take_profit_pct=0.08, stop_loss_pct=0.04, cost_bps=0.0,
            horizon_rules={"5d": {"take_profit_pct": 0.02, "stop_loss_pct": 0.01}},
            open_px=panel["Open"], high=panel["High"], low=panel["Low"],
        )
        trade = _filled(res.trades)[0]
        self.assertAlmostEqual(trade.take_profit_pct, 0.02)
        self.assertAlmostEqual(trade.stop_loss_pct, 0.01)
        self.assertAlmostEqual(trade.take_profit_threshold, trade.entry_price * 1.02)
        self.assertAlmostEqual(trade.stop_loss_threshold, trade.entry_price * 0.99)
        resolved = res.trading_rules["resolved_horizons"]["5d"]
        self.assertEqual(resolved["take_profit_source"], "horizon")

        rules = default_trading_rules(
            horizons=["5d", "10d"], take_profit_pct=0.08,
            horizon_rules={"5d": {"take_profit_pct": 0.02}},
        )
        self.assertEqual(rules.take_profit_for("5d"), 0.02)
        self.assertEqual(rules.take_profit_for("10d"), 0.08)
        self.assertEqual(rules.stop_loss_for("5d"), rules.stop_loss_pct)


class TestRebalanceExit(unittest.TestCase):
    def test_dropped_sleeve_exits_at_next_open_not_the_deciding_close(self):
        panel = flat_ohlc(n=40)
        panel["Open"] = panel["Close"] * 0.99
        panel["Low"] = panel["Open"].copy()

        def flip(prices: pd.Series) -> float:
            return 1.0 if len(prices) <= 12 else 0.0

        rules = default_trading_rules(
            horizons=["10d"], warmup_bars=10, rebalance_every=3,
            take_profit_pct=0.0, stop_loss_pct=0.0, cost_bps=0.0,
        )
        res = simulate(panel["Close"], rules=rules, signal_fn=flip, horizon="10d",
                       open_px=panel["Open"], high=panel["High"], low=panel["Low"])
        dates = [_fmt(d) for d in panel["Close"].index]
        trade = _filled(res.trades)[0]
        self.assertEqual(trade.exit_reason, ExitReason.rebalance)
        self.assertEqual(trade.exit_decision_date, dates[13])
        self.assertEqual(trade.exit_date, dates[14])
        self.assertAlmostEqual(trade.exit_price, float(panel["Open"].iloc[14, 0]))
        self.assertEqual(trade.exit_price_source, "open")
        decision = next(e for e in res.signal_events if e.date == dates[13])
        self.assertEqual(decision.status, SignalStatus.neutral)
        self.assertEqual(decision.trade_id, trade.trade_id)
        self.assertIn("exits at the next open", decision.detail)
        self.assertNotIn(
            SignalStatus.held,
            {e.status for e in res.signal_events if e.weight == 0.0 and e.trade_id},
        )


class TestAccounting(unittest.TestCase):
    def test_pnl_costs_and_equity_reconcile(self):
        panel = random_ohlc(n=400, tickers=("AAA", "BBB", "CCC"), seed=21, vol=0.02)
        res = run_portfolio_backtest(
            panel["Close"], open_px=panel["Open"], high=panel["High"], low=panel["Low"],
            cost_bps=7.0, slippage_bps=3.0, side_mode="long_short",
        )
        integrity = res.meta["integrity"]
        self.assertTrue(integrity["ok"], integrity["errors"])
        filled = _filled(res.trades)
        self.assertTrue(any(t.position_direction.value == "short" for t in filled))
        total_net = sum(t.net_pnl for t in res.trades)
        self.assertAlmostEqual(total_net, res.equity.iloc[-1] - 10_000.0, places=6)
        rate = 10.0 / 10_000.0
        for t in filled:
            expected = rate * (abs(t.quantity * t.entry_price) + abs(t.quantity * t.exit_price))
            self.assertAlmostEqual(t.transaction_cost, expected, places=9)
            self.assertAlmostEqual(t.net_pnl, t.gross_pnl - t.transaction_cost, places=9)
        attribution = res.per_ticker_returns.sum(axis=1)
        np.testing.assert_allclose(attribution.to_numpy(), res.returns.to_numpy(), atol=1e-12)

    def test_missing_close_marks_at_last_valid_close(self):
        panel = flat_ohlc(n=40)
        for frame in panel.values():
            frame.iloc[15] = np.nan
        rules = default_trading_rules(
            horizons=["10d"], warmup_bars=10, rebalance_every=63,
            take_profit_pct=0.0, stop_loss_pct=0.0, cost_bps=0.0,
        )
        res = simulate(panel["Close"], rules=rules, strategy=_const(), horizon="10d",
                       open_px=panel["Open"], high=panel["High"], low=panel["Low"])
        self.assertAlmostEqual(res.equity.iloc[14], res.equity.iloc[13], places=9)
        self.assertTrue(res.meta["integrity"]["ok"])


class TestWarmupAndForcedExits(unittest.TestCase):
    def _late_listing_panel(self):
        panel = random_ohlc(n=260, tickers=("OLD", "NEW"), seed=9)
        for frame in panel.values():
            frame.iloc[:100, 1] = np.nan
        return panel

    def test_late_listed_ticker_waits_for_its_own_warmup(self):
        panel = self._late_listing_panel()
        res = run_signal_backtest(
            panel["Close"], strategy=_const(0.7), horizon="5d", warmup=60, rebalance_every=1,
            take_profit_pct=0.0, stop_loss_pct=0.0,
            open_px=panel["Open"], high=panel["High"], low=panel["Low"],
        )
        dates = [_fmt(d) for d in panel["Close"].index]
        diag = res.meta["diagnostics"]
        self.assertEqual(diag["first_priced_date_by_ticker"]["NEW"], dates[100])
        self.assertEqual(diag["first_signal_date_by_ticker"]["NEW"], dates[160])
        self.assertEqual(diag["first_signal_date_by_ticker"]["OLD"], dates[60])
        new_trades = [t for t in res.trades if t.ticker == "NEW"]
        self.assertTrue(new_trades)
        self.assertTrue(all(t.signal_date >= dates[160] for t in new_trades))
        statuses = {
            e.status for e in res.signal_events if e.ticker == "NEW" and e.date < dates[100]
        }
        self.assertEqual(statuses, {SignalStatus.suppressed_no_price})
        statuses = {
            e.status
            for e in res.signal_events
            if e.ticker == "NEW" and dates[100] <= e.date < dates[160]
        }
        self.assertEqual(statuses, {SignalStatus.suppressed_warmup})

    def test_global_warmup_lets_a_new_listing_trade_immediately(self):
        panel = self._late_listing_panel()
        res = run_signal_backtest(
            panel["Close"], strategy=_const(0.7), horizon="5d", warmup=60, rebalance_every=1,
            take_profit_pct=0.0, stop_loss_pct=0.0, per_ticker_warmup=False,
            open_px=panel["Open"], high=panel["High"], low=panel["Low"],
        )
        dates = [_fmt(d) for d in panel["Close"].index]
        self.assertEqual(res.meta["diagnostics"]["first_signal_date_by_ticker"]["NEW"], dates[100])

    def test_strategy_history_requirement_is_reported_not_silently_zero(self):
        panel = random_ohlc(n=200, tickers=("AAA",))
        rules = default_trading_rules(
            horizons=["5d"], warmup_bars=20, rebalance_every=1,
            strategy_assignments={"5d": [{"strategy_id": "test_constant", "params": {"min_history": 80}}]},
        )
        res = simulate(panel["Close"], rules=rules, use_multi_horizon=True,
                       open_px=panel["Open"], high=panel["High"], low=panel["Low"])
        dates = [_fmt(d) for d in panel["Close"].index]
        early = {e.status for e in res.signal_events if e.date < dates[79]}
        self.assertEqual(early, {SignalStatus.suppressed_insufficient_history})
        self.assertTrue(all(t.signal_date >= dates[79] for t in res.trades))

    def test_no_trades_before_warmup_and_liquidation_only_on_final_bar(self):
        panel = flat_ohlc(n=30)
        rules = default_trading_rules(
            horizons=["10d"], warmup_bars=10, rebalance_every=1,
            take_profit_pct=0.0, stop_loss_pct=0.0, cost_bps=0.0,
        )
        res = simulate(panel["Close"], rules=rules, strategy=_const(), horizon="10d",
                       open_px=panel["Open"], high=panel["High"], low=panel["Low"])
        dates = [_fmt(d) for d in panel["Close"].index]
        self.assertTrue(all(t.signal_date >= dates[10] for t in res.trades))
        eod = [t for t in res.trades if t.exit_reason is ExitReason.end_of_data]
        self.assertTrue(eod)
        self.assertTrue(all(t.exit_date == dates[-1] for t in eod))
        self.assertFalse(
            any(t.exit_reason is ExitReason.horizon_end and t.exit_date == dates[-1] for t in res.trades)
        )

    def test_no_entry_fills_on_the_final_bar(self):
        panel = flat_ohlc(n=30)
        rules = default_trading_rules(
            horizons=["1d"], warmup_bars=10, rebalance_every=1,
            take_profit_pct=0.0, stop_loss_pct=0.0, cost_bps=0.0,
        )
        res = simulate(panel["Close"], rules=rules, strategy=_const(), horizon="1d",
                       open_px=panel["Open"], high=panel["High"], low=panel["Low"])
        dates = [_fmt(d) for d in panel["Close"].index]
        self.assertFalse(any(t.entry_date == dates[-1] for t in res.trades))
        rejected = [t for t in res.trades if t.exit_reason is ExitReason.rejected]
        self.assertEqual([t.rejection_reason.value for t in rejected], ["entry_on_final_bar"])
        self.assertEqual(res.meta["diagnostics"]["rejection_reason_counts"], {"entry_on_final_bar": 1})

    def test_exit_reason_breakdown_by_half_is_reported(self):
        panel = random_ohlc(n=320, tickers=("AAA", "BBB"), seed=2, vol=0.025)
        res = run_portfolio_backtest(panel["Close"], open_px=panel["Open"], high=panel["High"], low=panel["Low"])
        halves = res.meta["diagnostics"]["exit_reasons_by_half"]
        total = sum(sum(c.values()) for c in halves.values())
        self.assertEqual(total, len(res.trades))


class TestProvenance(unittest.TestCase):
    def _ensemble_run(self):
        panel = random_ohlc(n=220, tickers=("AAA", "BBB"), seed=4)
        return run_portfolio_backtest(
            panel["Close"], open_px=panel["Open"], high=panel["High"], low=panel["Low"],
            warmup=60, horizons=["5d", "10d"],
            strategy_assignments={
                "5d": [
                    {"strategy_id": "test_constant", "params": {"value": 0.6}, "weight": 1.0},
                    {"strategy_id": "zscore_mean_reversion", "weight": 2.0},
                ]
            },
        )

    def test_ensemble_trades_expose_constituents_weights_and_rule(self):
        res = self._ensemble_run()
        trades = [t for t in _filled(res.trades) if t.signal_horizon == "5d"]
        self.assertTrue(trades)
        for t in trades:
            self.assertTrue(t.strategy_id.startswith("ensemble("))
            self.assertEqual(t.aggregation_rule, "weighted_mean")
            self.assertEqual([c["strategy_id"] for c in t.components],
                             ["test_constant", "zscore_mean_reversion"])
            self.assertAlmostEqual(sum(c["weight"] for c in t.components), 1.0)
            blended = sum(c["weight"] * c["score"] for c in t.components)
            self.assertAlmostEqual(t.signal_value, float(np.clip(blended, -1, 1)), places=12)
        other = [t for t in _filled(res.trades) if t.signal_horizon == "10d"]
        self.assertTrue(all(t.strategy_id == "catalog_10d" and not t.components for t in other))
        self.assertEqual({t.strategy_version for t in trades},
                         {t.strategy_version for t in self._ensemble_run().trades if t.signal_horizon == "5d"})

    def test_every_trade_carries_sizing_and_timing_provenance(self):
        res = self._ensemble_run()
        for t in _filled(res.trades):
            for key in ("conviction", "volatility", "vol_scale", "position_cap_binding",
                        "ticker_weight", "sleeve_weight", "equity_at_signal", "notional"):
                self.assertIn(key, t.sizing)
            self.assertAlmostEqual(t.sizing["sleeve_weight"], t.portfolio_weight)
            self.assertAlmostEqual(t.notional, abs(t.portfolio_weight) * t.sizing["equity_at_signal"])
            self.assertIsNotNone(t.strategy_version)
            self.assertEqual(t.signal_lag_bars, 1)
            self.assertIsNotNone(t.holding_bars)
            self.assertIsNotNone(t.planned_exit_date)
        traded_events = [e for e in res.signal_events if e.status is SignalStatus.traded]
        trade_ids = {t.trade_id for t in res.trades}
        self.assertTrue(traded_events)
        self.assertTrue(all(e.trade_id in trade_ids and e.strategy_id for e in traded_events))

    def test_artifacts_serialise_components(self):
        res = self._ensemble_run()
        with tempfile.TemporaryDirectory() as tmp:
            paths = write_run_artifacts("prov", trades=res.trades, config=res.trading_rules,
                                        directory=Path(tmp))
            with open(paths["trades_csv"], newline="") as handle:
                rows = list(csv.DictReader(handle))
            ensemble_rows = [r for r in rows if r["aggregation_rule"] == "weighted_mean"]
            self.assertTrue(ensemble_rows)
            self.assertEqual(len(json.loads(ensemble_rows[0]["components"])), 2)
            self.assertIn("volatility", json.loads(ensemble_rows[0]["sizing"]))


if __name__ == "__main__":
    unittest.main()
