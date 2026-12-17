"""Sandboxed ngspice execution.

Each run gets a fresh private temp dir containing only ``circuit.cir``;
ngspice is started as ``ngspice -b -r out.raw circuit.cir`` with:

* ``cwd`` = the temp dir and an environment containing only ``PATH``,
  ``HOME=<tempdir>`` (no user ``.spiceinit``), ``SPICE_ASCIIRAWFILE=1`` and
  ``LC_ALL=C``; stdin is ``/dev/null``;
* its own session / process group, so timeouts and cancellation kill the whole
  group with SIGKILL;
* rlimits: RLIMIT_CPU (timeout + 2 s), RLIMIT_FSIZE (max output bytes),
  RLIMIT_NOFILE (64), RLIMIT_CORE (0) and, on Linux only, RLIMIT_AS.

ngspice may exit 0 even when an analysis fails, so success is decided from
the raw file (exists, parses, contains the expected plot) *and* the absence of
failure markers in the log. Results are never synthesized.
"""

from __future__ import annotations

import asyncio
import json
import logging
import math
import os
import re
import resource
import shutil
import signal
import subprocess
import sys
import tempfile
from collections.abc import Callable
from dataclasses import dataclass
from functools import partial
from pathlib import Path
from typing import Any, Literal

from .config import Settings
from .errors import ErrorCode, SimulationFailure, error_dict
from .ir import AnalysisSpec, TranAnalysis
from .rawparse import RawParseError, UnsupportedRawError, parse_raw, plot_vectors, select_plot

logger = logging.getLogger("circuitforge.simulation.runner")

CIRCUIT_FILE = "circuit.cir"
RAW_FILE = "out.raw"
NOFILE_LIMIT = 64
MAX_WARNINGS = 50
LOG_TAIL_CHARS = 4000
#: Warnings ngspice always emits because of choices this service makes.
_IGNORED_WARNINGS = {"Warning: Interpolated raw file data!"}

# --- log classification ------------------------------------------------------
# Markers that invalidate a run even if a raw file was written. A singular
# matrix is fatal even when ngspice "recovers" through its transient-op
# fallback: the DC solution of a floating node is arbitrary, not a real result.
_NETLIST_RE = re.compile(
    r"error on line|unknown model|unknown device|unable to find definition"
    r"|could not find a valid modelname|circuit not parsed",
    re.IGNORECASE,
)
_SINGULAR_RE = re.compile(r"singular matrix", re.IGNORECASE)
_SINGULAR_NODE_RE = re.compile(r"singular matrix:\s*check node\s+(\S+)", re.IGNORECASE)
_TIMESTEP_RE = re.compile(r"timestep too small", re.IGNORECASE)
_ABORT_RE = re.compile(r"simulation\(s\) aborted|simulation interrupted|^\s*error\b", re.IGNORECASE | re.MULTILINE)
# Markers that only explain a failure (ngspice prints them on the way to a
# successful gmin/source-stepping or transient-op solution too).
_CONVERGENCE_RE = re.compile(
    r"no convergence|iteration limit|gmin stepping failed|source stepping failed", re.IGNORECASE
)
_UNRECOGNIZED_RE = re.compile(r"unrecognized variable\s*-\s*(\S+)", re.IGNORECASE)

_MESSAGES: dict[ErrorCode, str] = {
    ErrorCode.NETLIST_ERROR: "ngspice rejected the netlist",
    ErrorCode.SINGULAR_MATRIX: (
        "The circuit matrix is singular: check for floating nodes, nodes connected only through "
        "capacitors or current sources, or loops of voltage sources/inductors"
    ),
    ErrorCode.TIMESTEP_TOO_SMALL: "The simulation failed: timestep too small",
    ErrorCode.NON_CONVERGENCE: "The simulation did not converge",
    ErrorCode.ENGINE_ERROR: "ngspice did not produce a valid result",
}


def classify_log(log: str) -> tuple[ErrorCode | None, ErrorCode | None]:
    """Return ``(fatal_code, explanatory_code)`` for an ngspice log."""
    fatal: ErrorCode | None = None
    if _NETLIST_RE.search(log):
        fatal = ErrorCode.NETLIST_ERROR
    elif _SINGULAR_RE.search(log):
        fatal = ErrorCode.SINGULAR_MATRIX
    elif _TIMESTEP_RE.search(log):
        fatal = ErrorCode.TIMESTEP_TOO_SMALL
    elif _ABORT_RE.search(log):
        fatal = ErrorCode.ENGINE_ERROR
    soft = ErrorCode.NON_CONVERGENCE if _CONVERGENCE_RE.search(log) else None
    return fatal, soft


def extract_warnings(log: str) -> list[str]:
    seen: dict[str, None] = {}
    for line in log.splitlines():
        text = line.strip()
        if text.startswith("Warning:") and text not in _IGNORED_WARNINGS:
            seen.setdefault(text[:500], None)
            if len(seen) >= MAX_WARNINGS:
                break
    return list(seen)


def _unrecognized_vectors(log: str) -> frozenset[str]:
    names: set[str] = set()
    for match in _UNRECOGNIZED_RE.finditer(log):
        raw = match.group(1).lower()
        names.update({raw, f"i({raw})", f"v({raw})"})
    return frozenset(names)


def _tail(text: str, limit: int = LOG_TAIL_CHARS) -> str:
    return text if len(text) <= limit else "...\n" + text[-limit:]


# --- engine detection --------------------------------------------------------

_VERSION_RE = re.compile(r"ngspice-([0-9][0-9A-Za-z.+_-]*)")


@dataclass(frozen=True, slots=True)
class EngineInfo:
    path: str | None
    version: str | None

    @property
    def available(self) -> bool:
        return self.version is not None


def detect_engine(path: str | None) -> EngineInfo:
    """Run ``ngspice -v`` (falling back to ``--version``) once to find the version."""
    if not path or not os.path.isfile(path) or not os.access(path, os.X_OK):
        return EngineInfo(path=path, version=None)
    with tempfile.TemporaryDirectory(prefix="cf-sim-probe-") as home:
        for flag in ("-v", "--version"):
            try:
                proc = subprocess.run(
                    [path, flag],
                    cwd=home,
                    env=_child_env(home, path),
                    stdin=subprocess.DEVNULL,
                    capture_output=True,
                    timeout=10,
                    check=False,
                )
            except (OSError, subprocess.SubprocessError) as exc:
                logger.warning("ngspice version probe failed: %s", exc)
                continue
            match = _VERSION_RE.search(proc.stdout.decode(errors="replace") + proc.stderr.decode(errors="replace"))
            if match:
                return EngineInfo(path=path, version=match.group(1))
    return EngineInfo(path=path, version=None)


# --- sandbox -----------------------------------------------------------------


def _child_env(home: str, ngspice_path: str) -> dict[str, str]:
    dirs = [os.path.dirname(ngspice_path), "/usr/bin", "/bin"]
    return {
        "PATH": ":".join(dict.fromkeys(d for d in dirs if d)),
        "HOME": home,
        "SPICE_ASCIIRAWFILE": "1",
        "LC_ALL": "C",
    }


def _set_limit(which: int, soft: int, hard: int | None = None) -> None:
    hard = soft if hard is None else hard
    _, cur_hard = resource.getrlimit(which)
    if cur_hard != resource.RLIM_INFINITY:
        hard = min(hard, cur_hard)
        soft = min(soft, hard)
    resource.setrlimit(which, (soft, hard))


def _apply_limits(cpu_seconds: int, fsize_bytes: int, as_bytes: int | None) -> None:  # pragma: no cover - runs in child
    """``preexec_fn``: runs in the forked child just before ``exec``."""
    _set_limit(resource.RLIMIT_CORE, 0)
    _set_limit(resource.RLIMIT_CPU, cpu_seconds, cpu_seconds + 1)
    _set_limit(resource.RLIMIT_FSIZE, fsize_bytes)
    _set_limit(resource.RLIMIT_NOFILE, NOFILE_LIMIT)
    if as_bytes is not None:
        _set_limit(resource.RLIMIT_AS, as_bytes)


def _kill_group(pid: int) -> None:
    try:
        os.killpg(pid, signal.SIGKILL)
    except (ProcessLookupError, PermissionError):
        pass


class _BoundedLog:
    """Keeps the first and last ``limit/2`` bytes of a stream."""

    def __init__(self, limit: int) -> None:
        self._half = max(1, limit // 2)
        self._head = bytearray()
        self._tail = bytearray()
        self._total = 0

    def feed(self, chunk: bytes) -> None:
        self._total += len(chunk)
        room = self._half - len(self._head)
        if room > 0:
            self._head += chunk[:room]
            chunk = chunk[room:]
        if chunk:
            self._tail += chunk
            if len(self._tail) > self._half:
                del self._tail[: len(self._tail) - self._half]

    def text(self) -> str:
        omitted = self._total - len(self._head) - len(self._tail)
        body = bytes(self._head)
        if omitted > 0:
            body += f"\n... [{omitted} bytes of output omitted] ...\n".encode()
        body += bytes(self._tail)
        return body.decode("utf-8", errors="replace")


async def _drain(stream: asyncio.StreamReader | None, sink: _BoundedLog) -> None:
    if stream is None:
        return
    while chunk := await stream.read(65536):
        sink.feed(chunk)


async def _reap(proc: asyncio.subprocess.Process, reader: asyncio.Task[None]) -> None:
    """Wait for the (already SIGKILLed) process and the log reader to finish."""
    if proc.returncode is None:
        await proc.wait()
    try:
        await asyncio.wait_for(reader, timeout=2)  # cancels the reader on timeout
    except TimeoutError:
        logger.warning("ngspice output pipe stayed open after the process exited")


# --- runner ------------------------------------------------------------------

RunStatus = Literal["succeeded", "failed", "timed_out"]


@dataclass(slots=True)
class RunOutcome:
    status: RunStatus
    log: str
    #: Serialized SimulationResultPayload (JSON bytes), set only on success.
    result_json: bytes | None = None
    error: dict[str, Any] | None = None


SpawnCallback = Callable[[int, str], None]


class NgspiceRunner:
    def __init__(self, settings: Settings, engine: EngineInfo) -> None:
        self.settings = settings
        self.engine = engine

    async def run(
        self,
        netlist: str,
        analysis: AnalysisSpec,
        timeout_s: float,
        on_spawn: SpawnCallback | None = None,
    ) -> RunOutcome:
        """Run one simulation. Cancelling the awaiting task kills ngspice and re-raises."""
        path = self.engine.path
        if not path or not os.path.isfile(path) or not os.access(path, os.X_OK):
            return _failed(
                ErrorCode.ENGINE_UNAVAILABLE,
                "ngspice is not available on the simulation server",
                f"NGSPICE_PATH={path!r} is not an executable file",
            )
        settings = self.settings
        workdir = tempfile.mkdtemp(prefix="cf-sim-", dir=settings.work_dir)
        try:
            Path(workdir, CIRCUIT_FILE).write_text(netlist, encoding="ascii")
            limits = partial(
                _apply_limits,
                int(math.ceil(timeout_s)) + 2,
                settings.max_output_bytes,
                settings.max_memory_bytes if sys.platform.startswith("linux") else None,
            )
            try:
                proc = await asyncio.create_subprocess_exec(
                    path,
                    "-b",
                    "-r",
                    RAW_FILE,
                    CIRCUIT_FILE,
                    cwd=workdir,
                    env=_child_env(workdir, path),
                    stdin=asyncio.subprocess.DEVNULL,
                    stdout=asyncio.subprocess.PIPE,
                    stderr=asyncio.subprocess.STDOUT,
                    start_new_session=True,
                    preexec_fn=limits,
                )
            except (FileNotFoundError, PermissionError) as exc:
                return _failed(ErrorCode.ENGINE_UNAVAILABLE, "ngspice could not be started", str(exc))
            except (OSError, subprocess.SubprocessError) as exc:
                return _failed(ErrorCode.ENGINE_ERROR, "ngspice could not be started", str(exc))

            if on_spawn is not None:
                on_spawn(proc.pid, workdir)
            log_sink = _BoundedLog(settings.max_log_bytes)
            reader = asyncio.create_task(_drain(proc.stdout, log_sink))
            timed_out = False
            try:
                try:
                    await asyncio.wait_for(proc.wait(), timeout=timeout_s)
                except TimeoutError:
                    timed_out = True
            finally:
                # Always kill the whole group: on timeout, on cancellation
                # (CancelledError keeps propagating after this block), and to
                # take down any stray children after a normal exit.
                _kill_group(proc.pid)
                await _reap(proc, reader)
            log = log_sink.text()
            if timed_out:
                return RunOutcome(
                    status="timed_out",
                    log=log,
                    error=error_dict(ErrorCode.TIMEOUT, f"Simulation exceeded the {timeout_s:g} s time limit"),
                )
            return await asyncio.to_thread(self._evaluate, workdir, proc.returncode, log, analysis, timeout_s)
        finally:
            shutil.rmtree(workdir, ignore_errors=True)

    def _evaluate(
        self, workdir: str, returncode: int | None, log: str, analysis: AnalysisSpec, timeout_s: float
    ) -> RunOutcome:
        try:
            result = self._evaluate_or_raise(workdir, returncode, log, analysis)
        except SimulationFailure as failure:
            status: RunStatus = "timed_out" if failure.code == ErrorCode.TIMEOUT else "failed"
            if failure.code == ErrorCode.TIMEOUT:
                failure.message = f"Simulation exceeded the {timeout_s:g} s CPU time limit"
            return RunOutcome(status=status, log=log, error=failure.to_dict())
        # Serialize here (worker thread): large transients are tens of MB of JSON.
        payload = json.dumps(result, allow_nan=False, separators=(",", ":")).encode()
        return RunOutcome(status="succeeded", log=log, result_json=payload)

    def _evaluate_or_raise(
        self, workdir: str, returncode: int | None, log: str, analysis: AnalysisSpec
    ) -> dict[str, Any]:
        max_bytes = self.settings.max_output_bytes
        raw_path = Path(workdir, RAW_FILE)
        raw_size = raw_path.stat().st_size if raw_path.is_file() else None

        if returncode == -signal.SIGXFSZ or (raw_size is not None and raw_size >= max_bytes):
            raise SimulationFailure(
                ErrorCode.OUTPUT_TOO_LARGE,
                f"Simulation output exceeds the {max_bytes} byte limit",
                "reduce tstop/tstep, the sweep size or the number of saved vectors",
            )
        if returncode == -signal.SIGXCPU:
            raise SimulationFailure(ErrorCode.TIMEOUT, "CPU time limit exceeded")
        if returncode is not None and returncode < 0:
            raise SimulationFailure(
                ErrorCode.ENGINE_ERROR,
                f"ngspice was terminated by signal {-returncode}",
                _tail(log),
            )

        fatal, soft = classify_log(log)
        problem: str | None = None
        plot = None
        if raw_size is None:
            problem = "ngspice did not write a raw output file"
        else:
            try:
                text = raw_path.read_text(encoding="ascii", errors="replace")
                plot = select_plot(parse_raw(text), analysis.type)
            except UnsupportedRawError as exc:
                raise SimulationFailure(ErrorCode.ENGINE_ERROR, str(exc)) from exc
            except RawParseError as exc:
                problem = str(exc)

        if plot is not None and plot.point_count == 0:
            problem, plot = "ngspice wrote no data points", None
        if plot is not None and isinstance(analysis, TranAnalysis):
            last_t = plot.columns[0][-1]
            if last_t < analysis.tstop - max(0.5 * analysis.tstep, 1e-9 * analysis.tstop):
                problem, plot = f"transient analysis stopped early at t={last_t:g} s", None
        if returncode not in (0, None) and problem is None:
            problem = f"ngspice exited with status {returncode}"

        if plot is not None and fatal is None and problem is None:
            try:
                vectors = plot_vectors(plot, analysis.type, _unrecognized_vectors(log))
            except RawParseError as exc:
                problem = str(exc)
            else:
                warnings = extract_warnings(log) + vectors.omitted
                return {
                    "analysis": analysis.type,
                    "plotName": plot.plotname,
                    "pointCount": plot.point_count,
                    "independentVector": vectors.independent_vector,
                    "vectors": vectors.vectors,
                    "engine": {"name": "ngspice", "version": self.engine.version or "unknown"},
                    "warnings": warnings,
                }

        code = fatal or soft or ErrorCode.ENGINE_ERROR
        message = _MESSAGES.get(code, _MESSAGES[ErrorCode.ENGINE_ERROR])
        if code == ErrorCode.SINGULAR_MATRIX:
            nodes = list(dict.fromkeys(m.group(1) for m in _SINGULAR_NODE_RE.finditer(log)))
            if nodes:
                message += f" (ngspice reports: check node {', '.join(nodes[:5])})"
        detail = _tail(log)
        if problem:
            detail = f"{problem}\n--- ngspice output (tail) ---\n{detail}"
        raise SimulationFailure(code, message, detail)


def _failed(code: ErrorCode, message: str, detail: str | None = None) -> RunOutcome:
    return RunOutcome(status="failed", log="", error=error_dict(code, message, detail))
