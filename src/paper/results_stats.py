"""Main results table and paired LLM-vs-comparator confidence intervals.

Pairs are matched on (test period, fee, seed). Bootstrap CIs need >= 10 pairs,
cluster bootstrap >= 5 periods. With n pairs the exact p cannot go below 2/2^n.
A per-period check averages seeds within each test period and tests the period means.
"""

from __future__ import annotations

import itertools
import math
from typing import Iterable, Sequence

import numpy as np
import pandas as pd
from scipy import stats

METHOD_ORDER = (
    "llm",
    "agent_no_llm",
    "random_search",
    "rule_tweak",
    "buy_and_hold",
    "buy_and_hold_passive",
)

METHOD_LABELS = {
    "llm": "LLM proposer",
    "agent_no_llm": "Agent (no LLM)",
    "random_search": "Random search",
    "rule_tweak": "Rule tweak",
    "buy_and_hold": "Buy & hold (pipeline)",
    "buy_and_hold_passive": "Buy & hold (passive)",
}

# column, label, scale for display, decimals
TABLE_METRICS = (
    ("test_utility", "Utility", 1.0, 3),
    ("test_sharpe", "Sharpe", 1.0, 2),
    ("test_arr", "Ann. return (%)", 100.0, 1),
    ("test_mdd", "Max DD (%)", 100.0, 1),
    ("test_hit", "Hit rate (%)", 100.0, 1),
)

CI_METRICS = ("test_utility", "test_sharpe", "test_arr")

# Percentile bootstraps are too narrow below these sizes; left blank.
MIN_PAIRS_FOR_BOOTSTRAP = 10
MIN_PERIODS_FOR_CLUSTER_BOOTSTRAP = 5


def _ordered(methods: Iterable[str]) -> list[str]:
    present = list(dict.fromkeys(methods))
    known = [m for m in METHOD_ORDER if m in present]
    return known + sorted(m for m in present if m not in METHOD_ORDER)


# ---------------------------------------------------------------------------
# Main results table
# ---------------------------------------------------------------------------


def results_table(summary: pd.DataFrame, *, by_period: bool = False) -> pd.DataFrame:
    """Mean / sd / median of test metrics per method × fee, plus fixed-slot winner share."""
    keys = ["cost_bps", "period_id"] if by_period else ["cost_bps"]
    rows = []
    for key, block in summary.groupby(keys, sort=True):
        key = key if isinstance(key, tuple) else (key,)
        for method in _ordered(block["method"]):
            sub = block[block["method"] == method]
            row = dict(zip(keys, key))
            row.update(
                {
                    "method": method,
                    "n_runs": int(len(sub)),
                    "n_periods": int(sub["period_id"].nunique()),
                    "n_seeds": int(sub["seed"].nunique()),
                }
            )
            for col, *_ in TABLE_METRICS + (("val_utility", "", 1.0, 3),):
                vals = pd.to_numeric(sub[col], errors="coerce").dropna()
                row[f"{col}_mean"] = float(vals.mean()) if len(vals) else None
                row[f"{col}_sd"] = float(vals.std(ddof=1)) if len(vals) > 1 else None
                row[f"{col}_median"] = float(vals.median()) if len(vals) else None
            if "selected_kind" in sub and not sub["deterministic"].astype(bool).all():
                kinds = sub["selected_kind"].astype(str)
                row["winner_is_fixed_baseline_share"] = float((kinds == "baseline").mean())
            else:
                row["winner_is_fixed_baseline_share"] = None
            gap = pd.to_numeric(sub["val_utility"], errors="coerce") - pd.to_numeric(
                sub["test_utility"], errors="coerce"
            )
            row["val_minus_test_utility_mean"] = float(gap.mean()) if gap.notna().any() else None
            rows.append(row)
    return pd.DataFrame(rows)


def _cell(mean: float | None, sd: float | None, scale: float, dec: int) -> str:
    if mean is None or (isinstance(mean, float) and math.isnan(mean)):
        return "—"
    text = f"{mean * scale:.{dec}f}"
    if sd is not None and not (isinstance(sd, float) and math.isnan(sd)) and sd > 1e-12:
        text += f" ± {sd * scale:.{dec}f}"
    return text


def results_table_markdown(table: pd.DataFrame) -> str:
    lines = [
        "# Main results: test score of each run's validation winner",
        "",
        "Mean ± sd across runs (seeds × test periods). Selection is on validation "
        "utility for every method; test is scored once, for the winner. "
        "*Fixed-slot winner* is the share of runs whose winner was one of the fixed "
        "baseline slots every method evaluates before its own proposals.",
        "Historical backtests, not live trading.",
        "",
    ]
    for cost, block in table.groupby("cost_bps", sort=True):
        header = ["Method", "Runs"] + [label for _, label, _, _ in TABLE_METRICS] + ["Fixed-slot winner"]
        lines += [f"## Fees: {cost:g} bps", "", "| " + " | ".join(header) + " |",
                  "|---|---:|" + "---:|" * (len(header) - 2)]
        for _, r in block.iterrows():
            cells = [METHOD_LABELS.get(r["method"], r["method"]), str(r["n_runs"])]
            cells += [_cell(r[f"{c}_mean"], r[f"{c}_sd"], s, d) for c, _, s, d in TABLE_METRICS]
            share = r["winner_is_fixed_baseline_share"]
            cells.append("—" if share is None or pd.isna(share) else f"{share:.0%}")
            lines.append("| " + " | ".join(cells) + " |")
        lines.append("")
    return "\n".join(lines)


def results_table_latex(table: pd.DataFrame) -> str:
    """booktabs table, one block per fee level. Needs \\usepackage{booktabs}."""
    n_metrics = len(TABLE_METRICS)
    col_spec = "l r " + " ".join(["r"] * n_metrics)
    head = " & ".join(["Method", "$n$"] + [label.replace("%", r"\%") for _, label, _, _ in TABLE_METRICS])
    out = [
        r"\begin{table}[t]",
        r"\centering",
        r"\small",
        rf"\begin{{tabular}}{{{col_spec}}}",
        r"\toprule",
        head + r" \\",
        r"\midrule",
    ]
    blocks = list(table.groupby("cost_bps", sort=True))
    for i, (cost, block) in enumerate(blocks):
        out.append(rf"\multicolumn{{{n_metrics + 2}}}{{l}}{{\emph{{Fees: {cost:g} bps}}}} \\")
        for _, r in block.iterrows():
            cells = [METHOD_LABELS.get(r["method"], r["method"]).replace("&", r"\&"), str(r["n_runs"])]
            cells += [
                _cell(r[f"{c}_mean"], r[f"{c}_sd"], s, d).replace("±", r"$\pm$").replace("—", "--")
                for c, _, s, d in TABLE_METRICS
            ]
            out.append(" & ".join(cells) + r" \\")
        if i < len(blocks) - 1:
            out.append(r"\midrule")
    out += [
        r"\bottomrule",
        r"\end{tabular}",
        r"\caption{Test-window performance of each method's validation-selected strategy "
        r"(mean $\pm$ s.d.\ over seeds and test periods). Historical backtests.}",
        r"\label{tab:main-results}",
        r"\end{table}",
    ]
    return "\n".join(out)


# ---------------------------------------------------------------------------
# Paired comparisons
# ---------------------------------------------------------------------------


def paired_frame(summary: pd.DataFrame, method_a: str, method_b: str, metric: str) -> pd.DataFrame:
    """Rows matched on (period, fee, seed) with columns ``a``, ``b``, ``diff``."""
    keys = ["period_id", "cost_bps", "seed"]
    a = summary.loc[summary["method"] == method_a, keys + [metric]].rename(columns={metric: "a"})
    b = summary.loc[summary["method"] == method_b, keys + [metric]].rename(columns={metric: "b"})
    for side, name in ((a, method_a), (b, method_b)):
        dup = side.duplicated(keys)
        if dup.any():
            raise ValueError(f"{name}: {int(dup.sum())} duplicate (period, fee, seed) rows; cannot pair")
    merged = a.merge(b, on=keys, how="inner")
    merged["a"] = pd.to_numeric(merged["a"], errors="coerce")
    merged["b"] = pd.to_numeric(merged["b"], errors="coerce")
    merged = merged.dropna(subset=["a", "b"])
    merged["diff"] = merged["a"] - merged["b"]
    return merged


def sign_flip_p(diffs: Sequence[float], *, n_mc: int = 200_000, seed: int = 0) -> float:
    """Two-sided randomisation p-value for mean(diff) = 0 under symmetric signs."""
    d = np.asarray(diffs, dtype=float)
    n = len(d)
    if n == 0:
        return float("nan")
    observed = abs(d.mean())
    if n <= 16:
        signs = np.array(list(itertools.product((1.0, -1.0), repeat=n)))
        null = np.abs((signs * d).mean(axis=1))
        return float(np.mean(null >= observed - 1e-12))
    rng = np.random.default_rng(seed)
    hits = 0
    for start in range(0, n_mc, 10_000):
        signs = rng.choice((1.0, -1.0), size=(min(10_000, n_mc - start), n))
        hits += int((np.abs((signs * d).mean(axis=1)) >= observed - 1e-12).sum())
    return float((hits + 1) / (n_mc + 1))


def _percentile_ci(samples: np.ndarray, level: float) -> tuple[float, float]:
    lo, hi = np.percentile(samples, [50 * (1 - level), 50 * (1 + level)])
    return float(lo), float(hi)


def bootstrap_mean_ci(
    diffs: Sequence[float], *, level: float = 0.95, n_boot: int = 10_000, seed: int = 0
) -> tuple[float, float]:
    d = np.asarray(diffs, dtype=float)
    if len(d) < 2:
        return float("nan"), float("nan")
    rng = np.random.default_rng(seed)
    idx = rng.integers(0, len(d), size=(n_boot, len(d)))
    return _percentile_ci(d[idx].mean(axis=1), level)


def cluster_bootstrap_mean_ci(
    frame: pd.DataFrame, *, cluster: str = "period_id", level: float = 0.95, n_boot: int = 10_000, seed: int = 0
) -> tuple[float, float]:
    """Resample clusters (test periods) with replacement, then rows within each."""
    groups = [g["diff"].to_numpy(dtype=float) for _, g in frame.groupby(cluster)]
    if len(groups) < 2:
        return float("nan"), float("nan")
    rng = np.random.default_rng(seed)
    means = np.empty(n_boot)
    for b in range(n_boot):
        picks = rng.integers(0, len(groups), size=len(groups))
        parts = [groups[i][rng.integers(0, len(groups[i]), size=len(groups[i]))] for i in picks]
        means[b] = np.concatenate(parts).mean()
    return _percentile_ci(means, level)


def period_level(block: pd.DataFrame, level: float = 0.95) -> dict[str, float | int]:
    """Treat each test period as one unit: average the seeds, then test the period means."""
    pm = block.groupby("period_id")["diff"].mean().to_numpy(dtype=float)
    k = len(pm)
    mean = float(pm.mean()) if k else float("nan")
    if k > 1 and pm.std(ddof=1) > 0:
        half = stats.t.ppf(0.5 + level / 2, k - 1) * pm.std(ddof=1) / math.sqrt(k)
        lo, hi = mean - half, mean + half
    else:
        lo = hi = float("nan")
    return {
        "period_mean_diff": mean,
        "period_t_ci_low": lo,
        "period_t_ci_high": hi,
        "period_sign_flip_p": sign_flip_p(pm),
        "period_min_attainable_p": float(2.0 / 2 ** k) if 0 < k <= 60 else float("nan"),
        "periods_won_a": int((pm > 1e-12).sum()),
        "periods_won_b": int((pm < -1e-12).sum()),
    }


def compare(
    summary: pd.DataFrame,
    method_a: str,
    method_b: str,
    *,
    metrics: Iterable[str] = CI_METRICS,
    level: float = 0.95,
    n_boot: int = 10_000,
    seed: int = 0,
) -> pd.DataFrame:
    """Paired comparison ``method_a − method_b`` per fee level and metric."""
    rows = []
    for metric in metrics:
        pairs = paired_frame(summary, method_a, method_b, metric)
        for cost, block in pairs.groupby("cost_bps", sort=True):
            d = block["diff"].to_numpy(dtype=float)
            n = len(d)
            mean = float(d.mean())
            sd = float(d.std(ddof=1)) if n > 1 else float("nan")
            if n > 1 and sd > 0:
                half = stats.t.ppf(0.5 + level / 2, n - 1) * sd / math.sqrt(n)
                t_lo, t_hi = mean - half, mean + half
            else:
                t_lo = t_hi = float("nan")
            n_periods = int(block["period_id"].nunique())
            if n >= MIN_PAIRS_FOR_BOOTSTRAP:
                b_lo, b_hi = bootstrap_mean_ci(d, level=level, n_boot=n_boot, seed=seed)
            else:
                b_lo = b_hi = float("nan")
            if n_periods >= MIN_PERIODS_FOR_CLUSTER_BOOTSTRAP:
                c_lo, c_hi = cluster_bootstrap_mean_ci(block, level=level, n_boot=n_boot, seed=seed)
            else:
                c_lo = c_hi = float("nan")
            nonzero = d[np.abs(d) > 1e-12]
            if len(nonzero) >= 1:
                try:
                    w_p = float(stats.wilcoxon(nonzero, alternative="two-sided").pvalue)
                except ValueError:
                    w_p = float("nan")
            else:
                w_p = float("nan")
            rows.append(
                {
                    "comparison": f"{method_a} - {method_b}",
                    "method_a": method_a,
                    "method_b": method_b,
                    "metric": metric,
                    "cost_bps": cost,
                    "n_pairs": n,
                    "n_periods": n_periods,
                    "mean_a": float(block["a"].mean()),
                    "mean_b": float(block["b"].mean()),
                    "mean_diff": mean,
                    "sd_diff": sd,
                    "t_ci_low": t_lo,
                    "t_ci_high": t_hi,
                    "boot_ci_low": b_lo,
                    "boot_ci_high": b_hi,
                    "cluster_boot_ci_low": c_lo,
                    "cluster_boot_ci_high": c_hi,
                    "sign_flip_p": sign_flip_p(d, seed=seed),
                    "wilcoxon_p": w_p,
                    "min_attainable_p": float(2.0 / 2 ** n) if 0 < n <= 60 else float("nan"),
                    "wins_a": int((d > 1e-12).sum()),
                    "ties": int((np.abs(d) <= 1e-12).sum()),
                    "wins_b": int((d < -1e-12).sum()),
                    **period_level(block, level),
                    "level": level,
                }
            )
    return pd.DataFrame(rows)


def default_comparisons(methods: Iterable[str]) -> list[tuple[str, str]]:
    """LLM against each comparator present; random search is the headline one."""
    present = set(methods)
    llm = "llm" if "llm" in present else ("agent_no_llm" if "agent_no_llm" in present else None)
    if llm is None:
        return []
    order = ("random_search", "rule_tweak", "buy_and_hold", "buy_and_hold_passive")
    return [(llm, m) for m in order if m in present]


def comparisons_markdown(ci: pd.DataFrame) -> str:
    lines = [
        "# Paired comparisons (A − B on the same test period, fee and seed)",
        "",
        "`t` and bootstrap intervals are for the mean difference. The bootstrap needs "
        "≥ 10 pairs and `cluster` (resamples test periods) ≥ 5 periods; with fewer they "
        "are blank and the t interval and exact p carry the result. `p` is the exact sign-flip test; with n "
        "pairs it cannot go below `min p`. Ties are runs where both methods picked a "
        "strategy with the same test score, usually the same fixed baseline slot.",
        "",
    ]
    for (comp, metric), block in ci.groupby(["comparison", "metric"], sort=False):
        lines += [f"## {comp}: `{metric}`", "",
                  "| Fees (bps) | n | mean A | mean B | A − B | 95% t CI | 95% bootstrap CI | 95% cluster CI | p | min p | A wins / ties / B wins |",
                  "|---:|---:|---:|---:|---:|---|---|---|---:|---:|---|"]
        for _, r in block.iterrows():
            def ci(lo, hi):
                return "—" if pd.isna(lo) else f"[{lo:+.4f}, {hi:+.4f}]"
            lines.append(
                f"| {r['cost_bps']:g} | {r['n_pairs']} | {r['mean_a']:.4f} | {r['mean_b']:.4f} | "
                f"{r['mean_diff']:+.4f} | {ci(r['t_ci_low'], r['t_ci_high'])} | "
                f"{ci(r['boot_ci_low'], r['boot_ci_high'])} | {ci(r['cluster_boot_ci_low'], r['cluster_boot_ci_high'])} | "
                f"{r['sign_flip_p']:.3f} | {r['min_attainable_p']:.3f} | "
                f"{r['wins_a']} / {r['ties']} / {r['wins_b']} |"
            )
        lines += ["", "Per test period (seeds averaged, each period counts once):", "",
                  "| Fees (bps) | periods | A − B | 95% t CI | p | min p | periods A / B won |",
                  "|---:|---:|---:|---|---:|---:|---|"]
        for _, r in block.iterrows():
            ci = ("—" if pd.isna(r["period_t_ci_low"])
                  else f"[{r['period_t_ci_low']:+.4f}, {r['period_t_ci_high']:+.4f}]")
            lines.append(
                f"| {r['cost_bps']:g} | {r['n_periods']} | {r['period_mean_diff']:+.4f} | {ci} | "
                f"{r['period_sign_flip_p']:.3f} | {r['period_min_attainable_p']:.3f} | "
                f"{r['periods_won_a']} / {r['periods_won_b']} |"
            )
        lines.append("")
    return "\n".join(lines)
