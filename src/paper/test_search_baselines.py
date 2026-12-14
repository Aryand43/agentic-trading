"""Search baselines: parity with the agent's scoring, determinism, no test leakage."""

from __future__ import annotations

import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from src.agents.horizon_agent import MUTATABLE, TEMPLATES, Hypothesis, materialize_signal, run_horizon_agent
from src.paper.search_baselines import (
    EvalPeriod,
    Evaluator,
    build_splits,
    buy_and_hold_rows,
    fixed_baseline_slots,
    iteration_rows,
    passive_buy_and_hold,
    run_search,
    sample_random_candidate,
    summary_row,
)

PERIOD = EvalPeriod(as_of=None, train_days=250, val_days=60, test_days=30)


def _panel(n=360, tickers=("AAA", "BBB", "CCC"), seed=3) -> pd.DataFrame:
    rng = np.random.default_rng(seed)
    dates = pd.bdate_range("2021-01-04", periods=n)
    return pd.DataFrame(
        {t: 100 * np.cumprod(1 + rng.normal(0.0004, 0.015, n)) for t in tickers},
        index=dates,
    )


class TestSampler(unittest.TestCase):
    def test_random_candidates_in_bounds_and_buildable(self):
        rng = np.random.default_rng(0)
        seen = set()
        for _ in range(200):
            template, params = sample_random_candidate(rng)
            seen.add(template)
            self.assertIn(template, MUTATABLE)
            for name, (lo, hi) in TEMPLATES[template]["bounds"].items():
                self.assertGreaterEqual(params[name], lo)
                self.assertLessEqual(params[name], hi)
            if "fast" in params:
                self.assertLess(params["fast"], params["slow"])
            materialize_signal(Hypothesis(0, "", template, params))
        self.assertEqual(seen, set(MUTATABLE))

    def test_slot_plan_matches_agent(self):
        self.assertEqual(fixed_baseline_slots(2), ["buy_and_hold", "sma_cross"])
        self.assertEqual(len(fixed_baseline_slots(3)), 4)
        self.assertEqual(fixed_baseline_slots(5, seed_baselines=False), [])


class TestAgentParity(unittest.TestCase):
    """The evaluator must reproduce the agent's own val / test utility per slot."""

    def test_scores_match_run_horizon_agent(self):
        prices = _panel()
        with tempfile.TemporaryDirectory() as tmp, patch(
            "src.agents.catalog.CATALOG_DIR", Path(tmp) / "catalog"
        ), patch(
            # Windows cp1252 cannot write the report markdown; scores are unaffected.
            "src.agents.horizon_agent.write_performance_report",
            lambda perf, d, stem="performance": Path(d) / f"{stem}.json",
        ), patch(
            # Segment report does a network sector lookup; scores are unaffected.
            "src.backtest.performance_report.build_report",
            lambda *a, **k: {},
        ):
            summary = run_horizon_agent(
                prices,
                horizon="10d",
                n_iterations=2,
                train_days=PERIOD.train_days,
                val_days=PERIOD.val_days,
                test_days=PERIOD.test_days,
                use_llm=False,
                output_dir=Path(tmp) / "run",
            )
        ev = Evaluator(build_splits(prices, PERIOD), cost_bps=5.0)
        self.assertEqual(len(summary.iterations), 4)  # 2 baselines + 2 proposals
        for art in summary.iterations:
            res = ev(art.hypothesis.template, art.hypothesis.params)
            self.assertAlmostEqual(res["val"]["utility"], art.val_utility, places=10)
            self.assertAlmostEqual(res["test"]["utility"], art.utility, places=10)
            self.assertAlmostEqual(res["test"]["sharpe"] or 0.0, art.test_metrics.get("sharpe") or 0.0, places=10)


class TestSearch(unittest.TestCase):
    def setUp(self):
        self.prices = _panel()
        self.splits = build_splits(self.prices, PERIOD)
        self.ev = Evaluator(self.splits, cost_bps=5.0)

    def test_deterministic_per_seed(self):
        a = run_search("random_search", self.ev, seed=7, period=PERIOD, n_iterations=3)
        b = run_search("random_search", Evaluator(self.splits, cost_bps=5.0), seed=7, period=PERIOD, n_iterations=3)
        self.assertEqual([s.code_hash for s in a.slots], [s.code_hash for s in b.slots])
        c = run_search("random_search", self.ev, seed=8, period=PERIOD, n_iterations=3)
        self.assertNotEqual([s.code_hash for s in a.slots][-3:], [s.code_hash for s in c.slots][-3:])

    def test_budget_and_selection(self):
        run = run_search("random_search", self.ev, seed=1, period=PERIOD, n_iterations=2)
        self.assertEqual([s.kind for s in run.slots], ["baseline", "baseline", "proposal", "proposal"])
        sel = run.selected()
        self.assertEqual(sel.val["utility"], max(s.val["utility"] for s in run.slots))
        row = summary_row(run)
        self.assertEqual(row["test_utility"], sel.test["utility"])
        curve = iteration_rows(run)
        self.assertEqual(curve[-1]["selected_test_utility_so_far"], sel.test["utility"])

    def test_rule_tweak_is_greedy_on_one_template(self):
        run = run_search("rule_tweak", self.ev, seed=2, period=PERIOD, n_iterations=6)
        props = [s for s in run.slots if s.kind == "proposal"]
        self.assertEqual({s.template for s in props}, {"sma_rsi"})
        self.assertEqual(props[0].params, TEMPLATES["sma_rsi"]["params"])
        self.assertTrue(props[0].accepted)
        best = props[0].val["utility"]
        for s in props[1:]:
            self.assertEqual(s.accepted, s.val["utility"] > best)
            best = max(best, s.val["utility"])

    def test_test_window_never_steers_proposals(self):
        """Scrambling the test window changes test scores but not one proposal."""
        scrambled = self.prices.copy()
        n = PERIOD.test_days
        rng = np.random.default_rng(99)
        scrambled.iloc[-n:] = scrambled.iloc[-n:].values * rng.uniform(0.7, 1.3, size=(n, scrambled.shape[1]))
        ev2 = Evaluator(build_splits(scrambled, PERIOD), cost_bps=5.0)
        for method in ("random_search", "rule_tweak"):
            a = run_search(method, self.ev, seed=4, period=PERIOD, n_iterations=4)
            b = run_search(method, ev2, seed=4, period=PERIOD, n_iterations=4)
            self.assertEqual([s.code_hash for s in a.slots], [s.code_hash for s in b.slots], method)
            self.assertEqual(a.selected().slot, b.selected().slot, method)


class TestBuyAndHold(unittest.TestCase):
    def test_passive_return_matches_hand_calc(self):
        prices = _panel()
        splits = build_splits(prices, PERIOD)
        m = passive_buy_and_hold(splits, cost_bps=10.0)
        start = splits.val.iloc[-1]
        end = splits.test.iloc[-1]
        expected = (end / start).mean() * (1 - 0.001) ** 2 - 1
        self.assertAlmostEqual(m["total_return"], expected, places=12)

    def test_rows_repeat_per_seed(self):
        prices = _panel()
        splits = build_splits(prices, PERIOD)
        rows = buy_and_hold_rows(PERIOD, splits, Evaluator(splits, cost_bps=5.0), [0, 1, 2])
        self.assertEqual(len(rows), 6)
        self.assertEqual(len({r["test_utility"] for r in rows if r["method"] == "buy_and_hold"}), 1)


if __name__ == "__main__":
    unittest.main()
