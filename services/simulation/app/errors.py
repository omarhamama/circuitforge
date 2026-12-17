"""Error codes and error payloads (mirrors ``SimulationErrorCode`` / ``SimulationError``)."""

from __future__ import annotations

from enum import StrEnum
from typing import Any


class ErrorCode(StrEnum):
    # SimulationErrorCode (packages/shared-types/src/simulation.ts)
    ENGINE_UNAVAILABLE = "ENGINE_UNAVAILABLE"
    INVALID_IR = "INVALID_IR"
    NETLIST_ERROR = "NETLIST_ERROR"
    SINGULAR_MATRIX = "SINGULAR_MATRIX"
    NON_CONVERGENCE = "NON_CONVERGENCE"
    TIMESTEP_TOO_SMALL = "TIMESTEP_TOO_SMALL"
    TIMEOUT = "TIMEOUT"
    CANCELLED = "CANCELLED"
    OUTPUT_TOO_LARGE = "OUTPUT_TOO_LARGE"
    QUEUE_FULL = "QUEUE_FULL"
    ENGINE_ERROR = "ENGINE_ERROR"


class HttpErrorCode(StrEnum):
    """Transport-level codes used only in HTTP error envelopes (never in a job's ``error``)."""

    UNAUTHORIZED = "UNAUTHORIZED"
    NOT_FOUND = "NOT_FOUND"
    METHOD_NOT_ALLOWED = "METHOD_NOT_ALLOWED"
    PAYLOAD_TOO_LARGE = "PAYLOAD_TOO_LARGE"
    JOB_NOT_FINISHED = "JOB_NOT_FINISHED"
    HTTP_ERROR = "HTTP_ERROR"
    INTERNAL_ERROR = "INTERNAL_ERROR"


def error_dict(code: str, message: str, detail: str | None = None) -> dict[str, Any]:
    """Build a ``SimulationError``-shaped dict; ``detail`` is omitted when absent."""
    out: dict[str, Any] = {"code": str(code), "message": message}
    if detail is not None:
        out["detail"] = detail
    return out


class SimulationFailure(Exception):
    """A simulation could not produce a trustworthy result."""

    def __init__(self, code: ErrorCode, message: str, detail: str | None = None) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.detail = detail

    def to_dict(self) -> dict[str, Any]:
        return error_dict(self.code, self.message, self.detail)


class ApiError(Exception):
    """Raised by route handlers; rendered as ``{"error": {...}}`` with ``status_code``."""

    def __init__(
        self,
        status_code: int,
        code: str,
        message: str,
        detail: str | None = None,
        headers: dict[str, str] | None = None,
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message
        self.detail = detail
        self.headers = headers

    def body(self) -> dict[str, Any]:
        return {"error": error_dict(self.code, self.message, self.detail)}
