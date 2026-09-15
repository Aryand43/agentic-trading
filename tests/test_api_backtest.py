"""Backtest API: request validation, end-to-end service flow on mocked data,
provenance in the response and audit endpoints, and HTTP error mapping."""

from __future__ import annotations

import sys
import tempfile
import unittest
from datetime import date, timedelta
from pathlib import Path
from unittest import mock

import numpy as np
import pandas as pd
from pydantic import ValidationError

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from api import main as api_main  # noqa: E402
from api import service  # noqa: E402
from api.schemas import BacktestRequest  # noqa: E402
from src.data.coverage import NoMarketDataError, ProviderError  # noqa: E402
from src.data.symbols import SymbolValidationError  # noqa: E402
from tests.fixtures.synthetic_market import random_ohlc  # noqa: E402

HORIZON_PARAMS = {
    "5d": {"take_profit_pct": 0.03, "stop_loss_pct": 0.02},
    "10d": {"take_profit_pct": 0.06, "stop_loss_pct": 0.03},
}


class TestBacktestRequestValidation(unittest.TestCase):
    def _error(self, **payload) -> str:
        with self.assertRaises(ValidationError) as ctx:
            BacktestRequest(**payload)
        return str(ctx.exception)

    def test_date_window_rules(self):
        self.assertIn("before end_date", self._error(start_date="2024-06-01", end_date="2024-01-01"))
        self.assertIn("ISO date", self._error(start_date="06/01/2024", end_date="2024-09-01"))
        future = (date.today() + timedelta(days=10)).isoformat()
        self.assertIn("in the future", self._error(start_date="2024-01-01", end_date=future))
        self.assertIn("at least 28", self._error(start_date="2024-01-01", end_date="2024-01-10"))
        self.assertIn("both start_date and end_date", self._error(start_date="2024-01-01"))
        self.assertIn("requires start_date", self._error(warmup_prefetch=True))

    def test_horizon_rules(self):
        self.assertIn("at least one horizon", self._error(horizons=[]))
        self.assertIn("Unknown horizon", self._error(horizons=["2w"]))
        self.assertIn("Duplicate", self._error(horizons=["5d", "5d"]))
        self.assertIn(
            "missing: ['10d']",
            self._error(horizons=["5d", "10d"], horizon_params={"5d": HORIZON_PARAMS["5d"]}),
        )
        self.assertIn(
            "not selected",
            self._error(horizons=["5d"], horizon_params=HORIZON_PARAMS),
        )
        self.assertIn(
            "stop_loss_pct",
            self._error(horizons=["5d"], horizon_params={"5d": {"take_profit_pct": 0.03}}),
        )
        self.assertIn(
            "less than or equal to 1",
            self._error(horizons=["5d"], horizon_params={"5d": {"take_profit_pct": 3, "stop_loss_pct": 0.1}}),
        )

    def test_strategy_rules(self):
        self.assertIn(
            "Unknown strategy",
            self._error(horizons=["5d"], strategies={"5d": [{"strategy_id": "nope"}]}),
        )
        self.assertIn(
            "outside",
            self._error(
                horizons=["5d"],
                strategies={"5d": [{"strategy_id": "ts_momentum_vol", "params": {"lookback": 2}}]},
            ),
        )
        self.assertIn("not selected", self._error(horizons=["5d"], strategies={"1m": [{"strategy_id": "catalog_1m"}]}))
        self.assertIn("at least one strategy", self._error(horizons=["5d"], strategies={"5d": []}))

    def test_tickers_are_normalized_and_bad_symbols_rejected(self):
        req = BacktestRequest(tickers=["nasdaq:stfs", "STFS", "brk.b", "aapl"])
        self.assertEqual(req.tickers, ["STFS", "BRK-B", "AAPL"])
        message = self._error(tickers=["AAPL", "AAP L!"])
        self.assertIn("Invalid ticker symbol", message)
        self.assertIn("AAP L!", message)
        self.assertIsNone(BacktestRequest(tickers=[]).tickers)

    def test_valid_full_request(self):
        req = BacktestRequest(
            tickers=["AAPL"],
            start_date="2024-01-02",
            end_date="2024-12-31",
            horizons=["5d", "10d"],
            horizon_params=HORIZON_PARAMS,
            strategies={"5d": [{"strategy_id": "ts_momentum_vol"}, {"strategy_id": "zscore_mean_reversion"}]},
            warmup_bars=120,
        )
        self.assertEqual(req.horizons, ["5d", "10d"])


def _fake_market(start: str = "2022-01-03", n: int = 700):
    panel = random_ohlc(n=n, tickers=("AAPL", "STFS"), seed=13, start=start)
    for frame in panel.values():
        frame.iloc[:420, 1] = np.nan  # STFS lists late
    calls: list[dict] = []

    def fetch_research_ohlc(tickers, period=None, use_cache=True, *, start=None, end=None):
        calls.append({"tickers": list(tickers), "period": period, "start": start, "end": end})
        present = [t for t in tickers if t in panel["Close"].columns]
        if not present:
            raise NoMarketDataError(f"No price data for any of {tickers}.", tickers=tickers)
        out = {}
        for field, frame in panel.items():
            sliced = frame[present]
            if start:
                sliced = sliced.loc[sliced.index >= start]
            if end:
                sliced = sliced.loc[sliced.index <= end]
            out[field] = sliced
        return out

    def fetch_benchmark(symbol=None, period=None, use_cache=True, *, start=None, end=None):
        close = panel["Close"]["AAPL"]
        return close.rename("SPY")

    return panel, calls, fetch_research_ohlc, fetch_benchmark


class TestBacktestServiceFlow(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        tmp_path = Path(self.tmp.name)
        self.panel, self.calls, fetch_ohlc, fetch_bench = _fake_market()
        self.patches = [
            mock.patch.object(service, "fetch_research_ohlc", side_effect=fetch_ohlc),
            mock.patch.object(service, "fetch_benchmark", side_effect=fetch_bench),
            mock.patch.object(service, "REPORTS_DIR", tmp_path),
            mock.patch("src.backtest.trades.REPORTS_DIR", tmp_path),
        ]
        for p in self.patches:
            p.start()

    def tearDown(self):
        for p in reversed(self.patches):
            p.stop()
        self.tmp.cleanup()

    def _request(self, **overrides) -> BacktestRequest:
        dates = self.panel["Close"].index
        payload = dict(
            tickers=["AAPL", "STFS", "ZZZZZQ"],
            start_date=dates[400].strftime("%Y-%m-%d"),
            end_date=dates[-1].strftime("%Y-%m-%d"),
            horizons=["5d", "10d"],
            horizon_params=HORIZON_PARAMS,
            strategies={
                "5d": [
                    {"strategy_id": "ts_momentum_vol", "params": {"lookback": 63, "skip": 5}},
                    {"strategy_id": "zscore_mean_reversion", "weight": 2.0},
                ]
            },
            warmup_bars=120,
            baselines=["buy_and_hold"],
            include_segments=False,
        )
        payload.update(overrides)
        return BacktestRequest(**payload)

    def test_end_to_end_configuration_coverage_and_provenance(self):
        request = self._request()
        with mock.patch.object(service, "evaluate_risk_methods", return_value=[]):
            response = service.run_backtest(request)

        self.assertLess(self.calls[0]["start"], request.start_date)
        self.assertTrue(response.window.warmup_prefetched)
        self.assertEqual(response.window.start, request.start_date)
        self.assertLess(response.window.history_start, request.start_date)
        self.assertGreaterEqual(response.equity_curve[0].date, request.start_date)
        self.assertGreaterEqual(response.baseline_curves["buy_and_hold"][0].date, request.start_date)

        self.assertEqual(response.tickers, ["AAPL", "STFS"])
        coverage = {row.ticker: row.status for row in response.data_coverage}
        self.assertEqual(coverage["ZZZZZQ"], "no_data")
        self.assertEqual(coverage["STFS"], "late_start")
        self.assertTrue(any("ZZZZZQ" in w for w in response.warnings))

        self.assertTrue(response.diagnostics.integrity_ok, response.diagnostics.integrity_errors)
        self.assertIn("STFS", response.diagnostics.first_signal_date_by_ticker)
        self.assertGreater(response.diagnostics.signal_status_counts.get("suppressed_warmup", 0), 0)

        resolved = response.trading_rules["resolved_horizons"]
        self.assertEqual(set(resolved), {"5d", "10d"})
        self.assertAlmostEqual(resolved["5d"]["take_profit_pct"], 0.03)
        self.assertAlmostEqual(resolved["10d"]["stop_loss_pct"], 0.03)
        self.assertEqual(response.strategies["10d"]["strategy_id"], "catalog_10d")

        filled = [t for t in response.trades if t.exit_reason != "rejected"]
        self.assertTrue(filled)
        self.assertEqual({t.signal_horizon for t in filled}, {"5d", "10d"})
        for trade in filled:
            self.assertGreater(trade.entry_date, trade.signal_date)
            self.assertGreaterEqual(trade.signal_date, request.start_date)
            self.assertIsNotNone(trade.strategy_id)
            self.assertIsNotNone(trade.strategy_version)
            self.assertIn("equity_at_signal", trade.sizing)
            expected_tp = HORIZON_PARAMS[trade.signal_horizon]["take_profit_pct"]
            self.assertAlmostEqual(trade.take_profit_pct, expected_tp)
        five = [t for t in filled if t.signal_horizon == "5d"]
        self.assertTrue(five)
        self.assertEqual(five[0].aggregation_rule, "weighted_mean")
        self.assertEqual(len(five[0].components), 2)

        statuses = {e.status for e in response.signal_events}
        self.assertTrue(statuses)
        self.assertTrue(all(e.strategy_id for e in response.signal_events))

        audit = service.get_backtest_audit(response.run_id)
        self.assertEqual(len(audit.trades), len(response.trades))
        self.assertTrue(any(t.components for t in audit.trades))
        self.assertTrue(all(e.status for e in audit.signal_events))

    def test_every_ticker_without_data_is_a_data_error(self):
        with self.assertRaises(NoMarketDataError):
            service.run_backtest(self._request(tickers=["ZZZZZQ"], strategies=None))

    def test_period_request_without_prefetch_keeps_legacy_window(self):
        request = self._request(start_date=None, end_date=None, strategies=None, period="3y")
        with mock.patch.object(service, "evaluate_risk_methods", return_value=[]):
            response = service.run_backtest(request)
        self.assertFalse(response.window.warmup_prefetched)
        self.assertEqual(response.window.start, response.window.history_start)
        self.assertEqual(response.window.warmup_days, 120)


class TestHttpErrorMapping(unittest.TestCase):
    def test_status_codes(self):
        cases = [
            (SymbolValidationError([]), 400),
            (NoMarketDataError("no rows"), 422),
            (ProviderError("timeout"), 503),
            (ValueError("bad config"), 400),
        ]
        for exc, status in cases:
            with self.subTest(exc=type(exc).__name__):
                with mock.patch.object(api_main, "run_backtest", side_effect=exc):
                    with self.assertRaises(api_main.HTTPException) as ctx:
                        api_main.backtest(BacktestRequest())
                self.assertEqual(ctx.exception.status_code, status)

    def test_unexpected_error_is_500_and_logged(self):
        with mock.patch.object(api_main, "run_backtest", side_effect=RuntimeError("boom")):
            with self.assertLogs("api", level="ERROR"):
                with self.assertRaises(api_main.HTTPException) as ctx:
                    api_main.backtest(BacktestRequest())
        self.assertEqual(ctx.exception.status_code, 500)


class TestMeta(unittest.TestCase):
    def test_meta_describes_strategies_horizons_and_audit_vocabulary(self):
        meta = service.get_meta()
        ids = {s.strategy_id for s in meta.strategies}
        self.assertIn("ts_momentum_vol", ids)
        self.assertIn("catalog_10d", ids)
        self.assertFalse(any(i.startswith("test_") for i in ids))
        self.assertEqual([d.horizon for d in meta.horizon_defaults], meta.horizons)
        labels = {r.id: r.label for r in meta.exit_reasons}
        self.assertEqual(labels["end_of_data"], "End-of-backtest liquidation")
        self.assertIn("suppressed_warmup", {s.id for s in meta.signal_statuses})
        self.assertIn("warmup_bars", {f.name for f in meta.fields})
        self.assertTrue(meta.timing_notes)


if __name__ == "__main__":
    unittest.main()
