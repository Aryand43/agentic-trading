import pandas as pd
from collections import Counter
from src.backtest.engine import run_signal_backtest


prices = pd.read_csv(
    "data/locked/close_12p.csv",
    index_col=0,
    parse_dates=True,
).sort_index()

with open("data/locked/test_periods_12.txt") as f:
    periods = [
        pd.Timestamp(line.strip())
        for line in f
        if line.strip()
    ]

def always_long(history):
    return 1.0

total = Counter()
examples = {}

for i, end_date in enumerate(periods, start=1):

    test_prices = prices.loc[:end_date].tail(63)

    assert len(test_prices) == 63
    assert test_prices.index[-1] == end_date

    result = run_signal_backtest(
        test_prices,
        signal_fn=always_long,
        horizon="10d",
        initial_capital=10000,
        cost_bps=5,
        warmup=15,
        label="tp_sl_check",
    )

    counts = Counter()

    for trade in result.trades:

        if trade.exit_reason is None:
            continue

        reason = trade.exit_reason.value

        if reason == "rejected":
            continue

        counts[reason] += 1
        total[reason] += 1

        if reason in ("take_profit", "stop_loss"):
            if reason not in examples:
                examples[reason] = trade

    print(
        f"Period {i:02d} | "
        f"TP: {counts['take_profit']} | "
        f"SL: {counts['stop_loss']}"
    )


print("\n===== TOTAL EXIT COUNTS =====")

for reason, count in total.items():
    print(f"{reason}: {count}")


print("\n===== EXAMPLE TRADES =====")

for reason, trade in examples.items():

    print(f"\nExit reason: {reason}")
    print(f"Ticker: {trade.ticker}")
    print(f"Entry date: {trade.entry_date}")
    print(f"Entry price: {trade.entry_price}")
    print(f"TP threshold: {trade.take_profit_threshold}")
    print(f"SL threshold: {trade.stop_loss_threshold}")
    print(f"Exit date: {trade.exit_date}")
    print(f"Exit price: {trade.exit_price}")
    print(f"Exit price source: {trade.exit_price_source}")

    observed_close = prices.loc[
        pd.Timestamp(trade.exit_date), trade.ticker
    ]

    print(f"Actual closing price: {observed_close}")


print("\n===== VERIFICATION =====")

print("Take-profit fired:", total["take_profit"] > 0)
print("Stop-loss fired:", total["stop_loss"] > 0)