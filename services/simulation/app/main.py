"""FastAPI application: typed IR in, ngspice results out.

Endpoints (all except ``/healthz`` require ``Authorization: Bearer <SIMULATION_SERVICE_TOKEN>``)::

    GET  /healthz
    POST /v1/netlist              {"ir": CircuitIR}                     -> {"netlist": str}
    POST /v1/jobs                 {"ir": CircuitIR, "timeoutSeconds"?}  -> 202 EngineJobView
    GET  /v1/jobs/{id}                                                  -> EngineJobView
    GET  /v1/jobs/{id}/result                                           -> SimulationResultPayload | 409
    POST /v1/jobs/{id}/cancel                                           -> EngineJobView
    GET  /v1/firmware/toolchains                                        -> toolchain availability
    POST /v1/firmware/builds      FirmwareBuildRequest                  -> build result (200 even when
                                                                           the sources don't compile)

Errors are always ``{"error": {"code", "message", "detail"?}}``.
"""

from __future__ import annotations

import asyncio
import hmac
import os
import tempfile
import json
import logging
from collections.abc import AsyncIterator, Awaitable, Callable, MutableMapping
from contextlib import asynccontextmanager
from typing import Annotated, Any

from fastapi import Depends, FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, Response
from pydantic import Field
from starlette.exceptions import HTTPException as StarletteHTTPException

from .config import ConfigError, Settings
from .errors import ApiError, ErrorCode, HttpErrorCode, error_dict
from .firmware import FirmwareBuilder, FirmwareBuildRequest, Toolchain, detect_toolchain
from .ir import CircuitIR, StrictModel
from .jobs import EngineJobView, InMemoryJobManager, Job, JobManager, QueueFullError
from .netlist import render_netlist
from .runner import EngineInfo, NgspiceRunner, detect_engine

logger = logging.getLogger("circuitforge.simulation")

DEFAULT_MAX_BODY_BYTES = 2 * 1024 * 1024


# --- request bodies -------------------------------------------------------------


class NetlistRequest(StrictModel):
    ir: CircuitIR


class JobCreateRequest(StrictModel):
    ir: CircuitIR
    #: Wall-clock limit for this job; defaults to SIM_DEFAULT_TIMEOUT_S, capped at SIM_MAX_TIMEOUT_S.
    timeoutSeconds: Annotated[float, Field(gt=0)] | None = None


# --- body size limit -------------------------------------------------------------

Scope = MutableMapping[str, Any]
Message = MutableMapping[str, Any]
Receive = Callable[[], Awaitable[Message]]
Send = Callable[[Message], Awaitable[None]]
ASGIApp = Callable[[Scope, Receive, Send], Awaitable[None]]


class _BodyTooLarge(StarletteHTTPException):
    def __init__(self, limit: int) -> None:
        super().__init__(status_code=413, detail=f"Request body exceeds {limit} bytes")


class BodySizeLimitMiddleware:
    """Rejects request bodies larger than ``settings.max_body_bytes`` with 413."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        settings: Settings | None = getattr(scope["app"].state, "settings", None) if "app" in scope else None
        limit = settings.max_body_bytes if settings else DEFAULT_MAX_BODY_BYTES
        for key, value in scope.get("headers", []):
            if key == b"content-length":
                try:
                    declared = int(value)
                except ValueError:
                    declared = limit + 1
                if declared > limit:
                    body = json.dumps(
                        {"error": error_dict(HttpErrorCode.PAYLOAD_TOO_LARGE, f"Request body exceeds {limit} bytes")}
                    ).encode()
                    await send(
                        {
                            "type": "http.response.start",
                            "status": 413,
                            "headers": [(b"content-type", b"application/json"), (b"content-length", str(len(body)).encode())],
                        }
                    )
                    await send({"type": "http.response.body", "body": body})
                    return
        received = 0

        async def limited_receive() -> Message:
            nonlocal received
            message = await receive()
            if message["type"] == "http.request":
                received += len(message.get("body", b""))
                if received > limit:
                    raise _BodyTooLarge(limit)  # FastAPI re-raises HTTPExceptions from body reading
            return message

        await self.app(scope, limited_receive, send)


# --- helpers ---------------------------------------------------------------------


def _settings(request: Request) -> Settings:
    return request.app.state.settings


def _jobs(request: Request) -> JobManager:
    return request.app.state.jobs


async def require_auth(request: Request) -> None:
    settings = _settings(request)
    if not settings.auth_enabled:
        return
    assert settings.token is not None
    scheme, _, token = request.headers.get("authorization", "").partition(" ")
    ok = scheme.lower() == "bearer" and hmac.compare_digest(token.strip().encode(), settings.token.encode())
    if not ok:
        raise ApiError(
            401, HttpErrorCode.UNAUTHORIZED, "Missing or invalid bearer token", headers={"WWW-Authenticate": "Bearer"}
        )


def _get_job(request: Request, job_id: str) -> Job:
    job = _jobs(request).get(job_id)
    if job is None:
        raise ApiError(404, HttpErrorCode.NOT_FOUND, "Unknown job id")
    return job


def _loc(parts: tuple[Any, ...] | list[Any]) -> str:
    out = ""
    for part in parts:
        if isinstance(part, int):
            out += f"[{part}]"
        else:
            text = str(part)[:64]
            out += f".{text}" if out else text
    return out or "body"


def _validation_payload(exc: RequestValidationError, subject: str = "circuit IR", code: str = ErrorCode.INVALID_IR) -> dict[str, Any]:
    errors = []
    for err in exc.errors():
        loc = list(err.get("loc", ()))
        if loc and loc[0] == "body":
            loc = loc[1:]
        errors.append({"loc": [p if isinstance(p, int) else str(p)[:64] for p in loc], "msg": err.get("msg", ""), "type": err.get("type", "")})
    first = errors[0] if errors else {"loc": [], "msg": "invalid request"}
    message = f"Invalid {subject}: {_loc(first['loc'])}: {first['msg']}"
    if len(errors) > 1:
        message += f" (and {len(errors) - 1} more)"
    return {"error": error_dict(code, message, json.dumps(errors[:50]))}


_STATUS_CODES = {
    401: HttpErrorCode.UNAUTHORIZED,
    404: HttpErrorCode.NOT_FOUND,
    405: HttpErrorCode.METHOD_NOT_ALLOWED,
    413: HttpErrorCode.PAYLOAD_TOO_LARGE,
}


# --- application -------------------------------------------------------------------


class FirmwareService:
    """Firmware builder plus admission control (concurrency slots and a bounded wait)."""

    def __init__(self, settings: Settings, toolchain: Toolchain) -> None:
        self.toolchain = toolchain
        self.settings = settings
        cache = settings.firmware_cache_dir or os.path.join(settings.work_dir or tempfile.gettempdir(), "circuitforge-firmware-cache")
        self.builder = FirmwareBuilder(
            toolchain, work_dir=settings.work_dir, cache_dir=cache, max_log_bytes=settings.max_log_bytes, max_output_bytes=settings.max_output_bytes
        )
        self.slots = asyncio.Semaphore(settings.firmware_max_concurrency)
        self.waiting = 0


def create_app(settings: Settings | None = None, toolchain: Toolchain | None = None) -> FastAPI:
    """Build the app. Settings (and the firmware toolchain) are read from the environment at startup when not given."""

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        try:
            effective = settings or Settings.from_env()
        except ConfigError as exc:
            logger.error("refusing to start: %s", exc)
            raise
        if not effective.auth_enabled:
            logger.warning("SIM_ALLOW_INSECURE_DEV=1: authentication is DISABLED (development only)")
        engine = await asyncio.to_thread(detect_engine, effective.ngspice_path)
        if engine.available:
            logger.info("ngspice %s at %s", engine.version, engine.path)
        else:
            logger.warning("ngspice not available (NGSPICE_PATH=%r); jobs will fail with ENGINE_UNAVAILABLE", engine.path)
        manager = InMemoryJobManager(effective, NgspiceRunner(effective, engine))
        tools = toolchain or await asyncio.to_thread(detect_toolchain)
        for lang in ("arduino", "avr-c"):
            ok, reason = tools.availability(lang)  # type: ignore[arg-type]
            if ok:
                logger.info("firmware %s builds: %s (sandbox: %s)", lang, tools.version(lang), tools.sandbox)  # type: ignore[arg-type]
            else:
                logger.warning("firmware %s builds unavailable: %s", lang, reason)
        app.state.firmware = FirmwareService(effective, tools)
        app.state.settings = effective
        app.state.engine = engine
        app.state.jobs = manager
        await manager.start()
        try:
            yield
        finally:
            await manager.stop()

    app = FastAPI(
        title="CircuitForge simulation service",
        version="0.1.0",
        lifespan=lifespan,
        docs_url=None,
        redoc_url=None,
    )
    app.add_middleware(BodySizeLimitMiddleware)

    @app.exception_handler(ApiError)
    async def _api_error(_: Request, exc: ApiError) -> JSONResponse:
        return JSONResponse(exc.body(), status_code=exc.status_code, headers=exc.headers)

    @app.exception_handler(RequestValidationError)
    async def _invalid(request: Request, exc: RequestValidationError) -> JSONResponse:
        if request.url.path.startswith("/v1/firmware"):
            return JSONResponse(_validation_payload(exc, "firmware build request", "INVALID_REQUEST"), status_code=422)
        return JSONResponse(_validation_payload(exc), status_code=422)

    @app.exception_handler(StarletteHTTPException)
    async def _http(_: Request, exc: StarletteHTTPException) -> JSONResponse:
        code = _STATUS_CODES.get(exc.status_code, HttpErrorCode.HTTP_ERROR)
        return JSONResponse(
            {"error": error_dict(code, str(exc.detail))}, status_code=exc.status_code, headers=exc.headers
        )

    @app.exception_handler(Exception)
    async def _crash(_: Request, exc: Exception) -> JSONResponse:
        logger.exception("unhandled error", exc_info=exc)
        return JSONResponse({"error": error_dict(HttpErrorCode.INTERNAL_ERROR, "Internal server error")}, status_code=500)

    @app.get("/healthz")
    async def healthz(request: Request) -> dict[str, Any]:
        engine: EngineInfo = request.app.state.engine
        tools: Toolchain = request.app.state.firmware.toolchain
        firmware = {lang: tools.availability(lang)[0] for lang in ("arduino", "avr-c")}  # type: ignore[arg-type]
        return {"status": "ok", "ngspice": {"available": engine.available, "version": engine.version}, "firmware": firmware}

    authed = [Depends(require_auth)]

    @app.post("/v1/netlist", dependencies=authed)
    async def netlist(body: NetlistRequest) -> dict[str, str]:
        return {"netlist": await asyncio.to_thread(render_netlist, body.ir)}

    @app.post("/v1/jobs", status_code=202, dependencies=authed)
    async def create_job(body: JobCreateRequest, request: Request) -> EngineJobView:
        settings_ = _settings(request)
        timeout = min(body.timeoutSeconds or settings_.default_timeout_s, settings_.max_timeout_s)
        # Off the event loop: a large PWL renders in ~0.1 s per 200k pairs.
        text = await asyncio.to_thread(render_netlist, body.ir)
        try:
            job = _jobs(request).submit(text, body.ir.analysis, timeout)
        except QueueFullError as exc:
            raise ApiError(429, ErrorCode.QUEUE_FULL, "The simulation queue is full; retry later", str(exc)) from exc
        return job.view()

    @app.get("/v1/jobs/{job_id}", dependencies=authed)
    async def get_job(job_id: str, request: Request) -> EngineJobView:
        return _get_job(request, job_id).view()

    @app.get("/v1/jobs/{job_id}/result", dependencies=authed)
    async def get_result(job_id: str, request: Request) -> Response:
        job = _get_job(request, job_id)
        if job.status == "succeeded" and job.result_json is not None:
            return Response(job.result_json, media_type="application/json")
        if not job.terminal:
            raise ApiError(409, HttpErrorCode.JOB_NOT_FINISHED, f"Job is {job.status}", f"status={job.status}")
        error = job.error or error_dict(ErrorCode.ENGINE_ERROR, f"Job {job.status}")
        return JSONResponse({"error": error}, status_code=409)

    @app.post("/v1/jobs/{job_id}/cancel", dependencies=authed)
    async def cancel_job(job_id: str, request: Request) -> EngineJobView:
        _get_job(request, job_id)
        job = await _jobs(request).cancel(job_id)
        if job is None:  # expired in between
            raise ApiError(404, HttpErrorCode.NOT_FOUND, "Unknown job id")
        return job.view()

    @app.get("/v1/firmware/toolchains", dependencies=authed)
    async def firmware_toolchains(request: Request) -> dict[str, Any]:
        return request.app.state.firmware.toolchain.describe()

    @app.post("/v1/firmware/builds", dependencies=authed)
    async def firmware_build(body: FirmwareBuildRequest, request: Request) -> dict[str, Any]:
        service: FirmwareService = request.app.state.firmware
        if service.waiting >= service.settings.firmware_max_queued:
            raise ApiError(429, ErrorCode.QUEUE_FULL, "Too many firmware builds are waiting; retry later")
        service.waiting += 1
        try:
            await service.slots.acquire()
        finally:
            service.waiting -= 1
        try:
            result = await service.builder.build(body, service.settings.firmware_timeout_s)
        finally:
            service.slots.release()
        return result.to_dict()

    return app


app = create_app()
