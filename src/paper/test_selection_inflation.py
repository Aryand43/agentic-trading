"""Offline tests for the test-set selection analysis."""

from __future__ import annotations

import math
import unittest

import pandas as pd
from scipy import stats

from src.paper.selection_inflation import gap_table, inflation_latex, inflation_markdown, inflation_runs, inflation_table


def _run(method: str, period: str, seed: int, slots: list[tuple[float, float, float]]) -> list[dict]:
    """slots: (val_utility, test_utility, test_sharpe)."""
    return [
        {"method": method, "cost_bps": 5.0, "period_id": period, "seed": seed, "slot": i,
         "val_utility": v, "test_utility": t, "test_sharpe": s, "test_arr": 0.1 * t}
        for i, (v, t, s) in enumerate(slots)
    ]


class TestInflation(unittest.TestCase):
    def test_each_rule_picks_its_own_winner(self):
        row = inflation_runs(pd.DataFrame(_run("llm", "p1", 0, [(0.6, 0.4, 1.0), (0.5, 0.7, 0.2)]))).iloc[0]
        self.assertEqual((row["val_pick_slot"], row["test_pick_slot"]), (0, 1))
        self.assertAlmostEqual(row["utility_inflation"], 0.3)
        # Picking on test utility can lower Sharpe.
        self.assertAlmostEqual(row["sharpe_inflation"], -0.8)

    def test_ties_and_missing_scores(self):
        nan = float("nan")
        frame = pd.DataFrame(
            _run("llm", "p1", 0, [(0.6, 0.5, 1.0), (0.6, 0.5, 2.0), (nan, nan, nan)])
            + _run("llm", "p2", 0, [(nan, nan, nan)])
        )
        runs = inflation_runs(frame.sample(frac=1, random_state=0))
        self.assertEqual(len(runs), 1)
        self.assertTrue(runs.iloc[0]["same_pick"])
        self.assertEqual(runs.iloc[0]["val_pick_slot"], 0)

    def test_interval_uses_period_means(self):
        rows = []
        for period, gains in (("p1", (0.1, 0.3)), ("p2", (0.4, 0.4)), ("p3", (0.0, 0.2))):
            for seed, g in enumerate(gains):
                rows += _run("llm", period, seed, [(0.6, 0.4, 0.0), (0.5, 0.4 + g, 0.0)])
        table = inflation_table(inflation_runs(pd.DataFrame(rows)))
        r = table[table["metric"] == "utility"].iloc[0]
        means = pd.Series([0.2, 0.4, 0.1])
        half = stats.t.ppf(0.975, 2) * means.std(ddof=1) / math.sqrt(3)
        self.assertAlmostEqual(r["inflation"], means.mean())
        self.assertAlmostEqual(r["ci_low"], means.mean() - half)
        self.assertAlmostEqual(r["ci_high"], means.mean() + half)
        self.assertAlmostEqual(r["changed_pick_share"], 5 / 6)

    def test_gap_can_flip_and_outputs_render(self):
        rows = _run("llm", "p1", 0, [(0.6, 0.5, 0.0), (0.5, 0.6, 0.0)])
        rows += _run("random_search", "p1", 0, [(0.6, 0.4, 0.0), (0.5, 0.9, 0.0)])
        rows += _run("random_search", "p9", 0, [(0.6, 0.0, 0.0)])  # no LLM partner
        runs = inflation_runs(pd.DataFrame(rows))
        gaps = gap_table(runs)
        g = gaps[gaps["metric"] == "utility"].set_index("picked_on")
        self.assertAlmostEqual(g.loc["validation", "gap"], 0.1)
        self.assertAlmostEqual(g.loc["test", "gap"], -0.3)
        self.assertEqual(g.loc["test", "n_pairs"], 1)
        table = inflation_table(runs)
        self.assertIn("Does the comparison change?", inflation_markdown(table, gaps))
        self.assertIn(r"\label{tab:inflation}", inflation_latex(table))

    def test_duplicate_runs_are_refused(self):
        run = _run("llm", "p1", 0, [(0.6, 0.4, 1.0)])
        with self.assertRaises(ValueError):
            inflation_runs(pd.DataFrame(run + run))


if __name__ == "__main__":
    unittest.main()
