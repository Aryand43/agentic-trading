# Baseline fee experiment

Purpose: run random search and rule-tweaking at 0, 10, and 20 bps for comparison with LLM runs.

## Inputs

- Prices: data/locked/close_12p.csv

- Period end dates: data/locked/test_periods_12.txt

- Seeds: 0, 1, 2, 3, 4

- Proposal iterations: 20

- Methods: random_search, rule_tweak

- Fees: 0, 10, 20 bps

- Horizon: 10d

- Training sessions: 756

- Validation sessions: 126

- Test sessions: 63

- Fixed baseline slots: enabled

Settings must match the final LLM run manifests.

Strategies are selected using validation utility. Reported test results belong to the validation winner.

## Commands

Preflight:

```bash
python -m examples.run_fee_sweep --prices data/locked/close_12p.csv --periods data/locked/test_periods_12.txt
```

Smoke test:

```bash
python -m examples.run_fee_sweep --prices data/locked/close_12p.csv --periods data/locked/test_periods_12.txt --smoke --execute --out reports/paper/baselines/fee_sweep_smoke_12p
```

Final experiment:

```bash
python -m examples.run_fee_sweep --prices data/locked/close_12p.csv --periods data/locked/test_periods_12.txt --execute --out reports/paper/baselines/fee_sweep_final_12p
```

## Expected results

360 summary rows:

2 methods × 5 seeds × 12 periods × 3 fees.

Use the combined summary.csv and iterations.csv for analysis.

Do not also ingest their per-fee copies.

Keep smoke-test results out of the paper.

The wrapper refuses to overwrite existing output folders.

