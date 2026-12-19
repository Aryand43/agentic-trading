"""Learning curves: test utility of the validation winner so far, per method and fee.

Mean over runs with a 95% t band; each method is cut to its shortest run.
"""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pandas as pd
from scipy import stats

from src.paper.results_stats import METHOD_LABELS

STYLE = {
    "llm": {"color": "#257de0", "marker": "o", "linestyle": "-"},
    "random_search": {"color": "#f47230", "marker": "s", "linestyle": "--"},
    "rule_tweak": {"color": "#00b894", "marker": "^", "linestyle": "-."},
    "buy_and_hold": {"color": "#f2a600", "marker": None, "linestyle": ":"},
    "agent_no_llm": {"color": "#ee7fac", "marker": "D", "linestyle": (0, (5, 1, 1, 1))},
}
CURVE_ORDER = ("llm", "agent_no_llm", "random_search", "rule_tweak")
TEXT = "#1f1f1f"
TEXT_SECONDARY = "#5c5c5c"
GRID = "#e6e6e6"
SHADE = "#f2f2f2"


def curve_table(iterations: pd.DataFrame, *, level: float = 0.95) -> pd.DataFrame:
    """Mean and t band of the two learning-curve quantities per method × fee × slot."""
    rows = []
    run_keys = ["method", "cost_bps", "period_id", "seed"]
    for (method, cost), block in iterations.groupby(["method", "cost_bps"], sort=True):
        lengths = block.groupby(run_keys[2:])["slot"].max() + 1
        last = int(lengths.min())
        first_proposal = block.loc[block["kind"] == "proposal", "slot"]
        first_proposal = int(first_proposal.min()) if len(first_proposal) else None
        for slot in range(last):
            at = block[block["slot"] == slot]
            for col, name in (
                ("selected_test_utility_so_far", "test_utility_of_val_winner"),
                ("best_val_utility_so_far", "best_val_utility"),
            ):
                vals = pd.to_numeric(at[col], errors="coerce").dropna().to_numpy()
                n = len(vals)
                mean = float(vals.mean()) if n else np.nan
                if n > 1:
                    half = stats.t.ppf(0.5 + level / 2, n - 1) * vals.std(ddof=1) / np.sqrt(n)
                else:
                    half = np.nan
                rows.append(
                    {
                        "method": method,
                        "cost_bps": cost,
                        "quantity": name,
                        "slot": slot + 1,
                        "n_runs": n,
                        "mean": mean,
                        "ci_low": mean - half,
                        "ci_high": mean + half,
                        "first_proposal_slot": None if first_proposal is None else first_proposal + 1,
                        "runs_cut_to_slots": last,
                    }
                )
    return pd.DataFrame(rows)


def plot_learning_curves(
    curves: pd.DataFrame,
    summary: pd.DataFrame,
    out_stem: Path,
    *,
    title: str | None = None,
) -> list[Path]:
    """Write ``<out_stem>.pdf`` and ``.png``; return the paths."""
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    costs = sorted(curves["cost_bps"].unique())
    quantities = (
        ("test_utility_of_val_winner", "Test utility of\nvalidation winner"),
        ("best_val_utility", "Best validation\nutility so far"),
    )
    fig, axes = plt.subplots(
        len(quantities), len(costs), figsize=(3.4 * len(costs) + 0.6, 5.4), sharex=True, squeeze=False
    )
    plt.rcParams.update({"font.size": 9})
    max_slot = int(curves["slot"].max())

    for col, cost in enumerate(costs):
        for row, (quantity, ylabel) in enumerate(quantities):
            ax = axes[row][col]
            block = curves[(curves["cost_bps"] == cost) & (curves["quantity"] == quantity)]
            first = block["first_proposal_slot"].dropna()
            if len(first) and float(first.min()) > 1:
                ax.axvspan(0.5, float(first.min()) - 0.5, color=SHADE, zorder=0, lw=0)
                if row == 0:
                    ax.text(
                        (float(first.min())) / 2, 0.03, "fixed\nbaselines", transform=ax.get_xaxis_transform(),
                        ha="center", va="bottom", fontsize=7, color=TEXT_SECONDARY,
                    )
            ends = []
            for method in [m for m in CURVE_ORDER if m in set(block["method"])]:
                line = block[block["method"] == method].sort_values("slot")
                st = STYLE.get(method, {"color": "#6a4ce2", "marker": "v", "linestyle": "-"})
                ax.fill_between(line["slot"], line["ci_low"], line["ci_high"], color=st["color"],
                                alpha=0.09, lw=0, zorder=1)
                ax.plot(line["slot"], line["mean"], color=st["color"], marker=st["marker"],
                        linestyle=st["linestyle"], lw=2, ms=4.5, zorder=3,
                        markeredgecolor="white", markeredgewidth=0.8,
                        label=METHOD_LABELS.get(method, method))
                last = line.iloc[-1]
                ends.append((float(last["mean"]), float(last["slot"]), METHOD_LABELS.get(method, method)))
            if quantity == "test_utility_of_val_winner":
                bh = summary[(summary["method"] == "buy_and_hold") & (summary["cost_bps"] == cost)]
                bh_vals = pd.to_numeric(bh["test_utility"], errors="coerce").dropna()
                if len(bh_vals):
                    st = STYLE["buy_and_hold"]
                    ax.hlines(bh_vals.mean(), 0.5, max_slot + 0.15, color=st["color"], linestyle=st["linestyle"],
                              lw=2, zorder=2, label=METHOD_LABELS["buy_and_hold"])
            _label_ends(ax, ends, max_slot)
            ax.grid(axis="y", color=GRID, lw=0.8)
            ax.set_axisbelow(True)
            for side in ("top", "right"):
                ax.spines[side].set_visible(False)
            for side in ("left", "bottom"):
                ax.spines[side].set_color("#bdbdbd")
            ax.tick_params(colors=TEXT_SECONDARY, labelsize=8)
            ax.set_xlim(0.5, max_slot + 0.5 + 0.45 * max_slot)
            ax.set_xticks(range(1, max_slot + 1))
            if row == 0:
                ax.set_title(f"Fees: {cost:g} bps", color=TEXT, fontsize=10)
            if col == 0:
                ax.set_ylabel(ylabel, color=TEXT)
            if row == len(quantities) - 1:
                ax.set_xlabel("Strategies evaluated", color=TEXT)

    handles, labels = axes[0][0].get_legend_handles_labels()
    seen: dict[str, object] = {}
    for h, lab in zip(handles, labels):
        seen.setdefault(lab, h)
    fig.legend(seen.values(), seen.keys(), loc="lower center", ncol=len(seen), frameon=False,
               fontsize=8, bbox_to_anchor=(0.5, -0.01))
    fig.suptitle(
        title or "Learning curves: mean over runs, 95% band",
        color=TEXT, fontsize=10, y=0.995,
    )
    fig.tight_layout(rect=(0, 0.05, 1, 0.97))
    out_stem = Path(out_stem)
    out_stem.parent.mkdir(parents=True, exist_ok=True)
    paths = [out_stem.with_suffix(".pdf"), out_stem.with_suffix(".png")]
    fig.savefig(paths[0], bbox_inches="tight")
    fig.savefig(paths[1], dpi=200, bbox_inches="tight")
    plt.close(fig)
    return paths


def _label_ends(ax, ends: list[tuple[float, float, str]], max_slot: int) -> None:
    """Label each line at its end, spreading labels that would overlap."""
    if not ends:
        return
    ax.relim()
    lo, hi = ax.get_ylim()
    gap = (hi - lo) * 0.075
    ends = sorted(ends)
    ys = [y for y, _, _ in ends]
    placed = list(ys)
    for i in range(1, len(placed)):
        placed[i] = max(placed[i], placed[i - 1] + gap)
    clusters: list[list[int]] = [[0]]
    for i in range(1, len(placed)):
        if placed[i] - placed[i - 1] <= gap + 1e-12:
            clusters[-1].append(i)
        else:
            clusters.append([i])
    for idx in clusters:
        shift = float(np.mean([ys[i] for i in idx]) - np.mean([placed[i] for i in idx]))
        for i in idx:
            placed[i] += shift
    for (y, x, label), target in zip(ends, placed):
        ax.annotate(
            label, xy=(x, y), xytext=(max_slot + 0.55, target), textcoords="data",
            fontsize=7, color=TEXT, va="center", ha="left",
            arrowprops={"arrowstyle": "-", "color": "#bdbdbd", "lw": 0.6, "shrinkA": 0, "shrinkB": 2},
        )
