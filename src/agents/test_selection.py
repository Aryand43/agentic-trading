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
                    use_llm=False, output_dir=tmp_path / "run", include_industry=False,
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


_VALID = '{"template": "reversal", "params": {"lookback": %d, "z_window": 40}}'


class TestPaperRuns(unittest.TestCase):
    """Runs must be independent, self-describing, and honest about LLM share."""

    def _run(self, tmp: Path, name: str, **kwargs):
        return run_horizon_agent(
            _prices(), horizon="10d", train_days=400, val_days=120, test_days=60,
            output_dir=tmp / name, catalog_dir=tmp / name / "catalog",
            include_industry=False, **kwargs,
        )

    def test_metadata_saved_and_catalog_is_per_run(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            shared = tmp_path / "shared"
            with mock.patch.object(catalog, "CATALOG_DIR", shared):
                a = self._run(tmp_path, "a", n_iterations=2, seed=3, cost_bps=10.0, use_llm=False)
                b = self._run(tmp_path, "b", n_iterations=2, seed=3, cost_bps=10.0, use_llm=False)
            self.assertFalse(shared.exists(), "per-run catalog must not touch the shared one")

            payload = json.loads((tmp_path / "a" / "summary.json").read_text())
            self.assertEqual(payload["seed"], 3)
            self.assertEqual(payload["cost_bps"], 10.0)
            self.assertEqual(payload["n_iterations"], 2)
            self.assertEqual(payload["catalog_scope"], "run")

            # Same seed, clean catalog each time: the second run repeats the first
            # instead of being pushed off its proposals by the first run's entries.
            self.assertEqual([x.code_hash for x in a.iterations], [x.code_hash for x in b.iterations])
            self.assertNotIn("dedup", {x.hypothesis.source for x in b.iterations})

    def test_unusable_llm_reply_is_not_counted_as_llm(self):
        with tempfile.TemporaryDirectory() as tmp:
            with mock.patch.object(horizon_agent, "llm_chat", return_value="try momentum maybe"):
                summary = self._run(Path(tmp), "r", n_iterations=2, use_llm=True)
            sources = {a.hypothesis.source for a in summary.iterations}
            self.assertNotIn("llm", sources)
            self.assertIn("llm_fallback", sources)

    def test_llm_is_asked_on_every_slot_even_on_plateau(self):
        calls = {"n": 0}

        def fake(system, user, **kwargs):
            if "Reply with JSON only" not in system:
                return "note"
            calls["n"] += 1
            return _VALID % (10 + calls["n"])

        with tempfile.TemporaryDirectory() as tmp:
            with mock.patch.object(horizon_agent, "llm_chat", side_effect=fake), \
                 mock.patch.dict(horizon_agent.RESEARCH, {"stagnation_iters": 1}):
                summary = self._run(Path(tmp), "r", n_iterations=6, use_llm=True)
            proposals = [a for a in summary.iterations if a.hypothesis.source != "baseline"]
            self.assertEqual(calls["n"], 6)
            self.assertTrue(proposals)
            self.assertEqual({a.hypothesis.source for a in proposals}, {"llm"})

    def test_repeated_llm_proposal_is_sent_back_to_the_llm(self):
        asks: list[str] = []

        def fake(system, user, **kwargs):
            if "Reply with JSON only" not in system:
                return "note"
            asks.append(user)
            # Repeats the first strategy until told it was rejected as a duplicate.
            lookback = 20 if "Rejected just now" not in user else 20 + len(asks)
            return _VALID % lookback

        with tempfile.TemporaryDirectory() as tmp:
            with mock.patch.object(horizon_agent, "llm_chat", side_effect=fake):
                summary = self._run(Path(tmp), "r", n_iterations=3, use_llm=True)
                payload = json.loads((Path(tmp) / "r" / "summary.json").read_text())
            proposals = [a for a in summary.iterations if a.hypothesis.source != "baseline"]
            self.assertEqual(len(proposals), 3)
            self.assertEqual({a.hypothesis.source for a in proposals}, {"llm"})
            self.assertEqual(len({a.code_hash for a in proposals}), 3)
            self.assertEqual(payload["llm_duplicate_reasks"], 2)
            self.assertIn("Already tested in this run", asks[-1])

    def test_random_replacement_only_after_all_asks_repeat(self):
        def fake(system, user, **kwargs):
            return (_VALID % 20) if "Reply with JSON only" in system else "note"

        with tempfile.TemporaryDirectory() as tmp:
            with mock.patch.object(horizon_agent, "llm_chat", side_effect=fake):
                summary = self._run(Path(tmp), "r", n_iterations=2, use_llm=True)
            sources = [a.hypothesis.source for a in summary.iterations if a.hypothesis.source != "baseline"]
            self.assertEqual(sources, ["llm", "dedup"])
