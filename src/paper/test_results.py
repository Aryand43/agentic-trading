"""Offline tests for the paper results scripts."""

from __future__ import annotations

import json
import math
import tempfile
import unittest
from pathlib import Path

import numpy as np
import pandas as pd
from scipy import stats

from src.paper.results_io import (
    LLM_METHOD,
    NO_LLM_METHOD,
    RunMetadataError,
    combine,
    load_agent_run,
    load_agent_runs,
    load_baseline_outputs,
)
from src.paper.results_plots import curve_table
from src.paper.results_stats import (
    compare,
    paired_frame,
    results_table,
    results_table_latex,
    sign_flip_p,
)

WINDOWS = {
    "as_of": "2025-01-31",
    "train": {"start": "2022-01-25", "end": "2024-05-13", "n_days": 600},
    "val": {"start": "2024-05-14", "end": "2024-11-05", "n_days": 126},
    "test": {"start": "2024-11-06", "end": "2025-01-31", "n_days": 63},
}


def _metrics(val_u: float, test_u: float, test_sharpe: float = 0.0) -> dict:
    return {
        "train": {"utility": 0.5},
        "val": {"utility": val_u, "sharpe": 0.1, "annualized_return": 0.02, "signal_hit_rate": 0.5,
                "max_drawdown": -0.05, "total_return": 0.01, "n_stocks_traded": 6},
        "test": {"utility": test_u, "sharpe": test_sharpe, "annualized_return": 0.03,
                 "signal_hit_rate": 0.51, "max_drawdown": -0.04, "total_return": 0.01, "n_stocks_traded": 6},
        "utility": test_u,
        "val_utility": val_u,
    }


def write_agent_run(
    root: Path,
    name: str,
    slots: list[tuple[str, str, float, float]],
    *,
    selection_split: str | None = "val",
    extra_summary: dict | None = None,
) -> Path:
    """slots: (source, template, val_utility, test_utility) in evaluation order."""
    run = root / name
    run.mkdir(parents=True)
    for i, (source, template, val_u, test_u) in enumerate(slots):
        d = run / f"iter_{i:02d}"
        d.mkdir()
        (d / "metrics.json").write_text(json.dumps(_metrics(val_u, test_u)))
        (d / "hypothesis.json").write_text(json.dumps({"template": template, "params": {}, "source": source}))
    best_test = max(range(len(slots)), key=lambda i: slots[i][3])
    summary = {"horizon": "10d", "windows": WINDOWS, "best_iteration": best_test}
    if selection_split:
        summary["selection_split"] = selection_split
        summary["best_iteration"] = max(range(len(slots)), key=lambda i: slots[i][2])
    summary.update(extra_summary or {})
    (run / "summary.json").write_text(json.dumps(summary))
    return run


def write_baselines(root: Path, rows: list[dict], iters: list[dict] | None = None) -> Path:
    root.mkdir(parents=True, exist_ok=True)
    pd.DataFrame(rows).to_csv(root / "summary.csv", index=False)
    if iters:
        pd.DataFrame(iters).to_csv(root / "iterations.csv", index=False)
    return root


def _baseline_row(method: str, seed: int, cost: float, test_u: float, *, kind: str = "proposal",
                  deterministic: bool = False) -> dict:
    return {
        "method": method, "seed": seed, "period_id": "2025-01-31_t63", "as_of": "2025-01-31",
        "val_start": "2024-05-14", "val_end": "2024-11-05", "test_start": "2024-11-06",
        "test_end": "2025-01-31", "test_days": 63, "cost_bps": cost, "n_slots": 0 if deterministic else 4,
        "n_proposals": 0 if deterministic else 2, "selected_slot": 2, "selected_kind": kind,
        "selected_template": "x", "selected_params": "{}", "deterministic": deterministic,
        "val_utility": 0.5, "val_sharpe": 0.1, "val_arr": 0.0, "val_hit": 0.5, "val_mdd": -0.05,
        "val_total_return": 0.0, "val_names_traded": 6, "test_utility": test_u, "test_sharpe": 0.2,
        "test_arr": 0.01, "test_hit": 0.5, "test_mdd": -0.03, "test_total_return": 0.0,
        "test_names_traded": 6,
    }


class TestLoader(unittest.TestCase):
    def test_pre_fix_run_is_reselected_on_validation(self):
        with tempfile.TemporaryDirectory() as tmp:
            # Slot 3 has the best test score; slot 2 has the best validation score.
            run = write_agent_run(
                Path(tmp), "seed0_cost5",
                [("baseline", "buy_and_hold", 0.50, 0.40), ("baseline", "sma_cross", 0.45, 0.41),
                 ("llm", "sma_rsi", 0.60, 0.42), ("llm", "reversal", 0.55, 0.90)],
                selection_split=None,
            )
            row, iters, warnings = load_agent_run(run)
        self.assertEqual(row["selected_slot"], 2)
        self.assertAlmostEqual(row["test_utility"], 0.42)
        self.assertEqual(row["method"], LLM_METHOD)
        self.assertTrue(any("before validation selection" in w for w in warnings))
        # The learning curve never jumps to slot 3's test score.
        self.assertEqual([r["selected_test_utility_so_far"] for r in iters], [0.40, 0.40, 0.42, 0.42])

    def test_ties_keep_the_first_slot(self):
        with tempfile.TemporaryDirectory() as tmp:
            run = write_agent_run(Path(tmp), "seed1_cost5",
                                  [("baseline", "buy_and_hold", 0.5, 0.3), ("llm", "sma_rsi", 0.5, 0.9)])
            row, _, _ = load_agent_run(run)
        self.assertEqual(row["selected_slot"], 0)
        self.assertEqual(row["selected_kind"], "baseline")

    def test_seed_and_fee_sources(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            slots = [("baseline", "buy_and_hold", 0.5, 0.4), ("llm", "sma_rsi", 0.6, 0.5)]
            a = write_agent_run(root, "run_a", slots, extra_summary={"seed": 7, "cost_bps": 10})
            b = write_agent_run(root, "asof2025_cost20_seed3", slots)
            c = write_agent_run(root, "run_c", slots)
            self.assertEqual(load_agent_run(a)[0]["seed"], 7)
            self.assertEqual(load_agent_run(a)[0]["cost_bps"], 10.0)
            row_b = load_agent_run(b)[0]
            self.assertEqual((row_b["seed"], row_b["cost_bps"]), (3, 20.0))
            with self.assertRaises(RunMetadataError):
                load_agent_run(c)
            row_c = load_agent_run(c, overrides={"run_c": {"seed": 4, "cost_bps": 0}})[0]
            self.assertEqual((row_c["seed"], row_c["cost_bps"]), (4, 0.0))

    def test_runs_without_llm_proposals_are_not_called_llm(self):
        with tempfile.TemporaryDirectory() as tmp:
            run = write_agent_run(Path(tmp), "seed0_cost5",
                                  [("baseline", "buy_and_hold", 0.5, 0.4), ("heuristic", "sma_rsi", 0.6, 0.5)])
            row, _, warnings = load_agent_run(run)
        self.assertEqual(row["method"], NO_LLM_METHOD)
        self.assertEqual(row["n_llm_proposals"], 0)
        self.assertTrue(warnings)

    def test_combine_flags_budget_and_seed_mismatch(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            write_agent_run(root / "llm", "seed0_cost5",
                            [("baseline", "buy_and_hold", 0.5, 0.4), ("llm", "a", 0.6, 0.5)])
            llm = load_agent_runs([root / "llm"])
            base = load_baseline_outputs([write_baselines(root / "bl", [_baseline_row("random_search", 1, 5, 0.4)])])
            data = combine(llm, base)
        joined = " ".join(data.warnings)
        self.assertIn("budgets differ", joined)
        self.assertIn("different seeds", joined)


class TestCombine(unittest.TestCase):
    def test_periods_match_on_test_dates_not_requested_label(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            write_agent_run(root / "llm", "seed0_cost5",
                            [("baseline", "buy_and_hold", 0.5, 0.4), ("llm", "a", 0.6, 0.5)])
            row = _baseline_row("random_search", 0, 5, 0.45)
            row["period_id"] = "last_t63"  # baseline run without --as-of
            row["deterministic"] = "False"  # as read back from some CSVs
            bl = write_baselines(root / "reports" / "baselines" / "20261216T000000Z", [row],
                                 [{**row, "slot": 0, "kind": "baseline"}])
            data = combine(load_agent_runs([root / "llm"]), load_baseline_outputs([root / "reports"]))
        self.assertEqual(data.summary["period_id"].nunique(), 1)
        self.assertEqual(len(paired_frame(data.summary, "llm", "random_search", "test_utility")), 1)
        self.assertFalse(data.summary["deterministic"].any())
        self.assertIn(str(bl), data.sources)

    def test_nothing_loaded_is_empty_not_an_error(self):
        empty = load_baseline_outputs([Path(tempfile.gettempdir()) / "does-not-exist-xyz"])
        data = combine(empty)
        self.assertTrue(data.summary.empty)
        self.assertTrue(data.warnings)


class TestReselection(unittest.TestCase):
    def test_slot_table_selection_matches_loader_and_can_skip_fixed_slots(self):
        from src.paper.results_io import select_from_iterations

        with tempfile.TemporaryDirectory() as tmp:
            write_agent_run(Path(tmp), "seed0_cost5",
                            [("baseline", "buy_and_hold", 0.70, 0.40), ("llm", "a", 0.60, 0.55),
                             ("llm", "b", 0.65, 0.50)])
            data = load_agent_runs([Path(tmp)])
        every = select_from_iterations(data.iterations)
        self.assertEqual(int(every.iloc[0]["selected_slot"]), int(data.summary.iloc[0]["selected_slot"]))
        self.assertEqual(every.iloc[0]["selected_kind"], "baseline")
        own = select_from_iterations(data.iterations, proposals_only=True)
        self.assertEqual(int(own.iloc[0]["selected_slot"]), 2)
        self.assertAlmostEqual(own.iloc[0]["test_utility"], 0.50)


class TestStats(unittest.TestCase):
    def _summary(self, llm: list[float], rnd: list[float], cost: float = 5.0) -> pd.DataFrame:
        rows = [_baseline_row("llm", s, cost, u) for s, u in enumerate(llm)]
        rows += [_baseline_row("random_search", s, cost, u) for s, u in enumerate(rnd)]
        return pd.DataFrame(rows)

    def test_paired_mean_and_t_interval_match_hand_calculation(self):
        llm = [0.52, 0.55, 0.49, 0.60, 0.51]
        rnd = [0.50, 0.50, 0.50, 0.50, 0.50]
        out = compare(self._summary(llm, rnd), "llm", "random_search", metrics=["test_utility"], n_boot=2000)
        r = out.iloc[0]
        d = np.array(llm) - np.array(rnd)
        half = stats.t.ppf(0.975, 4) * d.std(ddof=1) / math.sqrt(5)
        self.assertEqual(r["n_pairs"], 5)
        self.assertAlmostEqual(r["mean_diff"], d.mean())
        self.assertAlmostEqual(r["t_ci_low"], d.mean() - half)
        self.assertAlmostEqual(r["t_ci_high"], d.mean() + half)
        self.assertEqual((r["wins_a"], r["ties"], r["wins_b"]), (4, 0, 1))
        self.assertTrue(math.isnan(r["cluster_boot_ci_low"]))  # one test period only

    def test_bootstraps_need_enough_pairs_and_periods(self):
        few = compare(self._summary([0.6, 0.7, 0.8], [0.5, 0.5, 0.5]), "llm", "random_search",
                      metrics=["test_utility"])
        self.assertTrue(math.isnan(few.iloc[0]["boot_ci_low"]))
        rng = np.random.default_rng(1)
        rows = []
        for period in range(6):
            for seed in range(2):
                for method, base in (("llm", 0.55), ("random_search", 0.50)):
                    r = _baseline_row(method, seed, 5, base + rng.normal(0, 0.02))
                    r["period_id"] = f"p{period}"
                    rows.append(r)
        many = compare(pd.DataFrame(rows), "llm", "random_search", metrics=["test_utility"], n_boot=2000).iloc[0]
        self.assertEqual((many["n_pairs"], many["n_periods"]), (12, 6))
        self.assertLess(many["boot_ci_low"], many["mean_diff"])
        self.assertGreater(many["cluster_boot_ci_high"], many["mean_diff"])

    def test_period_level_check_counts_each_period_once(self):
        rows = []
        diffs = {"p0": (0.10, 0.30), "p1": (0.05, 0.15), "p2": (-0.02, 0.06), "p3": (0.20, 0.00)}
        for period, ds in diffs.items():
            for seed, dlt in enumerate(ds):
                for method, u in (("llm", 0.5 + dlt), ("random_search", 0.5)):
                    r = _baseline_row(method, seed, 5, u)
                    r["period_id"] = period
                    rows.append(r)
        r = compare(pd.DataFrame(rows), "llm", "random_search", metrics=["test_utility"], n_boot=500).iloc[0]
        pm = np.array([0.20, 0.10, 0.02, 0.10])
        half = stats.t.ppf(0.975, 3) * pm.std(ddof=1) / 2
        self.assertEqual((r["n_pairs"], r["n_periods"]), (8, 4))
        self.assertAlmostEqual(r["period_mean_diff"], pm.mean())
        self.assertAlmostEqual(r["period_t_ci_low"], pm.mean() - half)
        self.assertAlmostEqual(r["period_sign_flip_p"], 2 / 16)
        self.assertAlmostEqual(r["period_min_attainable_p"], 0.125)
        self.assertEqual((r["periods_won_a"], r["periods_won_b"]), (4, 0))

    def test_sign_flip_floor_with_five_pairs(self):
        self.assertAlmostEqual(sign_flip_p([0.1, 0.2, 0.3, 0.4, 0.5]), 2 / 32)
        out = compare(self._summary([0.6] * 5, [0.5] * 5), "llm", "random_search", metrics=["test_utility"])
        self.assertAlmostEqual(out.iloc[0]["min_attainable_p"], 0.0625)

    def test_pairs_are_matched_on_seed_not_position(self):
        df = self._summary([0.1, 0.2, 0.3], [0.0, 0.0, 0.0])
        df = pd.concat([df[df["method"] == "random_search"].iloc[::-1], df[df["method"] == "llm"]])
        pairs = paired_frame(df, "llm", "random_search", "test_utility").sort_values("seed")
        self.assertEqual(pairs["diff"].round(6).tolist(), [0.1, 0.2, 0.3])

    def test_duplicate_runs_refuse_to_pair(self):
        df = self._summary([0.5, 0.5], [0.4, 0.4])
        df = pd.concat([df, df.iloc[[0]]])
        with self.assertRaises(ValueError):
            paired_frame(df, "llm", "random_search", "test_utility")

    def test_table_reports_fixed_slot_winners_and_renders_latex(self):
        rows = [_baseline_row("llm", 0, 5, 0.5, kind="baseline"), _baseline_row("llm", 1, 5, 0.6),
                _baseline_row("buy_and_hold", 0, 5, 0.45, kind="fixed", deterministic=True)]
        table = results_table(pd.DataFrame(rows))
        llm = table[table["method"] == "llm"].iloc[0]
        self.assertAlmostEqual(llm["winner_is_fixed_baseline_share"], 0.5)
        self.assertTrue(pd.isna(table[table["method"] == "buy_and_hold"].iloc[0]["winner_is_fixed_baseline_share"]))
        tex = results_table_latex(table)
        self.assertIn(r"\toprule", tex)
        self.assertIn(r"Buy \& hold", tex)


class TestCurves(unittest.TestCase):
    def test_curve_is_cut_to_shortest_run_and_averaged(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            write_agent_run(root, "seed0_cost5", [("baseline", "b", 0.5, 0.40), ("llm", "x", 0.6, 0.50),
                                                  ("llm", "y", 0.7, 0.60)])
            write_agent_run(root, "seed1_cost5", [("baseline", "b", 0.5, 0.40), ("llm", "x", 0.4, 0.90)])
            data = load_agent_runs([root])
        curves = curve_table(data.iterations)
        test_curve = curves[curves["quantity"] == "test_utility_of_val_winner"].sort_values("slot")
        self.assertEqual(test_curve["slot"].tolist(), [1, 2])
        self.assertAlmostEqual(test_curve.iloc[1]["mean"], (0.50 + 0.40) / 2)
        self.assertEqual(int(test_curve.iloc[0]["first_proposal_slot"]), 2)


class TestCli(unittest.TestCase):
    def test_end_to_end_writes_every_output(self):
        from examples.make_paper_results import main

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for seed in range(3):
                write_agent_run(root / "llm", f"seed{seed}_cost5",
                                [("baseline", "buy_and_hold", 0.5, 0.40), ("baseline", "sma_cross", 0.45, 0.41),
                                 ("llm", "sma_rsi", 0.55 + 0.01 * seed, 0.45), ("llm", "reversal", 0.52, 0.47)])
            rows, iters = [], []
            for seed in range(3):
                rows.append(_baseline_row("random_search", seed, 5, 0.43))
                rows.append(_baseline_row("buy_and_hold", seed, 5, 0.40, kind="fixed", deterministic=True))
                for slot, (v, t) in enumerate([(0.5, 0.40), (0.45, 0.41), (0.53, 0.43), (0.40, 0.50)]):
                    iters.append({"method": "random_search", "seed": seed, "period_id": "2025-01-31_t63",
                                  "test_start": "2024-11-06", "test_end": "2025-01-31", "cost_bps": 5.0, "slot": slot, "kind": "baseline" if slot < 2 else "proposal",
                                  "best_val_utility_so_far": max(0.5, v),
                                  "selected_test_utility_so_far": 0.43 if slot >= 2 else 0.40})
            write_baselines(root / "bl", rows, iters)
            out = main(["--llm-runs", str(root / "llm"), "--baselines", str(root / "bl"),
                        "--out", str(root / "out"), "--n-boot", "500"])
            for name in ("results_table.md", "results_table.tex", "results_table.csv", "results_by_period.csv",
                         "comparisons.md", "comparisons.csv", "learning_curves.pdf", "learning_curves.png",
                         "learning_curves.csv", "runs_summary.csv", "manifest.json"):
                self.assertTrue((out / name).exists(), name)
            ci = pd.read_csv(out / "comparisons.csv")
            self.assertIn("llm - random_search", set(ci["comparison"]))
            self.assertIn("llm - buy_and_hold", set(ci["comparison"]))

            write_agent_run(root / "llm_fee20", "seed0_cost20",
                            [("baseline", "buy_and_hold", 0.5, 0.40), ("llm", "a", 0.6, 0.45)])
            lonely = main(["--llm-runs", str(root / "llm_fee20"), "--baselines", str(root / "bl"),
                           "--out", str(root / "lonely"), "--n-boot", "200"])
            warnings = json.loads((lonely / "manifest.json").read_text())["warnings"]
            self.assertTrue(any("nothing compared" in w for w in warnings))

            own = main(["--llm-runs", str(root / "llm"), "--baselines", str(root / "bl"),
                        "--out", str(root / "own"), "--n-boot", "500", "--selection", "proposals"])
            runs = pd.read_csv(own / "runs_summary.csv")
            searched = runs[~runs["deterministic"].astype(bool)]
            self.assertTrue((searched["selected_kind"] == "proposal").all())


if __name__ == "__main__":
    unittest.main()


class TestCombinedBaselineOutputs(unittest.TestCase):
    """run_fee_sweep writes a combined summary.csv above its per-fee folders."""

    def test_combined_copy_is_not_double_counted(self):
        from src.paper.results_io import load_baseline_outputs

        row = {"method": "random_search", "seed": 0, "period_id": "p1", "cost_bps": 0.0, "test_utility": 0.5}
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "fee_sweep"
            leaf = root / "cost_0bps"
            leaf.mkdir(parents=True)
            for folder in (root, leaf):
                pd.DataFrame([row]).to_csv(folder / "summary.csv", index=False)
                pd.DataFrame([row]).to_csv(folder / "iterations.csv", index=False)
            loaded = load_baseline_outputs([root])
        self.assertEqual(len(loaded.summary), 1)
        self.assertEqual(loaded.sources, [str(leaf)])
        self.assertTrue(any("skipped combined" in w for w in loaded.warnings))
