"""Parser for ngspice ASCII raw files (``SPICE_ASCIIRAWFILE=1``).

Format (verified with ngspice 47)::

    Title: * my circuit
    Date: ...
    Plotname: Transient Analysis
    Flags: real
    No. Variables: 3
    No. Points: 501
    Variables:
    \t0\ttime\ttime
    \t1\tv(n_in)\tvoltage
    \t2\ti(v1)\tcurrent
    Values:
    0\t\t0.000000000000000e+00
    \t5.000000000000000e+00
    \t-5.000000000000000e-03
    1\t\t1.000000000000000e-05
    ...

Quirk handled here: with ``.options interp`` plus ``uic`` (or ``tstart``),
ngspice 47 repeats the ``Values:`` line followed by the whole variable list
several times before the first data row. Such repeated variable lines are
skipped. A file may contain several plots; callers select one by plot name.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Literal, TypedDict

AnalysisType = Literal["op", "dc", "tran"]

#: Plot names ngspice writes for each analysis.
PLOT_NAMES: dict[str, str] = {
    "op": "Operating Point",
    "dc": "DC transfer characteristic",
    "tran": "Transient Analysis",
}


class RawParseError(Exception):
    """The raw file is missing, truncated or not in the expected format."""


class UnsupportedRawError(RawParseError):
    """The raw file is well-formed but uses a feature not supported yet (e.g. complex data)."""


@dataclass(slots=True)
class RawVariable:
    index: int
    name: str
    type: str


@dataclass(slots=True)
class RawPlot:
    title: str = ""
    plotname: str = ""
    flags: str = ""
    declared_variables: int | None = None
    declared_points: int | None = None
    variables: list[RawVariable] = field(default_factory=list)
    columns: list[list[float]] = field(default_factory=list)

    @property
    def point_count(self) -> int:
        return len(self.columns[0]) if self.columns else 0


class ResultVector(TypedDict):
    name: str
    kind: Literal["time", "sweep", "voltage", "current", "power", "other"]
    unit: Literal["V", "A", "W", "s", ""]
    values: list[float]


def _is_number(token: str) -> bool:
    try:
        float(token)
    except ValueError:
        return False
    return True


def parse_raw(text: str) -> list[RawPlot]:
    """Parse every plot in an ASCII raw file."""
    plots: list[RawPlot] = []
    lines = text.splitlines()
    i = 0
    n = len(lines)
    while i < n:
        line = lines[i]
        if not line.strip():
            i += 1
            continue
        if not line.startswith("Title:"):
            raise RawParseError(f"unexpected line {i + 1} outside a plot: {line[:60]!r}")
        plot, i = _parse_plot(lines, i)
        plots.append(plot)
    if not plots:
        raise RawParseError("raw file contains no plots")
    return plots


def _parse_plot(lines: list[str], i: int) -> tuple[RawPlot, int]:
    plot = RawPlot()
    n = len(lines)
    # --- header -------------------------------------------------------------
    while True:
        if i >= n:
            raise RawParseError("raw file ends inside a plot header")
        line = lines[i]
        i += 1
        key, sep, value = line.partition(":")
        if not sep:
            if not line.strip():
                continue
            raise RawParseError(f"malformed header line {i}: {line[:60]!r}")
        key = key.strip().lower()
        value = value.strip()
        if key == "title":
            plot.title = value
        elif key == "plotname":
            plot.plotname = value
        elif key == "flags":
            plot.flags = value.lower()
            if "complex" in plot.flags.split():
                raise UnsupportedRawError(
                    "complex-valued raw data (AC/noise analysis) is not supported by this service yet"
                )
        elif key == "no. variables":
            plot.declared_variables = _int(value, "No. Variables")
        elif key == "no. points":
            plot.declared_points = _int(value, "No. Points")
        elif key == "binary":
            raise RawParseError("binary raw files are not supported (SPICE_ASCIIRAWFILE=1 expected)")
        elif key == "variables":
            break
        # Date, Command, Option, Dimensions...: ignored
    nvars = plot.declared_variables
    if nvars is None or nvars < 1:
        raise RawParseError("raw plot has no variables")
    # --- variables ----------------------------------------------------------
    while len(plot.variables) < nvars:
        if i >= n:
            raise RawParseError("raw file ends inside the variable list")
        parts = lines[i].split()
        i += 1
        if not parts:
            continue
        if len(parts) < 3 or not parts[0].isdigit():
            raise RawParseError(f"malformed variable line {i}: {lines[i - 1][:60]!r}")
        plot.variables.append(RawVariable(index=int(parts[0]), name=parts[1], type=parts[2]))
    for expected, var in enumerate(plot.variables):
        if var.index != expected:
            raise RawParseError(f"variable index {var.index} out of order (expected {expected})")
    # --- values -------------------------------------------------------------
    while i < n and not lines[i].strip():
        i += 1
    if i >= n:
        if plot.declared_points == 0:
            plot.columns = [[] for _ in range(nvars)]
            return plot, i
        raise RawParseError("raw file has no Values section")
    if lines[i].strip() != "Values:":
        raise RawParseError(f"expected 'Values:' at line {i + 1}, got {lines[i][:60]!r}")
    i += 1
    flat: list[float] = []
    while i < n:
        line = lines[i]
        if not line.strip():
            i += 1
            continue
        if line[0] not in " \t":
            if line.startswith("Values:"):
                i += 1  # ngspice 47 interp quirk: repeated header block
                continue
            if line[0].isdigit():
                parts = line.split()
                if len(parts) != 2 or not parts[0].isdigit():
                    raise RawParseError(f"malformed data line {i + 1}: {line[:60]!r}")
                point = int(parts[0])
                if len(flat) % nvars != 0 or point != len(flat) // nvars:
                    raise RawParseError(f"data point {point} out of sequence at line {i + 1}")
                flat.append(_float(parts[1], i))
                i += 1
                continue
            break  # next plot ("Title: ...")
        parts = line.split()
        if len(parts) == 1:
            if not flat:
                raise RawParseError(f"value before first data point at line {i + 1}")
            flat.append(_float(parts[0], i))
        elif len(parts) >= 3 and parts[0].isdigit() and not _is_number(parts[1]):
            pass  # repeated variable definition line (ngspice 47 interp quirk)
        else:
            raise RawParseError(f"malformed value line {i + 1}: {line[:60]!r}")
        i += 1
    if len(flat) % nvars != 0:
        raise RawParseError("raw file ends in the middle of a data point (truncated output)")
    points = len(flat) // nvars
    if plot.declared_points is not None and plot.declared_points != points:
        raise RawParseError(
            f"raw file declares {plot.declared_points} points but contains {points} (incomplete output)"
        )
    plot.columns = [flat[k::nvars] for k in range(nvars)]
    return plot, i


def _int(value: str, what: str) -> int:
    try:
        return int(value.split()[0])
    except (ValueError, IndexError) as exc:
        raise RawParseError(f"invalid {what}: {value!r}") from exc


def _float(token: str, line_index: int) -> float:
    try:
        return float(token)
    except ValueError as exc:
        raise RawParseError(f"invalid number {token[:30]!r} at line {line_index + 1}") from exc


def select_plot(plots: list[RawPlot], analysis: AnalysisType) -> RawPlot:
    """Return the last plot produced by ``analysis``."""
    wanted = PLOT_NAMES[analysis].lower()
    for plot in reversed(plots):
        if plot.plotname.strip().lower() == wanted:
            return plot
    found = ", ".join(repr(p.plotname) for p in plots) or "none"
    raise RawParseError(f"raw file has no {PLOT_NAMES[analysis]!r} plot (found: {found})")


_UNITS = {"voltage": ("voltage", "V"), "current": ("current", "A"), "power": ("power", "W"), "time": ("time", "s")}


@dataclass(slots=True)
class PlotVectors:
    vectors: list[ResultVector]
    independent_vector: str | None
    #: Human-readable notes about vectors that were omitted.
    omitted: list[str]


def plot_vectors(plot: RawPlot, analysis: AnalysisType, drop: frozenset[str] = frozenset()) -> PlotVectors:
    """Convert a plot to result vectors.

    Vectors whose name is in ``drop`` (ngspice "unrecognized variable" saves,
    which it fills with zeros) and vectors containing NaN/inf are omitted
    rather than reported with made-up numbers. A non-finite independent
    vector makes the whole result invalid.
    """
    vectors: list[ResultVector] = []
    omitted: list[str] = []
    independent: str | None = None
    for idx, (var, column) in enumerate(zip(plot.variables, plot.columns, strict=True)):
        name = var.name.lower()
        vtype = var.type.lower()
        is_independent = analysis in ("dc", "tran") and idx == 0
        if is_independent:
            independent = name
            if analysis == "dc":
                kind, unit = "sweep", {"voltage": "V", "current": "A"}.get(vtype, "")
            else:
                kind, unit = _UNITS.get(vtype, ("other", ""))
            if not all(math.isfinite(v) for v in column):
                raise RawParseError(f"independent vector {name} contains non-finite values")
        else:
            if name in drop:
                omitted.append(f"{name}: omitted (ngspice did not recognize the saved quantity)")
                continue
            if not all(math.isfinite(v) for v in column):
                omitted.append(f"{name}: omitted (ngspice produced non-finite values)")
                continue
            kind, unit = _UNITS.get(vtype, ("other", ""))
            if kind == "time":  # a time-typed vector that is not the x-axis
                kind, unit = "other", ""
        vectors.append({"name": name, "kind": kind, "unit": unit, "values": column})  # type: ignore[typeddict-item]
    return PlotVectors(vectors=vectors, independent_vector=independent, omitted=omitted)
