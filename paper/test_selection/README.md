> **Provisional.** From the December 2026 runs, before the test window fix. Run `examples/make_paper_results.py` again after the rerun.

# Effect of selecting the winner on the test window

Both columns are **test** scores from the same runs. Only the rule that picks each run's winner changes. Intervals are 95% t intervals over test-period means (seeds averaged first).

Utility inflation cannot be negative, because the test pick is the highest test utility in the run by definition. Its size is the result, not its sign, so no p-value is given.

## Fees: 0 bps

| Method | Metric | Runs | Periods | Picked on validation | Picked on test | Inflation | 95% CI | Runs where pick changes |
|---|---|---:|---:|---:|---:|---:|---|---:|
| LLM proposer | Utility | 60 | 12 | 0.384 | 0.581 | +0.197 | [+0.116, +0.277] | 100% |
| LLM proposer | Sharpe | 60 | 12 | -0.58 | 2.21 | +2.79 | [+2.01, +3.57] | 100% |
| LLM proposer | Ann. return (%) | 60 | 12 | -6.6 | 16.5 | +23.1 | [+10.4, +35.8] | 100% |
| Random search | Utility | 60 | 12 | 0.389 | 0.563 | +0.174 | [+0.100, +0.248] | 90% |
| Random search | Sharpe | 60 | 12 | -0.19 | 1.72 | +1.90 | [+1.16, +2.65] | 90% |
| Random search | Ann. return (%) | 60 | 12 | -2.3 | 17.2 | +19.5 | [+8.0, +31.1] | 90% |
| Rule tweak | Utility | 60 | 12 | 0.483 | 0.563 | +0.080 | [+0.033, +0.127] | 72% |
| Rule tweak | Sharpe | 60 | 12 | -0.23 | 1.71 | +1.93 | [+0.73, +3.14] | 72% |
| Rule tweak | Ann. return (%) | 60 | 12 | -3.5 | 17.1 | +20.6 | [+6.7, +34.5] | 72% |

## Fees: 5 bps

| Method | Metric | Runs | Periods | Picked on validation | Picked on test | Inflation | 95% CI | Runs where pick changes |
|---|---|---:|---:|---:|---:|---:|---|---:|
| LLM proposer | Utility | 60 | 12 | 0.377 | 0.576 | +0.198 | [+0.114, +0.283] | 98% |
| LLM proposer | Sharpe | 60 | 12 | -0.41 | 2.02 | +2.43 | [+1.88, +2.98] | 98% |
| LLM proposer | Ann. return (%) | 60 | 12 | -4.8 | 14.8 | +19.6 | [+7.8, +31.4] | 98% |
| Random search | Utility | 60 | 12 | 0.377 | 0.558 | +0.181 | [+0.108, +0.254] | 90% |
| Random search | Sharpe | 60 | 12 | -0.19 | 1.51 | +1.70 | [+0.99, +2.41] | 90% |
| Random search | Ann. return (%) | 60 | 12 | -1.9 | 15.3 | +17.2 | [+7.1, +27.3] | 90% |
| Rule tweak | Utility | 60 | 12 | 0.481 | 0.559 | +0.078 | [+0.034, +0.123] | 75% |
| Rule tweak | Sharpe | 60 | 12 | -0.36 | 1.52 | +1.88 | [+0.64, +3.12] | 75% |
| Rule tweak | Ann. return (%) | 60 | 12 | -4.3 | 15.4 | +19.7 | [+6.8, +32.5] | 75% |

## Fees: 10 bps

| Method | Metric | Runs | Periods | Picked on validation | Picked on test | Inflation | 95% CI | Runs where pick changes |
|---|---|---:|---:|---:|---:|---:|---|---:|
| LLM proposer | Utility | 60 | 12 | 0.350 | 0.579 | +0.228 | [+0.139, +0.317] | 98% |
| LLM proposer | Sharpe | 60 | 12 | -0.61 | 1.86 | +2.47 | [+1.81, +3.13] | 98% |
| LLM proposer | Ann. return (%) | 60 | 12 | -6.8 | 13.1 | +19.9 | [+10.8, +29.1] | 98% |
| Random search | Utility | 60 | 12 | 0.369 | 0.554 | +0.185 | [+0.119, +0.250] | 95% |
| Random search | Sharpe | 60 | 12 | -0.31 | 1.28 | +1.59 | [+0.91, +2.27] | 95% |
| Random search | Ann. return (%) | 60 | 12 | -3.3 | 13.0 | +16.3 | [+7.3, +25.2] | 95% |
| Rule tweak | Utility | 60 | 12 | 0.480 | 0.555 | +0.075 | [+0.034, +0.117] | 75% |
| Rule tweak | Sharpe | 60 | 12 | -0.54 | 1.36 | +1.90 | [+0.63, +3.18] | 75% |
| Rule tweak | Ann. return (%) | 60 | 12 | -4.8 | 13.5 | +18.3 | [+6.7, +29.9] | 75% |

## Fees: 20 bps

| Method | Metric | Runs | Periods | Picked on validation | Picked on test | Inflation | 95% CI | Runs where pick changes |
|---|---|---:|---:|---:|---:|---:|---|---:|
| LLM proposer | Utility | 60 | 12 | 0.353 | 0.572 | +0.218 | [+0.136, +0.300] | 100% |
| LLM proposer | Sharpe | 60 | 12 | -0.62 | 1.53 | +2.15 | [+1.57, +2.73] | 100% |
| LLM proposer | Ann. return (%) | 60 | 12 | -7.4 | 9.4 | +16.8 | [+7.4, +26.1] | 100% |
| Random search | Utility | 60 | 12 | 0.348 | 0.546 | +0.198 | [+0.142, +0.253] | 97% |
| Random search | Sharpe | 60 | 12 | -0.35 | 0.90 | +1.25 | [+0.67, +1.84] | 97% |
| Random search | Ann. return (%) | 60 | 12 | -3.4 | 9.4 | +12.8 | [+6.0, +19.6] | 97% |
| Rule tweak | Utility | 60 | 12 | 0.462 | 0.549 | +0.087 | [+0.047, +0.128] | 83% |
| Rule tweak | Sharpe | 60 | 12 | -1.00 | 1.07 | +2.07 | [+0.66, +3.48] | 83% |
| Rule tweak | Ann. return (%) | 60 | 12 | -10.2 | 10.2 | +20.3 | [+8.7, +32.0] | 83% |

## Does the comparison change?

| Fees (bps) | Comparison | Metric | Picked on | Pairs | Gap | 95% CI |
|---:|---|---|---|---:|---:|---|
| 0 | llm - random_search | Utility | validation | 60 | -0.005 | [-0.051, +0.041] |
| 0 | llm - random_search | Utility | test | 60 | +0.018 | [-0.003, +0.038] |
| 0 | llm - random_search | Sharpe | validation | 60 | -0.39 | [-0.84, +0.06] |
| 0 | llm - random_search | Sharpe | test | 60 | +0.50 | [-0.01, +1.00] |
| 0 | llm - random_search | Ann. return (%) | validation | 60 | -4.3 | [-8.4, -0.2] |
| 0 | llm - random_search | Ann. return (%) | test | 60 | -0.8 | [-5.9, +4.4] |
| 5 | llm - random_search | Utility | validation | 60 | +0.000 | [-0.042, +0.042] |
| 5 | llm - random_search | Utility | test | 60 | +0.017 | [-0.001, +0.035] |
| 5 | llm - random_search | Sharpe | validation | 60 | -0.22 | [-0.59, +0.16] |
| 5 | llm - random_search | Sharpe | test | 60 | +0.51 | [+0.07, +0.95] |
| 5 | llm - random_search | Ann. return (%) | validation | 60 | -2.9 | [-5.4, -0.3] |
| 5 | llm - random_search | Ann. return (%) | test | 60 | -0.4 | [-4.2, +3.3] |
| 10 | llm - random_search | Utility | validation | 60 | -0.019 | [-0.081, +0.043] |
| 10 | llm - random_search | Utility | test | 60 | +0.024 | [+0.004, +0.045] |
| 10 | llm - random_search | Sharpe | validation | 60 | -0.30 | [-0.73, +0.13] |
| 10 | llm - random_search | Sharpe | test | 60 | +0.58 | [+0.14, +1.03] |
| 10 | llm - random_search | Ann. return (%) | validation | 60 | -3.5 | [-7.2, +0.2] |
| 10 | llm - random_search | Ann. return (%) | test | 60 | +0.2 | [-3.6, +3.9] |
| 20 | llm - random_search | Utility | validation | 60 | +0.005 | [-0.039, +0.049] |
| 20 | llm - random_search | Utility | test | 60 | +0.025 | [+0.003, +0.048] |
| 20 | llm - random_search | Sharpe | validation | 60 | -0.27 | [-0.71, +0.18] |
| 20 | llm - random_search | Sharpe | test | 60 | +0.62 | [+0.16, +1.09] |
| 20 | llm - random_search | Ann. return (%) | validation | 60 | -3.9 | [-8.9, +1.0] |
| 20 | llm - random_search | Ann. return (%) | test | 60 | +0.0 | [-2.9, +3.0] |

Files: `tables.tex` and `figure.pdf` go in the paper, and `runs.csv` has both picks for all 240 runs of each method.
