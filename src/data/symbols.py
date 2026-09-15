"""Ticker symbol normalization for the Yahoo Finance-backed data layer.

This is a *format* check. Whether a symbol exists or has data is only known
after the provider answers; that is ``src.data.coverage``'s job. Keeping the
two apart lets logs and user-facing errors distinguish invalid input from a
data-availability or provider problem.

Accepted input → normalized Yahoo symbol
  "stfs", " STFS ", "$STFS"          → "STFS"
  "NASDAQ:STFS", "nasdaqcm:stfs"     → "STFS"   (US exchange prefix dropped)
  "STFS.O", "STFS.OQ"                → "STFS"   (Reuters NASDAQ suffix dropped)
  "BRK.B", "BRK/B", "brk-b"          → "BRK-B"  (US share class uses "-")
  "VOD.L", "SHOP.TO", "7203.T"       → unchanged (Yahoo non-US exchange suffix)
Rejected: empty, bad characters, over-long roots, indices (^GSPC),
non-US exchange prefixes (LSE:VOD) and unrecognised suffixes (BTC-USD).
"""

from __future__ import annotations

import logging
import re
from dataclasses import asdict, dataclass, field
from typing import Iterable

from src.logging_utils import log_event

logger = logging.getLogger(__name__)

US_EXCHANGE_PREFIXES = frozenset(
    {
        "NASDAQ",
        "NASDAQGS",
        "NASDAQGM",
        "NASDAQCM",
        "NMS",
        "NGM",
        "NCM",
        "NYSE",
        "NYSEARCA",
        "NYSEAMERICAN",
        "NYSEMKT",
        "AMEX",
        "ARCA",
        "BATS",
        "CBOE",
        "IEX",
    }
)
NON_US_EXCHANGE_PREFIXES = frozenset(
    {"LSE", "LON", "TSX", "TSE", "ASX", "HKEX", "HKG", "XETRA", "ETR", "FRA", "EPA", "AMS",
     "SIX", "TYO", "NSE", "BSE", "SGX", "KRX"}
)
REUTERS_NASDAQ_SUFFIXES = frozenset({"O", "OQ"})
YAHOO_EXCHANGE_SUFFIXES = frozenset(
    {"L", "TO", "V", "CN", "NE", "AX", "HK", "DE", "F", "PA", "AS", "MI", "SW", "T", "KS",
     "KQ", "NS", "BO", "SS", "SZ", "SA", "MX", "ST", "OL", "CO", "HE", "IR", "MC", "BR",
     "LS", "VI", "WA", "TW", "SI", "NZ", "JK", "KL", "BK", "TA", "JO", "IS"}
)

_ROOT = re.compile(r"^[A-Z0-9]{1,6}$")
_ALLOWED = re.compile(r"^[A-Z0-9.\-/]+$")
_WITH_SUFFIX = re.compile(r"^([A-Z0-9]+)([.\-])([A-Z]{1,3})$")


@dataclass(frozen=True)
class SymbolIssue:
    raw: str
    code: str
    message: str
    normalized: str | None = None

    def to_dict(self) -> dict:
        return asdict(self)


class SymbolValidationError(ValueError):
    """One or more symbols are malformed (a user-input problem, not a data one)."""

    def __init__(self, issues: Iterable[SymbolIssue]) -> None:
        self.issues = list(issues)
        detail = "; ".join(f"{i.raw!r}: {i.message}" for i in self.issues)
        super().__init__(f"Invalid ticker symbol(s) — {detail}")


@dataclass
class NormalizedSymbols:
    symbols: list[str]
    issues: list[SymbolIssue] = field(default_factory=list)
    mapping: dict[str, str] = field(default_factory=dict)

    @property
    def errors(self) -> list[SymbolIssue]:
        return [i for i in self.issues if i.code != "duplicate"]


def _fail(raw: str, code: str, message: str) -> SymbolValidationError:
    return SymbolValidationError([SymbolIssue(raw=raw, code=code, message=message)])


def normalize_symbol(raw: object) -> str:
    """Return the Yahoo Finance symbol for ``raw`` or raise ``SymbolValidationError``."""
    text = "" if raw is None else str(raw)
    cleaned = text.strip().upper().replace(" ", "")
    if cleaned.startswith("$"):
        cleaned = cleaned[1:]
    if not cleaned:
        raise _fail(text, "empty", "empty symbol")

    if ":" in cleaned:
        prefix, _, rest = cleaned.partition(":")
        if prefix in US_EXCHANGE_PREFIXES:
            cleaned = rest
        elif prefix in NON_US_EXCHANGE_PREFIXES:
            raise _fail(
                text,
                "unsupported_exchange",
                f"exchange prefix {prefix} is not supported; use the Yahoo symbol (e.g. VOD.L)",
            )
        else:
            raise _fail(text, "unsupported_exchange", f"unknown exchange prefix {prefix!r}")
        if not cleaned:
            raise _fail(text, "empty", "exchange prefix without a symbol")

    if cleaned.startswith("^"):
        raise _fail(
            text,
            "unsupported_instrument",
            "indices cannot be traded in the backtester; use an ETF such as SPY or QQQ",
        )
    if not _ALLOWED.match(cleaned):
        raise _fail(
            text,
            "invalid_characters",
            "only letters, digits, '.', '-' and '/' are allowed",
        )
    cleaned = cleaned.replace("/", ".")

    match = _WITH_SUFFIX.match(cleaned)
    if match:
        root, sep, suffix = match.groups()
    else:
        root, sep, suffix = cleaned, None, None

    if not _ROOT.match(root):
        code = "too_long" if len(root) > 6 and root.isalnum() else "invalid_format"
        raise _fail(text, code, "symbol root must be 1–6 letters or digits")

    if suffix is None:
        if not any(ch.isalpha() for ch in root):
            raise _fail(text, "invalid_format", "symbol must contain a letter")
        return root
    if sep == "." and suffix in REUTERS_NASDAQ_SUFFIXES:
        return root
    if sep == "." and suffix in YAHOO_EXCHANGE_SUFFIXES:
        return f"{root}.{suffix}"
    if len(suffix) <= 2 and any(ch.isalpha() for ch in root):
        return f"{root}-{suffix}"
    raise _fail(text, "invalid_format", f"unrecognised suffix {sep}{suffix}")


def normalize_symbols(raws: Iterable[object]) -> NormalizedSymbols:
    """Normalize many symbols, collecting issues instead of stopping at the first."""
    result = NormalizedSymbols(symbols=[])
    for raw in raws:
        try:
            symbol = normalize_symbol(raw)
        except SymbolValidationError as exc:
            result.issues.extend(exc.issues)
            continue
        if symbol in result.symbols:
            result.issues.append(
                SymbolIssue(str(raw), "duplicate", f"duplicate of {symbol}", normalized=symbol)
            )
            continue
        result.symbols.append(symbol)
        result.mapping[str(raw)] = symbol
    return result


def validate_symbols(raws: Iterable[object]) -> list[str]:
    """Normalized, de-duplicated symbols; raise if any input is malformed."""
    raw_list = list(raws)
    result = normalize_symbols(raw_list)
    if result.errors:
        log_event(
            logger,
            logging.WARNING,
            "symbol_validation_failed",
            kind="invalid_input",
            symbols=raw_list,
            issues=[i.to_dict() for i in result.errors],
        )
        raise SymbolValidationError(result.errors)
    return result.symbols


def exchange_hint(symbol: str) -> str:
    if "." in symbol:
        return f"non-US listing (Yahoo suffix .{symbol.rsplit('.', 1)[1]})"
    return "US listing (NASDAQ / NYSE / NYSE American)"
