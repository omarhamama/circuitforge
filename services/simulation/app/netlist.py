"""Render a validated :class:`~app.ir.CircuitIR` to SPICE netlist text.

Byte-identical to the TypeScript renderer for the shared fixtures in
``tests/fixtures/simulation``. Layout::

    * {title}
    <elements, IR order>
    <.model cards, IR order, params sorted by upper-case key>
    .options interp                      (tran only)
    .save all @dev[q] ...                (only when saves is non-empty)
    <analysis line>
    .end

An element is one line, except a source with a PWL waveform: its points are
written PWL_PAIRS_PER_LINE pairs per line, continued on ``+ `` lines.
"""

from __future__ import annotations

from .ir import (
    PWL_PAIRS_PER_LINE,
    BjtElement,
    CapacitorElement,
    CircuitElement,
    CircuitIR,
    CurrentSourceElement,
    DcAnalysis,
    DiodeElement,
    InductorElement,
    ModelCard,
    MosfetElement,
    OpAnalysis,
    PulseWaveform,
    PwlWaveform,
    ResistorElement,
    SinWaveform,
    TranAnalysis,
    VcvsElement,
    VoltageSourceElement,
)
from .numfmt import format_number as n


def render_netlist(ir: CircuitIR) -> str:
    lines = [f"* {ir.title}"]
    lines.extend(_element_line(el) for el in ir.elements)
    lines.extend(_model_line(model) for model in ir.models)
    if isinstance(ir.analysis, TranAnalysis):
        lines.append(".options interp")
    if ir.saves:
        lines.append(".save all " + " ".join(f"@{s.device.lower()}[{s.quantity}]" for s in ir.saves))
    lines.append(_analysis_line(ir.analysis))
    lines.append(".end")
    return "\n".join(lines) + "\n"


def _element_line(el: CircuitElement) -> str:
    nodes = " ".join(el.nodes)
    match el:
        case ResistorElement():
            return f"{el.name} {nodes} {n(el.resistance)}"
        case CapacitorElement():
            return f"{el.name} {nodes} {n(el.capacitance)}" + _ic(el.ic)
        case InductorElement():
            return f"{el.name} {nodes} {n(el.inductance)}" + _ic(el.ic)
        case VoltageSourceElement() | CurrentSourceElement():
            line = f"{el.name} {nodes} DC {n(el.dc)}"
            if el.ac is not None:
                line += f" AC {n(el.ac.magnitude)} {n(el.ac.phase)}"
            match el.waveform:
                case PulseWaveform() as w:
                    line += f" PULSE({n(w.v1)} {n(w.v2)} {n(w.td)} {n(w.tr)} {n(w.tf)} {n(w.pw)} {n(w.per)})"
                case SinWaveform() as w:
                    line += f" SIN({n(w.vo)} {n(w.va)} {n(w.freq)} {n(w.td)} {n(w.theta)} {n(w.phase)})"
                case PwlWaveform() as w:
                    line += _pwl(w.points)
                case None:
                    pass
            return line
        case DiodeElement() | BjtElement() | MosfetElement():
            return f"{el.name} {nodes} {el.model}"
        case VcvsElement():
            return f"{el.name} {nodes} {n(el.gain)}"
    raise TypeError(f"unsupported element {type(el).__name__}")  # pragma: no cover


def _pwl(points: list[float]) -> str:
    """``PWL(...)`` with PWL_PAIRS_PER_LINE pairs per line, continued on ``+ `` lines.

    The element therefore spans several netlist lines (ngspice joins ``+`` lines
    into one card).
    """
    step = PWL_PAIRS_PER_LINE * 2
    chunks = (" ".join(map(n, points[i : i + step])) for i in range(0, len(points), step))
    return " PWL(" + "\n+ ".join(chunks) + ")"


def _ic(ic: float | None) -> str:
    return "" if ic is None else f" ic={n(ic)}"


def _model_line(model: ModelCard) -> str:
    params = " ".join(f"{key}={n(model.params[key])}" for key in sorted(model.params))
    return f".model {model.name} {model.type}({params})"


def _analysis_line(analysis: OpAnalysis | DcAnalysis | TranAnalysis) -> str:
    match analysis:
        case OpAnalysis():
            return ".op"
        case DcAnalysis():
            return f".dc {analysis.source} {n(analysis.start)} {n(analysis.stop)} {n(analysis.step)}"
        case TranAnalysis():
            line = f".tran {n(analysis.tstep)} {n(analysis.tstop)}"
            if analysis.tstart is not None or analysis.tmax is not None:
                line += f" {n(analysis.tstart or 0)}"
            if analysis.tmax is not None:
                line += f" {n(analysis.tmax)}"
            if analysis.uic:
                line += " uic"
            return line
    raise TypeError(f"unsupported analysis {type(analysis).__name__}")  # pragma: no cover
