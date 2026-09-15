"""Built-in registered strategies.

- ``catalog_<horizon>``: the original per-horizon rules in
  ``src/signals/strategies.py``, wrapped without changing their maths. The
  wrapper makes their hidden history thresholds explicit, so "not enough
  history" is reported as such instead of as a neutral 0.0.
- ``ts_momentum_vol``: time-series momentum scaled by realised volatility.
- ``zscore_mean_reversion``: Bollinger-style reversion on a rolling z-score.

No performance claims are attached to any of these. Compare them only on
out-of-sample windows (the agent's validation / test splits).
"""

from __future__ import annotations

import math

import numpy as np
import pandas as pd

from src.signals import strategies as legacy
from src.signals.base import ParamSpec, Strategy, StrategyInfo, register_strategy

# Bars each legacy horizon function needs before it returns a real score.
# Below these it silently returns 0.0; the wrapper reports insufficient_history.
CATALOG_MIN_HISTORY: dict[str, int] = {
    "1d": 20,
    "3d": 102,
    # 126-bar rolling minimum of a 20-bar band width: 20 + 126 − 1. The legacy
    # function's own guard (130) is too low and yields NaN for 130–144 bars.
    "5d": 145,
    "10d": 50,
    "15d": 252,
    "1m": 252,
    "3m": 85,
}


def catalog_strategy_id(horizon: str) -> str:
    return f"catalog_{horizon}"


class CatalogHorizonStrategy(Strategy):
    """Legacy horizon rule behind the common interface (no parameters)."""

    horizon: str = ""

    @property
    def min_history(self) -> int:
        return CATALOG_MIN_HISTORY[self.horizon]

    def _score(self, close: pd.Series) -> float:
        return float(legacy.STRATEGIES[self.horizon](close))


def _catalog_class(horizon: str) -> type[CatalogHorizonStrategy]:
    meta = legacy.HORIZON_CATALOG[horizon]
    info = StrategyInfo(
        strategy_id=catalog_strategy_id(horizon),
        name=meta["name"],
        family="horizon_catalog",
        base_version="1.0.0",
        description=meta["description"],
        rule=meta["rule"],
        recommended_horizons=(horizon,),
    )
    name = f"Catalog{horizon.upper()}Strategy"
    return type(name, (CatalogHorizonStrategy,), {"info": info, "horizon": horizon})


for _horizon in legacy.STRATEGIES:
    register_strategy(_catalog_class(_horizon))


@register_strategy
class TimeSeriesMomentumVolScaled(Strategy):
    """Risk-adjusted trend strength on the ticker's own history."""

    info = StrategyInfo(
        strategy_id="ts_momentum_vol",
        name="Time-series momentum (vol-scaled)",
        family="momentum",
        base_version="1.0.0",
        description=(
            "Trend following on the ticker's own history. The formation-period log "
            "return, skipping the most recent days, is divided by its expected "
            "standard deviation, so the score measures risk-adjusted trend strength "
            "rather than raw return and is comparable across calm and volatile names."
        ),
        rule=(
            "t = [ln P(T-skip) − ln P(T-skip-lookback)] / (σ_daily · √lookback); "
            "score = tanh(t / score_scale). σ_daily is the sample std of the last "
            "vol_window daily log returns."
        ),
        recommended_horizons=("10d", "15d", "1m", "3m"),
        params={
            "lookback": ParamSpec(126, 21, 252, True, "Formation window in trading days."),
            "skip": ParamSpec(21, 0, 63, True, "Most recent days excluded (short-term reversal)."),
            "vol_window": ParamSpec(63, 20, 252, True, "Daily returns used to estimate volatility."),
            "score_scale": ParamSpec(
                2.0, 0.5, 5.0, False, "t-statistic that maps to a score of tanh(1) ≈ 0.76."
            ),
        },
    )

    @property
    def min_history(self) -> int:
        lookback = int(self.params["lookback"])
        skip = int(self.params["skip"])
        vol_window = int(self.params["vol_window"])
        return max(lookback + skip, vol_window) + 1

    def _score(self, close: pd.Series) -> tuple[float, dict[str, float]]:
        lookback = int(self.params["lookback"])
        skip = int(self.params["skip"])
        vol_window = int(self.params["vol_window"])
        scale = float(self.params["score_scale"])

        log_price = np.log(close.to_numpy(dtype=float))
        end = len(log_price) - 1 - skip
        start = end - lookback
        formation = float(log_price[end] - log_price[start])
        daily = np.diff(log_price)[-vol_window:]
        sigma = float(np.std(daily, ddof=1))
        if not math.isfinite(sigma) or sigma <= 0:
            raise ValueError("zero or undefined volatility over vol_window")
        t_stat = formation / (sigma * math.sqrt(lookback))
        return float(np.tanh(t_stat / scale)), {
            "formation_log_return": formation,
            "daily_vol": sigma,
            "t_stat": t_stat,
        }


@register_strategy
class ZScoreMeanReversion(Strategy):
    """Fade stretched moves measured in rolling standard deviations."""

    info = StrategyInfo(
        strategy_id="zscore_mean_reversion",
        name="Z-score mean reversion (Bollinger)",
        family="mean_reversion",
        base_version="1.0.0",
        description=(
            "Fades stretched moves. The latest log price is standardised against its "
            "rolling mean and standard deviation (a Bollinger band measured in z "
            "units). Inside the neutral band the score is exactly zero."
        ),
        rule=(
            "z = (ln P_T − mean(ln P, window)) / std(ln P, window); if |z| ≤ neutral_z "
            "then score = 0, else score = −sign(z) · tanh((|z| − neutral_z) / band_z)."
        ),
        recommended_horizons=("1d", "3d", "5d"),
        params={
            "window": ParamSpec(20, 5, 120, True, "Rolling window for mean and std (includes T)."),
            "band_z": ParamSpec(1.5, 0.25, 4.0, False, "Scale of z beyond the neutral band."),
            "neutral_z": ParamSpec(0.5, 0.0, 2.0, False, "No view while |z| is inside this band."),
        },
    )

    @property
    def min_history(self) -> int:
        return int(self.params["window"])

    def _score(self, close: pd.Series) -> tuple[float, dict[str, float]]:
        window = int(self.params["window"])
        band = float(self.params["band_z"])
        neutral = float(self.params["neutral_z"])

        recent = np.log(close.to_numpy(dtype=float)[-window:])
        mean = float(recent.mean())
        std = float(recent.std(ddof=1))
        if not math.isfinite(std) or std <= 0:
            raise ValueError("zero or undefined dispersion over window")
        z = (float(recent[-1]) - mean) / std
        excess = abs(z) - neutral
        score = 0.0 if excess <= 0 else -math.copysign(math.tanh(excess / band), z)
        return score, {"z": z, "rolling_std": std}
