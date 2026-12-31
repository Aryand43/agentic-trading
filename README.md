# Agentic Trading

Research desk: multi-horizon signals, backtests, risk comparison, and a discovery agent.

- Methods: [`docs/METHODS.md`](docs/METHODS.md)
- Backtest timing, configuration and audit schema: [`docs/BACKTEST_SPEC.md`](docs/BACKTEST_SPEC.md)
- Adding a strategy: [`docs/ADDING_A_STRATEGY.md`](docs/ADDING_A_STRATEGY.md)

Backtests are not live trading.

## Desk

```bash
pip install -r requirements.txt
pip install -r api/requirements.txt
uvicorn api.main:app --reload --host 127.0.0.1 --port 8000
```

```bash
cd frontend && npm install && npm run dev -- --host 127.0.0.1 --port 5173
```

Open http://127.0.0.1:5173. The app opens on the **Trading lab**, which replays the
saved paper runs and needs no API, price download or OpenAI key:
- **Live:** five screens for presenting. Arrow keys move between them.
- **Detailed:** the same contest on one screen, for exploring and questions.

The **Research desk** tab runs new backtests and needs the API above. Settings are on the
left and results on the right:
- **Backtest:** past results against simple strategies, with every trade and signal.
- **Live book:** what the strategies would hold as of the last close.
- **Discovery:** the agent tries new strategies and ranks them on validation.

*Holding periods* sets which horizons trade, their strategy or blend, and their exits.
*Full setup* shows exactly what Run will send. Settings that can't work, such as an end
date before the start, turn off Run and say why. With custom dates, warm-up prices are
loaded before the start date.

### Refreshing the Trading lab after a rerun

```bash
python -m examples.make_paper_results --help   # writes runs_summary.csv and runs_iterations.csv
python -m examples.export_lab_data --analysis <that output folder> --llm-runs reports/paper/llm/final
```

The export replays every chosen strategy and stops if a result differs from the saved run.
Headlines in the lab are written from the data, so they update too.

## Backtest timing, in one paragraph

A decision at bar T uses closes through T only and is sized on equity at T's
close. Entries and rebalance exits fill at the open of T+1. A horizon of h
sessions exits at the close of entry bar + h − 1. Take-profit and stop-loss use
the high/low of bars after the fill. Warm-up is counted per ticker, so a recent
listing waits for its own history. Positions still open on the last bar are
liquidated there (`end_of_data`). Every run is checked for chronology, cost
arithmetic and PnL reconciliation (`diagnostics.integrity_ok`). Details:
[`docs/BACKTEST_SPEC.md`](docs/BACKTEST_SPEC.md).

## Strategies

| id | What it does |
|---|---|
| `catalog_1d` … `catalog_3m` | The original per-horizon rules (VWAP breakout, ConnorsRSI, Bollinger squeeze, SMA(10)/SMA(50)+RSI, residual reversal, short-term reversal, Jegadeesh-Titman). Default for each horizon |
| `ts_momentum_vol` | Time-series momentum: formation return (skipping recent days) divided by its expected volatility |
| `zscore_mean_reversion` | Fades rolling z-score stretches beyond a neutral band (Bollinger in z units) |

Every trade carries the strategy id, version (a hash of its parameters), the
ensemble constituents and weights, and the sizing decision. None of these
strategies comes with a performance claim; compare them out of sample.

## API

- `GET /api/meta` — horizons, strategies, horizon defaults, exit-reason and signal-status vocabulary, limits
- `POST /api/run` — live snapshot
- `POST /api/backtest` — equity, trades with provenance, signal events with status, data coverage, diagnostics, risk comparison
- `POST /api/agent` — horizon discovery loop
- `GET /api/backtest/{run_id}/trades` · `/audit` · `/risk`

Errors:
- **400 / 422:** invalid input, such as a malformed symbol or inconsistent configuration.
- **422:** the provider returned no data for the symbols.
- **503:** the market data provider is unreachable.

Symbols are normalized (`nasdaq:stfs` → `STFS`, `brk.b` → `BRK-B`). Tickers
without usable data are excluded and reported under `data_coverage`.

## CLI

```bash
python -m examples.run_backtest --horizon 10d --portfolio --agent --agent-iters 2 --no-industry
python -m examples.run_agent --horizon 10d --iters 3
python -m examples.run_paper_experiment
python -m examples.run_paper_experiment --plan
```

### Paper LLM runs

One agent run per seed × test period × fee, each with its own catalog. Flags match the baselines runner below. Needs `OPENAI_API_KEY`; re-running with the same `--out` resumes.

```bash
python -m examples.run_llm_runs --prices <close.csv> --seeds 0 1 2 3 4 --n-iterations 20 \
    --as-of 2025-12-12 --as-of 2026-03-16 --cost-bps 0 5 10 20
```

Output in `reports/paper/llm/<stamp>/`: one folder per run, `runs.csv` (with each run's share of real LLM proposals), `manifest.json`, `prices_close.csv`.

### Paper baselines (random search, rule-tweak, buy-and-hold)

Runs the non-LLM comparators under the agent's own scoring and selection. Only
the proposer differs (see [`docs/METHODS.md`](docs/METHODS.md#search-baselines-llm-vs-random)).
Seeds, test periods, `--n-iterations` and the price file must match the LLM runs.

```bash
# Test periods read from the LLM runs' summary.json (stops if dates don't match)
python -m examples.run_search_baselines --prices <close.csv> --from-llm-runs <llm run folder> \
    --seeds 0 1 2 3 4 --n-iterations 20

# Or give test-period end dates explicitly (repeat --as-of), and a fee sweep
python -m examples.run_search_baselines --prices <close.csv> --seeds 0 1 2 3 4 \
    --as-of 2025-06-30 --as-of 2025-12-31 --cost-bps 0 10 20
```

Without `--prices` it downloads 5y daily closes and saves the panel used as
`prices_close.csv` next to the results. Output in `reports/paper/baselines/<stamp>/`:
`summary.csv` (one row per method × seed × period × cost), `iterations.csv`
(every attempt, for learning curves), `aggregate.md`, `manifest.json`.

Output locations:
- Reports: `reports/<run_id>/`
- Paper tables: `reports/paper/` (baselines: `reports/paper/baselines/`)
- Agent runs: `runs/`
- Price cache: `data/cache/`

Optional LLM: `OPENAI_API_KEY`.

## Tests

```bash
python -m pytest --ignore=src/risk/engine/test_real_markets.py --ignore=frontend/e2e --ignore=tests/load
cd frontend && npx tsc -b && npx vitest run
```

The unit suites are fully offline: synthetic data with yfinance mocked.
`src/risk/engine/test_real_markets.py` and `frontend/e2e/` need network access
and running servers.
