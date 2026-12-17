"""Job queue.

:class:`JobManager` is the interface the HTTP layer uses; the MVP
implementation is :class:`InMemoryJobManager` (asyncio queue + bounded worker
pool inside this process). A Redis/Celery-backed manager can replace it
without changing the API as long as it implements the same methods.
"""

from __future__ import annotations

import abc
import asyncio
import logging
import time
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, Literal, TypedDict

from .config import Settings
from .errors import ErrorCode, error_dict
from .ir import AnalysisSpec
from .runner import NgspiceRunner

logger = logging.getLogger("circuitforge.simulation.jobs")

JobStatus = Literal["queued", "running", "succeeded", "failed", "cancelled", "timed_out"]
TERMINAL_JOB_STATUSES: frozenset[str] = frozenset({"succeeded", "failed", "cancelled", "timed_out"})


class EngineJobView(TypedDict):
    id: str
    status: JobStatus
    createdAt: str
    startedAt: str | None
    finishedAt: str | None
    netlist: str
    log: str
    error: dict[str, Any] | None


class QueueFullError(Exception):
    pass


def utc_iso(ts: datetime | None) -> str | None:
    """ISO-8601 UTC with millisecond precision and ``Z`` (same as JS ``toISOString()``)."""
    if ts is None:
        return None
    return ts.astimezone(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _now() -> datetime:
    return datetime.now(UTC)


@dataclass(eq=False, slots=True)
class Job:
    id: str
    netlist: str
    analysis: AnalysisSpec
    timeout_s: float
    created_at: datetime
    status: JobStatus = "queued"
    started_at: datetime | None = None
    finished_at: datetime | None = None
    finished_monotonic: float | None = None
    log: str = ""
    error: dict[str, Any] | None = None
    #: Pre-serialized SimulationResultPayload JSON (served as-is).
    result_json: bytes | None = None
    # Internal bookkeeping (not part of the view).
    pid: int | None = None
    workdir: str | None = None
    cancel_requested: bool = False
    task: asyncio.Task[Any] | None = None

    @property
    def terminal(self) -> bool:
        return self.status in TERMINAL_JOB_STATUSES

    def view(self) -> EngineJobView:
        return {
            "id": self.id,
            "status": self.status,
            "createdAt": utc_iso(self.created_at) or "",
            "startedAt": utc_iso(self.started_at),
            "finishedAt": utc_iso(self.finished_at),
            "netlist": self.netlist,
            "log": self.log,
            "error": self.error,
        }


class JobManager(abc.ABC):
    """Interface between the HTTP API and the job backend."""

    @abc.abstractmethod
    async def start(self) -> None: ...

    @abc.abstractmethod
    async def stop(self) -> None: ...

    @abc.abstractmethod
    def submit(self, netlist: str, analysis: AnalysisSpec, timeout_s: float) -> Job:
        """Enqueue a job; raises :class:`QueueFullError` when the queue is full."""

    @abc.abstractmethod
    def get(self, job_id: str) -> Job | None: ...

    @abc.abstractmethod
    async def cancel(self, job_id: str) -> Job | None:
        """Cancel a queued or running job (no-op for finished jobs); ``None`` if unknown."""


class InMemoryJobManager(JobManager):
    def __init__(self, settings: Settings, runner: NgspiceRunner) -> None:
        self.settings = settings
        self.runner = runner
        self._jobs: dict[str, Job] = {}
        self._queue: asyncio.Queue[str] = asyncio.Queue()
        self._queued = 0
        self._workers: list[asyncio.Task[None]] = []
        self._janitor: asyncio.Task[None] | None = None

    # -- lifecycle ------------------------------------------------------------

    async def start(self) -> None:
        self._workers = [
            asyncio.create_task(self._worker(i), name=f"sim-worker-{i}")
            for i in range(self.settings.max_concurrency)
        ]
        self._janitor = asyncio.create_task(self._janitor_loop(), name="sim-janitor")

    async def stop(self) -> None:
        tasks = [*self._workers, *([self._janitor] if self._janitor else [])]
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        self._workers, self._janitor = [], None
        for job in self._jobs.values():
            if not job.terminal:
                self._finish(job, "cancelled", error_dict(ErrorCode.CANCELLED, "Simulation service shut down"))

    # -- API ------------------------------------------------------------------

    def submit(self, netlist: str, analysis: AnalysisSpec, timeout_s: float) -> Job:
        if self._queued >= self.settings.max_queued:
            raise QueueFullError(f"simulation queue is full ({self.settings.max_queued} queued jobs)")
        job = Job(id=str(uuid.uuid4()), netlist=netlist, analysis=analysis, timeout_s=timeout_s, created_at=_now())
        self._jobs[job.id] = job
        self._queued += 1
        self._queue.put_nowait(job.id)
        return job

    def get(self, job_id: str) -> Job | None:
        return self._jobs.get(job_id)

    async def cancel(self, job_id: str) -> Job | None:
        job = self._jobs.get(job_id)
        if job is None or job.terminal:
            return job
        if job.status == "queued":
            self._finish(job, "cancelled", error_dict(ErrorCode.CANCELLED, "Job was cancelled"))
            return job
        job.cancel_requested = True
        task = job.task
        if task is not None and not task.done():
            task.cancel()
            # The runner kills the process group and re-raises; wait for it.
            await asyncio.wait({task}, timeout=5)
        if task is None or task.cancelled():
            self._finish(job, "cancelled", error_dict(ErrorCode.CANCELLED, "Job was cancelled"))
        return job

    # -- internals ------------------------------------------------------------

    def _finish(self, job: Job, status: JobStatus, error: dict[str, Any] | None = None) -> None:
        if job.terminal:
            return
        if job.status == "queued":
            self._queued -= 1
        job.status = status
        job.error = error
        job.finished_at = _now()
        job.finished_monotonic = time.monotonic()
        job.task = None

    async def _worker(self, index: int) -> None:
        while True:
            job_id = await self._queue.get()
            job = self._jobs.get(job_id)
            if job is None or job.status != "queued":
                continue  # cancelled (or expired) while queued
            self._queued -= 1
            job.status = "running"
            job.started_at = _now()

            def on_spawn(pid: int, workdir: str, job: Job = job) -> None:
                job.pid, job.workdir = pid, workdir

            task = asyncio.create_task(self.runner.run(job.netlist, job.analysis, job.timeout_s, on_spawn))
            job.task = task
            try:
                outcome = await task
            except asyncio.CancelledError:
                self._finish(job, "cancelled", error_dict(ErrorCode.CANCELLED, "Job was cancelled"))
                current = asyncio.current_task()
                if current is not None and current.cancelling():
                    raise  # the worker itself is shutting down
                continue
            except Exception:
                logger.exception("simulation job %s crashed", job.id)
                self._finish(job, "failed", error_dict(ErrorCode.ENGINE_ERROR, "Internal error while running the simulation"))
                continue
            job.log = outcome.log
            job.result_json = outcome.result_json
            self._finish(job, outcome.status, outcome.error)

    async def _janitor_loop(self) -> None:
        interval = max(0.05, min(60.0, self.settings.job_ttl_s / 4))
        while True:
            await asyncio.sleep(interval)
            self.expire()

    def expire(self, now: float | None = None) -> int:
        """Drop finished jobs older than the TTL; returns how many were removed."""
        now = time.monotonic() if now is None else now
        ttl = self.settings.job_ttl_s
        stale = [
            job_id
            for job_id, job in self._jobs.items()
            if job.terminal and job.finished_monotonic is not None and now - job.finished_monotonic > ttl
        ]
        for job_id in stale:
            del self._jobs[job_id]
        return len(stale)
