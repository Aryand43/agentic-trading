"""Symbol normalization, coverage classification and provider-error handling.

yfinance is mocked throughout — these tests never touch the network.
"""

from __future__ import annotations

import sys
import unittest
from pathlib import Path
from unittest import mock

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from src.data.coverage import (  # noqa: E402
    CoverageStatus,
    NoMarketDataError,
    ProviderError,
    assess_coverage,
)
from src.data.symbols import (  # noqa: E402
    SymbolValidationError,
    exchange_hint,
    normalize_symbol,
    normalize_symbols,
    validate_symbols,
)
from src.risk.engine import data_loader  # noqa: E402


class TestSymbolNormalization(unittest.TestCase):
    def test_accepted_forms(self):
        cases = {
            "STFS": "STFS",
            " stfs ": "STFS",
            "$STFS": "STFS",
            "NASDAQ:STFS": "STFS",
            "nasdaqcm:stfs": "STFS",
            "STFS.O": "STFS",
            "STFS.OQ": "STFS",
            "BRK.B": "BRK-B",
            "brk/b": "BRK-B",
            "BRK-B": "BRK-B",
            "VOD.L": "VOD.L",
            "shop.to": "SHOP.TO",
            "7203.T": "7203.T",
            "GOOGL": "GOOGL",
        }
        for raw, expected in cases.items():
            with self.subTest(raw=raw):
                self.assertEqual(normalize_symbol(raw), expected)

    def test_rejected_forms_have_specific_codes(self):
        cases = {
            "": "empty",
            "AAPL!!": "invalid_characters",
            "TOOLONGSYM": "too_long",
            "^GSPC": "unsupported_instrument",
            "LSE:VOD": "unsupported_exchange",
            "FOO:BAR": "unsupported_exchange",
            "BTC-USD": "invalid_format",
            "1234": "invalid_format",
        }
        for raw, code in cases.items():
            with self.subTest(raw=raw):
                with self.assertRaises(SymbolValidationError) as ctx:
                    normalize_symbol(raw)
                self.assertEqual(ctx.exception.issues[0].code, code)

    def test_batch_dedupes_and_collects_issues(self):
        result = normalize_symbols(["aapl", "AAPL", "stfs", "bad!", "NASDAQ:STFS"])
        self.assertEqual(result.symbols, ["AAPL", "STFS"])
        self.assertEqual(sorted(i.code for i in result.issues), ["duplicate", "duplicate", "invalid_characters"])
        self.assertEqual([i.code for i in result.errors], ["invalid_characters"])

    def test_validate_logs_invalid_input(self):
        with self.assertLogs("src.data.symbols", level="WARNING") as logs:
            with self.assertRaises(SymbolValidationError):
                validate_symbols(["AAPL", "no!good"])
        self.assertTrue(any("symbol_validation_failed" in line and "invalid_input" in line for line in logs.output))

    def test_exchange_hint(self):
        self.assertIn("US listing", exchange_hint("STFS"))
        self.assertIn(".L", exchange_hint("VOD.L"))


class TestCoverage(unittest.TestCase):
    def test_statuses(self):
        idx = pd.bdate_range("2024-01-01", periods=120)
        close = pd.DataFrame(
            {
                "AAPL": np.linspace(100, 120, 120),
                "STFS": np.r_[np.full(60, np.nan), np.linspace(5, 7, 60)],
                "GONE": np.r_[np.linspace(10, 9, 90), np.full(30, np.nan)],
                "HOLEY": np.where(np.arange(120) % 3 == 0, np.nan, 50.0),
                "TINY": np.r_[np.full(110, np.nan), np.full(10, 2.0)],
            },
            index=idx,
        )
        with self.assertLogs("src.data.coverage", level="WARNING") as logs:
            rows = {r.ticker: r for r in assess_coverage(close, ["AAPL", "STFS", "GONE", "HOLEY", "TINY", "ZZZZZQ"])}
        self.assertEqual(rows["AAPL"].status, CoverageStatus.ok)
        self.assertEqual(rows["STFS"].status, CoverageStatus.late_start)
        self.assertEqual(rows["STFS"].first_date, "2024-03-25")
        self.assertEqual(rows["GONE"].status, CoverageStatus.stale)
        self.assertEqual(rows["HOLEY"].status, CoverageStatus.sparse)
        self.assertEqual(rows["TINY"].status, CoverageStatus.insufficient_history)
        self.assertEqual(rows["ZZZZZQ"].status, CoverageStatus.no_data)
        self.assertFalse(rows["ZZZZZQ"].usable)
        self.assertTrue(rows["STFS"].usable)
        self.assertTrue(all("data_availability" in line for line in logs.output))


def _fake_download(prices: dict[str, np.ndarray], n: int = 80):
    idx = pd.bdate_range("2024-01-01", periods=n)

    def download(symbol, **kwargs):
        symbols = list(symbol) if isinstance(symbol, (list, tuple)) else [symbol]
        columns = pd.MultiIndex.from_product([["Close", "High", "Low", "Open", "Volume"], symbols])
        frame = pd.DataFrame(np.nan, index=idx, columns=columns)
        for s in symbols:
            if s in prices:
                for field in ("Close", "High", "Low", "Open"):
                    frame[(field, s)] = prices[s]
                frame[("Volume", s)] = 1_000.0
        if not any(s in prices for s in symbols):
            return pd.DataFrame()
        return frame

    return download


class TestLoaderErrorClassification(unittest.TestCase):
    def test_obscure_ticker_kept_and_unknown_ticker_dropped(self):
        n = 80
        prices = {
            "AAPL": np.linspace(180, 190, n),
            "STFS": np.r_[np.full(30, np.nan), np.linspace(3, 4, n - 30)],
        }
        with mock.patch.object(data_loader.yf, "download", side_effect=_fake_download(prices, n)):
            with self.assertLogs("src.risk.engine.data_loader", level="WARNING") as logs:
                panels = data_loader.fetch_research_ohlc(["AAPL", "STFS", "ZZZZZQ"], period="1y", use_cache=False)
        self.assertEqual(list(panels["Close"].columns), ["AAPL", "STFS"])
        self.assertEqual(set(panels), {"Open", "High", "Low", "Close"})
        self.assertTrue(panels["Close"]["STFS"].iloc[:30].isna().all())
        self.assertTrue(any("tickers_without_data_dropped" in line and "ZZZZZQ" in line for line in logs.output))
        coverage = {r.ticker: r.status for r in assess_coverage(panels["Close"], ["AAPL", "STFS", "ZZZZZQ"])}
        self.assertEqual(coverage, {
            "AAPL": CoverageStatus.ok,
            "STFS": CoverageStatus.late_start,
            "ZZZZZQ": CoverageStatus.no_data,
        })

    def test_no_rows_for_any_symbol_is_a_data_error_not_a_provider_error(self):
        with mock.patch.object(data_loader.yf, "download", side_effect=_fake_download({})):
            with self.assertLogs("src.risk.engine.data_loader", level="WARNING") as logs:
                with self.assertRaises(NoMarketDataError) as ctx:
                    data_loader.fetch_research_ohlc(["ZZZZZQ"], period="1y", use_cache=False)
        self.assertIsInstance(ctx.exception, ValueError)
        self.assertTrue(any("market_data_unavailable" in line for line in logs.output))
        self.assertFalse(any("provider_error" in line for line in logs.output))

    def test_provider_exception_is_a_provider_error(self):
        boom = ConnectionError("connection reset by peer")
        with mock.patch.object(data_loader.yf, "download", side_effect=boom):
            with self.assertLogs("src.risk.engine.data_loader", level="ERROR") as logs:
                with self.assertRaises(ProviderError) as ctx:
                    data_loader.fetch_research_ohlc(["STFS"], period="1y", use_cache=False)
        self.assertNotIsInstance(ctx.exception, ValueError)
        self.assertIn("connection reset", str(ctx.exception))
        self.assertTrue(any("provider_error" in line and '"kind": "provider"' in line for line in logs.output))


if __name__ == "__main__":
    unittest.main()
