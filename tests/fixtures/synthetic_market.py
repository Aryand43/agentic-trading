"""Seeded synthetic OHLC panels and a constant test strategy — for tests only.

Nothing here is market data and nothing here is used outside the test suite.
"""

from __future__ import annotations

import numpy as np
import pandas as pd

from src.signals.base import ParamSpec, Strategy, StrategyInfo, register_strategy


def random_ohlc(
    n: int = 300,
    tickers: tuple[str, ...] = ("AAA", "BBB"),
    *,
    seed: int = 7,
    drift: float = 0.0003,
    vol: float = 0.015,
    start: str = "2020-01-02",
) -> dict[str, pd.DataFrame]:
    """Geometric random walks with internally consistent Open/High/Low/Close."""
    rng = np.random.default_rng(seed)
    idx = pd.bdate_range(start, periods=n)
    fields: dict[str, dict[str, np.ndarray]] = {"Open": {}, "High": {}, "Low": {}, "Close": {}}
    for ticker in tickers:
        close = 100.0 * np.exp(np.cumsum(rng.normal(drift, vol, n)))
        prev = np.r_[close[0], close[:-1]]
        open_ = prev * np.exp(rng.normal(0.0, vol / 3.0, n))
        high = np.maximum(open_, close) * np.exp(np.abs(rng.normal(0.0, vol / 2.0, n)))
        low = np.minimum(open_, close) * np.exp(-np.abs(rng.normal(0.0, vol / 2.0, n)))
        fields["Open"][ticker] = open_
        fields["High"][ticker] = high
        fields["Low"][ticker] = low
        fields["Close"][ticker] = close
    return {name: pd.DataFrame(cols, index=idx) for name, cols in fields.items()}


def flat_ohlc(
    n: int = 40, tickers: tuple[str, ...] = ("AAA",), price: float = 100.0
) -> dict[str, pd.DataFrame]:
    idx = pd.bdate_range("2020-01-02", periods=n)
    frame = pd.DataFrame({t: np.full(n, price) for t in tickers}, index=idx)
    return {"Open": frame.copy(), "High": frame.copy(), "Low": frame.copy(), "Close": frame.copy()}


@register_strategy
class ConstantStrategy(Strategy):
    """Always returns ``value`` once ``min_history`` bars exist."""

    info = StrategyInfo(
        strategy_id="test_constant",
        name="Test constant",
        family="test",
        base_version="0.0.1",
        description="Returns a fixed score; used to isolate execution behaviour in tests.",
        params={
            "value": ParamSpec(1.0, -1.0, 1.0, False),
            "min_history": ParamSpec(1, 1, 2000, True),
        },
    )

    @property
    def min_history(self) -> int:
        return int(self.params["min_history"])

    def _score(self, close: pd.Series) -> float:
        return float(self.params["value"])
