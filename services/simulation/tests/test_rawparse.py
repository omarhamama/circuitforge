from __future__ import annotations

import pytest

from app.rawparse import RawParseError, UnsupportedRawError, parse_raw, plot_vectors, select_plot

OP = """Title: * 5v source across 1k resistor
Date: Wed Oct 21 00:03:09  2026
Command: ngspice-47, Build
Plotname: Operating Point
Flags: real
No. Variables: 5
No. Points: 1
Variables:
\t0\tv(n_r1_1)\tvoltage
\t1\ti(v1)\tcurrent
\t2\ti(@r1[i])\tcurrent
\t3\t@r1[p]\tpower
\t4\t@v1[p]\tpower
Values:
0\t\t5.000000000000000e+00
\t-5.000000000000000e-03
\t5.000000000000000e-03
\t2.500000000000000e-02
\t-2.500000000000000e-02
"""

# ngspice 47 with `.options interp` + uic: the variable list is repeated after
# extra "Values:" lines before the data starts.
TRAN_QUIRK = """Title: * rc
Date: x
Command: ngspice-47, Build
Plotname: Transient Analysis
Flags: real
No. Variables: 2
No. Points: 3
Variables:
\t0\ttime\ttime
\t1\tv(n_out)\tvoltage
Values:
\t0\ttime\ttime
\t1\tv(n_out)\tvoltage
Values:
\t0\ttime\ttime
\t1\tv(n_out)\tvoltage
Values:
0\t\t1.000000000000000e-05
\t4.975081644967314e-02
1\t\t2.000000000000000e-05
\t9.899631309857608e-02
2\t\t3.000000000000000e-05
\t1.477625189383912e-01
"""

DC = """Title: * led sweep
Plotname: DC transfer characteristic
Flags: real
No. Variables: 3
No. Points: 2
Variables:
\t0\tV(V-SWEEP)\tvoltage
\t1\tv(n_a)\tvoltage
\t2\t@d1[p]\tpower
Values:
0\t\t0.000000000000000e+00
\t0.000000000000000e+00
\tinf
1\t\t5.000000000000000e-02
\t5.000000000000000e-02
\tnan
"""


def test_operating_point() -> None:
    plots = parse_raw(OP)
    plot = select_plot(plots, "op")
    assert plot.point_count == 1
    out = plot_vectors(plot, "op")
    assert out.independent_vector is None
    assert [(v["name"], v["kind"], v["unit"]) for v in out.vectors] == [
        ("v(n_r1_1)", "voltage", "V"),
        ("i(v1)", "current", "A"),
        ("i(@r1[i])", "current", "A"),
        ("@r1[p]", "power", "W"),
        ("@v1[p]", "power", "W"),
    ]
    assert out.vectors[2]["values"] == [0.005]


def test_repeated_header_quirk() -> None:
    plot = select_plot(parse_raw(TRAN_QUIRK), "tran")
    assert plot.point_count == 3
    out = plot_vectors(plot, "tran")
    assert out.independent_vector == "time"
    assert out.vectors[0] == {"name": "time", "kind": "time", "unit": "s", "values": [1e-5, 2e-5, 3e-5]}


def test_dc_sweep_names_lowercased_and_non_finite_vectors_omitted() -> None:
    out = plot_vectors(select_plot(parse_raw(DC), "dc"), "dc")
    assert out.independent_vector == "v(v-sweep)"
    assert out.vectors[0]["kind"] == "sweep" and out.vectors[0]["unit"] == "V"
    assert [v["name"] for v in out.vectors] == ["v(v-sweep)", "v(n_a)"]
    assert out.omitted and "@d1[p]" in out.omitted[0]


def test_unrecognized_vectors_are_dropped() -> None:
    out = plot_vectors(select_plot(parse_raw(OP), "op"), "op", frozenset({"@v1[p]"}))
    assert "@v1[p]" not in [v["name"] for v in out.vectors]
    assert "did not recognize" in out.omitted[0]


def test_non_finite_independent_vector_is_an_error() -> None:
    bad = DC.replace("0\t\t0.000000000000000e+00", "0\t\tnan")
    with pytest.raises(RawParseError):
        plot_vectors(select_plot(parse_raw(bad), "dc"), "dc")


def test_multiple_plots_select_last_matching() -> None:
    second = OP.replace("5.000000000000000e+00", "7.000000000000000e+00")
    plots = parse_raw(OP + DC + second)
    assert len(plots) == 3
    assert select_plot(plots, "op").columns[0] == [7.0]
    assert select_plot(plots, "dc").point_count == 2
    with pytest.raises(RawParseError, match="no 'Transient Analysis' plot"):
        select_plot(plots, "tran")


def test_complex_flags_unsupported() -> None:
    with pytest.raises(UnsupportedRawError, match="complex"):
        parse_raw(OP.replace("Flags: real", "Flags: complex"))


@pytest.mark.parametrize(
    "text",
    [
        "",
        OP.replace("Values:", "Binary:"),
        OP.rsplit("\t", 1)[0],  # truncated last value line
        OP.replace("No. Points: 1", "No. Points: 2"),  # incomplete output
        OP.replace("\t3\t@r1[p]\tpower\n", ""),  # variable list too short
        OP.replace("\t-5.000000000000000e-03", "\tabc"),
        OP.replace("0\t\t5.0", "7\t\t5.0"),  # point index out of sequence
        "garbage\n" + OP,
    ],
)
def test_malformed_raw_rejected(text: str) -> None:
    with pytest.raises(RawParseError):
        plots = parse_raw(text)
        select_plot(plots, "op")


def test_zero_points_plot() -> None:
    text = OP.split("Values:")[0].replace("No. Points: 1", "No. Points: 0")
    plot = select_plot(parse_raw(text), "op")
    assert plot.point_count == 0
