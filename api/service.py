"""Orchestrates pipeline, backtest, and agent modules for the control panel API."""

from __future__ import annotations

import json
import logging
import math
import os
from datetime import date, timedelta
from pathlib import Path

from src.agents.horizon_agent import run_horizon_agent
from src.backtest.baselines import BASELINE_SIGNAL_FNS, run_baseline
from src.backtest.execution import make_run_id
from src.backtest.metrics import compute_metrics, metrics_to_jsonable, strategy_utility
from src.backtest.portfolio_sim import run_portfolio_backtest
from src.backtest.report import build_report
from src.backtest.splits import split_train_val_test
from src.backtest.trades import (
    EXIT_REASON_INFO,
    SIGNAL_STATUS_INFO,
    TradeRecord,
    load_run_manifest,
    load_run_trades,
    write_run_artifacts,
)
from src.backtest.trading_rules import TIMING_NOTES, SideMode, default_trading_rules
from src.data.coverage import CoverageStatus, NoMarketDataError, ProviderError, assess_coverage
from src.logging_utils import log_event
from src.signals.base import list_strategies
from src.config import (
    HORIZONS,
    MIN_SAMPLE_TRADING_DAYS,
    NASDAQ_UNIVERSE,
    REPORTS_DIR,
    RESEARCH,
    TRADING,
    TRADING_DAYS_PER_YEAR,
)
from src.portfolio.construction import combine_horizon_signals, construct_portfolio
from src.risk.engine.data_loader import fetch_benchmark, fetch_research_ohlc, fetch_research_prices
from src.risk.evaluation import evaluate_risk_methods

from examples.load_pipeline_data import load_pipeline_data

from api.schemas import (
    AgentIteration,
    AgentRequest,
    AgentResponse,
    AuditResponse,
    BacktestDiagnostics,
    BacktestRequest,
    BacktestResponse,
    EquityPoint,
    FieldSpec,
    HorizonDefault,
    LabelInfo,
    LeaderboardRow,
    MetaResponse,
    MetricsBlock,
    PositionPoint,
    ResearchWindows,
    RiskAuditResponse,
    RiskComparisonRow,
    RunRequest,
    RunResponse,
    SignalEventRow,
    SplitWindow,
    StrategyMeta,
    TickerCoverageRow,
    TradeAuditRow,
    TradesResponse,
    WindowInfo,
)

logger = logging.getLogger(__name__)

API_VERSION = "0.5.0"

TRADE_CAP = 500
SIGNAL_CAP = 500
POSITION_CAP = 800


ANNUALIZATION = math.sqrt(TRADING_DAYS_PER_YEAR)


def run_pipeline(request: RunRequest) -> RunResponse:
    tickers = request.tickers or list(TRADING["tickers"])

    kwargs: dict = {"tickers": tickers}
    if request.target_volatility is not None:
        # The request is annualized (same units as BacktestRequest); the live
        # pipeline compares against a per-bar portfolio vol. Convert, or the
        # book silently runs at the leverage cap.
        kwargs["target_volatility"] = request.target_volatility / ANNUALIZATION

    signals, volatilities, port_vol, target_vol = load_pipeline_data(**kwargs)

    conviction = {
        ticker: combine_horizon_signals(horizons)
        for ticker, horizons in signals.items()
    }

    weights = construct_portfolio(
        signals,
        volatilities,
        max_position=request.max_position,
        gross_exposure=request.gross_exposure,
        portfolio_volatility=port_vol,
        target_volatility=target_vol,
    )

    gross = sum(abs(w) for w in weights.values())
    net = sum(weights.values())
    # construct_portfolio caps the vol scale-up at max_leverage=2.0; when it
    # binds, `gross_exposure` no longer describes the book and the UI must say so.
    scale = (target_vol / port_vol) if port_vol > 0 else 1.0

    return RunResponse(
        tickers=list(signals.keys()),
        horizons=list(HORIZONS),
        signals=signals,
        conviction=conviction,
        volatilities=volatilities,
        portfolio_volatility=port_vol,
        target_volatility=target_vol,
        weights=weights,
        portfolio_volatility_annualized=port_vol * ANNUALIZATION,
        target_volatility_annualized=target_vol * ANNUALIZATION,
        volatility_basis=(
            "Per-ticker volatilities are the sizing inputs from the risk engine "
            "(1d horizon, sqrt-minutes scaling) and are on a different scale "
            "from the portfolio and target figures — do not compare them directly."
        ),
        gross_exposure=gross,
        net_exposure=net,
        leverage_capped=bool(port_vol > 0 and scale > 2.0),
    )


def _metrics_block(metrics: dict) -> MetricsBlock:
    m = dict(metrics)
    hit = float(m.get("signal_hit_rate") if m.get("signal_hit_rate") is not None else m.get("hit_rate") or 0.0)
    arr = float(m.get("annualized_return") or 0.0)
    if m.get("utility") is None:
        m["utility"] = strategy_utility(hit, arr)
    m.setdefault("signal_hit_rate", hit)
    keys = MetricsBlock.model_fields
    return MetricsBlock(**{k: float(m.get(k, 0.0) or 0.0) for k in keys})


def _research_windows(prices) -> ResearchWindows | None:
    try:
        splits = split_train_val_test(prices)
        d = splits.to_dict()
        def sw(block):
            if not block:
                return None
            return SplitWindow(
                start=block.get("start"),
                end=block.get("end"),
                n_days=block.get("n_days"),
            )
        return ResearchWindows(
            as_of=d.get("as_of"),
            train=sw(d.get("train")),
            val=sw(d.get("val")),
            test=sw(d.get("test")),
        )
    except Exception:
        return None


def _equity_points(equity, series: str) -> list[EquityPoint]:
    n = len(equity)
    step = max(1, n // 400)
    points: list[EquityPoint] = []
    for i, (dt, val) in enumerate(equity.items()):
        if i % step == 0 or i == n - 1:
            points.append(
                EquityPoint(
                    date=dt.strftime("%Y-%m-%d") if hasattr(dt, "strftime") else str(dt)[:10],
                    equity=float(val),
                    series=series,
                )
            )
    return points


def _fmt_date(value) -> str:
    return value.strftime("%Y-%m-%d") if hasattr(value, "strftime") else str(value)[:10]


def _window_from_prices(
    prices, period_used: str | None, warmup_days: int | None = None
) -> WindowInfo:
    """Window actually covered, plus the slice of it the book could trade.

    Signals need `warmup_days` of history first. A window shorter than warmup
    produces a backtest that holds nothing for almost all of it, so the caller
    gets the effective span back rather than having to infer it.
    """
    n = int(len(prices))
    info = WindowInfo(
        start=_fmt_date(prices.index.min()),
        end=_fmt_date(prices.index.max()),
        n_days=n,
        period_used=period_used,
        warmup_days=int(warmup_days) if warmup_days is not None else None,
    )
    if warmup_days is not None:
        effective = max(0, n - int(warmup_days))
        info.n_effective_days = effective
        info.effective_start = (
            _fmt_date(prices.index[int(warmup_days)]) if effective > 0 else None
        )
    return info


def _fetch_prices(
    tickers: list[str],
    *,
    period: str,
    start_date: str | None,
    end_date: str | None,
):
    if start_date and end_date:
        return fetch_research_prices(
            tickers, period=period, start=start_date, end=end_date
        ), None
    return fetch_research_prices(tickers, period=period), period


def _trade_row(trade: TradeRecord | dict) -> TradeAuditRow:
    payload = trade.to_audit_dict() if isinstance(trade, TradeRecord) else dict(trade)
    if "return_" in payload and "return" not in payload:
        payload["return"] = payload.pop("return_")
    return TradeAuditRow.model_validate(payload)


def _signal_row(event) -> SignalEventRow:
    if hasattr(event, "to_audit_dict"):
        payload = event.to_audit_dict()
    elif hasattr(event, "model_dump"):
        payload = event.model_dump(mode="json")
    else:
        payload = dict(event)
    return SignalEventRow.model_validate(payload)


def _warmup_fetch_start(start_date: str, warmup_bars: int) -> str:
    """Calendar date early enough to hold ``warmup_bars`` trading days before start_date.

    252 trading days ≈ 365 calendar days; the extra fortnight absorbs holidays.
    """
    days = int(math.ceil(warmup_bars * 365 / 252)) + 14
    return (date.fromisoformat(start_date) - timedelta(days=days)).isoformat()


def _slice_from(frame, start: str | None):
    if frame is None or start is None:
        return frame
    return frame.loc[frame.index >= start]


def _backtest_window(prices, eval_prices, meta: dict, period_used: str | None, prefetched: bool) -> WindowInfo:
    warmup = meta.get("warmup")
    signal_start = meta.get("signal_start")
    effective = int((eval_prices.index >= signal_start).sum()) if signal_start else None
    return WindowInfo(
        start=_fmt_date(eval_prices.index.min()),
        end=_fmt_date(eval_prices.index.max()),
        n_days=int(len(eval_prices)),
        period_used=period_used,
        warmup_days=int(warmup) if warmup is not None else None,
        effective_start=signal_start if effective else None,
        n_effective_days=effective,
        history_start=_fmt_date(prices.index.min()),
        warmup_prefetched=prefetched,
    )


def _position_history(
    weights: object, cap: int = POSITION_CAP
) -> tuple[list[PositionPoint], bool]:
    """Exposure per ticker over time, thinned by *date* so the series still
    spans the whole window.

    Truncating the flat point list instead (the previous behaviour) returned a
    slice out of the middle of the backtest, which charts as a book that opens
    and closes positions it never had.
    """
    if weights is None or getattr(weights, "empty", True):
        return [], False

    n_dates = len(weights.index)
    n_cols = max(1, len(weights.columns))
    stride = max(1, math.ceil(n_dates / max(1, cap // n_cols)))

    points: list[PositionPoint] = []
    for i, (dt, row) in enumerate(weights.iterrows()):
        if i % stride and i != n_dates - 1:
            continue
        date = dt.strftime("%Y-%m-%d") if hasattr(dt, "strftime") else str(dt)[:10]
        for ticker, val in row.items():
            w = float(val or 0.0)
            if abs(w) < 1e-8:
                continue
            points.append(PositionPoint(date=date, ticker=str(ticker), weight=w))
    return points, stride > 1


def _validate_backtest_request(request: BacktestRequest) -> None:
    if request.side_mode is not None and request.side_mode not in {
        m.value for m in SideMode
    }:
        raise ValueError(
            f"Unknown side_mode {request.side_mode!r}. "
            f"Choose from {sorted(m.value for m in SideMode)}."
        )
    unknown = [n for n in request.baselines if n not in BASELINE_SIGNAL_FNS]
    if unknown:
        raise ValueError(
            f"Unknown baseline(s): {unknown}. Choose from {sorted(BASELINE_SIGNAL_FNS)}."
        )
    if request.include_baselines and not request.baselines:
        raise ValueError("include_baselines is on but no baselines were selected.")


def run_backtest(request: BacktestRequest) -> BacktestResponse:
    _validate_backtest_request(request)
    tickers = request.tickers or list(RESEARCH["tickers"][:6])
    horizons = list(request.horizons or HORIZONS)
    warmup_bars = int(request.warmup_bars or RESEARCH["warmup_bars"])
    use_dates = bool(request.start_date and request.end_date)
    prefetch = bool(request.warmup_prefetch if request.warmup_prefetch is not None else use_dates)
    fetch_start = (
        _warmup_fetch_start(request.start_date, warmup_bars) if prefetch else request.start_date
    )
    evaluation_start = request.start_date if prefetch else None

    ohlc = fetch_research_ohlc(
        tickers,
        period=request.period,
        start=fetch_start,
        end=request.end_date,
    )
    prices = ohlc.get("Close")
    period_used = None if use_dates else request.period
    if prices is None or prices.empty or len(prices) < 30:
        prices, period_used = _fetch_prices(
            tickers,
            period=request.period,
            start_date=fetch_start,
            end_date=request.end_date,
        )
        ohlc = {"Close": prices}

    coverage = assess_coverage(prices, tickers)
    warnings = [row.message for row in coverage if row.status is not CoverageStatus.ok]
    unusable = {row.ticker for row in coverage if not row.usable}
    usable = [t for t in prices.columns if t not in unusable]
    if not usable:
        raise NoMarketDataError(
            "None of the requested tickers has usable price data. "
            + " ".join(row.message for row in coverage),
            tickers=tickers,
        )
    if len(usable) != len(prices.columns):
        prices = prices[usable]
        ohlc = {field: frame.reindex(columns=usable) for field, frame in ohlc.items()}
    if unusable:
        log_event(
            logger,
            logging.WARNING,
            "tickers_excluded_from_backtest",
            kind="data_availability",
            excluded=sorted(unusable),
            kept=usable,
        )

    eval_prices = _slice_from(prices, evaluation_start)
    if prices.empty or len(prices) < 30 or eval_prices is None or len(eval_prices) < 20:
        raise ValueError("Not enough price history in the selected window (need ~30+ days).")

    run_id = make_run_id("bt")
    result = run_portfolio_backtest(
        prices,
        initial_capital=request.initial_capital,
        max_position=request.max_position,
        gross_exposure=request.gross_exposure,
        target_volatility=request.target_volatility,
        open_px=ohlc.get("Open"),
        high=ohlc.get("High"),
        low=ohlc.get("Low"),
        rebalance_every=request.rebalance_every,
        take_profit_pct=request.take_profit_pct,
        stop_loss_pct=request.stop_loss_pct,
        side_mode=request.side_mode,
        cost_bps=request.cost_bps,
        slippage_bps=request.slippage_bps,
        warmup=warmup_bars,
        horizons=horizons,
        horizon_rules=(
            {h: p.model_dump(exclude_none=True) for h, p in request.horizon_params.items()}
            if request.horizon_params is not None
            else None
        ),
        strategy_assignments=(
            {h: [s.model_dump() for s in sels] for h, sels in request.strategies.items()}
            if request.strategies is not None
            else None
        ),
        evaluation_start=evaluation_start,
        write_artifacts=True,
        run_id=run_id,
    )
    meta = result.meta or {}
    if int(meta.get("warmup") or warmup_bars) < warmup_bars:
        warnings.append(
            f"Warm-up of {warmup_bars} bars requested but only {len(prices)} bars were "
            f"available; the engine used {meta.get('warmup')}. Treat early signals with caution."
        )
    metrics = metrics_to_jsonable(
        compute_metrics(result.equity, result.returns, result.positions)
    )

    baselines: dict[str, MetricsBlock] = {}
    baseline_curves: dict[str, list[EquityPoint]] = {}
    baseline_results = {}
    if request.include_baselines:
        for name in request.baselines:
            try:
                br = run_baseline(
                    prices,
                    name,
                    initial_capital=request.initial_capital,
                    warmup=warmup_bars,
                    evaluation_start=evaluation_start,
                    open_px=ohlc.get("Open"),
                    high=ohlc.get("High"),
                    low=ohlc.get("Low"),
                )
                baseline_results[name] = br
                baselines[name] = _metrics_block(
                    metrics_to_jsonable(compute_metrics(br.equity, br.returns, br.positions))
                )
                baseline_curves[name] = _equity_points(br.equity, name)
            except (ValueError, KeyError) as exc:
                logger.warning("Baseline %s skipped: %s", name, exc)

    segments: dict = {}
    if request.include_segments:
        benchmark = None
        try:
            if use_dates:
                benchmark = fetch_benchmark(start=fetch_start, end=request.end_date)
            else:
                benchmark = fetch_benchmark(period=request.period)
            benchmark = benchmark.reindex(eval_prices.index).ffill().dropna()
        except (ValueError, ProviderError) as exc:
            logger.warning("Benchmark unavailable: %s", exc)
            benchmark = None

        include_industry = len(list(prices.columns)) <= 10
        report = build_report(
            result,
            benchmark=benchmark,
            baseline_results=baseline_results or None,
            include_industry=include_industry,
            title="control_panel_backtest",
        )
        segments = report.get("segments") or {}

    daily_ret = eval_prices.pct_change().dropna(how="all")
    risk_rows = evaluate_risk_methods(daily_ret)
    risk_models = [RiskComparisonRow.model_validate(r) for r in risk_rows]

    trades = [_trade_row(t) for t in (result.trades or [])]
    events = [_signal_row(e) for e in (result.signal_events or [])]
    trades_truncated = len(trades) > TRADE_CAP
    events_truncated = len(events) > SIGNAL_CAP
    coverage_rows = [TickerCoverageRow.model_validate(row.to_dict()) for row in coverage]
    integrity = meta.get("integrity") or {}
    diagnostics = BacktestDiagnostics.model_validate(
        {
            **(meta.get("diagnostics") or {}),
            "integrity_ok": integrity.get("ok"),
            "integrity_errors": list(integrity.get("errors") or [])[:20],
        }
    )

    extra = {
        "risk_comparison": [r.model_dump() for r in risk_models],
        "signal_events": [e.model_dump() for e in events],
        "n_signal_events": len(events),
        "label": "control_panel_backtest",
        "tickers": list(prices.columns),
        "data_coverage": [row.model_dump() for row in coverage_rows],
        "warnings": warnings,
        "request": request.model_dump(mode="json"),
    }
    artifacts = dict(result.artifact_paths or {})
    if not artifacts:
        artifacts = write_run_artifacts(
            run_id,
            trades=result.trades or [],
            config=result.trading_rules or {},
            extra=extra,
        )
    else:
        manifest_path = Path(artifacts.get("directory") or (REPORTS_DIR / run_id)) / "manifest.json"
        try:
            payload = json.loads(manifest_path.read_text()) if manifest_path.exists() else {}
            payload.update(extra)
            payload["run_id"] = run_id
            manifest_path.write_text(json.dumps(payload, indent=2, default=str))
        except OSError as exc:
            logger.warning("Could not update manifest: %s", exc)
        (REPORTS_DIR / run_id / "risk.json").write_text(
            json.dumps([r.model_dump() for r in risk_models], indent=2)
        )
        (REPORTS_DIR / run_id / "signals.json").write_text(
            json.dumps([e.model_dump() for e in events], indent=2)
        )

    rel_paths = {
        k: v
        for k, v in artifacts.items()
        if k != "directory" and isinstance(v, str)
    }

    positions, positions_downsampled = _position_history(result.weights_history)

    return BacktestResponse(
        tickers=list(prices.columns),
        initial_capital=request.initial_capital,
        window=_backtest_window(prices, eval_prices, meta, period_used, prefetch),
        research_windows=_research_windows(eval_prices),
        metrics=_metrics_block(metrics),
        baselines=baselines,
        equity_curve=_equity_points(result.equity, "strategy"),
        baseline_curves=baseline_curves,
        segments=segments,
        portfolios={},
        run_id=run_id,
        trading_rules=result.trading_rules or {},
        trades=trades[:TRADE_CAP],
        trades_truncated=trades_truncated,
        signal_events=events[:SIGNAL_CAP],
        signal_events_truncated=events_truncated,
        position_history=positions,
        position_history_downsampled=positions_downsampled,
        risk_comparison=risk_models,
        artifact_paths=rel_paths,
        data_coverage=coverage_rows,
        warnings=warnings,
        diagnostics=diagnostics,
        strategies=meta.get("strategies") or {},
    )


def get_backtest_trades(run_id: str) -> TradesResponse:
    rows = load_run_trades(run_id)
    return TradesResponse(run_id=run_id, trades=[_trade_row(r) for r in rows])


def get_backtest_audit(run_id: str) -> AuditResponse:
    manifest = load_run_manifest(run_id)
    trades = load_run_trades(run_id)
    signals_path = REPORTS_DIR / run_id / "signals.json"
    events: list[SignalEventRow] = []
    if signals_path.exists():
        raw = json.loads(signals_path.read_text())
        events = [_signal_row(e) for e in raw]
    config_path = REPORTS_DIR / run_id / "config.json"
    rules = json.loads(config_path.read_text()) if config_path.exists() else {}
    paths = manifest.get("paths") or {}
    return AuditResponse(
        run_id=run_id,
        trading_rules=rules,
        trades=[_trade_row(r) for r in trades],
        signal_events=events,
        artifact_paths={k: str(v) for k, v in paths.items()},
    )


def get_backtest_risk(run_id: str) -> RiskAuditResponse:
    path = REPORTS_DIR / run_id / "risk.json"
    if not path.exists():
        raise FileNotFoundError(f"No risk comparison for run_id={run_id!r}")
    rows = json.loads(path.read_text())
    return RiskAuditResponse(
        run_id=run_id,
        risk_comparison=[RiskComparisonRow.model_validate(r) for r in rows],
    )


def run_agent(request: AgentRequest) -> AgentResponse:
    if request.horizon not in HORIZONS:
        raise ValueError(f"Unknown horizon: {request.horizon}. Choose from {HORIZONS}.")

    tickers = request.tickers or list(RESEARCH["tickers"][:6])
    prices, period_used = _fetch_prices(
        tickers,
        period=request.period,
        start_date=request.start_date,
        end_date=request.end_date,
    )
    if prices.empty or len(prices) < 80:
        raise ValueError("Not enough price history for agent loop (need ~80+ days).")

    bench_sym = RESEARCH.get("benchmark") or "SPY"
    benchmark = None
    try:
        if request.start_date and request.end_date:
            benchmark = fetch_benchmark(
                symbol=bench_sym, start=request.start_date, end=request.end_date
            )
        else:
            benchmark = fetch_benchmark(symbol=bench_sym, period=request.period)
        benchmark = benchmark.reindex(prices.index).ffill().dropna()
    except Exception:
        try:
            if request.start_date and request.end_date:
                benchmark = fetch_benchmark(start=request.start_date, end=request.end_date)
            else:
                benchmark = fetch_benchmark(period=request.period)
            benchmark = benchmark.reindex(prices.index).ffill().dropna()
        except Exception:
            benchmark = None

    summary = run_horizon_agent(
        prices,
        horizon=request.horizon,
        n_iterations=request.n_iterations,
        initial_capital=request.initial_capital,
        benchmark=benchmark,
        use_llm=bool(os.environ.get("OPENAI_API_KEY")),
        seed_baselines=request.seed_baselines,
        as_of=request.end_date,
    )

    rw = None
    if summary.windows:
        def sw(block):
            if not block:
                return None
            return SplitWindow(
                start=block.get("start"),
                end=block.get("end"),
                n_days=block.get("n_days"),
            )
        rw = ResearchWindows(
            as_of=summary.windows.get("as_of"),
            train=sw(summary.windows.get("train")),
            val=sw(summary.windows.get("val")),
            test=sw(summary.windows.get("test")),
        )

    iterations = [
        AgentIteration(
            iteration=a.iteration,
            hypothesis=a.hypothesis.description,
            template=a.hypothesis.template,
            params={k: float(v) for k, v in (a.hypothesis.params or {}).items()},
            name=a.hypothesis.name or "",
            train_sharpe=(
                float(a.train_metrics["sharpe"])
                if a.train_metrics.get("sharpe") is not None
                else None
            ),
            val_sharpe=(
                float(a.val_metrics["sharpe"])
                if a.val_metrics.get("sharpe") is not None
                else None
            ),
            test_sharpe=(
                float(a.test_metrics["sharpe"])
                if a.test_metrics.get("sharpe") is not None
                else None
            ),
            utility=float(a.utility) if a.utility is not None else None,
            insights=a.insights or "",
            code_hash=a.code_hash or "",
            portfolios=(a.performance or {}).get("portfolios") or {},
            test_summary=(a.performance or {}).get("test_summary") or {},
            source=getattr(a.hypothesis, "source", "") or "",
        )
        for a in summary.iterations
    ]

    leaderboard = [
        LeaderboardRow(
            iteration=int(r.get("iteration") or 0),
            name=str(r.get("name") or ""),
            template=str(r.get("template") or ""),
            val_utility=(
                float(r["val_utility"]) if r.get("val_utility") is not None else None
            ),
            test_utility=(
                float(r["test_utility"]) if r.get("test_utility") is not None else None
            ),
            test_sharpe=(
                float(r["test_sharpe"]) if r.get("test_sharpe") is not None else None
            ),
            test_hit=float(r["test_hit"]) if r.get("test_hit") is not None else None,
            code_hash=str(r.get("code_hash") or ""),
        )
        for r in (summary.leaderboard or [])
    ]

    return AgentResponse(
        horizon=request.horizon,
        window=_window_from_prices(prices, period_used),
        research_windows=rw,
        tickers=list(prices.columns),
        run_dir=summary.run_dir,
        best_iteration=summary.best_iteration,
        best_test_sharpe=float(summary.best_test_sharpe)
        if summary.best_test_sharpe != float("-inf")
        else 0.0,
        best_test_utility=float(summary.best_test_utility)
        if summary.best_test_utility != float("-inf")
        else 0.0,
        iterations=iterations,
        leaderboard=leaderboard,
        utility_curve=summary.utility_curve or [],
        catalog_path=summary.catalog_path or "",
        n_iterations_requested=request.n_iterations,
        # Seeded baselines run in addition to the requested iterations, so the
        # returned list is longer than `n_iterations` and the UI must say why.
        n_seeded=max(0, len(iterations) - request.n_iterations),
    )


def get_meta() -> MetaResponse:
    """Describe the engine's real capabilities so the UI can render from them."""
    fields = [
        FieldSpec(
            name="initial_capital",
            label="Starting capital",
            kind="number",
            default=RESEARCH["initial_capital"],
            minimum=100.0,
            step=500.0,
            unit="$",
            help="Starting portfolio value for the equity curve and metrics.",
            modes=["backtest", "agent"],
        ),
        FieldSpec(
            name="max_position",
            label="Max position",
            kind="percent",
            default=0.15,
            minimum=0.01,
            maximum=1.0,
            step=0.01,
            help="Cap on any single name as a share of the book, before vol scaling.",
            modes=["backtest", "live"],
        ),
        FieldSpec(
            name="gross_exposure",
            label="Gross exposure",
            kind="percent",
            default=1.0,
            minimum=0.01,
            maximum=5.0,
            step=0.05,
            help="Sum of absolute weights after sizing. 100% ≈ fully invested.",
            modes=["backtest", "live"],
        ),
        FieldSpec(
            name="target_volatility",
            label="Target volatility",
            kind="percent",
            default=0.15,
            minimum=0.01,
            maximum=1.0,
            step=0.01,
            unit="annualized",
            help=(
                "Annualized risk the book is scaled toward. Scale-up is capped "
                "at 2× leverage."
            ),
            modes=["backtest", "live"],
        ),
        FieldSpec(
            name="take_profit_pct",
            label="Take profit",
            kind="percent",
            default=RESEARCH["take_profit_pct"],
            minimum=0.0,
            maximum=1.0,
            step=0.005,
            help="Exit a lot once it gains this much, checked against each bar's high.",
            modes=["backtest"],
        ),
        FieldSpec(
            name="stop_loss_pct",
            label="Stop loss",
            kind="percent",
            default=RESEARCH["stop_loss_pct"],
            minimum=0.0,
            maximum=1.0,
            step=0.005,
            help="Exit a lot once it loses this much, checked against each bar's low.",
            modes=["backtest"],
        ),
        FieldSpec(
            name="side_mode",
            label="Sides",
            kind="select",
            default=RESEARCH["side_mode"],
            choices=[m.value for m in SideMode],
            help="Long only, or long and short from negative conviction.",
            modes=["backtest"],
        ),
        FieldSpec(
            name="rebalance_every",
            label="Rebalance every",
            kind="integer",
            default=RESEARCH["rebalance_every"],
            minimum=1,
            maximum=63,
            step=1,
            unit="trading days",
            help="Trading days between portfolio rebalances.",
            modes=["backtest"],
        ),
        FieldSpec(
            name="cost_bps",
            label="Transaction cost",
            kind="number",
            default=RESEARCH["cost_bps"],
            minimum=0.0,
            maximum=200.0,
            step=0.5,
            unit="bps",
            help="Round-trip cost charged on traded notional.",
            modes=["backtest"],
        ),
        FieldSpec(
            name="slippage_bps",
            label="Slippage",
            kind="number",
            default=RESEARCH["slippage_bps"],
            minimum=0.0,
            maximum=200.0,
            step=0.5,
            unit="bps",
            help="Adverse fill assumption added on top of transaction cost.",
            modes=["backtest"],
        ),
        FieldSpec(
            name="warmup_bars",
            label="Warm-up",
            kind="integer",
            default=RESEARCH["warmup_bars"],
            minimum=20,
            maximum=756,
            step=1,
            unit="bars",
            help=(
                "Bars of a ticker's own price history required before its signals trade. "
                "Counted per ticker, so a recent listing waits for its own warm-up."
            ),
            modes=["backtest"],
        ),
        FieldSpec(
            name="n_iterations",
            label="Discovery loops",
            kind="integer",
            default=2,
            minimum=1,
            maximum=5,
            step=1,
            help="Hypotheses the agent proposes and tests, on top of any seeds.",
            modes=["agent"],
        ),
        FieldSpec(
            name="seed_baselines",
            label="Seed with baselines",
            kind="bool",
            default=True,
            help="Start the leaderboard with classic TA strategies to beat.",
            modes=["agent"],
        ),
    ]

    default_rules = default_trading_rules()
    strategies = [
        StrategyMeta.model_validate(d) for d in list_strategies() if d.get("family") != "test"
    ]
    horizon_defaults = []
    for horizon in HORIZONS:
        strategy = default_rules.strategy_for(horizon)
        horizon_defaults.append(
            HorizonDefault(
                horizon=horizon,
                holding_bars=default_rules.holding_bars(horizon),
                take_profit_pct=default_rules.take_profit_for(horizon),
                stop_loss_pct=default_rules.stop_loss_for(horizon),
                strategy_id=strategy.strategy_id,
                strategy_name=strategy.name,
                min_history=int(strategy.min_history),
            )
        )

    return MetaResponse(
        version=API_VERSION,
        strategies=strategies,
        horizon_defaults=horizon_defaults,
        exit_reasons=[LabelInfo(id=k, **v) for k, v in EXIT_REASON_INFO.items()],
        signal_statuses=[LabelInfo(id=k, **v) for k, v in SIGNAL_STATUS_INFO.items()],
        timing_notes=TIMING_NOTES,
        horizons=list(HORIZONS),
        baselines=sorted(BASELINE_SIGNAL_FNS),
        side_modes=[m.value for m in SideMode],
        periods=["1y", "2y", "3y", "5y", "10y", "max"],
        default_tickers={
            "live": list(TRADING["tickers"]),
            "backtest": list(RESEARCH["tickers"][:6]),
            "agent": list(RESEARCH["tickers"][:6]),
        },
        universe=list(NASDAQ_UNIVERSE),
        limits={
            "trade_cap": float(TRADE_CAP),
            "signal_cap": float(SIGNAL_CAP),
            "position_cap": float(POSITION_CAP),
            "min_backtest_days": 30.0,
            "min_agent_days": 80.0,
            "min_sample_days": float(MIN_SAMPLE_TRADING_DAYS),
            "warmup_bars": float(RESEARCH["warmup_bars"]),
            "min_warmup_bars": 20.0,
            "max_warmup_bars": 756.0,
            "max_tickers": 30.0,
            "min_window_calendar_days": 28.0,
            "max_leverage": 2.0,
        },
        fields=fields,
        llm_enabled=bool(os.environ.get("OPENAI_API_KEY")),
    )
