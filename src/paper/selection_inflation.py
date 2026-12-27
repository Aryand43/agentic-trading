"""How much results inflate when each run's winner is picked on test instead of validation.

Both rules choose from the same evaluated strategies; only the selection column
changes. This isolates selection. It does not measure the extra effect of feeding
test results back to the proposer, which would need new runs.
"""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pandas as pd
from scipy import stats

from src.paper.results_stats import METHOD_LABELS, _ordered

RUN_KEYS = ["method", "cost_bps", "period_id", "seed"]
# column suffix, label, display scale, decimals
METRICS = (("utility", "Utility", 1.0, 3), ("sharpe", "Sharpe", 1.0, 2), ("arr", "Ann. return (%)", 100.0, 1))


def inflation_runs(iterations: pd.DataFrame) -> pd.DataFrame:
    """One row per run: test metrics of the validation-picked and the test-picked strategy."""
    if iterations.empty:
        return pd.DataFrame()
    frame = iterations.sort_values("slot").reset_index(drop=True)
    for col in ["val_utility"] + [f"test_{m}" for m, *_ in METRICS]:
        frame[col] = pd.to_numeric(frame[col], errors="coerce")
    rows = []
    for key, run in frame.groupby(RUN_KEYS, sort=True):
        if run["slot"].duplicated().any():
            raise ValueError(f"{key}: duplicate slots; the same run was loaded twice")
        if run["val_utility"].isna().all() or run["test_utility"].isna().all():
            continue
        # idxmax keeps the first slot on ties, as the main table does.
        by_val = run.loc[run["val_utility"].idxmax()]
        by_test = run.loc[run["test_utility"].idxmax()]
        row = dict(zip(RUN_KEYS, key))
        row.update(
            n_slots=len(run),
            val_pick_slot=int(by_val["slot"]),
            test_pick_slot=int(by_test["slot"]),
            same_pick=bool(by_val["slot"] == by_test["slot"]),
        )
        for m, *_ in METRICS:
            row[f"{m}_val_pick"] = by_val[f"test_{m}"]
            row[f"{m}_test_pick"] = by_test[f"test_{m}"]
            row[f"{m}_inflation"] = by_test[f"test_{m}"] - by_val[f"test_{m}"]
        rows.append(row)
    return pd.DataFrame(rows)


def _period_ci(frame: pd.DataFrame, col: str, level: float) -> tuple[float, float]:
    """t interval over test-period means (seeds averaged first)."""
    means = frame.groupby("period_id")[col].mean().dropna().to_numpy(dtype=float)
    if len(means) < 2:
        return float("nan"), float("nan")
    half = stats.t.ppf(0.5 + level / 2, len(means) - 1) * means.std(ddof=1) / np.sqrt(len(means))
    return float(means.mean() - half), float(means.mean() + half)


def inflation_table(runs: pd.DataFrame, *, level: float = 0.95) -> pd.DataFrame:
    """Mean score under each rule and the inflation, per fee × method × metric."""
    rows = []
    for cost, block in runs.groupby("cost_bps", sort=True):
        for method in _ordered(block["method"]):
            sub = block[block["method"] == method]
            for m, *_ in METRICS:
                ok = sub.dropna(subset=[f"{m}_inflation"])
                lo, hi = _period_ci(ok, f"{m}_inflation", level)
                rows.append(
                    {
                        "cost_bps": cost,
                        "method": method,
                        "metric": m,
                        "n_runs": len(ok),
                        "n_periods": ok["period_id"].nunique(),
                        "val_pick_mean": ok[f"{m}_val_pick"].mean(),
                        "test_pick_mean": ok[f"{m}_test_pick"].mean(),
                        "inflation": ok[f"{m}_inflation"].mean(),
                        "ci_low": lo,
                        "ci_high": hi,
                        "changed_pick_share": 1.0 - ok["same_pick"].mean(),
                    }
                )
    return pd.DataFrame(rows)


def gap_table(runs: pd.DataFrame, a: str = "llm", b: str = "random_search", *, level: float = 0.95) -> pd.DataFrame:
    """The A − B gap under each rule, on runs matched by period, fee and seed."""
    left, right = runs[runs["method"] == a], runs[runs["method"] == b]
    pairs = left.merge(right, on=["cost_bps", "period_id", "seed"], suffixes=("_a", "_b"))
    rows = []
    for cost, block in pairs.groupby("cost_bps", sort=True):
        for m, *_ in METRICS:
            for rule in ("val_pick", "test_pick"):
                gap = block.assign(gap=block[f"{m}_{rule}_a"] - block[f"{m}_{rule}_b"]).dropna(subset=["gap"])
                lo, hi = _period_ci(gap, "gap", level)
                rows.append(
                    {
                        "cost_bps": cost,
                        "comparison": f"{a} - {b}",
                        "metric": m,
                        "picked_on": "validation" if rule == "val_pick" else "test",
                        "n_pairs": len(gap),
                        "n_periods": gap["period_id"].nunique(),
                        "gap": gap["gap"].mean(),
                        "ci_low": lo,
                        "ci_high": hi,
                    }
                )
    return pd.DataFrame(rows)


def _interval(lo: float, hi: float, scale: float, dec: int) -> str:
    return "—" if pd.isna(lo) else f"[{lo * scale:+.{dec}f}, {hi * scale:+.{dec}f}]"


def inflation_markdown(table: pd.DataFrame, gaps: pd.DataFrame, *, level: float = 0.95) -> str:
    pct = f"{level * 100:g}%"
    lines = [
        "# Effect of selecting the winner on the test window",
        "",
        "Both columns are **test** scores from the same runs. Only the rule that picks each run's "
        f"winner changes. Intervals are {pct} t intervals over test-period means (seeds averaged first).",
        "",
        "Utility inflation cannot be negative, because the test pick is the highest test utility in the "
        "run by definition. Its size is the result, not its sign, so no p-value is given.",
        "",
    ]
    for cost, block in table.groupby("cost_bps", sort=True):
        lines += [f"## Fees: {cost:g} bps", "",
                  f"| Method | Metric | Runs | Periods | Picked on validation | Picked on test | Inflation | {pct} CI | Runs where pick changes |",
                  "|---|---|---:|---:|---:|---:|---:|---|---:|"]
        for _, r in block.iterrows():
            _, label, s, d = next(x for x in METRICS if x[0] == r["metric"])
            lines.append(
                f"| {METHOD_LABELS.get(r['method'], r['method'])} | {label} | {r['n_runs']} | {r['n_periods']} | "
                f"{r['val_pick_mean'] * s:.{d}f} | {r['test_pick_mean'] * s:.{d}f} | {r['inflation'] * s:+.{d}f} | "
                f"{_interval(r['ci_low'], r['ci_high'], s, d)} | {r['changed_pick_share']:.0%} |"
            )
        lines.append("")
    if not gaps.empty:
        lines += ["## Does the comparison change?", "",
                  f"| Fees (bps) | Comparison | Metric | Picked on | Pairs | Gap | {pct} CI |",
                  "|---:|---|---|---|---:|---:|---|"]
        for _, r in gaps.iterrows():
            _, label, s, d = next(x for x in METRICS if x[0] == r["metric"])
            lines.append(
                f"| {r['cost_bps']:g} | {r['comparison']} | {label} | {r['picked_on']} | {r['n_pairs']} | "
                f"{r['gap'] * s:+.{d}f} | {_interval(r['ci_low'], r['ci_high'], s, d)} |"
            )
        lines.append("")
    return "\n".join(lines)


def inflation_latex(table: pd.DataFrame) -> str:
    """booktabs table of utility and Sharpe under each rule."""
    shown = [x for x in METRICS if x[0] in ("utility", "sharpe")]
    out = [r"\begin{table}[t]", r"\centering", r"\small", r"\begin{tabular}{l rrr rrr}", r"\toprule",
           " & " + " & ".join(rf"\multicolumn{{3}}{{c}}{{{label}}}" for _, label, _, _ in shown) + r" \\",
           r"\cmidrule(lr){2-4}\cmidrule(lr){5-7}",
           "Method" + " & Val. pick & Test pick & Inflation" * 2 + r" \\", r"\midrule"]
    blocks = list(table.groupby("cost_bps", sort=True))
    for i, (cost, block) in enumerate(blocks):
        out.append(rf"\multicolumn{{7}}{{l}}{{\emph{{Fees: {cost:g} bps}}}} \\")
        for method in _ordered(block["method"]):
            cells = [METHOD_LABELS.get(method, method).replace("&", r"\&")]
            for m, _, s, d in shown:
                r = block[(block["method"] == method) & (block["metric"] == m)].iloc[0]
                cells += [f"${r['val_pick_mean'] * s:.{d}f}$", f"${r['test_pick_mean'] * s:.{d}f}$",
                          f"${r['inflation'] * s:+.{d}f}$"]
            out.append(" & ".join(cells) + r" \\")
        if i < len(blocks) - 1:
            out.append(r"\midrule")
    out += [r"\bottomrule", r"\end{tabular}",
            r"\caption{Test scores when each run's winner is picked on validation (our protocol) or on the "
            r"test window itself. Same runs and strategies; only the selection rule changes.}",
            r"\label{tab:inflation}", r"\end{table}"]
    return "\n".join(out)


def plot_inflation(table: pd.DataFrame, stem: Path) -> list[Path]:
    """Test score under each rule, joined per method: one row of panels per fee."""
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    shown = [x for x in METRICS if x[0] in ("utility", "sharpe")]
    fees = sorted(table["cost_bps"].unique())
    n_methods = table["method"].nunique()
    height = max(2.4, 0.42 * n_methods + 1.0) * len(fees)
    fig, axes = plt.subplots(len(fees), 2, figsize=(7.2, height), squeeze=False, sharex="col")
    for i, cost in enumerate(fees):
        for j, (m, label, _, dec) in enumerate(shown):
            ax = axes[i][j]
            sub = table[(table["cost_bps"] == cost) & (table["metric"] == m)]
            y = np.arange(len(sub))[::-1]
            ax.hlines(y, sub["val_pick_mean"], sub["test_pick_mean"], color="#c4c4c4", linewidth=2, zorder=1)
            ax.scatter(sub["val_pick_mean"], y, s=46, color="#257de0", zorder=2, label="Picked on validation")
            ax.scatter(sub["test_pick_mean"], y, s=46, color="#f47230", marker="s", zorder=2, label="Picked on test")
            for yy, (_, r) in zip(y, sub.iterrows()):
                ax.annotate(f"{r['inflation']:+.{dec}f}", ((r["val_pick_mean"] + r["test_pick_mean"]) / 2, yy),
                            xytext=(0, 6), textcoords="offset points", ha="center", fontsize=8, color="#1f1f1f")
            ax.set_yticks(y, [METHOD_LABELS.get(v, v) for v in sub["method"]] if j == 0 else [""] * len(sub))
            ax.set_ylim(-0.6, len(sub) - 0.3)
            ax.margins(x=0.12)
            ax.set_title(f"{label}, {cost:g} bps", fontsize=9, loc="left")
            ax.grid(axis="x", color="#e6e6e6", linewidth=0.7)
            ax.set_axisbelow(True)
            ax.tick_params(labelsize=8, length=0)
            for side in ("top", "right", "left"):
                ax.spines[side].set_visible(False)
            if i == len(fees) - 1:
                ax.set_xlabel(f"Mean test {label.lower() if m == 'utility' else label}", fontsize=8)
    handles, labels = axes[0][0].get_legend_handles_labels()
    fig.tight_layout(rect=(0, 0, 1, 1 - 0.35 / height))
    fig.legend(handles, labels, loc="upper center", ncol=2, frameon=False, fontsize=8)
    paths = [stem.with_suffix(".pdf"), stem.with_suffix(".png")]
    for path in paths:
        fig.savefig(path, dpi=200)
    plt.close(fig)
    return paths
