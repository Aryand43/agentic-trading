"""Export saved paper runs for the frontend's Trading lab.

Reads the CSVs written by ``examples.make_paper_results`` plus the LLM run folders,
replays each run's chosen strategy to get its price path and trades, and writes one
JSON file per test period. After a rerun, run make_paper_results and then this:

    python -m examples.export_lab_data --analysis reports/paper/analysis \
        --llm-runs reports/paper/llm/final

The replayed return must match the saved one, or the export stops.
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import re
from multiprocessing import Pool
from pathlib import Path

import pandas as pd

from src.backtest.engine import run_signal_backtest
from src.backtest.splits import SplitWindows, split_train_val_test
from src.paper.search_baselines import Hypothesis, agent_warmup, materialize_signal

PLAYERS = ("llm", "random_search", "rule_tweak")
WINDOWS = {"train_days": 756, "val_days": 126, "test_days": 63}
CAPITAL = 10_000.0
TOLERANCE = 1e-4

_prices: pd.DataFrame


def load_prices(path: Path) -> pd.DataFrame:
    return pd.read_csv(path, index_col=0, parse_dates=True).astype(float)


def _init(path: Path) -> None:
    global _prices
    logging.disable(logging.ERROR)
    _prices = load_prices(path)


def _day(value: object) -> str:
    return str(pd.Timestamp(value).date())


def _enum(value: object) -> str:
    return str(getattr(value, "value", value))


def _trade_row(trade: object) -> list | None:
    t = trade if isinstance(trade, dict) else vars(trade)
    reason = _enum(t["exit_reason"])
    if reason == "rejected":
        return None
    return [
        t["ticker"],
        1 if _enum(t["position_direction"]) == "long" else -1,
        _day(t["signal_date"]),
        round(float(t["signal_value"]), 2),
        _day(t["entry_date"]),
        round(float(t["entry_price"]), 2),
        _day(t["exit_date"]),
        round(float(t["exit_price"]), 2),
        reason,
        round(float(t["net_pnl"]), 2),
    ]


def replay(key: tuple[str, float, str, str]) -> tuple:
    """Validation and test equity plus test trades, with the paper runs' warm-ups."""
    as_of, cost, template, params = key
    split: SplitWindows = split_train_val_test(_prices, as_of=as_of, **WINDOWS)
    signal = materialize_signal(
        Hypothesis(iteration=0, description="", template=template, params=json.loads(params))
    )
    warm = min(agent_warmup(split), max(30, len(split.train) // 4))
    curves, trades = [], []
    for frame, floor in ((split.val, 15), (split.test, 10)):
        window_warm = min(warm, max(floor, len(frame) // 4))
        result = run_signal_backtest(
            frame.dropna(how="all"),
            signal_fn=signal,
            initial_capital=CAPITAL,
            cost_bps=float(cost),
            warmup=min(window_warm, max(20, len(frame) // 3)),
            label="lab",
        )
        curves.append([float(v) for v in result.equity.reindex(frame.index).fillna(CAPITAL)])
        trades = [row for row in map(_trade_row, result.trades) if row]
    return key, curves[0], curves[1], trades


def _params(text: object) -> dict[str, float]:
    raw = json.loads(text) if isinstance(text, str) else {}
    return {k: int(round(v)) if abs(v - round(v)) < 1e-6 else round(v, 2) for k, v in raw.items()}


def next_idea_note(insights: str | None) -> str:
    """First sentence of the agent's own "Next-Strategy Principle"."""
    match = re.search(r"Next-Strategy Principle[^\w]*(.*)", insights or "", re.S)
    if not match:
        return ""
    text = re.sub(r"\s+", " ", match.group(1).replace("*", "")).strip()
    return re.split(r"(?<=[.!?])\s+(?=[A-Z])", text)[0][:320]


def _num(value: float, digits: int) -> float | None:
    return None if pd.isna(value) else round(float(value), digits)


def export(analysis: Path, llm_runs: Path, prices_path: Path, out: Path, workers: int) -> None:
    summary = pd.read_csv(analysis / "runs_summary.csv")
    summary = summary[summary.method.isin(PLAYERS)]
    ideas = pd.read_csv(analysis / "runs_iterations.csv", low_memory=False)
    ideas = ideas[ideas.method.isin(PLAYERS)]
    prices = load_prices(prices_path)

    pick = ["as_of", "cost_bps", "selected_template", "selected_params"]
    keys = [tuple(row) for row in summary[pick].drop_duplicates().values.tolist()]
    print(f"Replaying {len(keys)} chosen strategies on {workers} workers...")
    with Pool(workers, initializer=_init, initargs=(prices_path,)) as pool:
        replayed = {k: (v, t, tr) for k, v, t, tr in pool.imap_unordered(replay, keys)}

    for row in summary.itertuples():
        key = (row.as_of, row.cost_bps, row.selected_template, row.selected_params)
        got = replayed[key][1][-1] / CAPITAL - 1
        if abs(got - row.test_total_return) > TOLERANCE:
            raise SystemExit(
                f"{row.method} {row.as_of} seed {row.seed} at {row.cost_bps:g} bps: replay gives "
                f"{got:.4%}, saved run says {row.test_total_return:.4%}. Check the price file."
            )

    out.mkdir(parents=True, exist_ok=True)
    fees = sorted(int(c) for c in summary.cost_bps.unique())
    seeds = sorted(int(s) for s in summary.seed.unique())
    periods = []
    for as_of in sorted(summary.as_of.unique()):
        split = split_train_val_test(prices, as_of=as_of, **WINDOWS)
        curves: list[dict] = []
        seen: dict[tuple, int] = {}
        runs: dict[str, dict] = {}
        for fee in fees:
            for seed in seeds:
                entry: dict = {}
                for player in PLAYERS:
                    where = lambda f: f[  # noqa: E731
                        (f.method == player) & (f.as_of == as_of) & (f.cost_bps == fee) & (f.seed == seed)
                    ]
                    chosen = where(summary).iloc[0]
                    key = tuple(chosen[c] for c in pick)
                    if key not in seen:
                        val, test, trades = replayed[key]
                        seen[key] = len(curves)
                        curves.append(
                            {"v": [round(x) for x in val], "t": [round(x, 1) for x in test], "tr": trades}
                        )
                    entry[player] = {
                        "c": seen[key],
                        "w": int(chosen.selected_slot),
                        "r": round(float(chosen.test_total_return), 5),
                        "s": [
                            [
                                i.template,
                                _params(i.params),
                                _num(i.val_utility, 4),
                                _num(i.val_sharpe, 2),
                                _num(i.val_total_return, 4),
                                _num(i.test_total_return, 4),
                                int(i.test_names_traded or 0),
                                int(i.val_names_traded or 0),
                            ]
                            for i in where(ideas).sort_values("slot").itertuples()
                        ],
                    }
                run_dir = llm_runs / f"period_{as_of}" / f"{as_of}_t63" / f"seed{seed}_cost{fee}"
                saved = json.loads((run_dir / "summary.json").read_text(encoding="utf-8"))
                entry["notes"] = [next_idea_note(i.get("insights")) for i in saved["iterations"]]
                runs[f"{fee}_{seed}"] = entry

        window = prices.loc[split.val.index[0] : as_of]
        market = (window / prices.loc[split.test.index[0]]).mean(axis=1) * CAPITAL
        _write(
            out / f"{as_of}.json",
            {
                "val": [_day(d) for d in split.val.index],
                "test": [_day(d) for d in split.test.index],
                "market": [round(x, 1) for x in market],
                "px": {t: [round(x, 2) for x in window[t]] for t in window},
                "curves": curves,
                "runs": runs,
            },
        )
        at = summary[summary.as_of == as_of]
        periods.append(
            {
                "end": as_of,
                "start": _day(split.test.index[0]),
                "market": round(market.iloc[-1] / CAPITAL - 1, 4),
                "avg": {
                    str(fee): {
                        p: round(float(at[(at.cost_bps == fee) & (at.method == p)].test_total_return.mean()), 6)
                        for p in PLAYERS
                    }
                    for fee in fees
                },
            }
        )

    idle = {}
    for player in PLAYERS:
        rows = summary[summary.method == player]
        quiet = [
            not replayed[(r.as_of, r.cost_bps, r.selected_template, r.selected_params)][2]
            for r in rows.itertuples()
        ]
        idle[player] = round(sum(quiet) / len(quiet), 4)
    _write(out / "periods.json", {"periods": periods, "idle": idle})
    print(f"Wrote {len(periods)} periods to {out}. Every replay matched its saved run.")


def _write(path: Path, payload: dict) -> None:
    path.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--analysis", type=Path, required=True, help="Output folder of make_paper_results")
    parser.add_argument("--llm-runs", type=Path, required=True, help="Folder with period_*/ LLM runs")
    parser.add_argument("--prices", type=Path, default=Path("data/locked/close_12p.csv"))
    parser.add_argument("--out", type=Path, default=Path("frontend/public/lab"))
    parser.add_argument("--workers", type=int, default=os.cpu_count() or 1)
    args = parser.parse_args()
    export(args.analysis, args.llm_runs, args.prices, args.out, args.workers)


if __name__ == "__main__":
    main()
