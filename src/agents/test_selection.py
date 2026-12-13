"""The agent must select on validation and keep test out of its feedback loop."""

import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import numpy as np
import pandas as pd

from src.agents import catalog, horizon_agent
from src.agents.horizon_agent import _heuristic_insights, _trades_before, run_horizon_agent


def _prices(n: int = 700, k: int = 5) -> pd.DataFrame:
    rng = np.random.default_rng(7)
    idx = pd.bdate_range("2022-01-03", periods=n)
    rets = rng.normal(0.0004, 0.015, size=(n, k))
    return pd.DataFrame(100 * np.exp(np.cumsum(rets, axis=0)), index=idx,
                        columns=[f"T{i}" for i in range(k)])


class TestValidationSelection(unittest.TestCase):
    def test_trades_after_cutoff_are_dropped(self):
        trades = [{"exit_date": "2024-01-05"}, {"exit_date": "2024-03-01"}, {"exit_date": None}]
        kept = _trades_before(trades, pd.Timestamp("2024-01-31"))
        self.assertEqual(kept, [{"exit_date": "2024-01-05"}])

    def test_insights_ignore_test_metrics(self):
        perf = {"test_summary": {"utility": 0.987654, "sharpe": 9.87654}}
        text = _heuristic_insights(perf, {"utility": 0.5}, {"utility": 0.4, "sharpe": 0.1})
        self.assertNotIn("Test", text)
        self.assertNotIn("9.87", text)
        self.assertNotIn("0.988", text)

    def test_run_selects_on_validation_and_hides_test(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            with mock.patch.object(catalog, "CATALOG_DIR", tmp_path / "catalog"):
                summary = run_horizon_agent(
                    _prices(), horizon="10d", n_iterations=3,
                    train_days=400, val_days=120, test_days=60,
                    use_llm=False, output_dir=tmp_path / "run",
                )
                table = horizon_agent.catalog_summary_table("10d")

            self.assertTrue(summary.iterations)
            winner = max(summary.iterations, key=lambda a: a.val_utility)
            self.assertEqual(summary.best_val_utility, winner.val_utility)
            chosen = next(a for a in summary.iterations if a.iteration == summary.best_iteration)
            self.assertEqual(chosen.val_utility, winner.val_utility)
            # Reported test numbers belong to the validation winner.
            self.assertEqual(summary.best_test_utility, chosen.utility)

            vals = [r["val_utility"] for r in summary.leaderboard]
            self.assertEqual(vals, sorted(vals, reverse=True))

            self.assertNotIn("test", table.lower())
            for obs_file in (tmp_path / "run").glob("iter_*/observation.json"):
                obs = json.loads(obs_file.read_text())
                self.assertNotIn("test_metrics", obs)
                self.assertTrue(all("utility" not in p for p in obs["prior_hypotheses"]))
            for ins in (tmp_path / "run").glob("iter_*/insights.txt"):
                self.assertNotIn("Test", ins.read_text())


if __name__ == "__main__":
    unittest.main()
