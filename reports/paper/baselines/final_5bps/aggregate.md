# Search baselines: test score of the validation winner

Mean ± std across seeds (n = seeds). Buy-and-hold rows are deterministic (std 0); `buy_and_hold` uses the agent's P1 pipeline, `buy_and_hold_passive` is equal-weight buy at the last validation close held through test. `test_names_traded` = 0 means the winner never traded in test (utility 0.25 by construction).
Historical backtest, not live trading.

## Period `2026-03-16_t63`: test 2025-12-12 → 2026-03-16 (63 days), cost 5 bps

| method | n | test_utility | test_sharpe | test_arr | test_hit | test_mdd | test_names_traded | val_utility |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| random_search | 5 | 0.3889 ± 0.0776 | -1.7910 ± 1.0012 | -0.2182 ± 0.1220 | 0.3843 ± 0.2148 | -0.0730 ± 0.0408 | 12.0000 ± 6.7082 | 0.5546 ± 0.0108 |
| rule_tweak | 5 | 0.4236 | -2.2388 | -0.2728 | 0.4804 | -0.0912 | 15.0000 | 0.5498 |
| buy_and_hold | 5 | 0.4236 | -2.2388 | -0.2728 | 0.4804 | -0.0912 | 15.0000 | 0.5498 |
| buy_and_hold_passive | 5 | 0.4489 | -1.1130 | -0.1797 | 0.4868 | -0.0668 | 15.0000 | — |

## Period `2026-06-15_t63`: test 2026-03-17 → 2026-06-15 (63 days), cost 5 bps

| method | n | test_utility | test_sharpe | test_arr | test_hit | test_mdd | test_names_traded | val_utility |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| random_search | 5 | 0.3614 ± 0.1535 | 0.4771 ± 1.9023 | 0.0017 ± 0.0224 | 0.2219 ± 0.3047 | -0.0033 ± 0.0062 | 5.4000 ± 7.4699 | 0.5509 ± 0.0135 |
| rule_tweak | 5 | 0.4230 | -3.2945 | -0.2922 | 0.4880 | -0.1007 | 15.0000 | 0.5181 |
| buy_and_hold | 5 | 0.5638 | 1.3954 | 0.2155 | 0.5215 | -0.0928 | 15.0000 | 0.4359 |
| buy_and_hold_passive | 5 | 0.7517 | 4.0956 | 1.8621 | 0.5270 | -0.0828 | 15.0000 | — |

## Period `2026-09-15_t63`: test 2026-06-16 → 2026-09-15 (63 days), cost 5 bps

| method | n | test_utility | test_sharpe | test_arr | test_hit | test_mdd | test_names_traded | val_utility |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| random_search | 5 | 0.2923 ± 0.0947 | -0.2124 ± 0.4750 | -0.0245 ± 0.0548 | 0.0968 ± 0.2166 | -0.0110 ± 0.0246 | 3.0000 ± 6.7082 | 0.5326 ± 0.0252 |
| rule_tweak | 5 | 0.3695 ± 0.1102 | -1.3011 ± 1.8019 | -0.0862 ± 0.0829 | 0.2819 ± 0.2579 | -0.0325 ± 0.0297 | 9.0000 ± 8.2158 | 0.5029 ± 0.0052 |
| buy_and_hold | 5 | 0.4616 | -1.0620 | -0.1225 | 0.4842 | -0.0551 | 15.0000 | 0.4974 |
| buy_and_hold_passive | 5 | 0.4762 | -0.2019 | -0.0478 | 0.4762 | -0.0659 | 15.0000 | — |

## Period `2026-12-14_t63`: test 2026-09-16 → 2026-12-14 (63 days), cost 5 bps

| method | n | test_utility | test_sharpe | test_arr | test_hit | test_mdd | test_names_traded | val_utility |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| random_search | 5 | 0.3469 ± 0.1345 | -0.4551 ± 1.1292 | -0.0075 ± 0.0205 | 0.1976 ± 0.2728 | -0.0038 ± 0.0053 | 5.2000 ± 7.2595 | 0.5437 ± 0.0147 |
| rule_tweak | 5 | 0.5494 | 1.4592 | 0.1005 | 0.5487 | -0.0164 | 15.0000 | 0.5103 |
| buy_and_hold | 5 | 0.3665 | -3.2029 | -0.4949 | 0.4621 | -0.1558 | 15.0000 | 0.4495 |
| buy_and_hold_passive | 5 | 0.4102 | -1.3535 | -0.3459 | 0.4868 | -0.1714 | 15.0000 | — |
