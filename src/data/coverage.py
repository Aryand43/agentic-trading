"""Per-ticker data coverage and market-data error types.

After the provider answers, every requested ticker gets a status so the API
can tell the user *why* a name is missing or thin instead of silently
dropping it:

- ``ok``                   — priced across the window.
- ``late_start``           — first priced bar is well after the window start
                             (typically a recent listing such as an IPO/SPAC).
- ``stale``                — last priced bar is well before the window end
                             (possibly delisted, halted or renamed).
- ``sparse``               — many missing bars inside its own history.
- ``insufficient_history`` — too few bars to backtest at all.
- ``no_data``              — nothing came back (invalid, delisted, or no
                             history in this window).
"""

from __future__ import annotations

import logging
from dataclasses import asdict, dataclass
from enum import Enum
from typing import Iterable

import pandas as pd

from src.logging_utils import log_event

logger = logging.getLogger(__name__)


class MarketDataError(Exception):
    """Base class for market-data failures."""


class NoMarketDataError(MarketDataError, ValueError):
    """The provider responded but returned no usable rows (a data-availability problem)."""

    def __init__(self, message: str, *, tickers: Iterable[str] = ()) -> None:
        super().__init__(message)
        self.tickers = list(tickers)


class ProviderError(MarketDataError, RuntimeError):
    """The provider itself failed (network, HTTP, parsing) and no cache could stand in."""


class CoverageStatus(str, Enum):
    ok = "ok"
    late_start = "late_start"
    stale = "stale"
    sparse = "sparse"
    insufficient_history = "insufficient_history"
    no_data = "no_data"


@dataclass
class TickerCoverage:
    ticker: str
    status: CoverageStatus
    first_date: str | None
    last_date: str | None
    n_bars: int
    n_panel_bars: int
    message: str

    @property
    def usable(self) -> bool:
        return self.status not in (CoverageStatus.no_data, CoverageStatus.insufficient_history)

    def to_dict(self) -> dict:
        payload = asdict(self)
        payload["status"] = self.status.value
        return payload


def _fmt(ts) -> str:
    return ts.strftime("%Y-%m-%d") if hasattr(ts, "strftime") else str(ts)[:10]


def assess_coverage(
    close: pd.DataFrame,
    requested: Iterable[str],
    *,
    min_bars: int = 30,
    late_bars: int = 5,
    stale_bars: int = 5,
    sparse_ratio: float = 0.9,
) -> list[TickerCoverage]:
    """Classify each requested ticker against the Close panel's date grid."""
    n_panel = int(len(close)) if close is not None else 0
    rows: list[TickerCoverage] = []
    for ticker in requested:
        if close is None or ticker not in close.columns:
            series = pd.Series(dtype=float)
        else:
            series = close[ticker]
        valid = series.notna() & (series > 0)
        n_bars = int(valid.sum())
        if n_bars == 0:
            rows.append(
                TickerCoverage(
                    ticker,
                    CoverageStatus.no_data,
                    None,
                    None,
                    0,
                    n_panel,
                    (
                        f"No price data returned for {ticker}. The symbol may be invalid or "
                        "delisted, or it has no trading history in the selected window."
                    ),
                )
            )
            continue
        positions = [i for i, ok in enumerate(valid.to_numpy()) if ok]
        first, last = positions[0], positions[-1]
        first_date, last_date = _fmt(series.index[first]), _fmt(series.index[last])
        span = last - first + 1
        if n_bars < min_bars:
            status = CoverageStatus.insufficient_history
            message = (
                f"Only {n_bars} priced bars for {ticker} ({first_date}→{last_date}); "
                f"at least {min_bars} are needed."
            )
        elif last <= n_panel - 1 - stale_bars:
            status = CoverageStatus.stale
            message = (
                f"{ticker} last traded {last_date}, {n_panel - 1 - last} bars before the window "
                "ends — possibly delisted, halted or renamed. Open positions are liquidated at "
                "its last valid close at the end of the backtest."
            )
        elif first >= late_bars:
            status = CoverageStatus.late_start
            message = (
                f"{ticker}'s first priced bar is {first_date} ({first} bars after the window "
                "starts), likely a recent listing. Its signals stay suppressed until it has "
                "a full warm-up of its own history."
            )
        elif n_bars < sparse_ratio * span:
            status = CoverageStatus.sparse
            message = f"{ticker} is missing {span - n_bars} bars inside its own price history."
        else:
            status = CoverageStatus.ok
            message = "Priced across the window."
        rows.append(
            TickerCoverage(ticker, status, first_date, last_date, n_bars, n_panel, message)
        )

    for row in rows:
        if row.status is not CoverageStatus.ok:
            log_event(
                logger,
                logging.WARNING,
                "ticker_coverage_issue",
                kind="data_availability",
                ticker=row.ticker,
                status=row.status.value,
                first_date=row.first_date,
                last_date=row.last_date,
                n_bars=row.n_bars,
            )
    return rows
