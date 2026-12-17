from __future__ import annotations

from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.ir import CircuitIR
from app.netlist import render_netlist

from .conftest import AUTH, FIXTURE_NAMES, FIXTURES, load_ir


def render(ir: dict[str, Any]) -> str:
    return render_netlist(CircuitIR.model_validate(ir))


def test_fixtures_present() -> None:
    assert {"dc_resistor", "divider", "rc_tran", "led_dc_sweep", "format_coverage", "pwl_step"} <= set(FIXTURE_NAMES)
    # MOSFET (M) and VCVS (E) elements, as the analog-IC parts build them.
    assert {"nmos_dc_sweep", "pmos_dc_sweep", "opamp_inverting", "opamp_follower", "regulator_7805"} <= set(FIXTURE_NAMES)


def test_mosfet_and_vcvs_lines() -> None:
    elements = [
        {"kind": "V", "name": "V1", "nodes": ["A", "0"], "dc": 1},
        {"kind": "M", "name": "M1", "nodes": ["A", "G", "0", "0"], "model": "MN"},
        {"kind": "E", "name": "Eamp", "nodes": ["B", "0", "A", "G"], "gain": 1e5},
        {"kind": "E", "name": "E2", "nodes": ["C", "B", "A", "0"], "gain": -0.5},
        {"kind": "R", "name": "R1", "nodes": ["G", "0"], "resistance": 1e3},
    ]
    models = [{"name": "MN", "type": "NMOS", "params": {"vto": 2, "kp": 0.1, "Lambda": 0.01, "CGSO": 1.6e-7}}]
    text = render(_ir(elements, {"type": "op"}, models, saves=[{"device": "M1", "quantity": "ig"}]))
    assert "M1 A G 0 0 MN\nEamp B 0 A G 100000\nE2 C B A 0 -0.5\n" in text
    assert ".model MN NMOS(CGSO=1.6e-7 KP=0.1 LAMBDA=0.01 VTO=2)\n" in text
    assert ".save all @m1[ig]\n" in text


@pytest.mark.parametrize("name", FIXTURE_NAMES)
def test_fixture_renders_byte_identical(name: str) -> None:
    expected = (FIXTURES / f"{name}.cir").read_bytes()
    assert render(load_ir(name)).encode("ascii") == expected


@pytest.mark.parametrize("name", FIXTURE_NAMES)
def test_netlist_endpoint_matches_fixture(client: TestClient, name: str) -> None:
    response = client.post("/v1/netlist", headers=AUTH, json={"ir": load_ir(name)})
    assert response.status_code == 200, response.text
    assert response.json() == {"netlist": (FIXTURES / f"{name}.cir").read_text()}


def _ir(elements: list[dict[str, Any]], analysis: dict[str, Any], models: list[Any] | None = None, saves: list[Any] | None = None) -> dict[str, Any]:
    return {"irVersion": 1, "title": "t", "elements": elements, "models": models or [], "analysis": analysis, "saves": saves or []}


RC = [
    {"kind": "V", "name": "V1", "nodes": ["A", "0"], "dc": 1},
    {"kind": "R", "name": "R1", "nodes": ["A", "B"], "resistance": 1e3},
    {"kind": "C", "name": "C1", "nodes": ["B", "0"], "capacitance": 4.7e-6},
]


def test_single_trailing_newline_and_no_cr() -> None:
    text = render(_ir(RC, {"type": "op"}))
    assert text.endswith(".end\n") and not text.endswith("\n\n")
    assert "\r" not in text
    assert text == "* t\nV1 A 0 DC 1\nR1 A B 1000\nC1 B 0 4.7e-6\n.op\n.end\n"


@pytest.mark.parametrize(
    ("analysis", "line"),
    [
        ({"type": "tran", "tstep": 1e-5, "tstop": 0.005}, ".tran 1e-5 0.005"),
        ({"type": "tran", "tstep": 1e-5, "tstop": 0.005, "tstart": 0.001}, ".tran 1e-5 0.005 0.001"),
        ({"type": "tran", "tstep": 1e-5, "tstop": 0.005, "tmax": 1e-6}, ".tran 1e-5 0.005 0 1e-6"),
        ({"type": "tran", "tstep": 1e-5, "tstop": 0.005, "uic": True}, ".tran 1e-5 0.005 uic"),
        ({"type": "tran", "tstep": 1e-5, "tstop": 0.005, "uic": False}, ".tran 1e-5 0.005"),
        ({"type": "tran", "tstep": 1e-5, "tstop": 0.005, "tstart": 0, "uic": True}, ".tran 1e-5 0.005 0 uic"),
        ({"type": "dc", "source": "V1", "start": 5, "stop": -5, "step": -0.25}, ".dc V1 5 -5 -0.25"),
        ({"type": "op"}, ".op"),
    ],
)
def test_analysis_lines(analysis: dict[str, Any], line: str) -> None:
    lines = render(_ir(RC, analysis)).splitlines()
    assert lines[-2] == line
    assert (".options interp" in lines) == (analysis["type"] == "tran")


def test_model_params_normalized_and_sorted() -> None:
    elements = [
        {"kind": "V", "name": "V1", "nodes": ["A", "0"], "dc": 1},
        {"kind": "D", "name": "D1", "nodes": ["A", "0"], "model": "DMOD"},
        {"kind": "Q", "name": "Q1", "nodes": ["A", "B", "0"], "model": "QP"},
    ]
    models = [
        {"name": "DMOD", "type": "D", "params": {"rs": 2, "Is": 1e-14, "N": 1.8}},
        {"name": "QP", "type": "PNP", "params": {}},
    ]
    text = render(_ir(elements, {"type": "op"}, models))
    assert ".model DMOD D(IS=1e-14 N=1.8 RS=2)\n" in text
    assert ".model QP PNP()\n" in text
    assert "D1 A 0 DMOD\nQ1 A B 0 QP\n" in text


def test_sources_and_saves() -> None:
    elements = [
        {"kind": "V", "name": "Vin", "nodes": ["A", "0"], "dc": -2.5, "ac": {"magnitude": 1, "phase": 90},
         "waveform": {"type": "pulse", "v1": 0, "v2": 5, "td": 0, "tr": 1e-9, "tf": 1e-9, "pw": 5e-7, "per": 1e-6}},
        {"kind": "I", "name": "I1", "nodes": ["0", "A"], "dc": 0.001},
        {"kind": "L", "name": "L1", "nodes": ["A", "0"], "inductance": 1e-3, "ic": 0.002},
    ]
    saves = [{"device": "Vin", "quantity": "i"}, {"device": "I1", "quantity": "c"}, {"device": "L1", "quantity": "p"}]
    text = render(_ir(elements, {"type": "op"}, saves=saves))
    assert "Vin A 0 DC -2.5 AC 1 90 PULSE(0 5 0 1e-9 1e-9 5e-7 1e-6)\n" in text
    assert "I1 0 A DC 0.001\n" in text
    assert "L1 A 0 0.001 ic=0.002\n" in text
    assert ".save all @vin[i] @i1[c] @l1[p]\n" in text


def test_no_save_line_without_saves() -> None:
    assert ".save" not in render(_ir(RC, {"type": "op"}))


def test_title_text_stays_on_the_comment_line() -> None:
    # TITLE_PATTERN permits dots/parentheses, but no newline can follow, so the
    # text is inert: line 1 is both the SPICE title and a "*" comment.
    text = render({**_ir(RC, {"type": "op"}), "title": ".control (shell) .endc"})
    assert text.splitlines()[0] == "* .control (shell) .endc"
    assert text.count("\n") == 6
