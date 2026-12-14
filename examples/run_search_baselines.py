"""CLI: random search, rule-tweak and buy-and-hold baselines for the LLM paper.

Same seeds, test periods, budget, scoring and validation-based selection as the
LLM agent runs; only the proposer differs. See src/paper/search_baselines.py.

    # Default: seeds 0-4, one test period ending at the last bar, 5 bps
    python -m examples.run_search_baselines

    # Lock to the shared price file and the LLM runs' exact windows
    python -m examples.run_search_baselines --prices data/locked/close.csv \
        --from-llm-runs reports/paper --seeds 0 1 2 3 4

    # Explicit test periods and fees (e.g. the 0/10/20 bps sweep)
    python -m examples.run_search_baselines --as-of 2025-06-30 --as-of 2025-12-31 \
        --cost-bps 0 10 20

Outputs (reports/paper/baselines/<stamp>/):
    summary.csv       one row per method x seed x period x cost (validation winner's test score)
    iterations.csv    one row per evaluated slot, with the running selection (learning curve)
    aggregate.md      mean / std / n of test metrics per method x period x cost
    manifest.json     seeds, periods, split dates, costs, code + data fingerprints
    prices_close.csv  the exact Close panel used
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import platform
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import numpy as np
import pandas as pd

from src.config import PAPER_PROTOCOL, REPORTS_DIR, RESEARCH
from src.paper.search_baselines import (
    ALL_METHODS,
    SEARCH_METHODS,
    EvalPeriod,
    Evaluator,
    build_splits,
    buy_and_hold_rows,
    code_fingerprint,
    iteration_rows,
    run_search,
    summary_row,
)


def _load_prices(path: Path) -> pd.DataFrame:
    if path.suffix.lower() in {".pkl", ".pickle"}:
        obj = pd.read_pickle(path)
    else:
        obj = pd.read_csv(path, index_col=0, parse_dates=True)
    if isinstance(obj, dict):
        obj = obj["Close"]
    if isinstance(obj.columns, pd.MultiIndex):
        level = next(i for i, names in enumerate(obj.columns.levels) if "Close" in names)
        obj = obj.xs("Close", axis=1, level=level)
    obj.index = pd.to_datetime(obj.index)
    if getattr(obj.index, "tz", None) is not None:
        obj.index = obj.index.tz_localize(None)
    return obj.sort_index().astype(float)


def _fetch_prices(tickers: list[str], period: str, use_cache: bool) -> pd.DataFrame:
    from src.risk.engine.data_loader import fetch_research_ohlc

    ohlc = fetch_research_ohlc(tickers, period=period, use_cache=use_cache)
    close = ohlc.get("Close")
    if close is None or close.empty:
        raise SystemExit("No Close panel returned by the data provider.")
    return close.sort_index().astype(float)


def _periods_from_llm_runs(root: Path) -> tuple[list[EvalPeriod], list[dict[str, Any]]]:
    """Read windows from every agent summary.json under ``root``."""
    found: dict[EvalPeriod, dict[str, Any]] = {}
    for path in sorted(root.rglob("summary.json")):
        try:
            payload = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            continue
        w = payload.get("windows") or {}
        if not all(k in w for k in ("as_of", "train", "val", "test")):
            continue
        period = EvalPeriod(
            as_of=str(w["as_of"]),
            train_days=int(w["train"]["n_days"]),
            val_days=int(w["val"]["n_days"]),
            test_days=int(w["test"]["n_days"]),
        )
        found.setdefault(period, {"source": str(path), "windows": w})
    return list(found), list(found.values())


def _write_csv(path: Path, rows: list[dict[str, Any]]) -> None:
    if not rows:
        return
    cols: list[str] = []
    for r in rows:
        cols.extend(k for k in r if k not in cols)
    with path.open("w", newline="", encoding="utf-8") as fh:
        writer = csv.DictWriter(fh, fieldnames=cols)
        writer.writeheader()
        for r in rows:
            writer.writerow({k: "" if r.get(k) is None else r.get(k) for k in cols})


def _aggregate_md(summary: list[dict[str, Any]]) -> str:
    df = pd.DataFrame(summary)
    metrics = ["test_utility", "test_sharpe", "test_arr", "test_hit", "test_mdd", "test_names_traded", "val_utility"]
    lines = [
        "# Search baselines: test score of the validation winner",
        "",
        "Mean ± std across seeds (n = seeds). Buy-and-hold rows are deterministic "
        "(std 0); `buy_and_hold` uses the agent's P1 pipeline, `buy_and_hold_passive` "
        "is equal-weight buy at the last validation close held through test. "
        "`test_names_traded` = 0 means the winner never traded in test (utility 0.25 by construction).",
        "Historical backtest, not live trading.",
        "",
    ]
    for (period_id, cost), block in df.groupby(["period_id", "cost_bps"], sort=True):
        first = block.iloc[0]
        lines += [
            f"## Period `{period_id}`: test {first['test_start']} → {first['test_end']} "
            f"({first['test_days']} days), cost {cost:g} bps",
            "",
            "| method | n | " + " | ".join(metrics) + " |",
            "|---|---:|" + "---:|" * len(metrics),
        ]
        for method in [m for m in (*ALL_METHODS, "buy_and_hold_passive") if m in set(block["method"])]:
            sub = block[block["method"] == method]
            cells = []
            for m in metrics:
                vals = pd.to_numeric(sub[m], errors="coerce").dropna()
                if vals.empty:
                    cells.append("—")
                elif len(vals) == 1 or np.isclose(vals.std(), 0.0, atol=1e-12):
                    cells.append(f"{vals.mean():.4f}")
                else:
                    cells.append(f"{vals.mean():.4f} ± {vals.std(ddof=1):.4f}")
            lines.append(f"| {method} | {len(sub)} | " + " | ".join(cells) + " |")
        lines.append("")
    return "\n".join(lines)


def _git(*args: str) -> str | None:
    try:
        return subprocess.check_output(["git", *args], cwd=ROOT, text=True, stderr=subprocess.DEVNULL).strip()
    except (OSError, subprocess.CalledProcessError):
        return None


def main() -> None:
    p = argparse.ArgumentParser(description="Random / rule-tweak / buy-and-hold baselines")
    p.add_argument("--prices", type=Path, help="Close panel (CSV with date index, or pickle). Default: fetch")
    p.add_argument("--period", default=PAPER_PROTOCOL["period"], help="Fetch period when --prices is not given")
    p.add_argument("--seeds", type=int, nargs="+", default=[0, 1, 2, 3, 4])
    p.add_argument("--as-of", action="append", default=None, help="Test period end date (repeatable)")
    p.add_argument("--from-llm-runs", type=Path, help="Take test periods from agent summary.json files here")
    p.add_argument("--train-days", type=int, default=RESEARCH["train_days"])
    p.add_argument("--val-days", type=int, default=RESEARCH["val_days"])
    p.add_argument("--test-days", type=int, default=PAPER_PROTOCOL["test_days"])
    p.add_argument("--n-iterations", type=int, default=PAPER_PROTOCOL["n_iterations"],
                   help="Proposal slots per run; must equal the LLM runs' n_iterations")
    p.add_argument("--horizon", default=PAPER_PROTOCOL["agent_horizons"][0])
    p.add_argument("--cost-bps", type=float, nargs="+", default=[RESEARCH["cost_bps"]])
    p.add_argument("--methods", nargs="+", default=list(ALL_METHODS), choices=list(ALL_METHODS))
    p.add_argument("--no-seed-baselines", action="store_true",
                   help="Drop the fixed baseline slots (only if the LLM runs used seed_baselines=False)")
    p.add_argument("--out", type=Path, default=None)
    p.add_argument("--no-cache", action="store_true")
    args = p.parse_args()

    tickers = list(PAPER_PROTOCOL["tickers"])
    if args.prices:
        prices = _load_prices(args.prices)
        price_source = str(args.prices)
        price_sha = hashlib.sha256(args.prices.read_bytes()).hexdigest()
    else:
        prices = _fetch_prices(tickers, args.period, use_cache=not args.no_cache)
        price_source = f"yfinance period={args.period}"
        price_sha = None

    llm_windows: list[dict[str, Any]] = []
    if args.from_llm_runs:
        periods, llm_windows = _periods_from_llm_runs(args.from_llm_runs)
        if not periods:
            raise SystemExit(f"No agent summary.json with windows under {args.from_llm_runs}")
    else:
        periods = [
            EvalPeriod(a, args.train_days, args.val_days, args.test_days)
            for a in (args.as_of or [None])
        ]

    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    out = Path(args.out or (REPORTS_DIR / "paper" / "baselines" / stamp))
    out.mkdir(parents=True, exist_ok=True)
    prices.to_csv(out / "prices_close.csv")
    panel_sha = hashlib.sha256((out / "prices_close.csv").read_bytes()).hexdigest()

    search_methods = [m for m in args.methods if m in SEARCH_METHODS]
    summary: list[dict[str, Any]] = []
    iterations: list[dict[str, Any]] = []
    period_meta: list[dict[str, Any]] = []
    t0 = time.time()

    for period in periods:
        splits = build_splits(prices, period)
        windows = splits.to_dict()
        for ref in llm_windows:
            w = ref["windows"]
            if str(w["as_of"]) == str(period.as_of) and (
                w["test"]["start"] != windows["test"]["start"] or w["test"]["end"] != windows["test"]["end"]
            ):
                raise SystemExit(
                    f"Test window mismatch for as_of={period.as_of}: LLM run {w['test']} vs "
                    f"baseline {windows['test']} ({ref['source']}). Use the same price file."
                )
        period_meta.append({"period_id": period.period_id, **windows})
        print(f"[period {period.period_id}] test {windows['test']['start']} -> {windows['test']['end']}")
        for cost in args.cost_bps:
            ev = Evaluator(splits, cost_bps=cost, initial_capital=float(RESEARCH["initial_capital"]))
            for method in search_methods:
                for seed in args.seeds:
                    run = run_search(
                        method, ev, seed=seed, period=period, n_iterations=args.n_iterations,
                        horizon=args.horizon, seed_baselines=not args.no_seed_baselines,
                    )
                    row = summary_row(run)
                    summary.append(row)
                    iterations.extend(iteration_rows(run))
                    print(
                        f"  cost={cost:g} {method:<14} seed={seed} -> slot {row['selected_slot']} "
                        f"{row['selected_template']:<22} val_u={row['val_utility']:.4f} "
                        f"test_u={row['test_utility']:.4f} test_sharpe={row['test_sharpe']:.3f} "
                        f"[{time.time() - t0:.0f}s, {ev.n_backtests} evals]",
                        flush=True,
                    )
            if "buy_and_hold" in args.methods:
                summary.extend(buy_and_hold_rows(period, splits, ev, args.seeds))

    _write_csv(out / "summary.csv", summary)
    _write_csv(out / "iterations.csv", iterations)
    (out / "aggregate.md").write_text(_aggregate_md(summary), encoding="utf-8")
    manifest = {
        "created_at": stamp,
        "question": "LLM vs random search vs rule-tweak vs buy-and-hold, same seeds/periods/budget",
        "methods": args.methods,
        "seeds": args.seeds,
        "n_iterations": args.n_iterations,
        "fixed_baseline_slots": not args.no_seed_baselines,
        "horizon": args.horizon,
        "cost_bps": args.cost_bps,
        "periods": period_meta,
        "llm_run_sources": [r["source"] for r in llm_windows],
        "tickers": list(prices.columns),
        "prices": {
            "source": price_source,
            "file_sha256": price_sha,
            "panel_csv_sha256": panel_sha,
            "start": str(prices.index.min())[:10],
            "end": str(prices.index.max())[:10],
            "n_rows": int(len(prices)),
        },
        "scoring": "P1 (all names) via evaluate_portfolios with the agent's warm-up; "
                   "selection on val utility; test = validation winner",
        "template_fingerprint": code_fingerprint(),
        "git_commit": _git("rev-parse", "HEAD"),
        "git_dirty": bool(_git("status", "--porcelain")),
        "python": platform.python_version(),
        "pandas": pd.__version__,
        "numpy": np.__version__,
        "runtime_sec": round(time.time() - t0, 1),
    }
    (out / "manifest.json").write_text(json.dumps(manifest, indent=2, default=str), encoding="utf-8")
    print(f"Wrote {out}")


if __name__ == "__main__":
    main()
