"""Load LLM agent runs and search-baseline outputs into one table.

Every run is re-selected on validation utility (first slot wins ties). Agent
runs need a seed and fee: from summary.json, run_meta.json, the folder name
(seed3, cost10) or a mapping.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Iterable, Mapping

import numpy as np
import pandas as pd

METRICS = ("utility", "sharpe", "arr", "hit", "mdd", "total_return", "names_traded")

# metrics.json key -> short column suffix (same names as search_baselines._flat)
_METRIC_SOURCE = {
    "utility": "utility",
    "sharpe": "sharpe",
    "arr": "annualized_return",
    "hit": "signal_hit_rate",
    "mdd": "max_drawdown",
    "total_return": "total_return",
    "names_traded": "n_stocks_traded",
}

LLM_METHOD = "llm"
NO_LLM_METHOD = "agent_no_llm"

_SEED_RE = re.compile(r"seed[_-]?(\d+)", re.IGNORECASE)
_COST_RE = re.compile(r"(?:cost|fee|bps)[_-]?(\d+(?:\.\d+)?)", re.IGNORECASE)


class RunMetadataError(ValueError):
    """An agent run is missing the seed or fee needed to pair it."""


@dataclass
class LoadedResults:
    """``summary``: one row per run (validation winner). ``iterations``: one row per slot."""

    summary: pd.DataFrame
    iterations: pd.DataFrame
    warnings: list[str] = field(default_factory=list)
    sources: list[str] = field(default_factory=list)


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def _num(value: Any) -> float | None:
    if value is None or value == "":
        return None
    try:
        out = float(value)
    except (TypeError, ValueError):
        return None
    return out if np.isfinite(out) else None


def _flat(prefix: str, block: Mapping[str, Any] | None) -> dict[str, float | None]:
    block = block or {}
    return {f"{prefix}_{short}": _num(block.get(src)) for short, src in _METRIC_SOURCE.items()}


def _period_id(windows: Mapping[str, Any]) -> str:
    """Same id as ``EvalPeriod.period_id`` so LLM and baseline rows join."""
    as_of = windows.get("as_of")
    test_days = (windows.get("test") or {}).get("n_days")
    return f"{as_of or 'last'}_t{test_days}"


def _period_cols(windows: Mapping[str, Any], cost_bps: float) -> dict[str, Any]:
    return {
        "period_id": _period_id(windows),
        "as_of": windows.get("as_of"),
        "val_start": (windows.get("val") or {}).get("start"),
        "val_end": (windows.get("val") or {}).get("end"),
        "test_start": (windows.get("test") or {}).get("start"),
        "test_end": (windows.get("test") or {}).get("end"),
        "test_days": (windows.get("test") or {}).get("n_days"),
        "cost_bps": float(cost_bps),
    }


def _read_json(path: Path) -> dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8"))


def _run_metadata(
    run_dir: Path,
    summary: Mapping[str, Any],
    overrides: Mapping[str, Mapping[str, Any]] | None,
) -> tuple[int, float, str]:
    """(seed, cost_bps, where they came from) for one agent run folder."""
    seed = summary.get("seed")
    cost = summary.get("cost_bps")
    origin = "summary.json"

    meta_file = run_dir / "run_meta.json"
    if (seed is None or cost is None) and meta_file.exists():
        meta = _read_json(meta_file)
        seed = meta.get("seed", seed)
        cost = meta.get("cost_bps", cost)
        origin = "run_meta.json"

    if overrides:
        for key in (str(run_dir), run_dir.name):
            if key in overrides:
                seed = overrides[key].get("seed", seed)
                cost = overrides[key].get("cost_bps", cost)
                origin = "mapping"
                break

    if seed is None or cost is None:
        name = run_dir.name
        if seed is None and (m := _SEED_RE.search(name)):
            seed = int(m.group(1))
            origin = "folder name"
        if cost is None and (m := _COST_RE.search(name)):
            cost = float(m.group(1))
            origin = "folder name"

    missing = [k for k, v in (("seed", seed), ("cost_bps", cost)) if v is None]
    if missing:
        raise RunMetadataError(
            f"{run_dir}: cannot find {', '.join(missing)}. Add them to summary.json or "
            f"run_meta.json, name the folder like 'seed3_cost10', or pass a mapping."
        )
    return int(seed), float(cost), origin


# ---------------------------------------------------------------------------
# LLM agent runs
# ---------------------------------------------------------------------------


def find_agent_runs(root: Path) -> list[Path]:
    """Folders under ``root`` that contain an agent ``summary.json`` with iter_* dirs."""
    runs = []
    for path in sorted(Path(root).rglob("summary.json")):
        if any(p.is_dir() for p in path.parent.glob("iter_*")):
            runs.append(path.parent)
    return runs


def load_agent_run(
    run_dir: Path,
    *,
    overrides: Mapping[str, Mapping[str, Any]] | None = None,
    method: str | None = None,
) -> tuple[dict[str, Any], list[dict[str, Any]], list[str]]:
    """One agent run → (summary row, iteration rows, warnings)."""
    run_dir = Path(run_dir)
    summary = _read_json(run_dir / "summary.json")
    windows = summary.get("windows") or {}
    seed, cost, meta_origin = _run_metadata(run_dir, summary, overrides)
    warnings: list[str] = []

    slots: list[dict[str, Any]] = []
    for iter_dir in sorted(run_dir.glob("iter_*")):
        metrics_file = iter_dir / "metrics.json"
        if not metrics_file.exists():
            warnings.append(f"{iter_dir}: no metrics.json (iteration skipped or failed)")
            continue
        metrics = _read_json(metrics_file)
        hyp_file = iter_dir / "hypothesis.json"
        hyp = _read_json(hyp_file) if hyp_file.exists() else {}
        try:
            iteration = int(iter_dir.name.split("_")[-1])
        except ValueError:
            iteration = len(slots)
        source = hyp.get("source") or ""
        slots.append(
            {
                "iteration": iteration,
                "source": source,
                "kind": "baseline" if source == "baseline" else "proposal",
                "template": hyp.get("template"),
                "params": json.dumps(hyp.get("params") or {}, sort_keys=True),
                "val": metrics.get("val") or {},
                "test": metrics.get("test") or {},
            }
        )
    slots.sort(key=lambda s: s["iteration"])
    if not slots:
        raise ValueError(f"{run_dir}: no evaluated iterations")

    proposals = [s for s in slots if s["kind"] == "proposal"]
    n_llm = sum(1 for s in proposals if s["source"] == "llm")
    if method is None:
        method = LLM_METHOD if n_llm else NO_LLM_METHOD
    if method == LLM_METHOD and proposals and n_llm < len(proposals):
        warnings.append(
            f"{run_dir.name}: {len(proposals) - n_llm} of {len(proposals)} proposals did not come "
            f"from the LLM (sources: {sorted({s['source'] for s in proposals})})"
        )
    if method == NO_LLM_METHOD:
        warnings.append(f"{run_dir.name}: no proposal came from the LLM; labelled '{NO_LLM_METHOD}'")

    base = {"method": method, "seed": seed, **_period_cols(windows, cost)}
    rows: list[dict[str, Any]] = []
    best_val = float("-inf")
    sel: dict[str, Any] | None = None
    for slot_no, s in enumerate(slots):
        u = _num(s["val"].get("utility"))
        if u is not None and u > best_val:
            best_val, sel = u, {**s, "slot": slot_no}
        rows.append(
            {
                **base,
                "slot": slot_no,
                "iteration": s["iteration"],
                "kind": s["kind"],
                "source": s["source"],
                "template": s["template"],
                "params": s["params"],
                **_flat("val", s["val"]),
                **_flat("test", s["test"]),
                "best_val_utility_so_far": best_val if sel else None,
                "selected_slot_so_far": sel["slot"] if sel else None,
                "selected_test_utility_so_far": _num(sel["test"].get("utility")) if sel else None,
                "selected_test_sharpe_so_far": _num(sel["test"].get("sharpe")) if sel else None,
            }
        )

    reported = summary.get("best_iteration")
    if sel is not None and reported is not None and summary.get("selection_split") == "val":
        if int(reported) != sel["iteration"]:
            warnings.append(
                f"{run_dir.name}: summary.json best_iteration={reported} but validation winner "
                f"is iteration {sel['iteration']}"
            )
    if summary.get("selection_split") != "val":
        warnings.append(
            f"{run_dir.name}: written before validation selection; winner recomputed on validation"
        )

    summary_row = {
        **base,
        "n_slots": len(slots),
        "n_proposals": len(proposals),
        "n_llm_proposals": n_llm,
        "selected_slot": sel["slot"] if sel else None,
        "selected_kind": sel["kind"] if sel else None,
        "selected_template": sel["template"] if sel else None,
        "selected_params": sel["params"] if sel else None,
        "deterministic": False,
        **_flat("val", sel["val"] if sel else {}),
        **_flat("test", sel["test"] if sel else {}),
        "run_dir": str(run_dir),
        "meta_source": meta_origin,
        "selection_split_recorded": summary.get("selection_split") or "test (pre-fix)",
    }
    return summary_row, rows, warnings


def load_agent_runs(
    roots: Iterable[Path],
    *,
    overrides: Mapping[str, Mapping[str, Any]] | None = None,
    method: str | None = None,
) -> LoadedResults:
    summaries, iterations, warnings, sources = [], [], [], []
    for root in roots:
        runs = find_agent_runs(Path(root))
        if not runs:
            warnings.append(f"{root}: no agent runs found")
        for run_dir in runs:
            s, it, w = load_agent_run(run_dir, overrides=overrides, method=method)
            summaries.append(s)
            iterations.extend(it)
            warnings.extend(w)
            sources.append(str(run_dir))
    return LoadedResults(pd.DataFrame(summaries), pd.DataFrame(iterations), warnings, sources)


# ---------------------------------------------------------------------------
# Search baselines
# ---------------------------------------------------------------------------


def load_baseline_outputs(dirs: Iterable[Path]) -> LoadedResults:
    """Read ``summary.csv`` / ``iterations.csv`` from baseline output folders (searched recursively)."""
    summaries, iterations, warnings, sources = [], [], [], []
    for d in dirs:
        d = Path(d)
        found = [
            f.parent for f in sorted(d.rglob("summary.csv"))
            if f.parent == d or (f.parent / "iterations.csv").exists() or (f.parent / "manifest.json").exists()
        ]
        # A folder whose subfolders also hold results is a combined copy of
        # them (run_fee_sweep writes one per sweep): read only the leaves, or
        # every run would be counted twice.
        leaves = [f for f in found if not any(o != f and f in o.parents for o in found)]
        for folder in sorted(set(found) - set(leaves)):
            warnings.append(f"{folder}: skipped combined summary.csv; read its subfolders instead")
        found = leaves
        if not found:
            warnings.append(f"{d}: no baseline summary.csv found")
        for folder in found:
            s = pd.read_csv(folder / "summary.csv")
            s["run_dir"] = str(folder)
            summaries.append(s)
            if (folder / "iterations.csv").exists():
                iterations.append(pd.read_csv(folder / "iterations.csv"))
            else:
                warnings.append(f"{folder}: no iterations.csv; no learning curve for these runs")
            sources.append(str(folder))
    summary = pd.concat(summaries, ignore_index=True) if summaries else pd.DataFrame()
    iters = pd.concat(iterations, ignore_index=True) if iterations else pd.DataFrame()
    return LoadedResults(summary, iters, warnings, sources)


# ---------------------------------------------------------------------------
# Re-selection from the slot table
# ---------------------------------------------------------------------------

_PERIOD_COLS = ("period_id", "as_of", "val_start", "val_end", "test_start", "test_end", "test_days")


def select_from_iterations(iterations: pd.DataFrame, *, proposals_only: bool = False) -> pd.DataFrame:
    """Validation winner per run; ``proposals_only`` skips the fixed baseline slots."""
    if iterations.empty:
        return pd.DataFrame()
    frame = iterations.copy()
    if proposals_only:
        frame = frame[frame["kind"] == "proposal"]
    frame = frame.assign(_v=pd.to_numeric(frame["val_utility"], errors="coerce")).dropna(subset=["_v"])
    rows = []
    keys = ["method", "seed", "period_id", "cost_bps"]
    for key, run in frame.sort_values("slot").groupby(keys, sort=True):
        win = run.loc[run["_v"].idxmax()]
        row = dict(zip(keys, key))
        row.update({c: win.get(c) for c in _PERIOD_COLS if c in run})
        row.update(
            {
                "n_slots": int(len(run)),
                "n_proposals": int((run["kind"] == "proposal").sum()),
                "selected_slot": int(win["slot"]),
                "selected_kind": win["kind"],
                "selected_template": win.get("template"),
                "selected_params": win.get("params"),
                "deterministic": False,
                "selection": "proposals_only" if proposals_only else "all_slots",
            }
        )
        for split in ("val", "test"):
            for m in METRICS:
                row[f"{split}_{m}"] = _num(win.get(f"{split}_{m}"))
        rows.append(row)
    return pd.DataFrame(rows)


# ---------------------------------------------------------------------------
# Combine
# ---------------------------------------------------------------------------


def _as_bool(value: Any) -> bool:
    if isinstance(value, str):
        return value.strip().lower() in {"true", "1", "yes"}
    return bool(value) if pd.notna(value) else False


def _normalise(frame: pd.DataFrame) -> pd.DataFrame:
    """Shared keys: periods are identified by their actual test dates, not the requested as_of."""
    frame = frame.copy()
    frame["seed"] = frame["seed"].astype(int)
    frame["cost_bps"] = frame["cost_bps"].astype(float)
    if {"test_start", "test_end"} <= set(frame.columns):
        frame["period_label"] = frame.get("period_id")
        known = frame["test_start"].notna() & frame["test_end"].notna()
        frame.loc[known, "period_id"] = (
            frame.loc[known, "test_start"].astype(str) + "_" + frame.loc[known, "test_end"].astype(str)
        )
    if "deterministic" in frame.columns:
        frame["deterministic"] = frame["deterministic"].map(_as_bool)
    return frame


def combine(*parts: LoadedResults) -> LoadedResults:
    summaries = [p.summary for p in parts if not p.summary.empty]
    frames = [p.iterations for p in parts if not p.iterations.empty]
    warnings = [w for p in parts for w in p.warnings]
    sources = [s for p in parts for s in p.sources]
    if not summaries:
        return LoadedResults(pd.DataFrame(), pd.DataFrame(), warnings, sources)
    summary = _normalise(pd.concat(summaries, ignore_index=True))
    iterations = _normalise(pd.concat(frames, ignore_index=True)) if frames else pd.DataFrame()
    warnings.extend(check_alignment(summary))
    return LoadedResults(summary, iterations, warnings, sources)


def check_alignment(summary: pd.DataFrame) -> list[str]:
    """Warn when methods were not run on the same test windows, seeds or budget."""
    out: list[str] = []
    if summary.empty:
        return out
    periods = summary.groupby("method")["period_id"].apply(frozenset)
    if periods.nunique() > 1:
        out.append(
            "methods were run on different test periods: "
            + "; ".join(f"{m}: {sorted(v)}" for m, v in periods.items())
        )
    searched = summary[~summary["deterministic"].astype(bool)]
    if not searched.empty and "n_slots" in searched:
        slots = searched.groupby(["period_id", "cost_bps", "method"])["n_slots"].agg(["min", "max"])
        budgets = slots.groupby(level=[0, 1]).agg({"min": "min", "max": "max"})
        for (pid, cost), row in budgets.iterrows():
            if row["min"] != row["max"]:
                out.append(
                    f"period {pid}, {cost:g} bps: search budgets differ ({int(row['min'])}–"
                    f"{int(row['max'])} evaluated slots); learning curves are cut to the shortest"
                )
    keyed = summary.groupby(["period_id", "cost_bps", "method"])["seed"].apply(frozenset)
    for (pid, cost), block in keyed.groupby(level=[0, 1]):
        seed_sets = set(block.values)
        if len(seed_sets) > 1:
            out.append(f"period {pid}, {cost:g} bps: methods were run on different seeds")
    return out
