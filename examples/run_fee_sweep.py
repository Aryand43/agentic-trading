"""Run baselines using the project's existing runner.
Run from the repository root. By default, validate inputs and print commands.
Add --execute to run. No LLM API key or running web server is needed.
The periods file must contain 12 approved ISO end dates one per line.
"""

from __future__ import annotations
import argparse
import hashlib
import itertools
import json
import shlex
import subprocess
import sys
from datetime import date, datetime, timezone
from pathlib import Path
import numpy as np
import pandas as pd


METHODS = ("random_search", "rule_tweak")
SEEDS = (0, 1, 2, 3, 4)
FEES = (0, 10, 20)


def read_periods(path: Path) -> list[str]:
    dates = [s.strip() for s in path.read_text().splitlines()
             if s.strip() and not s.lstrip().startswith("#")]
    if len(dates) != 12 or len(set(dates)) != 12:
        raise ValueError("Provide exactly 12 distinct approved period end dates.")
    if any(date.fromisoformat(s).isoformat() != s for s in dates):
        raise ValueError("Use YYYY-MM-DD dates.")
    return sorted(dates)


def validate_prices(path: Path) -> pd.DataFrame:
    prices = pd.read_csv(path, index_col=0, parse_dates=True)
    prices.index = pd.to_datetime(prices.index, errors="raise")
    if prices.empty or prices.index.hasnans or prices.index.has_duplicates:
        raise ValueError("Prices must be nonempty with valid, unique dates.")
    if prices.index.tz is not None or not prices.index.is_monotonic_increasing:
        raise ValueError("Use the original locked panel with sorted, timezone-free dates.")
    if not prices.index.equals(prices.index.normalize()):
        raise ValueError("Expected daily dates without intraday timestamps.")
    prices = prices.astype(float)
    values = prices.to_numpy()
    if np.isinf(values).any() or np.any(values[np.isfinite(values)] <= 0):
        raise ValueError("Prices contain infinite or non-positive observations.")
    if prices.isna().all(axis=0).any() or prices.isna().all(axis=1).any():
        raise ValueError("Prices contain an entirely missing ticker or session.")
    return prices


def verify_summary(folder: Path, dates: list[str], cost: int, seeds: tuple[int, ...], iterations: int) -> pd.DataFrame:
    frame = pd.read_csv(folder / "summary.csv")
    keys = ["method", "seed", "as_of", "cost_bps"]
    expected = set(itertools.product(METHODS, seeds, dates, [cost]))
    actual = set(frame[keys].itertuples(index=False, name=None))
    if frame.duplicated(keys).any() or actual != expected:
        raise ValueError(f"Missing, duplicate, or unexpected run keys in {folder}.")
    if not frame["n_proposals"].eq(iterations).all():
        raise ValueError(f"Proposal count mismatch in {folder}.")
    if not frame["test_days"].eq(63).all():
        raise ValueError(f"Test length mismatch in {folder}.")
    metrics = ["val_utility", "test_utility", "test_sharpe", "test_arr", "test_hit", "test_mdd"]
    if not np.isfinite(frame[metrics].to_numpy(dtype=float)).all():
        raise ValueError(f"Missing or non-finite primary metrics in {folder}.")
    return frame


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--prices", type=Path, required=True)
    parser.add_argument("--periods", type=Path, required=True)
    parser.add_argument("--repo", type=Path, default=Path.cwd())
    parser.add_argument("--train-days", type=int, default=756)
    parser.add_argument("--val-days", type=int, default=126)
    parser.add_argument("--horizon", default="10d")
    parser.add_argument("--out", type=Path)
    parser.add_argument("--smoke", action="store_true", help="Only first approved period, seed 0, 2 proposals, 0 bps.")
    parser.add_argument("--execute", action="store_true")
    args = parser.parse_args()
    repo = args.repo.resolve()
    if not (repo / "examples/run_search_baselines.py").is_file():
        raise ValueError("Run from the repository root, or supply --repo.")
    if min(args.train_days, args.val_days) <= 0:
        raise ValueError("Training and validation lengths must be positive.")
    sys.path.insert(0, str(repo))
    from src.backtest.splits import split_train_val_test

    price_file = args.prices.resolve()
    dates = read_periods(args.periods)
    prices = validate_prices(price_file)
    windows = []
    previous_end = None
    for end in dates:
        if pd.Timestamp(end) not in prices.index:
            raise ValueError(f"Approved end date {end} is absent from the price panel.")
        split = split_train_val_test(prices, as_of=end, train_days=args.train_days,
                                     val_days=args.val_days, test_days=63)
        if (split.n_train, split.n_val, split.n_test) != (args.train_days, args.val_days, 63):
            raise ValueError(f"Insufficient history for {end}; project splitter shortened windows.")
        window = split.to_dict()
        windows.append(window)
        print(f"{end}: test {split.test_start} to {split.test_end}, 63 sessions")
        if previous_end and split.test_start <= previous_end:
            print("  WARNING: test windows overlap. Tell Anish before statistical analysis.")
        previous_end = split.test_end

    sha = hashlib.sha256(price_file.read_bytes()).hexdigest()
    print(f"Price SHA256: {sha}")
    print("Compare this hash, the windows, horizon, and train/validation lengths.")
    seeds = (0,) if args.smoke else SEEDS
    fees = (0,) if args.smoke else FEES
    iterations = 2 if args.smoke else 20
    selected_dates = dates[:1] if args.smoke else dates
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
    label = "smoke_test" if args.smoke else "fee_sweep"
    out = (args.out or repo / "reports/paper/baselines" / f"{label}_{stamp}").resolve()
    if out.exists():
        raise ValueError(f"Output already exists: {out}. Choose a new folder; this runner does not resume.")
    commands = []
    for cost in fees:
        cmd = [sys.executable, "-m", "examples.run_search_baselines",
               "--prices", str(price_file), "--seeds", *map(str, seeds),
               "--n-iterations", str(iterations), "--horizon", args.horizon,
               "--train-days", str(args.train_days), "--val-days", str(args.val_days),
               "--test-days", "63", "--methods", *METHODS,
               "--cost-bps", str(cost), "--out", str(out / f"cost_{cost}bps")]
        for end in selected_dates:
            cmd.extend(["--as-of", end])
        commands.append((cost, cmd))
        print(shlex.join(cmd))
    print(f"Expected summary rows: {len(METHODS) * len(seeds) * len(fees) * len(selected_dates)}")
    if not args.execute:
        print("Preflight passed; no experiments ran. Add --execute after checking the protocol.")
        return

    out.mkdir(parents=True, exist_ok=False)
    with (out / "environment.txt").open("w") as environment:
        subprocess.run([sys.executable, "-m", "pip", "freeze"], check=True,
                       stdout=environment)
    receipt = {"smoke_test": args.smoke, "prices_sha256": sha,
               "approved_windows": windows, "commands": [cmd for _, cmd in commands]}
    (out / "sweep.json").write_text(json.dumps(receipt, indent=2))
    summaries, iteration_frames = [], []
    for cost, cmd in commands:
        print(f"Running {cost} bps; log: {out / f'cost_{cost}bps.log'}", flush=True)
        with (out / f"cost_{cost}bps.log").open("w") as log:
            subprocess.run(cmd, cwd=repo, stdout=log, stderr=subprocess.STDOUT, check=True)
        summaries.append(verify_summary(out / f"cost_{cost}bps", selected_dates, cost, seeds, iterations))
        iteration_frames.append(pd.read_csv(out / f"cost_{cost}bps/iterations.csv"))
    pd.concat(summaries, ignore_index=True).to_csv(out / "summary.csv", index=False)
    pd.concat(iteration_frames, ignore_index=True).to_csv(out / "iterations.csv", index=False)
    (out / "SUCCESS.txt").write_text("All requested summary keys and primary metrics verified.\n")
    print(f"Completed and checked: {out}")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, subprocess.CalledProcessError) as exc:
        raise SystemExit(str(exc)) from exc