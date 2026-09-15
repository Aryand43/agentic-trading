"""Strategy interface contract, determinism, versioning and new baselines."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from src.config import HORIZONS  # noqa: E402
from src.signals import strategies as legacy  # noqa: E402
from src.signals.base import (  # noqa: E402
    STATUS_INSUFFICIENT_HISTORY,
    STATUS_OK,
    EnsembleStrategy,
    FunctionStrategy,
    build_strategy,
    get_strategy,
    list_strategies,
    strategy_ids,
)
from src.signals.library import CATALOG_MIN_HISTORY  # noqa: E402


def _walk(n: int = 400, seed: int = 0, drift: float = 0.0, vol: float = 0.015) -> pd.Series:
    rng = np.random.default_rng(seed)
    idx = pd.bdate_range("2020-01-02", periods=n)
    return pd.Series(100 * np.exp(np.cumsum(rng.normal(drift, vol, n))), index=idx)


class TestRegistryContract(unittest.TestCase):
    def test_registry_lists_catalog_and_new_strategies(self):
        ids = set(strategy_ids())
        for h in HORIZONS:
            self.assertIn(f"catalog_{h}", ids)
        self.assertIn("ts_momentum_vol", ids)
        self.assertIn("zscore_mean_reversion", ids)
        described = {d["strategy_id"]: d for d in list_strategies()}
        self.assertIn("param_specs", described["ts_momentum_vol"])
        self.assertGreater(described["ts_momentum_vol"]["min_history"], 0)

    def test_every_strategy_honours_the_output_contract(self):
        long_series = _walk(n=400, seed=1)
        for sid in strategy_ids():
            if sid.startswith("test_"):
                continue
            with self.subTest(strategy=sid):
                strategy = get_strategy(sid)
                short = long_series.iloc[: max(1, strategy.min_history - 1)]
                out = strategy.evaluate(short)
                self.assertEqual(out.status, STATUS_INSUFFICIENT_HISTORY)
                self.assertEqual(out.score, 0.0)

                # Ready at exactly the declared history — no NaN gap above min_history.
                for n in range(strategy.min_history, strategy.min_history + 40):
                    out = strategy.evaluate(long_series.iloc[:n])
                    self.assertEqual(out.status, STATUS_OK, f"n={n}: {out.detail}")

                out = strategy.evaluate(long_series)
                self.assertEqual(out.status, STATUS_OK, out.detail)
                self.assertGreaterEqual(out.score, -1.0)
                self.assertLessEqual(out.score, 1.0)
                self.assertEqual(out.strategy_id, sid)

                again = get_strategy(sid).evaluate(long_series.copy())
                self.assertEqual(out.score, again.score)
                self.assertEqual(out.strategy_version, again.strategy_version)

    def test_prefix_evaluation_ignores_later_bars(self):
        series = _walk(n=400, seed=2)
        strategy = get_strategy("ts_momentum_vol")
        cut = 300
        before = strategy.evaluate(series.iloc[: cut + 1]).score
        mutated = series.copy()
        mutated.iloc[cut + 1 :] *= 3.0
        self.assertEqual(before, strategy.evaluate(mutated.iloc[: cut + 1]).score)

    def test_catalog_wrappers_match_legacy_functions(self):
        series = _walk(n=400, seed=3)
        for h in HORIZONS:
            with self.subTest(horizon=h):
                self.assertEqual(
                    get_strategy(f"catalog_{h}").evaluate(series).score,
                    float(np.clip(legacy.get_signal("", h, series), -1, 1)),
                )
                below = series.iloc[: CATALOG_MIN_HISTORY[h] - 1]
                self.assertEqual(get_strategy(f"catalog_{h}").evaluate(below).status, STATUS_INSUFFICIENT_HISTORY)


class TestParametersAndVersions(unittest.TestCase):
    def test_version_tracks_parameters(self):
        a = get_strategy("ts_momentum_vol")
        b = get_strategy("ts_momentum_vol", {"lookback": 63})
        c = get_strategy("ts_momentum_vol", {"lookback": 63.0})
        self.assertNotEqual(a.version, b.version)
        self.assertEqual(b.version, c.version)
        self.assertTrue(a.version.startswith("1.0.0+"))
        self.assertEqual(b.params["lookback"], 63)

    def test_invalid_parameters_raise(self):
        with self.assertRaises(ValueError):
            get_strategy("ts_momentum_vol", {"lookback": 5})
        with self.assertRaises(ValueError):
            get_strategy("zscore_mean_reversion", {"nope": 1})
        with self.assertRaises(ValueError):
            get_strategy("does_not_exist")


class TestTimeSeriesMomentum(unittest.TestCase):
    def test_sign_follows_risk_adjusted_trend(self):
        up = _walk(n=300, seed=4, drift=0.004, vol=0.01)
        down = _walk(n=300, seed=4, drift=-0.004, vol=0.01)
        strategy = get_strategy("ts_momentum_vol")
        self.assertGreater(strategy.evaluate(up).score, 0.3)
        self.assertLess(strategy.evaluate(down).score, -0.3)

    def test_skip_window_is_excluded(self):
        up = _walk(n=300, seed=5, drift=0.002)
        crashed = up.copy()
        crashed.iloc[-10:] = crashed.iloc[-10:] * 0.6
        strategy = get_strategy("ts_momentum_vol", {"skip": 21})
        self.assertAlmostEqual(
            strategy.evaluate(up).diagnostics["formation_log_return"],
            strategy.evaluate(crashed).diagnostics["formation_log_return"],
        )

    def test_scale_invariant_to_price_level(self):
        series = _walk(n=300, seed=6, drift=0.001)
        strategy = get_strategy("ts_momentum_vol")
        self.assertAlmostEqual(strategy.evaluate(series).score, strategy.evaluate(series * 37).score)


class TestZScoreMeanReversion(unittest.TestCase):
    def test_fades_a_stretched_rally_and_buys_a_selloff(self):
        base = _walk(n=60, seed=7, vol=0.005)
        rally = base.copy()
        rally.iloc[-1] = rally.iloc[-2] * 1.10
        selloff = base.copy()
        selloff.iloc[-1] = selloff.iloc[-2] * 0.90
        strategy = get_strategy("zscore_mean_reversion")
        self.assertLess(strategy.evaluate(rally).score, -0.5)
        self.assertGreater(strategy.evaluate(selloff).score, 0.5)

    def test_neutral_band_is_exactly_zero(self):
        idx = pd.bdate_range("2020-01-02", periods=30)
        values = np.tile([100.0, 101.0], 15)
        values[-1] = 100.5
        strategy = get_strategy("zscore_mean_reversion", {"neutral_z": 0.5})
        out = strategy.evaluate(pd.Series(values, index=idx))
        self.assertEqual(out.status, STATUS_OK)
        self.assertLess(abs(out.diagnostics["z"]), 0.5)
        self.assertEqual(out.score, 0.0)


class TestEnsemble(unittest.TestCase):
    def test_weighted_mean_and_components(self):
        series = _walk(n=300, seed=8)
        ensemble = build_strategy(
            [
                {"strategy_id": "ts_momentum_vol", "weight": 3.0},
                {"strategy_id": "zscore_mean_reversion", "weight": 1.0},
            ]
        )
        self.assertIsInstance(ensemble, EnsembleStrategy)
        out = ensemble.evaluate(series)
        mom = get_strategy("ts_momentum_vol").evaluate(series).score
        rev = get_strategy("zscore_mean_reversion").evaluate(series).score
        self.assertAlmostEqual(out.score, 0.75 * mom + 0.25 * rev)
        self.assertEqual(out.aggregation_rule, "weighted_mean")
        self.assertEqual([c["weight"] for c in out.components], [0.75, 0.25])
        self.assertEqual(ensemble.min_history, get_strategy("ts_momentum_vol").min_history)

    def test_not_ready_until_every_constituent_is_ready(self):
        ensemble = build_strategy(["ts_momentum_vol", "zscore_mean_reversion"])
        out = ensemble.evaluate(_walk(n=60, seed=9))
        self.assertEqual(out.status, STATUS_INSUFFICIENT_HISTORY)
        self.assertEqual(out.score, 0.0)
        self.assertEqual({c["status"] for c in out.components}, {"ok", "insufficient_history"})

    def test_single_selection_is_not_wrapped_and_duplicates_rejected(self):
        self.assertEqual(build_strategy(["catalog_10d"]).strategy_id, "catalog_10d")
        with self.assertRaises(ValueError):
            build_strategy(["catalog_10d", "catalog_10d"])
        with self.assertRaises(ValueError):
            build_strategy([])

    def test_version_depends_on_members_and_weights(self):
        a = build_strategy([{"strategy_id": "catalog_1d", "weight": 1}, {"strategy_id": "catalog_3d", "weight": 1}])
        b = build_strategy([{"strategy_id": "catalog_1d", "weight": 2}, {"strategy_id": "catalog_3d", "weight": 1}])
        self.assertNotEqual(a.version, b.version)


class TestFunctionStrategy(unittest.TestCase):
    def test_wraps_callable_with_stable_custom_version(self):
        def my_signal(prices: pd.Series) -> float:
            return 0.25

        wrapped = FunctionStrategy(my_signal, strategy_id="baseline_custom")
        out = wrapped.evaluate(_walk(n=10))
        self.assertEqual(out.score, 0.25)
        self.assertTrue(wrapped.version.startswith("custom+"))
        self.assertEqual(wrapped.version, FunctionStrategy(my_signal, strategy_id="x").version)


if __name__ == "__main__":
    unittest.main()
