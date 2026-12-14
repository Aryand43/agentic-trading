"""Non-LLM search baselines for the paper question:

    "Does an LLM add real edge over random search when proposing trading
    strategies, under strict out-of-sample testing and realistic fees?"

Each method gets the same budget, windows, scoring and selection rule as
``run_horizon_agent`` (the LLM run). Only the *proposer* differs:

- ``random_search``: every proposal slot draws a template uniformly from the
  agent's proposable set (``MUTATABLE``) and each parameter uniformly inside
  that template's bounds (integers stay integers; ``fast < slow`` enforced).
- ``rule_tweak``: greedy (1+1) hill climb on the horizon's catalog rule
  (``sma_rsi`` for 10d). Slot 1 is the default rule; every later slot perturbs
  the incumbent's parameters with the agent's own mutation operator
  (``_mutate_params``) and the candidate replaces the incumbent only if its
  validation utility is higher. The template never changes.
- ``buy_and_hold``: no search. Reported two ways per test period:
  ``buy_and_hold`` is the always-long signal through the same P1 pipeline the
  agent uses (identical to the agent's first baseline slot);
  ``buy_and_hold_passive`` is a true equal-weight buy at the last validation
  close, held through the test window, with one entry and one exit cost.

Shared with the LLM run (see ``run_horizon_agent``):

- Slot plan: the same fixed baseline slots (``buy_and_hold``, ``sma_cross``
  when ``n_iterations <= 2``; all four otherwise) followed by
  ``n_iterations`` proposer slots.
- Scoring: ``evaluate_portfolios`` P1 metrics with the agent's warm-up rule.
  ``val_utility`` drives selection; ``test_*`` is the score of the validation
  winner, never the best test score seen.
- Test data never reaches the proposer: random search ignores all scores and
  rule-tweak reads validation utility only.

Historical backtest, not live trading.
"""

from __future__ import annotations

import hashlib
import json
import math
from dataclasses import dataclass, field
from typing import Any, Iterable

import numpy as np
import pandas as pd

from src.agents.horizon_agent import (
    BASELINE_SEED_ORDER,
    HORIZON_SEED_TEMPLATE,
    MUTATABLE,
    REGISTRY_TEMPLATES,
    TEMPLATES,
    Hypothesis,
    _code_hash,
    _mutate_params,
    materialize_signal,
)
from src.backtest.metrics import (
    compute_metrics,
    metrics_to_jsonable,
    signal_hit_rate,
    strategy_utility,
)
from src.backtest.portfolios import evaluate_portfolios
from src.backtest.splits import SplitWindows, split_train_val_test
from src.signals.base import get_strategy

SEARCH_METHODS = ("random_search", "rule_tweak")
ALL_METHODS = (*SEARCH_METHODS, "buy_and_hold")

METRIC_KEYS = (
    "utility", "sharpe", "annualized_return", "signal_hit_rate", "max_drawdown", "total_return", "n_stocks_traded",
)


# ---------------------------------------------------------------------------
# Windows
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class EvalPeriod:
    """One train | val | test layout, ending at ``as_of`` (None = last bar)."""

    as_of: str | None
    train_days: int
    val_days: int
    test_days: int

    @property
    def period_id(self) -> str:
        return f"{self.as_of or 'last'}_t{self.test_days}"


def build_splits(prices: pd.DataFrame, period: EvalPeriod) -> SplitWindows:
    return split_train_val_test(
        prices,
        as_of=period.as_of,
        train_days=period.train_days,
        val_days=period.val_days,
        test_days=period.test_days,
    )


# ---------------------------------------------------------------------------
# Scoring (mirrors run_horizon_agent → build_strategy_performance_report → P1)
# ---------------------------------------------------------------------------


def agent_warmup(splits: SplitWindows, warmup: int = 260) -> int:
    """Warm-up the agent passes to its performance report."""
    return min(warmup, max(30, len(splits.train) // 4))


def _pick(block: dict[str, Any]) -> dict[str, float | None]:
    out: dict[str, float | None] = {}
    for key in METRIC_KEYS:
        val = block.get(key)
        out[key] = None if val is None else float(val)
    return out


class Evaluator:
    """Scores (template, params) on one split exactly as the agent does, with a cache.

    Fixed baseline slots repeat across seeds and methods; the cache makes them
    cost one evaluation per (period, cost) instead of one per run.
    """

    def __init__(
        self,
        splits: SplitWindows,
        *,
        cost_bps: float,
        initial_capital: float = 10_000.0,
        warmup: int = 260,
    ) -> None:
        self.splits = splits
        self.cost_bps = float(cost_bps)
        self.initial_capital = float(initial_capital)
        self.warm = agent_warmup(splits, warmup)
        self._cache: dict[str, dict[str, Any]] = {}
        self.n_backtests = 0

    def __call__(self, template: str, params: dict[str, float]) -> dict[str, Any]:
        hyp = Hypothesis(iteration=0, description="", template=template, params=dict(params))
        key = _code_hash(hyp)
        if key in self._cache:
            return self._cache[key]
        signal_fn = materialize_signal(hyp)
        port = evaluate_portfolios(
            self.splits.train,
            self.splits.val,
            self.splits.test,
            signal_fn,
            warmup=self.warm,
            initial_capital=self.initial_capital,
            cost_bps=self.cost_bps,
        )
        p1 = (port.get("portfolios") or {}).get("P1") or {}
        result = {
            "code_hash": key,
            "train": _pick(p1.get("train") or {}),
            "val": _pick(p1.get("val") or {}),
            "test": _pick(p1.get("test") or {}),
        }
        self._cache[key] = result
        self.n_backtests += 1
        return result


# ---------------------------------------------------------------------------
# Proposers
# ---------------------------------------------------------------------------


def _integer_param(template: str, name: str) -> bool:
    if template in REGISTRY_TEMPLATES:
        return bool(get_strategy(template).info.params[name].integer)
    # Legacy templates cast every parameter with int().
    return True


def sample_random_candidate(rng: np.random.Generator) -> tuple[str, dict[str, float]]:
    """Uniform template, then uniform parameters inside that template's bounds."""
    template = str(rng.choice(sorted(MUTATABLE)))
    bounds = TEMPLATES[template]["bounds"]
    for _ in range(100):
        params: dict[str, float] = {}
        for name, (lo, hi) in sorted(bounds.items()):
            if _integer_param(template, name):
                params[name] = float(rng.integers(int(math.ceil(lo)), int(math.floor(hi)) + 1))
            else:
                params[name] = float(rng.uniform(lo, hi))
        if "fast" in params and "slow" in params and params["fast"] >= params["slow"]:
            continue
        return template, params
    raise RuntimeError(f"Could not sample valid params for {template}")


def fixed_baseline_slots(n_iterations: int, seed_baselines: bool = True) -> list[str]:
    """Baseline slots the agent evaluates before its proposals (same rule)."""
    if not seed_baselines:
        return []
    n = 2 if n_iterations <= 2 else len(BASELINE_SEED_ORDER)
    return list(BASELINE_SEED_ORDER[:n])


@dataclass
class SlotRecord:
    slot: int
    kind: str  # "baseline" | "proposal"
    template: str
    params: dict[str, float]
    code_hash: str
    train: dict[str, float | None]
    val: dict[str, float | None]
    test: dict[str, float | None]
    accepted: bool | None = None  # rule_tweak: became the incumbent


@dataclass
class SearchRun:
    method: str
    seed: int
    period: EvalPeriod
    cost_bps: float
    horizon: str
    windows: dict[str, Any]
    slots: list[SlotRecord] = field(default_factory=list)

    def selected(self) -> SlotRecord | None:
        """Validation winner over all slots (first wins ties, like the agent)."""
        best: SlotRecord | None = None
        for rec in self.slots:
            u = rec.val.get("utility")
            if u is None:
                continue
            if best is None or u > (best.val.get("utility") or float("-inf")):
                best = rec
        return best


def _val_u(rec: dict[str, Any]) -> float:
    u = rec["val"].get("utility")
    return float("-inf") if u is None else float(u)


def run_search(
    method: str,
    evaluator: Evaluator,
    *,
    seed: int,
    period: EvalPeriod,
    n_iterations: int,
    horizon: str = "10d",
    seed_baselines: bool = True,
) -> SearchRun:
    """One method × seed × period run with the agent's slot plan and selection."""
    if method not in SEARCH_METHODS:
        raise ValueError(f"Unknown search method {method!r}; choose from {SEARCH_METHODS}")
    rng = np.random.default_rng(seed)
    run = SearchRun(
        method=method,
        seed=seed,
        period=period,
        cost_bps=evaluator.cost_bps,
        horizon=horizon,
        windows=evaluator.splits.to_dict(),
    )
    seen: set[str] = set()
    slot = 0

    for name in fixed_baseline_slots(n_iterations, seed_baselines):
        res = evaluator(name, {})
        seen.add(res["code_hash"])
        run.slots.append(
            SlotRecord(slot, "baseline", name, {}, res["code_hash"], res["train"], res["val"], res["test"])
        )
        slot += 1

    seed_template = HORIZON_SEED_TEMPLATE.get(horizon, "sma_rsi")
    incumbent: tuple[str, dict[str, float], float] | None = None

    for j in range(max(1, n_iterations)):
        for _attempt in range(20):
            if method == "random_search":
                template, params = sample_random_candidate(rng)
            elif incumbent is None:
                template, params = seed_template, dict(TEMPLATES[seed_template]["params"])
            else:
                template = incumbent[0]
                params = _mutate_params(template, dict(incumbent[1]), "", rng)
            h = _code_hash(Hypothesis(0, "", template, params))
            if h not in seen:
                break
        seen.add(h)
        res = evaluator(template, params)
        accepted: bool | None = None
        if method == "rule_tweak":
            accepted = incumbent is None or _val_u(res) > incumbent[2]
            if accepted:
                incumbent = (template, dict(params), _val_u(res))
        run.slots.append(
            SlotRecord(
                slot, "proposal", template, dict(params), res["code_hash"],
                res["train"], res["val"], res["test"], accepted,
            )
        )
        slot += 1
    return run


# ---------------------------------------------------------------------------
# Buy and hold (passive)
# ---------------------------------------------------------------------------


def passive_buy_and_hold(
    splits: SplitWindows,
    *,
    cost_bps: float,
    initial_capital: float = 10_000.0,
) -> dict[str, float | None]:
    """Equal-weight buy at the last validation close, hold through the test window.

    One entry cost and one exit cost (the agent pipeline also liquidates at the
    end of the window). No rebalancing. Signal hit = share of test days each
    name closed up (an always-long signal), averaged across names like P1.
    """
    test = splits.test.sort_index()
    anchor = splits.val.sort_index().iloc[[-1]]
    panel = pd.concat([anchor, test]).astype(float)
    panel = panel.loc[:, panel.iloc[0].notna()].ffill()
    if panel.shape[1] == 0 or len(panel) < 2:
        return {k: None for k in METRIC_KEYS}
    c = float(cost_bps) / 10_000.0
    growth = panel / panel.iloc[0]
    equity = initial_capital * (1.0 - c) * growth.mean(axis=1)
    # Anchor at pre-cost capital so the entry cost lands in the first test day's return.
    equity.iloc[0] = initial_capital
    equity.iloc[-1] = equity.iloc[-1] * (1.0 - c)
    m = metrics_to_jsonable(compute_metrics(equity))
    hits = []
    for t in panel.columns:
        px = panel[t]
        fwd = px.pct_change().shift(-1)
        sig = pd.Series(1.0, index=px.index[:-1])
        hits.append(signal_hit_rate(sig, fwd))
    hit = float(np.mean(hits)) if hits else 0.0
    m["signal_hit_rate"] = hit
    m["utility"] = strategy_utility(hit, float(m.get("annualized_return") or 0.0))
    m["n_stocks_traded"] = int(panel.shape[1])
    return _pick(m)


# ---------------------------------------------------------------------------
# Rows for tables
# ---------------------------------------------------------------------------


def _flat(prefix: str, metrics: dict[str, float | None]) -> dict[str, float | None]:
    short = {
        "utility": "utility",
        "sharpe": "sharpe",
        "annualized_return": "arr",
        "signal_hit_rate": "hit",
        "max_drawdown": "mdd",
        "total_return": "total_return",
        "n_stocks_traded": "names_traded",
    }
    return {f"{prefix}_{short[k]}": metrics.get(k) for k in METRIC_KEYS}


def _period_cols(run_or_period: EvalPeriod, windows: dict[str, Any], cost_bps: float) -> dict[str, Any]:
    return {
        "period_id": run_or_period.period_id,
        "as_of": windows.get("as_of"),
        "val_start": (windows.get("val") or {}).get("start"),
        "val_end": (windows.get("val") or {}).get("end"),
        "test_start": (windows.get("test") or {}).get("start"),
        "test_end": (windows.get("test") or {}).get("end"),
        "test_days": (windows.get("test") or {}).get("n_days"),
        "cost_bps": cost_bps,
    }


def iteration_rows(run: SearchRun) -> list[dict[str, Any]]:
    """Long table: one row per evaluated slot, with the running selection.

    ``selected_*`` columns are the learning curve: the test score of the
    validation winner among slots 0..k, which is what the run would report if
    it stopped after slot k.
    """
    rows: list[dict[str, Any]] = []
    best_val = float("-inf")
    sel: SlotRecord | None = None
    for rec in run.slots:
        u = rec.val.get("utility")
        if u is not None and u > best_val:
            best_val = u
            sel = rec
        rows.append(
            {
                "method": run.method,
                "seed": run.seed,
                **_period_cols(run.period, run.windows, run.cost_bps),
                "slot": rec.slot,
                "kind": rec.kind,
                "template": rec.template,
                "params": json.dumps(rec.params, sort_keys=True),
                "code_hash": rec.code_hash,
                "accepted": rec.accepted,
                **_flat("val", rec.val),
                **_flat("test", rec.test),
                "best_val_utility_so_far": best_val if sel else None,
                "selected_slot_so_far": sel.slot if sel else None,
                "selected_test_utility_so_far": sel.test.get("utility") if sel else None,
                "selected_test_sharpe_so_far": sel.test.get("sharpe") if sel else None,
            }
        )
    return rows


def summary_row(run: SearchRun) -> dict[str, Any]:
    sel = run.selected()
    proposals = [r for r in run.slots if r.kind == "proposal"]
    return {
        "method": run.method,
        "seed": run.seed,
        **_period_cols(run.period, run.windows, run.cost_bps),
        "n_slots": len(run.slots),
        "n_proposals": len(proposals),
        "selected_slot": sel.slot if sel else None,
        "selected_kind": sel.kind if sel else None,
        "selected_template": sel.template if sel else None,
        "selected_params": json.dumps(sel.params, sort_keys=True) if sel else None,
        "selected_code_hash": sel.code_hash if sel else None,
        "deterministic": False,
        **_flat("val", sel.val if sel else {}),
        **_flat("test", sel.test if sel else {}),
    }


def buy_and_hold_rows(
    period: EvalPeriod,
    splits: SplitWindows,
    evaluator: Evaluator,
    seeds: Iterable[int],
) -> list[dict[str, Any]]:
    """Seed-independent rows, repeated per seed so joins with LLM runs are 1:1."""
    windows = splits.to_dict()
    pipeline = evaluator("buy_and_hold", {})
    passive = passive_buy_and_hold(
        splits, cost_bps=evaluator.cost_bps, initial_capital=evaluator.initial_capital
    )
    rows = []
    for seed in seeds:
        for method, val, test, h in (
            ("buy_and_hold", pipeline["val"], pipeline["test"], pipeline["code_hash"]),
            ("buy_and_hold_passive", {}, passive, None),
        ):
            rows.append(
                {
                    "method": method,
                    "seed": seed,
                    **_period_cols(period, windows, evaluator.cost_bps),
                    "n_slots": 0,
                    "n_proposals": 0,
                    "selected_slot": None,
                    "selected_kind": "fixed",
                    "selected_template": "buy_and_hold",
                    "selected_params": "{}",
                    "selected_code_hash": h,
                    "deterministic": True,
                    **_flat("val", val),
                    **_flat("test", test),
                }
            )
    return rows


def code_fingerprint() -> str:
    """Hash of the template registry so runs on different code are detectable."""
    blob = json.dumps(
        {t: {"params": TEMPLATES[t]["params"], "bounds": TEMPLATES[t]["bounds"]} for t in sorted(TEMPLATES)},
        sort_keys=True,
        default=str,
    )
    return hashlib.sha256(blob.encode()).hexdigest()[:12]
