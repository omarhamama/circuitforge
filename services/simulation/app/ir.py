"""Typed circuit IR — mirrors ``packages/shared-types/src/simulation.ts`` exactly.

Field names are camelCase on the wire and in these models (``irVersion``,
``tstep`` ...). Validation is strict: no type coercion, unknown fields are
rejected, every number must be finite and every identifier must match an
allow-list pattern. The netlist is rendered only from a validated
:class:`CircuitIR`, so caller text can never introduce SPICE syntax
(``.control``, ``.include``, ``shell`` ...): identifiers cannot contain
whitespace, newlines, dots or ``=``, and model parameters are allow-listed.
"""

from __future__ import annotations

import re
from collections.abc import Callable
from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, model_validator
from pydantic_core import PydanticCustomError

IR_VERSION = 1
GROUND_NODE = "0"

# Same patterns as the TS contract (anchors are implied: we use re.fullmatch,
# which — unlike `$` — never accepts a trailing newline).
NODE_NAME_PATTERN = r"[A-Za-z][A-Za-z0-9_]{0,63}"
ELEMENT_NAME_PATTERN = r"[A-Za-z][A-Za-z0-9_]{0,31}"
MODEL_NAME_PATTERN = r"[A-Za-z][A-Za-z0-9_]{0,31}"
TITLE_PATTERN = r"[A-Za-z0-9 _\-.(),/]{0,80}"

MAX_ELEMENTS = 5000
MAX_TRAN_POINTS = 200_000
MAX_DC_POINTS = 100_000
#: Max (t, v) pairs in one PWL waveform (``points`` holds twice as many numbers).
MAX_PWL_POINTS = 200_000
#: (t, v) pairs per netlist line; longer PWL lists continue on "+ " lines.
PWL_PAIRS_PER_LINE = 8
# Service-side caps not present in the TS contract (bounded by MAX_ELEMENTS in practice).
MAX_MODELS = MAX_ELEMENTS
MAX_SAVES = 4 * MAX_ELEMENTS
#: Total (t, v) pairs across all PWL sources of one IR, so a request cannot render
#: an enormous netlist (~15-45 bytes per pair). With the default 2 MiB body limit
#: this is unreachable; it matters when SIM_MAX_BODY_BYTES is raised.
MAX_PWL_TOTAL_POINTS = 1_000_000

ElementKind = Literal["R", "C", "L", "V", "I", "D", "Q", "M", "E"]
ModelType = Literal["D", "NPN", "PNP", "NMOS", "PMOS"]

#: Largest |gain| of a voltage-controlled voltage source (E element).
MAX_VCVS_GAIN = 1e9

_BJT_PARAMETERS = (
    "IS", "BF", "BR", "NF", "NR", "VAF", "VAR", "IKF", "IKR", "ISE", "NE", "ISC", "NC",
    "RB", "RE", "RC", "CJE", "VJE", "MJE", "CJC", "VJC", "MJC", "TF", "TR", "XTB", "EG", "XTI", "FC",
)  # fmt: skip

#: MOSFET level-1 parameters accepted on NMOS / PMOS cards (all recognized by ngspice 47).
_MOS_PARAMETERS = (
    "VTO", "KP", "GAMMA", "PHI", "LAMBDA", "RD", "RS", "CBD", "CBS", "IS", "PB", "CGSO", "CGDO", "CGBO", "MJ", "FC", "TOX",
)  # fmt: skip

#: Allow-listed ``.model`` parameters per model type. Anything else is rejected.
MODEL_PARAMETERS: dict[str, tuple[str, ...]] = {
    "D": ("IS", "N", "RS", "BV", "IBV", "CJO", "VJ", "M", "TT", "EG", "XTI", "FC"),
    "NPN": _BJT_PARAMETERS,
    "PNP": _BJT_PARAMETERS,
    "NMOS": _MOS_PARAMETERS,
    "PMOS": _MOS_PARAMETERS,
}

#: Bounds of the MOSFET parameters, ``(min, max, min_exclusive)``; SPICE units
#: (V, A/V², 1/V, Ω, F, F/m, A, m). Same table as MOS_PARAMETER_BOUNDS in the TS contract.
MOS_PARAMETER_BOUNDS: dict[str, tuple[float, float, bool]] = {
    "VTO": (-100, 100, False),
    "KP": (0, 1e3, True),
    "GAMMA": (0, 10, False),
    "PHI": (0, 2, True),
    "LAMBDA": (0, 10, False),
    "RD": (0, 1e6, False),
    "RS": (0, 1e6, False),
    "CBD": (0, 1e-6, False),
    "CBS": (0, 1e-6, False),
    "IS": (0, 1, True),
    "PB": (0, 5, True),
    "CGSO": (0, 1e-3, False),
    "CGDO": (0, 1e-3, False),
    "CGBO": (0, 1e-3, False),
    "MJ": (0, 0.9, False),
    "FC": (0, 0.95, False),
    "TOX": (0, 1e-4, True),
}

#: Device quantities that may be requested with ``.save @dev[q]``, per element kind.
SAVE_QUANTITIES: dict[str, tuple[str, ...]] = {
    "R": ("i", "p"),
    "C": ("i", "p"),
    "L": ("i", "p"),
    "V": ("i", "p"),
    "I": ("c", "p"),
    "D": ("id", "p"),
    "Q": ("ic", "ib", "ie", "p"),
    "M": ("id", "is", "ig", "ib", "p"),
    "E": ("i", "p"),
}

#: MOSFET quantities rejected in a transient analysis: ngspice 47's @m[id] / @m[is] /
#: @m[ib] (and @m[p], computed from them) leave out the gate-capacitance displacement
#: currents during a transient and can keep a stale offset afterwards (verified against
#: a 0 V series source). @m[ig] is exact in every analysis.
MOSFET_TRAN_UNSAFE_SAVES = frozenset({"id", "is", "ib", "p"})

_NODE_RE = re.compile(NODE_NAME_PATTERN)
_ELEMENT_RE = re.compile(ELEMENT_NAME_PATTERN)
_MODEL_RE = re.compile(MODEL_NAME_PATTERN)
_TITLE_RE = re.compile(TITLE_PATTERN)


def _pattern_check(regex: re.Pattern[str], what: str, *, allow: str | None = None) -> Callable[[str], str]:
    shown = f"^{regex.pattern}$" if allow is None else f'"{allow}" or ^{regex.pattern}$'

    def check(value: str) -> str:
        if value != allow and regex.fullmatch(value) is None:
            raise PydanticCustomError(
                "invalid_identifier", "{what} must match {pattern}", {"what": what, "pattern": shown}
            )
        return value

    return check


NodeName = Annotated[str, AfterValidator(_pattern_check(_NODE_RE, "node name", allow=GROUND_NODE))]
ElementName = Annotated[str, AfterValidator(_pattern_check(_ELEMENT_RE, "element name"))]
ModelName = Annotated[str, AfterValidator(_pattern_check(_MODEL_RE, "model name"))]
Title = Annotated[str, AfterValidator(_pattern_check(_TITLE_RE, "title"))]
Positive = Annotated[float, Field(gt=0)]
Nodes2 = Annotated[list[NodeName], Field(min_length=2, max_length=2)]
Nodes3 = Annotated[list[NodeName], Field(min_length=3, max_length=3)]
Nodes4 = Annotated[list[NodeName], Field(min_length=4, max_length=4)]


class StrictModel(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid", allow_inf_nan=False)


class _ElementBase(StrictModel):
    @model_validator(mode="after")
    def _name_matches_kind(self) -> _ElementBase:
        kind: str = getattr(self, "kind")
        name: str = getattr(self, "name")
        if name[0].upper() != kind:
            raise PydanticCustomError(
                "element_name_prefix",
                "element name {name} must start with {kind} (its kind)",
                {"name": name, "kind": kind},
            )
        return self


# --- Elements -----------------------------------------------------------------


class ResistorElement(_ElementBase):
    kind: Literal["R"]
    name: ElementName
    nodes: Nodes2
    resistance: Positive


class CapacitorElement(_ElementBase):
    kind: Literal["C"]
    name: ElementName
    nodes: Nodes2
    capacitance: Positive
    #: Initial condition in volts (used with tran uic).
    ic: float | None = None


class InductorElement(_ElementBase):
    kind: Literal["L"]
    name: ElementName
    nodes: Nodes2
    inductance: Positive
    #: Initial condition in amps (used with tran uic).
    ic: float | None = None


class PulseWaveform(StrictModel):
    type: Literal["pulse"]
    v1: float
    v2: float
    td: float
    tr: float
    tf: float
    pw: float
    per: float


class SinWaveform(StrictModel):
    type: Literal["sin"]
    vo: float
    va: float
    freq: float
    td: float
    theta: float
    phase: float


def _check_pwl_points(points: list[float]) -> list[float]:
    count = len(points)
    if count % 2:
        raise PydanticCustomError(
            "pwl_points_odd",
            "pwl points must be a flat [t0, v0, t1, v1, ...] list of even length (got {count} numbers)",
            {"count": count},
        )
    pairs = count // 2
    if pairs < 2:
        raise PydanticCustomError(
            "pwl_points_too_few", "pwl needs at least 2 (time, value) pairs (got {pairs})", {"pairs": pairs}
        )
    if pairs > MAX_PWL_POINTS:
        raise PydanticCustomError(
            "pwl_points_too_many",
            "pwl has too many (time, value) pairs ({pairs} > {limit})",
            {"pairs": pairs, "limit": MAX_PWL_POINTS},
        )
    if points[0] < 0:
        raise PydanticCustomError("pwl_time_negative", "pwl times must be >= 0 (points[0] is negative)")
    for i in range(2, count, 2):
        if points[i] < points[i - 2]:
            raise PydanticCustomError(
                "pwl_time_order",
                "pwl times must be non-decreasing (points[{i}] < points[{j}])",
                {"i": i, "j": i - 2},
            )
    return points


#: Flattened [t0, v0, t1, v1, ...]. Item checks stop at the first bad number
#: (fail_fast), so a huge invalid list cannot produce one error per item.
PwlPoints = Annotated[list[float], Field(fail_fast=True), AfterValidator(_check_pwl_points)]


class PwlWaveform(StrictModel):
    type: Literal["pwl"]
    #: 2..MAX_PWL_POINTS (time, value) pairs; t0 >= 0, times non-decreasing
    #: (a repeated time is an ideal step).
    points: PwlPoints


SourceWaveform = Annotated[PulseWaveform | SinWaveform | PwlWaveform, Field(discriminator="type")]


class SourceAc(StrictModel):
    magnitude: float
    phase: float


class VoltageSourceElement(_ElementBase):
    kind: Literal["V"]
    name: ElementName
    #: [positive, negative]
    nodes: Nodes2
    dc: float
    ac: SourceAc | None = None
    waveform: SourceWaveform | None = None


class CurrentSourceElement(_ElementBase):
    kind: Literal["I"]
    name: ElementName
    #: Current flows from nodes[0] through the source to nodes[1].
    nodes: Nodes2
    dc: float
    ac: SourceAc | None = None
    waveform: SourceWaveform | None = None


class DiodeElement(_ElementBase):
    kind: Literal["D"]
    name: ElementName
    #: [anode, cathode]
    nodes: Nodes2
    model: ModelName


class BjtElement(_ElementBase):
    kind: Literal["Q"]
    name: ElementName
    #: [collector, base, emitter]
    nodes: Nodes3
    model: ModelName


class MosfetElement(_ElementBase):
    """SPICE level-1 MOSFET with the default W = L = 100 µm (KP is the device's own)."""

    kind: Literal["M"]
    name: ElementName
    #: [drain, gate, source, bulk]
    nodes: Nodes4
    model: ModelName


class VcvsElement(_ElementBase):
    """Voltage-controlled voltage source: v(n+) - v(n-) = gain * (v(nc+) - v(nc-))."""

    kind: Literal["E"]
    name: ElementName
    #: [n+, n-, nc+, nc-]; the control nodes draw no current.
    nodes: Nodes4
    gain: Annotated[float, Field(ge=-MAX_VCVS_GAIN, le=MAX_VCVS_GAIN)]


CircuitElement = Annotated[
    ResistorElement
    | CapacitorElement
    | InductorElement
    | VoltageSourceElement
    | CurrentSourceElement
    | DiodeElement
    | BjtElement
    | MosfetElement
    | VcvsElement,
    Field(discriminator="kind"),
]


# --- Models -------------------------------------------------------------------


class ModelCard(StrictModel):
    name: ModelName
    type: ModelType
    #: Keys are accepted case-insensitively and normalized to upper case.
    params: dict[str, float]

    @model_validator(mode="after")
    def _normalize_params(self) -> ModelCard:
        allowed = MODEL_PARAMETERS[self.type]
        normalized: dict[str, float] = {}
        for key, value in self.params.items():
            upper = key.upper() if key.isascii() else None
            if upper is None or upper not in allowed:
                raise PydanticCustomError(
                    "unknown_model_parameter",
                    "model {model}: parameter {key} is not allowed for type {type} (allowed: {allowed})",
                    {"model": self.name, "key": repr(key)[:40], "type": self.type, "allowed": ", ".join(allowed)},
                )
            if upper in normalized:
                raise PydanticCustomError(
                    "duplicate_model_parameter",
                    "model {model}: parameter {key} given more than once (keys are case-insensitive)",
                    {"model": self.name, "key": upper},
                )
            bounds = MOS_PARAMETER_BOUNDS.get(upper) if self.type in ("NMOS", "PMOS") else None
            if bounds is not None:
                low, high, exclusive = bounds
                if not ((value > low if exclusive else value >= low) and value <= high):
                    raise PydanticCustomError(
                        "model_parameter_range",
                        "model {model}: parameter {key} must be {op} {low} and <= {high}",
                        {"model": self.name, "key": upper, "op": ">" if exclusive else ">=", "low": low, "high": high},
                    )
            normalized[upper] = value
        self.params = normalized
        return self


# --- Analyses -----------------------------------------------------------------


class OpAnalysis(StrictModel):
    type: Literal["op"]


class DcAnalysis(StrictModel):
    type: Literal["dc"]
    #: Name of a V or I element in the circuit.
    source: ElementName
    start: float
    stop: float
    step: float

    @model_validator(mode="after")
    def _check_sweep(self) -> DcAnalysis:
        if self.step == 0:
            raise PydanticCustomError("dc_step", "dc step must be non-zero")
        span = self.stop - self.start
        if span != 0 and (span > 0) != (self.step > 0):
            raise PydanticCustomError(
                "dc_step", "dc step sign must match the sweep direction (stop - start)"
            )
        points = abs(span) / abs(self.step) + 1
        if not points <= MAX_DC_POINTS:  # also catches inf
            raise PydanticCustomError(
                "dc_points",
                "dc sweep has too many points ({points} > {limit})",
                {"points": f"{points:.0f}" if points < 1e300 else "inf", "limit": MAX_DC_POINTS},
            )
        return self


class TranAnalysis(StrictModel):
    type: Literal["tran"]
    tstep: Positive
    tstop: Positive
    tstart: float | None = None
    tmax: Positive | None = None
    uic: bool | None = None

    @model_validator(mode="after")
    def _check_tran(self) -> TranAnalysis:
        ratio = self.tstop / self.tstep
        if not ratio <= MAX_TRAN_POINTS:
            raise PydanticCustomError(
                "tran_points",
                "tran tstop/tstep is too large ({ratio} > {limit})",
                {"ratio": f"{ratio:.0f}" if ratio < 1e300 else "inf", "limit": MAX_TRAN_POINTS},
            )
        if self.tstart is not None and not (0 <= self.tstart < self.tstop):
            raise PydanticCustomError("tran_tstart", "tran tstart must satisfy 0 <= tstart < tstop")
        return self


AnalysisSpec = Annotated[OpAnalysis | DcAnalysis | TranAnalysis, Field(discriminator="type")]
AnalysisType = Literal["op", "dc", "tran"]


class SaveRequest(StrictModel):
    device: ElementName
    quantity: str


# --- Circuit ------------------------------------------------------------------


class CircuitIR(StrictModel):
    irVersion: Annotated[int, Field(strict=True)]
    title: Title
    elements: Annotated[list[CircuitElement], Field(min_length=1, max_length=MAX_ELEMENTS)]
    models: Annotated[list[ModelCard], Field(max_length=MAX_MODELS)]
    analysis: AnalysisSpec
    saves: Annotated[list[SaveRequest], Field(max_length=MAX_SAVES)]

    @model_validator(mode="after")
    def _check_semantics(self) -> CircuitIR:
        if self.irVersion != IR_VERSION:
            raise PydanticCustomError(
                "ir_version", "unsupported irVersion {got} (expected {want})", {"got": self.irVersion, "want": IR_VERSION}
            )

        pwl_pairs = sum(
            len(el.waveform.points) // 2
            for el in self.elements
            if isinstance(el, VoltageSourceElement | CurrentSourceElement) and isinstance(el.waveform, PwlWaveform)
        )
        if pwl_pairs > MAX_PWL_TOTAL_POINTS:
            raise PydanticCustomError(
                "pwl_total_points",
                "pwl sources have too many (time, value) pairs in total ({pairs} > {limit})",
                {"pairs": pwl_pairs, "limit": MAX_PWL_TOTAL_POINTS},
            )

        by_name: dict[str, int] = {}
        for i, el in enumerate(self.elements):
            key = el.name.upper()
            if key in by_name:
                raise PydanticCustomError(
                    "duplicate_element",
                    "elements[{i}].name: duplicate element name {name} (names are case-insensitive; first at elements[{j}])",
                    {"i": i, "name": el.name, "j": by_name[key]},
                )
            by_name[key] = i

        models: dict[str, ModelCard] = {}
        for i, model in enumerate(self.models):
            key = model.name.upper()
            if key in models:
                raise PydanticCustomError(
                    "duplicate_model",
                    "models[{i}].name: duplicate model name {name} (names are case-insensitive)",
                    {"i": i, "name": model.name},
                )
            models[key] = model

        for i, el in enumerate(self.elements):
            if isinstance(el, DiodeElement | BjtElement | MosfetElement):
                wanted = (
                    ("D",) if isinstance(el, DiodeElement) else ("NPN", "PNP") if isinstance(el, BjtElement) else ("NMOS", "PMOS")
                )
                card = models.get(el.model.upper())
                if card is None:
                    raise PydanticCustomError(
                        "unknown_model",
                        "elements[{i}].model: {name} references undefined model {model}",
                        {"i": i, "name": el.name, "model": el.model},
                    )
                if card.type not in wanted:
                    raise PydanticCustomError(
                        "model_type_mismatch",
                        "elements[{i}].model: {name} needs a model of type {wanted}, but {model} is {type}",
                        {"i": i, "name": el.name, "wanted": " or ".join(wanted), "model": card.name, "type": card.type},
                    )

        if not any(GROUND_NODE in el.nodes for el in self.elements):
            raise PydanticCustomError(
                "missing_ground",
                'circuit has no ground reference: at least one element must connect to node "0"',
            )

        if isinstance(self.analysis, DcAnalysis):
            idx = by_name.get(self.analysis.source.upper())
            if idx is None or self.elements[idx].kind not in ("V", "I"):
                raise PydanticCustomError(
                    "dc_source",
                    "analysis.source: {source} is not a V or I element of this circuit",
                    {"source": self.analysis.source},
                )

        for i, save in enumerate(self.saves):
            idx = by_name.get(save.device.upper())
            if idx is None:
                raise PydanticCustomError(
                    "unknown_save_device",
                    "saves[{i}].device: no element named {device}",
                    {"i": i, "device": save.device},
                )
            element = self.elements[idx]
            kind = element.kind
            if save.quantity not in SAVE_QUANTITIES[kind]:
                raise PydanticCustomError(
                    "invalid_save_quantity",
                    "saves[{i}].quantity: {quantity} is not available for {kind} elements (allowed: {allowed})",
                    {"i": i, "quantity": repr(save.quantity)[:20], "kind": kind, "allowed": ", ".join(SAVE_QUANTITIES[kind])},
                )
            if (
                isinstance(element, MosfetElement)
                and isinstance(self.analysis, TranAnalysis)
                and save.quantity in MOSFET_TRAN_UNSAFE_SAVES
            ):
                raise PydanticCustomError(
                    "mosfet_tran_save",
                    "saves[{i}]: cannot save {quantity} of MOSFET {device} in a transient analysis: "
                    "ngspice 47 leaves the gate-capacitance displacement currents out of @{dev}[{quantity}] "
                    "during a transient, so the result would be wrong (put a 0 V source in series and use its current; "
                    "ig is exact)",
                    {"i": i, "quantity": save.quantity, "device": element.name, "dev": element.name.lower()},
                )
            # ngspice 47 computes @i1[c] / @i1[p] from the DC value even during a
            # transient, so for a source with a waveform the result would be wrong.
            if isinstance(element, CurrentSourceElement) and element.waveform is not None:
                raise PydanticCustomError(
                    "current_source_waveform_save",
                    "saves[{i}]: cannot save {quantity} of current source {device} because it has a waveform: "
                    "ngspice 47 reports @{dev}[{quantity}] from the source's DC value during a transient, "
                    "so the result would be wrong (save the current of a series element instead)",
                    {"i": i, "quantity": save.quantity, "device": element.name, "dev": element.name.lower()},
                )
        return self
