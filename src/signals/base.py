"""Common strategy interface.

Every signal the backtester trades goes through :class:`Strategy`. A strategy
declares the history it needs (``min_history``), its tunable parameters with
bounds, and a version string that changes whenever its parameters do, so a
trade in the audit trail can be traced to the exact rule that produced it.

Contract
--------
- Input: one ticker's Close series, ascending, ending at the decision bar T.
  Nothing after T is ever passed in.
- Output: :class:`SignalOutput` with a score in [-1, 1] and a status. A score
  of 0.0 with ``status="ok"`` is a genuine neutral view. Any other status
  means the strategy could not form a view; the engine must neither trade nor
  blend that score.
- Determinism: no randomness, global state or I/O. The same parameters and the
  same input always give the same output.
- Horizon compatibility: strategies are horizon-agnostic scorers. The engine
  assigns a strategy (or ensemble) to each horizon and applies that horizon's
  holding period and exits. ``recommended_horizons`` is advisory only.
"""

from __future__ import annotations

import hashlib
import json
import math
from dataclasses import dataclass, field
from typing import Any, Callable, Iterable, Mapping

import numpy as np
import pandas as pd

STATUS_OK = "ok"
STATUS_INSUFFICIENT_HISTORY = "insufficient_history"
STATUS_INVALID_INPUT = "invalid_input"
STATUS_ERROR = "error"

AGGREGATION_WEIGHTED_MEAN = "weighted_mean"


@dataclass(frozen=True)
class ParamSpec:
    """One tunable parameter with hard bounds."""

    default: float
    minimum: float
    maximum: float
    integer: bool = True
    description: str = ""

    def coerce(self, name: str, value: Any) -> float | int:
        try:
            number = float(value)
        except (TypeError, ValueError) as exc:
            raise ValueError(f"Parameter {name!r} must be numeric, got {value!r}.") from exc
        if not math.isfinite(number):
            raise ValueError(f"Parameter {name!r} must be finite.")
        if number < self.minimum or number > self.maximum:
            raise ValueError(
                f"Parameter {name!r}={number:g} is outside [{self.minimum:g}, {self.maximum:g}]."
            )
        return int(round(number)) if self.integer else number

    def to_jsonable(self) -> dict[str, Any]:
        return {
            "default": self.default,
            "minimum": self.minimum,
            "maximum": self.maximum,
            "integer": self.integer,
            "description": self.description,
        }


@dataclass(frozen=True)
class StrategyInfo:
    """Static metadata describing a strategy family."""

    strategy_id: str
    name: str
    family: str
    base_version: str
    description: str
    rule: str = ""
    inputs: tuple[str, ...] = ("close",)
    recommended_horizons: tuple[str, ...] = ()
    params: Mapping[str, ParamSpec] = field(default_factory=dict)


@dataclass
class SignalOutput:
    """Result of evaluating one strategy on one ticker at one bar."""

    score: float
    status: str
    strategy_id: str
    strategy_version: str
    bars_available: int
    min_history: int
    detail: str | None = None
    diagnostics: dict[str, float] = field(default_factory=dict)
    components: list[dict[str, Any]] = field(default_factory=list)
    aggregation_rule: str | None = None

    @property
    def ok(self) -> bool:
        return self.status == STATUS_OK


def params_hash(payload: Mapping[str, Any]) -> str:
    """Short, stable hash of a parameter set (key order does not matter)."""
    blob = json.dumps(dict(payload), sort_keys=True, default=str)
    return hashlib.sha256(blob.encode()).hexdigest()[:8]


def _finite_diagnostics(raw: Mapping[str, Any]) -> dict[str, float]:
    out: dict[str, float] = {}
    for key, value in raw.items():
        try:
            number = float(value)
        except (TypeError, ValueError):
            continue
        if math.isfinite(number):
            out[str(key)] = number
    return out


class Strategy:
    """Base class. Subclasses set ``info`` and implement ``min_history`` and ``_score``."""

    info: StrategyInfo

    def __init__(self, params: Mapping[str, Any] | None = None) -> None:
        supplied = dict(params or {})
        unknown = sorted(set(supplied) - set(self.info.params))
        if unknown:
            raise ValueError(
                f"Unknown parameter(s) {unknown} for strategy {self.info.strategy_id!r}. "
                f"Allowed: {sorted(self.info.params)}."
            )
        self.params: dict[str, float | int] = {
            name: spec.coerce(name, supplied.get(name, spec.default))
            for name, spec in self.info.params.items()
        }
        self._validate_params()

    def _validate_params(self) -> None:
        """Hook for cross-parameter checks; raise ValueError on conflict."""

    @property
    def strategy_id(self) -> str:
        return self.info.strategy_id

    @property
    def name(self) -> str:
        return self.info.name

    @property
    def version(self) -> str:
        return f"{self.info.base_version}+{params_hash(self.params)}"

    @property
    def min_history(self) -> int:
        raise NotImplementedError

    def _score(self, close: pd.Series) -> float | tuple[float, Mapping[str, Any]]:
        raise NotImplementedError

    def evaluate(self, close: pd.Series) -> SignalOutput:
        need = int(self.min_history)
        if not isinstance(close, pd.Series):
            return SignalOutput(
                0.0,
                STATUS_INVALID_INPUT,
                self.strategy_id,
                self.version,
                0,
                need,
                detail="expected a pandas Series of closes",
            )
        series = close.dropna()
        n_bars = int(len(series))
        common = dict(
            strategy_id=self.strategy_id,
            strategy_version=self.version,
            bars_available=n_bars,
            min_history=need,
        )
        if n_bars < need:
            return SignalOutput(
                0.0,
                STATUS_INSUFFICIENT_HISTORY,
                detail=f"needs {need} bars of history, has {n_bars}",
                **common,
            )
        if (series <= 0).any():
            return SignalOutput(
                0.0, STATUS_INVALID_INPUT, detail="non-positive price in history", **common
            )
        try:
            raw = self._score(series.astype(float))
        except (ValueError, ZeroDivisionError, FloatingPointError, IndexError, KeyError) as exc:
            return SignalOutput(
                0.0, STATUS_ERROR, detail=f"{type(exc).__name__}: {exc}", **common
            )
        diagnostics: Mapping[str, Any] = {}
        if isinstance(raw, tuple):
            raw, diagnostics = raw
        score = float(raw)
        if not math.isfinite(score):
            return SignalOutput(
                0.0,
                STATUS_ERROR,
                detail="non-finite score",
                diagnostics=_finite_diagnostics(diagnostics),
                **common,
            )
        return SignalOutput(
            float(np.clip(score, -1.0, 1.0)),
            STATUS_OK,
            diagnostics=_finite_diagnostics(diagnostics),
            **common,
        )

    def __call__(self, prices: pd.Series) -> float:
        """Legacy ``SignalFn`` compatibility: the score only."""
        return self.evaluate(prices).score

    def provenance(self) -> dict[str, Any]:
        return {
            "strategy_id": self.strategy_id,
            "strategy_name": self.name,
            "strategy_version": self.version,
            "strategy_params": dict(self.params),
        }

    def describe(self) -> dict[str, Any]:
        return {
            "strategy_id": self.strategy_id,
            "name": self.name,
            "family": self.info.family,
            "version": self.version,
            "base_version": self.info.base_version,
            "description": self.info.description,
            "rule": self.info.rule,
            "inputs": list(self.info.inputs),
            "recommended_horizons": list(self.info.recommended_horizons),
            "min_history": int(self.min_history),
            "params": dict(self.params),
            "param_specs": {k: v.to_jsonable() for k, v in self.info.params.items()},
        }


class FunctionStrategy(Strategy):
    """Wrap a plain ``prices -> float`` callable (custom signals, TA baselines)."""

    def __init__(
        self,
        fn: Callable[[pd.Series], float],
        *,
        strategy_id: str | None = None,
        name: str | None = None,
        family: str = "custom",
        min_history: int = 1,
        description: str = "",
    ) -> None:
        qualname = getattr(fn, "__qualname__", None) or type(fn).__name__
        module = getattr(fn, "__module__", "") or ""
        sid = strategy_id or f"custom:{getattr(fn, '__name__', 'signal_fn')}"
        self.info = StrategyInfo(
            strategy_id=sid,
            name=name or sid,
            family=family,
            base_version="custom",
            description=description or f"Wrapped signal function {module}.{qualname}.",
        )
        self._fn = fn
        self._min_history = max(1, int(min_history))
        self._fn_ref = f"{module}.{qualname}"
        super().__init__({})

    @property
    def version(self) -> str:
        return f"custom+{params_hash({'fn': self._fn_ref})}"

    @property
    def min_history(self) -> int:
        return self._min_history

    def _score(self, close: pd.Series) -> float:
        return float(self._fn(close))


class EnsembleStrategy(Strategy):
    """Weighted mean of constituent strategies.

    The ensemble is ready only when every constituent is ready, so its
    composition never changes silently from one bar to the next.
    """

    def __init__(
        self,
        members: list[tuple[Strategy, float]],
        *,
        strategy_id: str | None = None,
        name: str | None = None,
    ) -> None:
        if len(members) < 2:
            raise ValueError("An ensemble needs at least two constituent strategies.")
        clean: list[tuple[Strategy, float]] = []
        for member, weight in members:
            w = float(weight)
            if not math.isfinite(w) or w <= 0:
                raise ValueError(f"Ensemble weight for {member.strategy_id!r} must be > 0.")
            clean.append((member, w))
        ids = [m.strategy_id for m, _ in clean]
        if len(set(ids)) != len(ids):
            raise ValueError(f"Duplicate strategies in ensemble: {ids}.")
        self.members = clean
        self.total_weight = sum(w for _, w in clean)
        self.info = StrategyInfo(
            strategy_id=strategy_id or f"ensemble({'+'.join(ids)})",
            name=name or "Ensemble: " + " + ".join(m.name for m, _ in clean),
            family="ensemble",
            base_version="1.0.0",
            description="Weighted mean of constituent strategy scores.",
            rule=(
                "score = Σ w_i · s_i / Σ w_i over all constituents; no view unless "
                "every constituent is ready."
            ),
        )
        super().__init__({})

    @property
    def version(self) -> str:
        payload = {
            "rule": AGGREGATION_WEIGHTED_MEAN,
            "members": [[m.strategy_id, m.version, w] for m, w in self.members],
        }
        return f"{self.info.base_version}+{params_hash(payload)}"

    @property
    def min_history(self) -> int:
        return max(m.min_history for m, _ in self.members)

    def provenance(self) -> dict[str, Any]:
        base = super().provenance()
        base["strategy_params"] = {
            m.strategy_id: dict(m.params) for m, _ in self.members
        }
        return base

    def describe(self) -> dict[str, Any]:
        out = super().describe()
        out["members"] = [
            {**m.describe(), "weight": w / self.total_weight} for m, w in self.members
        ]
        out["aggregation_rule"] = AGGREGATION_WEIGHTED_MEAN
        return out

    def evaluate(self, close: pd.Series) -> SignalOutput:
        outputs = [(m, w, m.evaluate(close)) for m, w in self.members]
        components = [
            {
                "strategy_id": m.strategy_id,
                "strategy_name": m.name,
                "strategy_version": m.version,
                "weight": w / self.total_weight,
                "score": out.score,
                "status": out.status,
                "contribution": (w / self.total_weight) * out.score if out.ok else 0.0,
                "detail": out.detail,
            }
            for m, w, out in outputs
        ]
        n_bars = max((out.bars_available for _, _, out in outputs), default=0)
        common = dict(
            strategy_id=self.strategy_id,
            strategy_version=self.version,
            bars_available=n_bars,
            min_history=self.min_history,
            components=components,
            aggregation_rule=AGGREGATION_WEIGHTED_MEAN,
        )
        failing = [out for _, _, out in outputs if not out.ok]
        if failing:
            statuses = {out.status for out in failing}
            for status in (STATUS_ERROR, STATUS_INVALID_INPUT, STATUS_INSUFFICIENT_HISTORY):
                if status in statuses:
                    break
            names = ", ".join(
                f"{m.strategy_id}={out.status}" + (f" ({out.detail})" if out.detail else "")
                for m, _, out in outputs
                if not out.ok
            )
            return SignalOutput(0.0, status, detail=f"constituents not ready: {names}", **common)
        score = sum(w * out.score for _, w, out in outputs) / self.total_weight
        return SignalOutput(float(np.clip(score, -1.0, 1.0)), STATUS_OK, **common)


# ---------------------------------------------------------------------------
# Registry
# ---------------------------------------------------------------------------

_REGISTRY: dict[str, type[Strategy]] = {}


def register_strategy(cls: type[Strategy]) -> type[Strategy]:
    """Class decorator: make a strategy selectable by ``strategy_id``."""
    sid = cls.info.strategy_id
    if sid in _REGISTRY and _REGISTRY[sid] is not cls:
        raise ValueError(f"Strategy id {sid!r} is already registered.")
    _REGISTRY[sid] = cls
    return cls


def _ensure_library() -> None:
    from src.signals import library  # noqa: F401  (registers built-ins)


def strategy_ids() -> list[str]:
    _ensure_library()
    return sorted(_REGISTRY)


def get_strategy(strategy_id: str, params: Mapping[str, Any] | None = None) -> Strategy:
    _ensure_library()
    cls = _REGISTRY.get(strategy_id)
    if cls is None:
        raise ValueError(f"Unknown strategy {strategy_id!r}. Choose from {sorted(_REGISTRY)}.")
    return cls(params)


def list_strategies() -> list[dict[str, Any]]:
    return [get_strategy(sid).describe() for sid in strategy_ids()]


def _selection_fields(selection: Any) -> tuple[str, float, Mapping[str, Any]]:
    if isinstance(selection, str):
        return selection, 1.0, {}
    if isinstance(selection, Mapping):
        return (
            str(selection["strategy_id"]),
            float(selection.get("weight", 1.0)),
            selection.get("params") or {},
        )
    return (
        str(getattr(selection, "strategy_id")),
        float(getattr(selection, "weight", 1.0)),
        getattr(selection, "params", None) or {},
    )


def build_strategy(selections: Iterable[Any]) -> Strategy:
    """One selection → that strategy; several → an equal-rule weighted ensemble."""
    members: list[tuple[Strategy, float]] = []
    for selection in selections:
        sid, weight, params = _selection_fields(selection)
        members.append((get_strategy(sid, params), weight))
    if not members:
        raise ValueError("At least one strategy must be selected.")
    if len(members) == 1:
        return members[0][0]
    return EnsembleStrategy(members)
