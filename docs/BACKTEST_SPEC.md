# Backtest specification

The contract the execution engine (`src/backtest/execution.py`) implements, the
configuration it accepts, and the audit trail it writes. Everything here is
enforced by code and covered by tests. Section 2 maps each guarantee to its test.

Results are historical simulations on daily bars, not live trading and not a
track record.

---

## 1. Timing convention

One bar is one daily session. For a decision taken at bar **T**:

| Step | When | Data used |
|---|---|---|
| Information | after T's close | Close **through T only**. The strategy receives a series whose last index is T |
| Decision | after T's close | Horizons are scored, blended per ticker and sized |
| Sizing | after T's close | Target weight × **equity marked at T's close** |
| Entry | open of **T+L** (`signal_lag_bars`, default 1) | That bar's Open; if Open is missing, that bar's Close (`entry_price_source = close`) |
| Rebalance exit | open of **T+L** after the rebalance that dropped the sleeve | Same as entry. `exit_decision_date = T` |
| Take-profit / stop-loss | every bar after the fill | That bar's Open (gap-through), High and Low. An **open** fill can trigger on its own bar, because its high and low print after the open. A **close** fill is first checked on the next bar. If both levels trade on one bar, the stop-loss is assumed |
| Time (horizon) exit | close of **entry bar + h − 1** | That bar's Close. h = holding bars of the horizon (1d=1 … 1m=21, 3m=63) |
| End of backtest | close of the final bar | Lots still open are liquidated (`end_of_data`). No entry fills on the final bar (`entry_on_final_bar`) |

Additional rules:

- **Nothing fills at the close that produced the decision.** Discretionary exits
  used to fill at the decision close; that look-ahead is removed.
- **Warm-up is per ticker.** A ticker's signals are suppressed
  (`suppressed_warmup`) until it has `warmup_bars` + 1 valid closes of its *own*
  history. For a ticker priced from the start of the panel this matches the old
  global rule. A late listing now waits for its own warm-up instead of trading
  immediately. `per_ticker_warmup=false` restores the old behaviour.
- **Strategy history is explicit.** If a strategy needs more bars than a ticker
  has, the signal is `suppressed_insufficient_history`, never a silent 0.0 that
  looks neutral. Suppressed horizons are excluded from the per-ticker blend.
- **Volatility uses observed returns only.** Pre-listing gaps are missing, not
  zero, so a new listing's volatility is not understated.
- **Marks use the last valid close.** A missing Close does not drop a position
  out of equity.
- **Prices are never fabricated.** Every fill records its source: `open`,
  `close`, `open_gap`, `intrabar_threshold`, `threshold_from_open_close`,
  `threshold_from_close`, `last_valid_close`, or `entry_price` (a final-bar
  liquidation with no valid close after entry).
- **`evaluation_start`.** Bars before it are history only: they feed warm-up and
  indicators but produce no signals, trades or equity points. The API sets it
  to `start_date` and loads warm-up history before it (`warmup_prefetch`).

Worked example (5d horizon, lag 1): signal after the close of Mon 3 Mar → buy at
the open of Tue 4 Mar → time exit at the close of Mon 10 Mar (5 sessions:
Tue–Mon). A stop hit on Thu 6 Mar closes it that day at the stop level, or at
Thursday's open if the price gapped through the stop.

## 2. Guarantees and tests

| Guarantee | Test |
|---|---|
| Strategies only see bars through the decision bar | `test_execution_semantics.TestNoLookAhead.test_strategy_only_receives_history_through_the_decision_bar` |
| Changing future bars leaves every earlier decision and closed trade byte-identical | `…test_changing_future_bars_leaves_past_decisions_and_trades_identical` |
| Size uses equity at the signal close, not the fill bar's close | `…test_position_size_uses_equity_at_signal_close_not_fill_bar_close` |
| signal < entry ≤ exit; entry = signal + lag (lag 1 and 2) | `TestChronology` |
| Time exit = entry + h − 1; barrier exits never after the planned exit | `TestHorizonExits` |
| A close fill is not barrier-checked on its own bar | `…test_close_fill_is_not_barrier_checked_on_its_own_bar` |
| Horizon-specific TP/SL applied and reported | `…test_horizon_specific_take_profit_and_stop_loss` |
| Rebalance exits fill at the next open | `TestRebalanceExit` |
| Σ net PnL = equity change; cost = rate × (entry + exit notional); ticker attribution sums to portfolio return | `TestAccounting` |
| Late listings wait for their own warm-up; suppression is recorded | `TestWarmupAndForcedExits` |
| Liquidation only on the final bar; no entries fill on it | `TestWarmupAndForcedExits` |
| Ensemble constituents, weights, rule and sizing trail on every trade | `TestProvenance` |

Every simulation also runs `src/backtest/validation.audit_execution` and stores
the result in `meta["integrity"]` (API: `diagnostics.integrity_ok` /
`integrity_errors`). A failure is logged as `execution_integrity_failed`.

## 3. Configuration schema

### `POST /api/backtest`

```json
{
  "tickers": ["AAPL", "NASDAQ:STFS", "brk.b"],
  "start_date": "2024-01-02",
  "end_date": "2025-12-31",
  "horizons": ["5d", "10d", "1m"],
  "horizon_params": {
    "5d":  {"take_profit_pct": 0.03, "stop_loss_pct": 0.02},
    "10d": {"take_profit_pct": 0.06, "stop_loss_pct": 0.03},
    "1m":  {"take_profit_pct": 0.10, "stop_loss_pct": 0.0, "max_holding_bars": 21}
  },
  "strategies": {
    "5d":  [{"strategy_id": "catalog_5d"}, {"strategy_id": "zscore_mean_reversion", "weight": 1}],
    "1m":  [{"strategy_id": "ts_momentum_vol", "params": {"lookback": 126, "skip": 21}}]
  },
  "warmup_bars": 260,
  "rebalance_every": 5,
  "side_mode": "long_short",
  "cost_bps": 5,
  "slippage_bps": 2
}
```

| Field | Default | Validation |
|---|---|---|
| `tickers` | 6-name NASDAQ subset | ≤ 30; each normalized (§6); malformed → 422 naming the symbol |
| `period` | `3y` | one of `1y 2y 3y 5y 10y max`; used when dates are omitted |
| `start_date`, `end_date` | none | both or neither; ISO `YYYY-MM-DD`; start < end; end not in the future; span ≥ 28 calendar days |
| `warmup_prefetch` | `true` with dates | loads `warmup_bars` of history before `start_date`; requires dates |
| `horizons` | all 7 | non-empty, known, no duplicates |
| `horizon_params` | none (global TP/SL) | if given: **every selected horizon must be present**, with both `take_profit_pct` and `stop_loss_pct` in [0, 1] (0 disables); no entries for unselected horizons |
| `strategies` | catalog strategy per horizon | keys ⊆ selected horizons; ≥ 1 selection each; ids registered; params within bounds; weights > 0. Several selections form a `weighted_mean` ensemble |
| `warmup_bars` | 260 | 20–756 |
| `take_profit_pct`, `stop_loss_pct` | 0.08 / 0.04 | [0, 1]; used for horizons without `horizon_params` |
| `rebalance_every`, `cost_bps`, `slippage_bps`, `side_mode`, `max_position`, `gross_exposure`, `target_volatility` | see `/api/meta` | unchanged |

The same rules are checked client-side (`frontend/src/lib/validation.ts`), so
the Run button is disabled with an explanation before a bad request is sent.

### `TradingRules` (engine)

`src/backtest/trading_rules.py`, `config_version = "trading_rules.v2"`.
Additions over v1: `horizon_rules: {h: {take_profit_pct, stop_loss_pct,
max_holding_bars}}`, `strategy_assignments: {h: [{strategy_id, weight,
params}]}`, `per_ticker_warmup`. `to_jsonable()` adds `resolved_horizons`, the
effective TP/SL (with source `horizon` or `global`), holding period, strategy id,
name, version and minimum history for each selected horizon. It is written to
`reports/<run_id>/config.json` and shown under **Run setup**.

## 4. Audit schema

### Trade record (`trades.json`, `trades.csv`, `TradeAuditRow`)

| Group | Fields |
|---|---|
| Identity | `trade_id`, `ticker`, `config_version`, `data_version` |
| Strategy provenance | `strategy_id`, `strategy_name`, `strategy_version` (`<base>+<param hash>`), `strategy_params`, `aggregation_rule`, `components[]` (`strategy_id`, `strategy_name`, `strategy_version`, `weight`, `score`, `contribution`, `status`), `signal_diagnostics` |
| Signal | `signal_date`, `signal_horizon`, `signal_value`, `signal_side`, `conviction` (blended ticker score) |
| Risk / sizing decision | `sizing`: `method`, `conviction`, `horizons_used`, `volatility`, `raw_weight`, `max_position`, `position_cap_binding`, `gross_scale`, `vol_target_applied`, `portfolio_volatility`, `target_volatility`, `vol_scale`, `leverage_capped`, `ticker_weight`, `sleeve_weight`, `sleeve_share_of_ticker`, `equity_at_signal`, `notional`, `quantity`; plus `portfolio_weight`, `take_profit_pct`, `stop_loss_pct` |
| Entry | `entry_date`, `entry_price`, `entry_price_source`, `quantity`, `notional`, `position_direction`, `signal_lag_bars` |
| Exit | `holding_bars`, `planned_exit_date`, `exit_date`, `exit_price`, `exit_price_source`, `exit_reason`, `exit_decision_date`, `bars_held`, `exit_note`, `rejection_reason`, `take_profit_threshold`, `stop_loss_threshold` |
| PnL | `gross_pnl`, `transaction_cost`, `net_pnl`, `return` (gross / notional), `net_return` |

All provenance fields are optional in the API schema, so audits written before
v2 still load.

### Exit reasons

| `exit_reason` | Label | Category |
|---|---|---|
| `take_profit` | Take-profit | barrier |
| `stop_loss` | Stop-loss | barrier |
| `horizon_end` | Horizon (time) exit | time |
| `rebalance` | Rebalance exit | discretionary |
| `end_of_data` | End-of-backtest liquidation | liquidation |
| `rejected` | Rejected (never filled) | not filled — see `rejection_reason`: `no_price_at_fill`, `zero_notional`, `entry_on_final_bar`, `no_bars_after_signal`, `superseded` |

### Signal events (`signals.json`, `SignalEventRow`)

One row per (bar, ticker, horizon) at each rebalance: `date`, `ticker`,
`horizon`, `signal_value`, `signal_side`, `conviction`, `weight`, `status`,
`strategy_id`, `strategy_name`, `strategy_version`, `aggregation_rule`,
`components[]`, `diagnostics`, `bars_available`, `min_history`, `detail`,
`trade_id`.

| `status` | Meaning |
|---|---|
| `traded` | opened a new position (`trade_id` links it) |
| `held` | a position for this sleeve was already open |
| `neutral` | score inside the buy/sell thresholds |
| `filtered` | directional vote, but the blended ticker weight was zero or pointed the other way (`detail` says which) |
| `entry_rejected` | order created but not filled |
| `suppressed_warmup` | ticker has fewer than `warmup_bars` of its own history |
| `suppressed_insufficient_history` | strategy `min_history` not met |
| `suppressed_no_price` | no valid close on the signal bar (e.g. before listing) |
| `suppressed_error` | strategy raised or returned a non-finite score |

### Run diagnostics (`BacktestResponse.diagnostics`, `manifest.json`)

`exit_reason_counts`, `rejection_reason_counts`, `exit_reasons_by_half` (split
at the midpoint of the tradeable window, `half_split_date`),
`signal_status_counts`, `suppressed_by_ticker`, `first_priced_date_by_ticker`,
`first_signal_date_by_ticker`, `warmup_bars`, `warmup_requested`,
`integrity_ok`, `integrity_errors`. The response also carries `data_coverage`
and `warnings` (§6).

## 5. Forced-exit investigation

**Question:** why did forced exits appear mainly in the first half of the sample?

**Data:** the cached Yahoo Finance 3y daily OHLC panel for AAPL, MSFT, NVDA and
STFS (2023-09-05 → 2026-09-03, 753 bars). STFS is first priced on 2024-10-11.
Default rules: all horizons, 260-bar warm-up, rebalance every 5, TP 8% / SL 4%.

**Findings (engine before this change):**

1. Warm-up was counted from the start of the panel, not per ticker. STFS entered
   the book on 2024-11-12, after **22 bars** of its own history. At that point
   strategies needing 102–252 bars returned 0.0, indistinguishable from neutral.
2. Volatility was computed on returns with pre-listing gaps filled with zeros.
   25 bars after listing, STFS's estimated vol was 0.67 against 1.06 on observed
   returns, so it was sized as a much calmer stock.
3. STFS then produced mostly **stop-loss** exits, 175 of them. This inflated
   barrier exits in the later part of the sample. Forced exits (time, rebalance,
   end-of-backtest) made up 55.6% of exits in the first half of the tradeable
   window and 45.9% in the second.
4. On a panel without a late listing (AAPL/MSFT/NVDA only) the share was flat,
   61.9% vs 62.9%. The skew was a composition effect from the late listing, not a
   defect in the exit logic itself.
5. No forced exits were emitted during warm-up (no trades exist before the
   warm-up bar). End-of-backtest liquidation only ever occurred on the final bar.
6. Separately, all 111 rebalance exits filled at the close that produced the
   decision (look-ahead).

**Resolution:** per-ticker warm-up, explicit suppression statuses, observed-
return volatility, next-open rebalance exits, and exit reasons plus suppression
counts reported per half. With the fix, STFS's first tradeable signal is
2025-10-29 and 364 signals are recorded as `suppressed_warmup`.

A skew remains (63.6% vs 48.0%). It now comes from STFS's genuine volatility
(≈380% annualized at its first tradeable signal) meeting fixed-percentage
stops: 101 of its 148 exits are stop-losses, often on the entry bar. That is a
risk-parameter mismatch, not a bug in the exit logic.

Per-horizon percentage levels alone do not remove it. With 1d 3%/2% … 3m
20%/10%, the split was 66.3% vs 47.9% and STFS still exited mostly by stop (93
of 140). Stops scaled to each ticker's volatility are the appropriate follow-up
(not implemented).

Look-ahead removal also changed the default panel's result (final equity
$10,733 → $10,449); treat that as a correction, not a performance change.

Reproduce: run a backtest and read `diagnostics.exit_reasons_by_half`, or open
**Trade audit → Exits by half of the tradeable window** in the desk.

## 6. Market data and ticker handling

`src/data/symbols.py` (format) and `src/data/coverage.py` (availability).

| Input | Normalized |
|---|---|
| `stfs`, `$STFS`, `NASDAQ:STFS`, `nasdaqcm:stfs`, `STFS.O`, `STFS.OQ` | `STFS` |
| `BRK.B`, `brk/b`, `BRK-B` | `BRK-B` |
| `VOD.L`, `SHOP.TO`, `7203.T` | unchanged (Yahoo non-US suffix) |
| `^GSPC`, `LSE:VOD`, `BTC-USD`, `AAPL!!`, `TOOLONGSYM` | rejected with a specific code |

After download, each requested ticker gets a coverage status: `ok`,
`late_start` (recent listing), `stale` (stopped trading: delisted, halted or
renamed), `sparse`, `insufficient_history` (< 30 bars), or `no_data`. Tickers
with `no_data` or `insufficient_history` are excluded with a warning. If none
remain, the request fails.

| Failure | Exception | HTTP | Log event (`kind`) |
|---|---|---|---|
| Malformed symbol / inconsistent config | `SymbolValidationError`, pydantic | 422 (schema) / 400 | `symbol_validation_failed`, `request_validation_failed` (`invalid_input`) |
| Provider answered with no rows | `NoMarketDataError` (a `ValueError`) | 422 | `market_data_unavailable`, `tickers_without_data_dropped`, `ticker_coverage_issue` (`data_availability`) |
| Provider raised (network/HTTP) and no cache | `ProviderError` | 503 | `provider_error`, `market_data_provider_unavailable` (`provider`) |

Limitation: yfinance swallows some network errors and returns an empty frame. A
request where *every* symbol comes back empty is therefore reported as "no data"
with a hint to check network access. It cannot be proven to be a provider
outage.

## 7. Structured logs

Every event is emitted via `src/logging_utils.log_event` as `<event> {json}`,
with `record.event` / `record.event_fields` set.

| Event | Level | Where |
|---|---|---|
| `warmup_clamped` | WARNING | panel shorter than the requested warm-up |
| `ticker_signals_ready` | INFO | first bar a ticker's signals may trade (`delayed_by_listing`) |
| `signal_suppressed` | DEBUG | each suppressed signal (status + detail) |
| `signal_error` | WARNING | first strategy error per ticker/horizon |
| `entry_rejected` | WARNING | each rejected order |
| `forced_exit` | DEBUG | each time, rebalance or end-of-backtest exit |
| `exit_delayed_missing_price`, `exit_order_cancelled` | DEBUG | execution edge cases |
| `backtest_summary` | INFO | exit reasons, rejections, signal statuses, integrity |
| `execution_integrity_failed` | ERROR | integrity check failed |
| `request_failed` | WARNING/ERROR | API error with status and `kind` |
