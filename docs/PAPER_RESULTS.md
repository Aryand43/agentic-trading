# Paper results

Builds the main table, LLM-vs-comparator CIs and learning curves from agent runs and search-baseline outputs.

```bash
python -m examples.make_paper_results --llm-runs <agent runs> --baselines <baseline outputs>
```

Options:
- `--selection proposals`: ignore the fixed baseline slots, so only each method's own proposals compete.
- `--llm-meta runs.csv`: a `run_dir,seed,cost_bps` mapping for agent runs that don't record them.

Output in `reports/paper/results/<stamp>/`:

| File | Contents |
|---|---|
| `results_table.md/.tex/.csv` | Test metrics of each run's validation winner, per method × fee |
| `results_by_period.csv` | Same, per test period |
| `comparisons.md/.csv` | Paired differences with t / bootstrap / cluster CIs and exact p |
| `learning_curves.pdf/.png/.csv` | Score so far vs strategies evaluated |
| `test_selection.md/.tex/.csv/.pdf/.png` | How much scores inflate if the winner is picked on test instead of validation |
| `test_selection_gap.csv` | LLM − random search under each selection rule |
| `test_selection_runs.csv` | Both picks for every run |
| `runs_summary.csv`, `runs_iterations.csv` | All runs and slots in one schema |
| `manifest.json` | Inputs and warnings |

Notes:
- Every run is re-selected on validation, so older runs are comparable.
- Runs are paired on (test period, fee, seed).
- With n pairs the exact p cannot go below 2/2ⁿ (0.0625 for 5), so use several test periods.
- Bootstrap CIs need at least 10 pairs, and cluster CIs at least 5 periods.
- `comparisons.md` also has a per-period check: seeds are averaged within each test period, so each period counts once (seeds sharing a period aren't independent).
- `test_selection` changes only which strategy is picked from the same runs. It does not measure the effect of feeding test results back to the proposer.

Tests: `src/paper/test_results.py`, `src/paper/test_selection_inflation.py`.
