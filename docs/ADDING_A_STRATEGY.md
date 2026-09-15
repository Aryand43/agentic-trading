# Adding a strategy

Every signal the engine trades goes through `src/signals/base.Strategy`. Build a
strategy once and it can be:
- assigned to any horizon through the API and the desk,
- blended into ensembles,
- proposed and mutated by the discovery agent,
- traced in every trade it produces.

## The contract

- **Input:** one ticker's Close series, ascending, ending at the decision bar.
  The engine never passes bars after it, so do not try to look for them.
- **Output:** a score in [-1, 1]. Return a float, or `(score, diagnostics)`
  where diagnostics is a dict of numbers that ends up in the audit trail.
  `evaluate()` wraps `_score()` and handles the rest:
  - returns `insufficient_history` when `len(series) < min_history`;
  - returns `invalid_input` on non-positive prices;
  - returns `error` when `_score` raises `ValueError`, `ZeroDivisionError`,
    `IndexError` or `KeyError`, or returns a non-finite number;
  - clips the score to [-1, 1].
- **`min_history`:** the real number of bars your maths needs. Do not return
  0.0 to mean "not enough data"; declare it instead. The engine records it as
  `suppressed_insufficient_history` and keeps it out of the blend.
- **Parameters:** declare every tunable in `info.params` as a `ParamSpec`
  (default, min, max, integer?).
  - Unknown or out-of-range values raise.
  - The version string is `<base_version>+<hash of params>`, so each parameter
    set is distinguishable in audits.
  - Bump `base_version` when you change the formula.
- **Determinism:** no randomness, no global state, no I/O, no wall clock.
- **Horizons:** strategies are horizon-agnostic. The engine applies the horizon's
  holding period and exits. `recommended_horizons` is only a hint shown in the UI.

## Example

```python
# src/signals/library.py (or any module imported by it)
import numpy as np
import pandas as pd

from src.signals.base import ParamSpec, Strategy, StrategyInfo, register_strategy


@register_strategy
class DonchianBreakout(Strategy):
    info = StrategyInfo(
        strategy_id="donchian_breakout",
        name="Donchian channel breakout",
        family="momentum",
        base_version="1.0.0",
        description="Position of the close inside its N-day high/low channel.",
        rule="score = 2·(P_T − low_N) / (high_N − low_N) − 1",
        recommended_horizons=("10d", "1m"),
        params={"window": ParamSpec(55, 10, 252, True, "Channel length in bars.")},
    )

    @property
    def min_history(self) -> int:
        return int(self.params["window"])

    def _score(self, close: pd.Series):
        recent = close.to_numpy(dtype=float)[-int(self.params["window"]):]
        lo, hi = recent.min(), recent.max()
        if hi <= lo:
            raise ValueError("flat channel")
        position = (recent[-1] - lo) / (hi - lo)
        return 2.0 * position - 1.0, {"channel_position": position}
```

Registration happens at import. `src/signals/base._ensure_library()` imports
`src/signals/library.py`, so either define the class there or import your
module from it.

## Using it

- **API:** `"strategies": {"1m": [{"strategy_id": "donchian_breakout", "params": {"window": 100}}]}`.
  Add a second entry to blend it (weighted mean; the ensemble is ready only when
  every constituent is).
- **Desk:** it appears in the strategy and blend selectors under
  *Horizons, exits & strategies* (the list comes from `/api/meta`).
- **Engine:** `run_portfolio_backtest(..., strategy_assignments={...})`, or
  `run_signal_backtest(prices, strategy=get_strategy("donchian_breakout"))`.
- **Agent:** add the id to `REGISTRY_TEMPLATES` in
  `src/agents/horizon_agent.py`, to `ALLOWED_TEMPLATES` in
  `src/agents/proposal.py`, and (optionally) to `TEMPLATE_META` in
  `src/backtest/performance_report.py`. Its `ParamSpec` bounds become the
  mutation bounds.

## Testing

`src/signals/test_strategies.py::test_every_strategy_honours_the_output_contract`
automatically runs every registered strategy through the contract: insufficient
history, range, determinism, stable version. Add behavioural tests for what the
strategy is supposed to detect (see the momentum and z-score tests).

## Evaluating it

Do not judge a strategy on the full-sample equity curve you tuned it on.
- Compare it on the agent's validation and test splits, or on a window you did
  not look at while designing it.
- Keep costs on.
- Check the trade audit for how it exits (a strategy that only wins on
  end-of-backtest liquidation has not shown anything).

No strategy in this repository comes with a performance claim.
