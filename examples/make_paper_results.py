"""Paper results: main table, paired CIs, learning curves, test-set selection.

    python -m examples.make_paper_results --llm-runs <runs> --baselines <baseline outputs>

See docs/PAPER_RESULTS.md.
"""

from __future__ import annotations

import argparse
import csv
import json
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import pandas as pd

from src.paper.results_io import combine, load_agent_runs, load_baseline_outputs, select_from_iterations
from src.paper.results_plots import curve_table, plot_learning_curves
from src.paper.results_stats import (
    compare,
    comparisons_markdown,
    default_comparisons,
    results_table,
    results_table_latex,
    results_table_markdown,
)
from src.paper.selection_inflation import (
    gap_table,
    inflation_latex,
    inflation_markdown,
    inflation_runs,
    inflation_table,
    plot_inflation,
)


def _read_meta(path: Path | None) -> dict[str, dict[str, float]]:
    if path is None:
        return {}
    out: dict[str, dict[str, float]] = {}
    with path.open(newline="", encoding="utf-8") as fh:
        for row in csv.DictReader(fh):
            out[row["run_dir"]] = {"seed": int(row["seed"]), "cost_bps": float(row["cost_bps"])}
    return out


def _recompute_running_selection(iterations: pd.DataFrame) -> pd.DataFrame:
    """Rebuild the learning-curve columns after slots were filtered."""
    out = []
    for _, run in iterations.sort_values("slot").groupby(["method", "seed", "period_id", "cost_bps"]):
        best, sel_test, sel_sharpe = float("-inf"), None, None
        run = run.copy()
        bests, tests, sharpes = [], [], []
        for _, r in run.iterrows():
            v = pd.to_numeric(r.get("val_utility"), errors="coerce")
            if pd.notna(v) and v > best:
                best, sel_test, sel_sharpe = float(v), r.get("test_utility"), r.get("test_sharpe")
            bests.append(best if best > float("-inf") else None)
            tests.append(sel_test)
            sharpes.append(sel_sharpe)
        run["best_val_utility_so_far"] = bests
        run["selected_test_utility_so_far"] = tests
        run["selected_test_sharpe_so_far"] = sharpes
        out.append(run)
    return pd.concat(out, ignore_index=True) if out else iterations


def _git(*args: str) -> str | None:
    try:
        return subprocess.check_output(["git", *args], cwd=ROOT, text=True, stderr=subprocess.DEVNULL).strip()
    except (OSError, subprocess.CalledProcessError):
        return None


def main(argv: list[str] | None = None) -> Path:
    p = argparse.ArgumentParser(description="Paper results: table, paired CIs, learning curves")
    p.add_argument("--llm-runs", type=Path, nargs="+", default=[], help="Folders containing agent runs")
    p.add_argument("--llm-meta", type=Path, help="CSV run_dir,seed,cost_bps for runs that lack them")
    p.add_argument("--llm-method", default=None,
                   help="Force the method label of agent runs (default: 'llm' if any proposal came from the LLM)")
    p.add_argument("--baselines", type=Path, nargs="+", default=[], help="run_search_baselines output folders")
    p.add_argument("--compare", nargs=2, action="append", metavar=("A", "B"),
                   help="Extra paired comparison A − B (repeatable)")
    p.add_argument("--selection", choices=("all", "proposals"), default="all",
                   help="'all': winner over every slot (as the agent reports). 'proposals': ignore the fixed "
                        "baseline slots, so only each proposer's own ideas compete")
    p.add_argument("--level", type=float, default=0.95)
    p.add_argument("--n-boot", type=int, default=10_000)
    p.add_argument("--seed", type=int, default=0, help="Bootstrap RNG seed")
    p.add_argument("--out", type=Path, default=None)
    args = p.parse_args(argv)

    if not args.llm_runs and not args.baselines:
        p.error("give --llm-runs and/or --baselines")

    parts = []
    if args.llm_runs:
        parts.append(load_agent_runs(args.llm_runs, overrides=_read_meta(args.llm_meta), method=args.llm_method))
    if args.baselines:
        parts.append(load_baseline_outputs(args.baselines))
    data = combine(*parts)
    if data.summary.empty:
        raise SystemExit("No runs loaded. Warnings:\n" + "\n".join(data.warnings))
    if args.selection == "proposals":
        if data.iterations.empty:
            raise SystemExit("--selection proposals needs per-slot data (iterations.csv / iter_* folders)")
        fixed = data.summary[data.summary["deterministic"].astype(bool)]
        data.summary = pd.concat(
            [select_from_iterations(data.iterations, proposals_only=True), fixed], ignore_index=True
        )
        data.iterations = data.iterations[data.iterations["kind"] == "proposal"].copy()
        data.iterations["slot"] = data.iterations.groupby(
            ["method", "seed", "period_id", "cost_bps"]
        ).cumcount()
        for col in ("best_val_utility_so_far", "selected_test_utility_so_far"):
            data.iterations[col] = None
        data.iterations = _recompute_running_selection(data.iterations)

    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    out = Path(args.out or (ROOT / "reports" / "paper" / "results" / stamp))
    out.mkdir(parents=True, exist_ok=True)

    data.summary.to_csv(out / "runs_summary.csv", index=False)
    if not data.iterations.empty:
        data.iterations.to_csv(out / "runs_iterations.csv", index=False)

    table = results_table(data.summary)
    table.to_csv(out / "results_table.csv", index=False)
    results_table(data.summary, by_period=True).to_csv(out / "results_by_period.csv", index=False)
    (out / "results_table.md").write_text(results_table_markdown(table), encoding="utf-8")
    (out / "results_table.tex").write_text(results_table_latex(table), encoding="utf-8")

    pairs = default_comparisons(data.summary["method"].unique())
    pairs += [tuple(c) for c in (args.compare or []) if tuple(c) not in pairs]
    ci_frames = [compare(data.summary, a, b, level=args.level, n_boot=args.n_boot, seed=args.seed) for a, b in pairs]
    for (a, b), frame in zip(pairs, ci_frames):
        if frame.empty:
            data.warnings.append(f"{a} vs {b}: no runs share a test period, fee and seed; nothing compared")
    ci_frames = [f for f in ci_frames if not f.empty]
    ci = pd.concat(ci_frames, ignore_index=True) if ci_frames else pd.DataFrame()
    if not ci.empty:
        ci.to_csv(out / "comparisons.csv", index=False)
        (out / "comparisons.md").write_text(comparisons_markdown(ci), encoding="utf-8")

    figures: list[str] = []
    if not data.iterations.empty:
        curves = curve_table(data.iterations, level=args.level)
        curves.to_csv(out / "learning_curves.csv", index=False)
        figures = [str(pth) for pth in plot_learning_curves(curves, data.summary, out / "learning_curves")]

        inflated = inflation_runs(data.iterations)
        if not inflated.empty:
            infl = inflation_table(inflated, level=args.level)
            gaps = gap_table(inflated, level=args.level)
            inflated.to_csv(out / "test_selection_runs.csv", index=False)
            infl.to_csv(out / "test_selection.csv", index=False)
            if not gaps.empty:
                gaps.to_csv(out / "test_selection_gap.csv", index=False)
            (out / "test_selection.md").write_text(
                inflation_markdown(infl, gaps, level=args.level), encoding="utf-8")
            (out / "test_selection.tex").write_text(inflation_latex(infl), encoding="utf-8")
            figures += [str(pth) for pth in plot_inflation(infl, out / "test_selection")]

    manifest = {
        "created_at": stamp,
        "inputs": {"llm_runs": [str(x) for x in args.llm_runs], "baselines": [str(x) for x in args.baselines]},
        "runs_loaded": int(len(data.summary)),
        "methods": sorted(data.summary["method"].unique()),
        "fees_bps": sorted(float(c) for c in data.summary["cost_bps"].unique()),
        "periods": sorted(data.summary["period_id"].unique()),
        "comparisons": [f"{a} - {b}" for a, b in pairs],
        "selection": ("validation utility over all slots" if args.selection == "all" else
                      "validation utility over proposal slots only (fixed baseline slots excluded)")
                     + "; test scored once for the winner, recomputed for every run",
        "ci_level": args.level,
        "n_boot": args.n_boot,
        "bootstrap_seed": args.seed,
        "figures": figures,
        "warnings": data.warnings,
        "git_commit": _git("rev-parse", "HEAD"),
        "git_dirty": bool(_git("status", "--porcelain")),
    }
    (out / "manifest.json").write_text(json.dumps(manifest, indent=2, default=str), encoding="utf-8")

    print(f"Loaded {len(data.summary)} runs: {manifest['methods']}")
    for w in data.warnings:
        print(f"  warning: {w}")
    print(f"Wrote {out}")
    return out


if __name__ == "__main__":
    main()
