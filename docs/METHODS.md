# Research desk methods

This document states the assumptions used by the agentic-trading research desk.
Results are **historical backtests**, not live or real-time trading.

## Data

- **Source:** Yahoo Finance via `yfinance` (`src/risk/engine/data_loader.py`).
- **Frequency:** daily OHLCV for research/backtest (`interval=1d`). Live snapshot also uses daily bars by default.
- **Universe:** configurable; research default is a liquid NASDAQ-heavy list in `src/config.py`.
- **Cache:** Close panels and OHLC panels are stored separately under `data/cache/`. Missing Open/High/Low are **not invented**.

## Signal timing (no look-ahead)

- A signal at session **T** may use OHLCV **through T’s close only**.
- Signals never see T+1 open, high, low, or close.
- Classification: score ≥ `long_threshold` → buy; score ≤ −`short_threshold` → sell (disabled in `long_only`); otherwise neutral.

Horizons: `1d, 3d, 5d, 10d, 15d, 1m, 3m` with trading-day lengths 1, 3, 5, 10, 15, 21, 63.

## Execution

Full contract, config schema and audit fields: [`BACKTEST_SPEC.md`](BACKTEST_SPEC.md).

- **Decision:** after T's close, using Close through T. Size = target weight × equity at T's close.
- **Entry:** T+1 **open** when Open exists; otherwise T+1 **close** (`entry_price_source` records which).
- **Take-profit / stop-loss:** per horizon (`horizon_params`) or global. Checked on bars after the fill using high/low; an open fill can trigger on its own bar, a close fill from the next bar. If the open gaps through the level the fill is the **open**; otherwise the **threshold**. If both trade on one bar, **stop-loss is assumed** (conservative).
- **Horizon exit:** close of entry bar + h − 1, where h is the horizon's holding bars.
- **Rebalance:** new entries only on schedule (`rebalance_every`, default 5). A dropped sleeve exits at the **next open** (`exit_reason=rebalance`, `exit_decision_date` = the rebalance bar). It no longer fills at the deciding close.
- **Warm-up:** `warmup_bars` of each ticker's **own** history before its signals trade; late listings are `suppressed_warmup` until then.
- **End of sample:** open lots close at the last close (`end_of_data`). No entry fills on the final bar. Unfilled intents are `rejected` with a `rejection_reason`.

This is **not** intraday or real-time execution. Daily bars cannot recover trade-through times.

## Costs and sizing

- Cost on each fill: `(cost_bps + slippage_bps) / 10_000 × |notional|`.
- Defaults: 5 bps commission, 0 bps extra slippage, $10,000 capital.
- Portfolio: blend horizon scores (`combine_horizon_signals`), inverse-volatility weights, optional target-vol scale, `max_position` and `gross_exposure` caps.
- Sleeves: each non-neutral `(ticker, horizon)` can be a separate trade so `signal_horizon` is honest. Ticker weight is split across agreeing active horizons.
- Default book is **long/short**; `long_only` clips sell signals to flat.

## Risk methods

The live minute-bar engine (`src/risk/volatility.py`) still uses EWMA + Cornish-Fisher with **minute** √t scaling and is unchanged.

The research comparison (`src/risk/evaluation.py`) is a **daily** walk-forward:

1. Historical standard deviation × √h
2. Historical VaR (empirical percentile) × √h
3. EWMA volatility × Cornish-Fisher z × √h

At each T the predictor uses returns through T only. Realized vol or holding-period loss is measured on T+1 … T+h. Each row reports predicted risk, realized risk, MAE, VaR breach rate (VaR methods), n, and sample dates. **No method is declared better without that table.**

Segments and risk rows with fewer than **120 trading days** are flagged `low_sample`. Missing values render as dashes, not zeros.

## Train / validation / test

Chronological splits in `src/backtest/splits.py` (defaults ≈ 756 / 126 / 15 trading days ending at `as_of`). The control-panel backtest reports the full selected window; the agent loop selects proposals on the validation split and reports test once, for the validation winner.

## Agent loop

`src/agents/horizon_agent.py` is research-only. It does **not** change `/api/run` live weights.

- Default `n_iterations=2` with `seed_baselines=True` runs **2 baseline slots + 2 discovery** backtests.
- Each discovery proposal is validated against `AgentProposal` (bounded TP/SL, lookbacks, sizing, risk method), then **backtested before it is logged**.
- LLM (optional `OPENAI_API_KEY`) must return JSON; parse failures fall back to heuristic mutation. No LangChain.
- Ranking, stagnation detection and `best_iteration` use **validation utility**. Test metrics are recorded per iteration but never fed back: the observation, error analysis and catalog table given to the next proposal contain train and validation numbers only, and trades that close after the validation window are dropped from the observation.
- `best_test_sharpe` / `best_test_utility` are the test scores of the validation winner, not the best test score seen.

## Paper experiment

`python -m examples.run_paper_experiment` runs the frozen protocol in `PAPER_PROTOCOL` (`src/config.py`): 15 NASDAQ names, `5y` daily bars, all 7 horizons, agent on **10d** only (`n_iterations=2`), **test_days=63** (longer than the 15-day Rui default so tables are usable). `--plan` asks the LLM (`gpt-4o-mini` via `OPENAI_API_KEY`) for a JSON `ExperimentSpec`; parse/validation failure falls back to the frozen spec. The LLM does not write signal code. Engines execute: multi-horizon portfolio, TA baselines, walk-forward risk comparison, segments, optional agent. Tables land in `reports/paper/<stamp>/tables/`. Historical backtest, not live trading.

## LLM runs for the paper

`python -m examples.run_llm_runs` runs the agent once per seed × test period × fee, with the same flags as the baselines runner (`--prices`, `--seeds`, `--as-of`, `--n-iterations`, `--cost-bps`). Output: `reports/paper/llm/<stamp>/<period>/seed<S>_cost<C>/`, plus `runs.csv` and `manifest.json`.

- **Independent runs:** each run has its own catalog (`catalog_dir`), so the duplicate check and the catalog shown to the LLM never contain another run's strategies. The desk keeps the shared catalog.
- **Recorded per run:** `summary.json` stores `seed`, `cost_bps`, `n_iterations`, `llm_model` and `proposal_sources`.
- **LLM share:** a slot counts as an LLM proposal only when the reply parsed and validated (`source = "llm"`). A reply that could not be used is `llm_fallback` (heuristic mutation). `runs.csv` reports the share per run.
- **Every slot asks the LLM,** including after a plateau; the complementary heuristic is used only when the reply is unusable.
- **Seed:** drives the heuristic fallback and is sent as the API `seed` (best effort; the API is not deterministic). Pin the model snapshot with `OPENAI_MODEL`.
- The LLM chooses the template and parameters, the same space random search samples. Its take-profit / stop-loss / rebalance suggestions do not enter the P1 scores used for selection and reporting.

## Search baselines (LLM vs random)

`python -m examples.run_search_baselines` (`src/paper/search_baselines.py`) runs the non-LLM comparators with the agent's budget, windows, scoring and selection. Only the proposer differs:

- **random_search:** each proposal slot draws a template uniformly from the agent's proposable set and each parameter uniformly inside its bounds.
- **rule_tweak:** greedy hill climb on the horizon's catalog rule (`sma_rsi` for 10d). The first slot is the default rule; later slots perturb the incumbent with the agent's mutation operator and replace it only on higher validation utility.
- **buy_and_hold:** the always-long signal through the agent's P1 pipeline, plus `buy_and_hold_passive` (equal-weight buy at the last validation close, held through test, one entry and one exit cost).

Every run evaluates the same fixed baseline slots as the agent, then `n_iterations` proposals; the validation winner's test score is reported. `--seeds`, `--as-of` / `--from-llm-runs`, `--n-iterations` and `--cost-bps` must match the LLM runs. `src/paper/test_search_baselines.py` checks that the scores equal `run_horizon_agent`'s for the same strategy and that scrambling the test window changes no proposal.

## Reproducibility

```bash
pip install -r requirements.txt
pip install -r api/requirements.txt
python -m pytest --ignore=src/risk/engine/test_real_markets.py --ignore=frontend/e2e --ignore=tests/load
(cd frontend && npx tsc -b && npx vitest run)
python -m examples.run_backtest --horizon 10d --portfolio --no-industry
```

Strategies are deterministic functions of their parameters and the price history (no seeds involved); every trade records `strategy_version` and `config_version`.

Artifacts: `reports/<run_id>/{trades.csv,trades.json,config.json,manifest.json,risk.json}`.
Price cache: `data/cache/`. Agent runs: `runs/`.

## Known limitations

- Daily OHLC only; TP/SL fills are bar-level assumptions.
- Close-only panels skip true T+1 open.
- yfinance gaps, adjustments, and survivorship are not corrected.
- Minute-bar VaR functions are **not** the daily comparison table; do not mix the two scalings.
- Backtest equity is not a live track record.
- Strategies score each ticker from its own history; there is no cross-sectional (panel-ranked) strategy yet.
- Take-profit / stop-loss are fixed percentages (global or per horizon). For very volatile small caps they trigger almost immediately; volatility-scaled levels are not implemented yet.
- yfinance can return empty frames for network failures, so "no data for every symbol" cannot always be distinguished from an outage.
