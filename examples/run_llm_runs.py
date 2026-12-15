"""CLI: LLM agent runs for the paper, one per seed x test period x fee.

Mirrors examples/run_search_baselines.py so the two outputs pair 1:1: same
price file, seeds, test periods, budget and fees. Each run gets its own
catalog, so no run sees another run's strategies.

    python -m examples.run_llm_runs --prices data/locked/close.csv \
        --seeds 0 1 2 3 4 --n-iterations 20 \
        --as-of 2025-12-12 --as-of 2026-03-16 --as-of 2026-06-15 --as-of 2026-09-14 \
        --cost-bps 0 5 10 20

Needs OPENAI_API_KEY (pin the snapshot with OPENAI_MODEL). ``--no-llm`` runs
the agent's heuristic proposer instead, for smoke tests only. Re-running with
the same ``--out`` skips runs that already finished.

Outputs (reports/paper/llm/<stamp>/):
    <period_id>/seed<S>_cost<C>/   one agent run (summary.json, iter_*/, catalog/)
    runs.csv                       one row per run, with its LLM proposal share
    manifest.json                  seeds, periods, costs, model, code + data fingerprints
    prices_close.csv               the exact Close panel used
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import platform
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

from examples.run_search_baselines import _fetch_prices, _git, _load_prices, _write_csv
from src.agents.horizon_agent import run_horizon_agent
from src.agents.llm import llm_check, resolved_model
from src.config import PAPER_PROTOCOL, REPORTS_DIR, RESEARCH
from src.paper.search_baselines import EvalPeriod, build_splits, code_fingerprint

# Sources that count as a real LLM proposal. Everything else on a proposal slot
# (llm_fallback, heuristic, complementary, dedup, seed) is a non-LLM stand-in.
LLM_SOURCE = "llm"
NON_PROPOSAL_SOURCES = {"baseline"}


def run_dir_for(out: Path, period: EvalPeriod, seed: int, cost: float) -> Path:
    return out / period.period_id / f"seed{seed}_cost{cost:g}"


def run_row(run_dir: Path) -> dict[str, Any]:
    """One runs.csv row from a finished run's summary.json."""
    payload = json.loads((run_dir / "summary.json").read_text(encoding="utf-8"))
    windows = payload.get("windows") or {}
    sources = payload.get("proposal_sources") or {}
    n_proposals = sum(n for s, n in sources.items() if s not in NON_PROPOSAL_SOURCES)
    n_llm = int(sources.get(LLM_SOURCE, 0))
    return {
        "run_dir": str(run_dir),
        "seed": payload.get("seed"),
        "cost_bps": payload.get("cost_bps"),
        "as_of": windows.get("as_of"),
        "test_start": (windows.get("test") or {}).get("start"),
        "test_end": (windows.get("test") or {}).get("end"),
        "n_iterations": payload.get("n_iterations"),
        "n_proposals_evaluated": n_proposals,
        "n_llm_proposals": n_llm,
        "llm_share": (n_llm / n_proposals) if n_proposals else None,
        "proposal_sources": json.dumps(sources, sort_keys=True),
        "llm_model": payload.get("llm_model"),
        "best_iteration": payload.get("best_iteration"),
        "best_val_utility": payload.get("best_val_utility"),
        "test_utility": payload.get("best_test_utility"),
        "test_sharpe": payload.get("best_test_sharpe"),
    }


def main() -> None:
    p = argparse.ArgumentParser(description="LLM agent runs: seed x test period x fee")
    p.add_argument("--prices", type=Path, help="Close panel (CSV with date index, or pickle). Default: fetch")
    p.add_argument("--period", default=PAPER_PROTOCOL["period"], help="Fetch period when --prices is not given")
    p.add_argument("--seeds", type=int, nargs="+", default=[0, 1, 2, 3, 4])
    p.add_argument("--as-of", action="append", default=None, help="Test period end date (repeatable)")
    p.add_argument("--train-days", type=int, default=RESEARCH["train_days"])
    p.add_argument("--val-days", type=int, default=RESEARCH["val_days"])
    p.add_argument("--test-days", type=int, default=PAPER_PROTOCOL["test_days"])
    p.add_argument("--n-iterations", type=int, default=PAPER_PROTOCOL["n_iterations"],
                   help="Proposal slots per run; must equal the baselines' --n-iterations")
    p.add_argument("--horizon", default=PAPER_PROTOCOL["agent_horizons"][0])
    p.add_argument("--cost-bps", type=float, nargs="+", default=[RESEARCH["cost_bps"]])
    p.add_argument("--no-seed-baselines", action="store_true", help="Drop the fixed baseline slots")
    p.add_argument("--no-llm", action="store_true", help="Heuristic proposer only (smoke test, not a paper run)")
    p.add_argument("--out", type=Path, default=None, help="Output folder; reuse it to resume")
    p.add_argument("--no-cache", action="store_true")
    args = p.parse_args()

    use_llm = not args.no_llm
    if use_llm and not os.environ.get("OPENAI_API_KEY"):
        raise SystemExit("OPENAI_API_KEY is not set. Set it, or pass --no-llm for a smoke test.")
    if use_llm and (error := llm_check()):
        raise SystemExit(f"LLM check failed ({error}). Fix the key or model before running.")

    if args.prices:
        prices = _load_prices(args.prices)
        price_source = str(args.prices)
        price_sha = hashlib.sha256(args.prices.read_bytes()).hexdigest()
    else:
        prices = _fetch_prices(list(PAPER_PROTOCOL["tickers"]), args.period, use_cache=not args.no_cache)
        price_source = f"yfinance period={args.period}"
        price_sha = None

    periods = [EvalPeriod(a, args.train_days, args.val_days, args.test_days) for a in (args.as_of or [None])]

    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    out = Path(args.out or (REPORTS_DIR / "paper" / "llm" / stamp))
    out.mkdir(parents=True, exist_ok=True)
    panel_file = out / "prices_close.csv"
    if panel_file.exists():
        saved = pd.read_csv(panel_file, index_col=0, parse_dates=True)
        if saved.shape != prices.shape or not np.allclose(saved.values, prices.values, equal_nan=True):
            raise SystemExit(f"{panel_file} differs from the prices given. Resume with the same price file.")
    else:
        prices.to_csv(panel_file)
    panel_sha = hashlib.sha256(panel_file.read_bytes()).hexdigest()

    rows: list[dict[str, Any]] = []
    period_meta: list[dict[str, Any]] = []
    t0 = time.time()
    for period in periods:
        windows = build_splits(prices, period).to_dict()
        period_meta.append({"period_id": period.period_id, **windows})
        print(f"[period {period.period_id}] test {windows['test']['start']} -> {windows['test']['end']}")
        for cost in args.cost_bps:
            for seed in args.seeds:
                run_dir = run_dir_for(out, period, seed, cost)
                if (run_dir / "summary.json").exists():
                    print(f"  cost={cost:g} seed={seed}: already done, skipping")
                else:
                    run_horizon_agent(
                        prices,
                        horizon=args.horizon,
                        n_iterations=args.n_iterations,
                        train_days=period.train_days,
                        val_days=period.val_days,
                        test_days=period.test_days,
                        as_of=period.as_of,
                        initial_capital=float(RESEARCH["initial_capital"]),
                        cost_bps=float(cost),
                        seed=seed,
                        use_llm=use_llm,
                        output_dir=run_dir,
                        seed_baselines=not args.no_seed_baselines,
                        catalog_dir=run_dir / "catalog",
                        include_industry=False,
                    )
                row = run_row(run_dir)
                rows.append(row)
                share = row["llm_share"]
                print(
                    f"  cost={cost:g} seed={seed} -> iter {row['best_iteration']} "
                    f"val_u={row['best_val_utility']} test_u={row['test_utility']} "
                    f"llm_share={'n/a' if share is None else format(share, '.0%')} "
                    f"[{time.time() - t0:.0f}s]",
                    flush=True,
                )
                _write_csv(out / "runs.csv", rows)

    shares = [r["llm_share"] for r in rows if r["llm_share"] is not None]
    manifest = {
        "created_at": stamp,
        "method": "llm" if use_llm else "agent_no_llm",
        "llm_model": resolved_model() if use_llm else None,
        "seeds": args.seeds,
        "n_iterations": args.n_iterations,
        "fixed_baseline_slots": not args.no_seed_baselines,
        "horizon": args.horizon,
        "cost_bps": args.cost_bps,
        "periods": period_meta,
        "catalog_scope": "run",
        "mean_llm_share": float(np.mean(shares)) if shares else None,
        "min_llm_share": float(np.min(shares)) if shares else None,
        "tickers": list(prices.columns),
        "prices": {
            "source": price_source,
            "file_sha256": price_sha,
            "panel_csv_sha256": panel_sha,
            "start": str(prices.index.min())[:10],
            "end": str(prices.index.max())[:10],
            "n_rows": int(len(prices)),
        },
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
    if use_llm and shares and min(shares) < 0.8:
        print("WARNING: some runs have under 80% real LLM proposals; check runs.csv before using them.")


if __name__ == "__main__":
    main()
