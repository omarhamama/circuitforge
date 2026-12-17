"""Service configuration, read from environment variables."""

from __future__ import annotations

import os
import shutil
from collections.abc import Mapping
from dataclasses import dataclass

MIB = 1024 * 1024


class ConfigError(RuntimeError):
    """Invalid or missing configuration; the service refuses to start."""


@dataclass(frozen=True, slots=True)
class Settings:
    #: Bearer token required on every endpoint except /healthz. ``None`` only
    #: when ``allow_insecure_dev`` is set (then auth is disabled).
    token: str | None
    allow_insecure_dev: bool = False
    #: Absolute path of the ngspice executable (``None`` -> engine unavailable).
    ngspice_path: str | None = None
    max_concurrency: int = 2
    max_queued: int = 100
    job_ttl_s: float = 3600.0
    default_timeout_s: float = 20.0
    max_timeout_s: float = 60.0
    max_body_bytes: int = 2 * MIB
    #: Cap on the raw output file (enforced with RLIMIT_FSIZE and a size check).
    max_output_bytes: int = 64 * MIB
    #: Cap on the captured ngspice stdout/stderr kept in the job log.
    max_log_bytes: int = 64 * 1024
    #: RLIMIT_AS for ngspice on Linux (ignored on macOS).
    max_memory_bytes: int = 1024 * MIB
    #: Parent directory for per-job temp dirs (``None`` -> system temp dir).
    work_dir: str | None = None
    #: Wall-clock limit for one firmware build (the first Arduino build compiles the core).
    firmware_timeout_s: float = 90.0
    firmware_max_concurrency: int = 2
    #: Builds waiting for a slot before new ones get 429.
    firmware_max_queued: int = 8
    #: Shared cache of compiled Arduino cores (``None`` -> <temp>/circuitforge-firmware-cache).
    firmware_cache_dir: str | None = None

    def __post_init__(self) -> None:
        if not self.token and not self.allow_insecure_dev:
            raise ConfigError(
                "SIMULATION_SERVICE_TOKEN is required "
                "(set SIM_ALLOW_INSECURE_DEV=1 to run without auth for local development only)"
            )
        for name in (
            "max_concurrency",
            "max_queued",
            "max_body_bytes",
            "max_output_bytes",
            "max_log_bytes",
            "max_memory_bytes",
            "firmware_max_concurrency",
            "firmware_max_queued",
        ):
            if getattr(self, name) < 1:
                raise ConfigError(f"{name} must be >= 1")
        for name in ("job_ttl_s", "default_timeout_s", "max_timeout_s", "firmware_timeout_s"):
            if not getattr(self, name) > 0:
                raise ConfigError(f"{name} must be > 0")
        if self.default_timeout_s > self.max_timeout_s:
            raise ConfigError("SIM_DEFAULT_TIMEOUT_S must not exceed SIM_MAX_TIMEOUT_S")

    @property
    def auth_enabled(self) -> bool:
        return bool(self.token)

    @classmethod
    def from_env(cls, env: Mapping[str, str] | None = None) -> Settings:
        env = os.environ if env is None else env
        token = (env.get("SIMULATION_SERVICE_TOKEN") or "").strip() or None
        ngspice = (env.get("NGSPICE_PATH") or "").strip() or shutil.which("ngspice")
        return cls(
            token=token,
            allow_insecure_dev=_bool(env, "SIM_ALLOW_INSECURE_DEV"),
            ngspice_path=ngspice,
            max_concurrency=_int(env, "SIM_MAX_CONCURRENCY", 2),
            max_queued=_int(env, "SIM_MAX_QUEUED", 100),
            job_ttl_s=_float(env, "SIM_JOB_TTL_S", 3600.0),
            default_timeout_s=_float(env, "SIM_DEFAULT_TIMEOUT_S", 20.0),
            max_timeout_s=_float(env, "SIM_MAX_TIMEOUT_S", 60.0),
            max_body_bytes=_int(env, "SIM_MAX_BODY_BYTES", 2 * MIB),
            max_output_bytes=_int(env, "SIM_MAX_OUTPUT_BYTES", 64 * MIB),
            max_log_bytes=_int(env, "SIM_MAX_LOG_BYTES", 64 * 1024),
            max_memory_bytes=_int(env, "SIM_MAX_MEMORY_BYTES", 1024 * MIB),
            work_dir=(env.get("SIM_WORK_DIR") or "").strip() or None,
            firmware_timeout_s=_float(env, "FIRMWARE_TIMEOUT_S", 90.0),
            firmware_max_concurrency=_int(env, "FIRMWARE_MAX_CONCURRENCY", 2),
            firmware_max_queued=_int(env, "FIRMWARE_MAX_QUEUED", 8),
            firmware_cache_dir=(env.get("FIRMWARE_CACHE_DIR") or "").strip() or None,
        )


def _bool(env: Mapping[str, str], key: str) -> bool:
    return (env.get(key) or "").strip().lower() in {"1", "true", "yes", "on"}


def _int(env: Mapping[str, str], key: str, default: int) -> int:
    raw = (env.get(key) or "").strip()
    if not raw:
        return default
    try:
        return int(raw)
    except ValueError as exc:
        raise ConfigError(f"{key} must be an integer, got {raw!r}") from exc


def _float(env: Mapping[str, str], key: str, default: float) -> float:
    raw = (env.get(key) or "").strip()
    if not raw:
        return default
    try:
        value = float(raw)
    except ValueError as exc:
        raise ConfigError(f"{key} must be a number, got {raw!r}") from exc
    if value != value or value in (float("inf"), float("-inf")):
        raise ConfigError(f"{key} must be finite")
    return value
