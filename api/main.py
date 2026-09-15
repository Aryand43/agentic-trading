"""FastAPI entrypoint. Run from repo root:

    uvicorn api.main:app --reload --port 8000

Error mapping
-------------
400  invalid input (malformed symbols, inconsistent configuration)
422  request schema validation failed, or the provider returned no usable data
503  the market data provider failed and no cache could stand in
500  anything else (logged with a traceback)
"""

from __future__ import annotations

import logging

from fastapi import FastAPI, HTTPException, Request
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware

from api.schemas import (
    AgentRequest,
    AgentResponse,
    AuditResponse,
    BacktestRequest,
    BacktestResponse,
    MetaResponse,
    RiskAuditResponse,
    RunRequest,
    RunResponse,
    TradesResponse,
)
from api.service import (
    API_VERSION,
    get_backtest_audit,
    get_backtest_risk,
    get_backtest_trades,
    get_meta,
    run_agent,
    run_backtest,
    run_pipeline,
)
from src.data.coverage import NoMarketDataError, ProviderError
from src.data.symbols import SymbolValidationError
from src.logging_utils import log_event

logger = logging.getLogger("api")

app = FastAPI(title="Agentic Trading API", version=API_VERSION)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:5174",
        "http://127.0.0.1:5174",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(RequestValidationError)
async def _log_request_validation(request: Request, exc: RequestValidationError):
    log_event(
        logger,
        logging.WARNING,
        "request_validation_failed",
        kind="invalid_input",
        path=request.url.path,
        errors=[{"loc": list(e.get("loc", [])), "msg": e.get("msg")} for e in exc.errors()],
    )
    return await request_validation_exception_handler(request, exc)


def http_error(exc: Exception, *, endpoint: str) -> HTTPException:
    """Translate a service exception into the documented status codes."""
    if isinstance(exc, HTTPException):
        return exc
    if isinstance(exc, SymbolValidationError):
        status, kind = 400, "invalid_input"
    elif isinstance(exc, NoMarketDataError):
        status, kind = 422, "data_availability"
    elif isinstance(exc, ProviderError):
        status, kind = 503, "provider"
    elif isinstance(exc, ValueError):
        status, kind = 400, "invalid_request"
    else:
        logger.exception("Unhandled error in %s", endpoint)
        status, kind = 500, "internal"
    log_event(
        logger,
        logging.WARNING if status < 500 else logging.ERROR,
        "request_failed",
        endpoint=endpoint,
        status=status,
        kind=kind,
        error=str(exc)[:500],
    )
    return HTTPException(status_code=status, detail=str(exc))


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok", "version": API_VERSION}


@app.get("/api/meta", response_model=MetaResponse)
def meta() -> MetaResponse:
    """Capabilities of this build — the control panel renders its inputs from this."""
    return get_meta()


@app.post("/api/run", response_model=RunResponse)
def run(request: RunRequest | None = None) -> RunResponse:
    try:
        return run_pipeline(request or RunRequest())
    except Exception as exc:
        raise http_error(exc, endpoint="run") from exc


@app.post("/api/backtest", response_model=BacktestResponse)
def backtest(request: BacktestRequest | None = None) -> BacktestResponse:
    try:
        return run_backtest(request or BacktestRequest())
    except Exception as exc:
        raise http_error(exc, endpoint="backtest") from exc


@app.post("/api/agent", response_model=AgentResponse)
def agent(request: AgentRequest | None = None) -> AgentResponse:
    try:
        return run_agent(request or AgentRequest())
    except Exception as exc:
        raise http_error(exc, endpoint="agent") from exc


@app.get("/api/backtest/{run_id}/trades", response_model=TradesResponse)
def backtest_trades(run_id: str) -> TradesResponse:
    try:
        return get_backtest_trades(run_id)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/backtest/{run_id}/audit", response_model=AuditResponse)
def backtest_audit(run_id: str) -> AuditResponse:
    try:
        return get_backtest_audit(run_id)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/backtest/{run_id}/risk", response_model=RiskAuditResponse)
def backtest_risk(run_id: str) -> RiskAuditResponse:
    try:
        return get_backtest_risk(run_id)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
