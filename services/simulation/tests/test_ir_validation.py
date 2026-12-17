"""IR validation: everything that could smuggle SPICE syntax or bad numbers is rejected."""

from __future__ import annotations

import json
import math
from collections.abc import Callable
from typing import Any

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.ir import MAX_ELEMENTS, CircuitIR

from .conftest import AUTH, load_ir, mutate

Mutation = Callable[[dict[str, Any]], Any]


def base() -> dict[str, Any]:
    return load_ir("divider")


def with_diode() -> dict[str, Any]:
    return load_ir("led_dc_sweep")


def with_bjt() -> dict[str, Any]:
    return load_ir("format_coverage")


def rejected(ir: dict[str, Any]) -> str:
    with pytest.raises(ValidationError) as info:
        CircuitIR.model_validate(ir)
    return str(info.value)


def setitem(path: list[Any], value: Any) -> Mutation:
    def apply(ir: dict[str, Any]) -> None:
        target: Any = ir
        for key in path[:-1]:
            target = target[key]
        target[path[-1]] = value

    return apply


def with_mosfet() -> dict[str, Any]:
    return load_ir("nmos_dc_sweep")


def with_opamp() -> dict[str, Any]:
    return load_ir("opamp_follower")


def test_fixtures_are_valid() -> None:
    for ir in (base(), with_diode(), with_bjt(), load_ir("rc_tran"), load_ir("dc_resistor"), load_ir("pwl_step")):
        CircuitIR.model_validate(ir)
    for name in ("nmos_dc_sweep", "pmos_dc_sweep", "opamp_inverting", "opamp_follower", "regulator_7805"):
        CircuitIR.model_validate(load_ir(name))


# --- injection attempts ---------------------------------------------------------

INJECTION_STRINGS = [
    "R1\n.control\nshell rm -rf /\n.endc",
    "R1 0 1k\n.include /etc/passwd",
    "R1\n",
    "R1\r",
    "R 1",
    "R1;x",
    "R1=1",
    ".control",
    "shell rm",
    "R1\t",
    "",
    "Ρ1",  # Greek capital rho
    "R" + "x" * 32,  # too long
]


@pytest.mark.parametrize("name", INJECTION_STRINGS)
def test_element_name_injection_rejected(name: str) -> None:
    rejected(mutate(base(), setitem(["elements", 1, "name"], name)))


@pytest.mark.parametrize(
    "node",
    ["N_IN\n.control", "N IN", "N_IN\n", "0\n", " 0", "1N", "", ".endc", "N-1", "N.1", "n" * 65, "NΙ"],
)
def test_node_name_injection_rejected(node: str) -> None:
    rejected(mutate(base(), setitem(["elements", 1, "nodes", 1], node)))


@pytest.mark.parametrize(
    "model",
    ["D_LED_RED\n.control", "D LED", "D_LED_RED\n", ".include", "shell ls", "D(IS=1)", "1D"],
)
def test_model_name_injection_rejected(model: str) -> None:
    rejected(mutate(with_diode(), setitem(["models", 0, "name"], model)))
    rejected(mutate(with_diode(), setitem(["elements", 2, "model"], model)))


@pytest.mark.parametrize(
    "title",
    [
        "x\n.control\nshell rm -rf /\n.endc",
        "x\r\n.include /etc/passwd",
        "x\n",
        "tau = 1 ms",
        "a;b",
        "a*b",
        "$HOME",
        "a\tb",
        "x" * 81,
        "naïve",
    ],
)
def test_title_injection_rejected(title: str) -> None:
    rejected(mutate(base(), setitem(["title"], title)))


@pytest.mark.parametrize("title", ["", "Voltage divider (rev 2.1) - a/b, c_d", "x" * 80])
def test_title_allowed(title: str) -> None:
    CircuitIR.model_validate(mutate(base(), setitem(["title"], title)))


@pytest.mark.parametrize(
    "key",
    ["XYZ", "IS=1 .control", "IS\n.control", "BF", "is ", " IS", "ıs", "IS)", "level", ""],
)
def test_unknown_or_malformed_model_param_rejected(key: str) -> None:
    rejected(mutate(with_diode(), setitem(["models", 0, "params", key], 1.0)))


def test_model_param_keys_case_insensitive_and_normalized() -> None:
    ir = CircuitIR.model_validate(mutate(with_diode(), setitem(["models", 0, "params"], {"is": 1e-14, "Rs": 1})))
    assert ir.models[0].params == {"IS": 1e-14, "RS": 1.0}


def test_duplicate_model_param_after_case_folding_rejected() -> None:
    assert "more than once" in rejected(mutate(with_diode(), setitem(["models", 0, "params"], {"IS": 1e-14, "is": 2e-14})))


def test_bjt_param_not_allowed_on_diode() -> None:
    rejected(mutate(with_diode(), setitem(["models", 0, "params", "BF"], 100)))


@pytest.mark.parametrize(
    "mutation",
    [
        setitem(["spice"], ".control\nshell ls\n.endc"),
        setitem(["netlist"], "* raw\n.end"),
        setitem(["elements", 1, "value"], "1k"),
        setitem(["elements", 1, "extra"], 1),
        setitem(["analysis", "options"], "reltol=1"),
        setitem(["saves", 0, "raw"], "@r1[i]"),
    ],
)
def test_extra_fields_rejected(mutation: Mutation) -> None:
    assert "Extra inputs are not permitted" in rejected(mutate(base(), mutation))


def test_extra_fields_rejected_in_models_and_waveforms() -> None:
    rejected(mutate(with_diode(), setitem(["models", 0, "include"], "/etc/passwd")))
    rejected(mutate(with_bjt(), setitem(["elements", 0, "waveform", "extra"], 1)))
    rejected(mutate(with_bjt(), setitem(["elements", 0, "ac", "extra"], 1)))


# --- structure ---------------------------------------------------------------------


@pytest.mark.parametrize("version", [2, 0, True, 1.0, "1", None])
def test_ir_version(version: Any) -> None:
    rejected(mutate(base(), setitem(["irVersion"], version)))


@pytest.mark.parametrize("kind", ["X", "B", "K", "r", "S", "F", "G", "H", "m", "e"])
def test_unknown_element_kind(kind: str) -> None:
    rejected(mutate(base(), setitem(["elements", 1, "kind"], kind)))


def test_name_must_start_with_kind_letter() -> None:
    assert "must start with R" in rejected(mutate(base(), setitem(["elements", 1, "name"], "C9")))
    CircuitIR.model_validate(mutate(base(), setitem(["elements", 1, "name"], "r1")))


def test_duplicate_names_case_insensitive() -> None:
    assert "duplicate element name" in rejected(mutate(base(), setitem(["elements", 2, "name"], "r1")))


def test_node_counts() -> None:
    rejected(mutate(base(), setitem(["elements", 1, "nodes"], ["A", "B", "0"])))
    rejected(mutate(base(), setitem(["elements", 1, "nodes"], ["A"])))
    rejected(mutate(with_bjt(), setitem(["elements", 4, "nodes"], ["N_3", "N_2"])))
    rejected(mutate(with_bjt(), setitem(["elements", 4, "nodes"], ["N_3", "N_2", "0", "0"])))
    rejected(mutate(base(), setitem(["elements", 1, "nodes"], "N_IN N_MID")))


def test_elements_count() -> None:
    rejected(mutate(base(), setitem(["elements"], [])))
    many = [{"kind": "R", "name": f"R{i}", "nodes": ["A", "0"], "resistance": 1} for i in range(MAX_ELEMENTS + 1)]
    assert "at most 5000" in rejected(mutate(base(), setitem(["elements"], many)))


# --- numbers -----------------------------------------------------------------------


@pytest.mark.parametrize("value", [math.nan, math.inf, -math.inf, "1k", "10", True, None, [1], 0, -1, 1e400])
def test_resistance_must_be_finite_positive_number(value: Any) -> None:
    rejected(mutate(base(), setitem(["elements", 1, "resistance"], value)))


@pytest.mark.parametrize(
    ("path", "value"),
    [
        (["elements", 0, "dc"], math.nan),
        (["elements", 0, "dc"], "5"),
        (["elements", 6, "capacitance"], 0),
        (["elements", 6, "capacitance"], -1e-9),
        (["elements", 2, "inductance"], 0),
        (["elements", 2, "ic"], math.inf),
        (["elements", 0, "waveform", "freq"], math.nan),
        (["elements", 0, "ac", "magnitude"], math.inf),
        (["models", 0, "params", "BF"], math.nan),
        (["models", 0, "params", "BF"], "200"),
        (["analysis", "tstep"], math.inf),
    ],
)
def test_non_finite_or_wrong_typed_numbers(path: list[Any], value: Any) -> None:
    rejected(mutate(with_bjt(), setitem(path, value)))


def test_json_nan_through_api_is_invalid_ir(client: TestClient) -> None:
    body = json.dumps({"ir": mutate(base(), setitem(["elements", 1, "resistance"], math.nan))})
    assert "NaN" in body
    response = client.post("/v1/jobs", headers={**AUTH, "content-type": "application/json"}, content=body)
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "INVALID_IR"


# --- models ------------------------------------------------------------------------


def test_model_references() -> None:
    assert "undefined model" in rejected(mutate(with_diode(), setitem(["elements", 2, "model"], "NOPE")))
    as_npn = mutate(with_diode(), setitem(["models", 0], {"name": "D_LED_RED", "type": "NPN", "params": {"IS": 1e-14}}))
    assert "type D" in rejected(as_npn)
    as_diode = mutate(with_bjt(), setitem(["models", 0], {"name": "Q_NPN_GENERIC", "type": "D", "params": {}}))
    assert "NPN or PNP" in rejected(as_diode)
    rejected(mutate(with_bjt(), setitem(["models", 0, "type"], "NMOS")))
    # references are case-insensitive, like SPICE
    CircuitIR.model_validate(mutate(with_diode(), setitem(["elements", 2, "model"], "d_led_red")))


def test_duplicate_model_names() -> None:
    def dup(ir: dict[str, Any]) -> None:
        ir["models"].append({**ir["models"][0], "name": "d_led_red"})

    assert "duplicate model name" in rejected(mutate(with_diode(), dup))


# --- analyses ----------------------------------------------------------------------


@pytest.mark.parametrize(
    ("analysis", "fragment"),
    [
        ({"type": "dc", "source": "V9", "start": 0, "stop": 1, "step": 0.1}, "not a V or I element"),
        ({"type": "dc", "source": "R1", "start": 0, "stop": 1, "step": 0.1}, "not a V or I element"),
        ({"type": "dc", "source": "V1", "start": 0, "stop": 1, "step": 0}, "non-zero"),
        ({"type": "dc", "source": "V1", "start": 0, "stop": 1, "step": -0.1}, "sign"),
        ({"type": "dc", "source": "V1", "start": 1, "stop": 0, "step": 0.1}, "sign"),
        ({"type": "dc", "source": "V1", "start": 0, "stop": 1, "step": 1e-6}, "too many points"),
        ({"type": "dc", "source": "V1", "start": -1e300, "stop": 1e300, "step": 1e-300}, "too many points"),
        ({"type": "dc", "source": "V1 0", "start": 0, "stop": 1, "step": 0.1}, "element name"),
        ({"type": "tran", "tstep": 0, "tstop": 1}, "greater than 0"),
        ({"type": "tran", "tstep": 1e-3, "tstop": 0}, "greater than 0"),
        ({"type": "tran", "tstep": -1e-3, "tstop": 1}, "greater than 0"),
        ({"type": "tran", "tstep": 1e-9, "tstop": 1}, "too large"),
        ({"type": "tran", "tstep": 1e-3, "tstop": 1, "tstart": -0.1}, "tstart"),
        ({"type": "tran", "tstep": 1e-3, "tstop": 1, "tstart": 1}, "tstart"),
        ({"type": "tran", "tstep": 1e-3, "tstop": 1, "tmax": 0}, "greater than 0"),
        ({"type": "tran", "tstep": 1e-3, "tstop": 1, "uic": "yes"}, "boolean"),
        ({"type": "tran", "tstep": 1e-3, "tstop": 1, "uic": 1}, "boolean"),
        ({"type": "ac", "variation": "dec", "points": 10, "fstart": 1, "fstop": 1e6}, "tag"),
        ({"type": "op", "extra": 1}, "Extra inputs"),
    ],
)
def test_analysis_rules(analysis: dict[str, Any], fragment: str) -> None:
    assert fragment in rejected(mutate(base(), setitem(["analysis"], analysis)))


def test_dc_accepts_descending_and_current_source_and_single_point() -> None:
    CircuitIR.model_validate(mutate(base(), setitem(["analysis"], {"type": "dc", "source": "v1", "start": 1, "stop": 0, "step": -0.1})))
    CircuitIR.model_validate(mutate(base(), setitem(["analysis"], {"type": "dc", "source": "V1", "start": 2, "stop": 2, "step": 1})))
    ir = mutate(base(), setitem(["elements", 0], {"kind": "I", "name": "I1", "nodes": ["0", "N_IN"], "dc": 1e-3}))
    ir["saves"] = []
    CircuitIR.model_validate(mutate(ir, setitem(["analysis"], {"type": "dc", "source": "I1", "start": 0, "stop": 1e-3, "step": 1e-4})))


def test_tran_point_limit_boundary() -> None:
    # 0.02 / 1e-7 == 200000.0 exactly in IEEE doubles (same in JS).
    CircuitIR.model_validate(mutate(base(), setitem(["analysis"], {"type": "tran", "tstep": 1e-7, "tstop": 0.02})))
    rejected(mutate(base(), setitem(["analysis"], {"type": "tran", "tstep": 1e-7, "tstop": 0.0200001})))


# --- saves ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("save", "fragment"),
    [
        ({"device": "R9", "quantity": "i"}, "no element named"),
        ({"device": "R1", "quantity": "id"}, "not available for R"),
        ({"device": "R1", "quantity": "i] .control"}, "not available"),
        ({"device": "R1", "quantity": "I"}, "not available"),
        ({"device": "R1\n.control", "quantity": "i"}, "element name"),
        ({"device": "V1", "quantity": "c"}, "not available for V"),
        ({"device": "R1", "quantity": 1}, "valid string"),
    ],
)
def test_save_rules(save: dict[str, Any], fragment: str) -> None:
    assert fragment in rejected(mutate(base(), setitem(["saves", 0], save)))


def test_save_quantities_per_kind() -> None:
    ir = with_bjt()
    del ir["elements"][1]["waveform"]  # I1 saves are only allowed on DC-only current sources
    ir["saves"] = [
        {"device": "Q1", "quantity": q} for q in ("ic", "ib", "ie", "p")
    ] + [{"device": "I1", "quantity": "c"}, {"device": "I1", "quantity": "p"}, {"device": "L1", "quantity": "i"},
         {"device": "C1", "quantity": "p"}, {"device": "V1", "quantity": "i"}, {"device": "r1", "quantity": "p"}]
    CircuitIR.model_validate(ir)
    rejected(mutate(ir, setitem(["saves", 0], {"device": "I1", "quantity": "i"})))
    rejected(mutate(ir, setitem(["saves", 0], {"device": "Q1", "quantity": "id"})))


@pytest.mark.parametrize(
    "waveform",
    [
        {"type": "pulse", "v1": 0, "v2": 0.001, "td": 0.0001, "tr": 1e-6, "tf": 1e-6, "pw": 0.0005, "per": 0.001},
        {"type": "sin", "vo": 0, "va": 1e-3, "freq": 1000, "td": 0, "theta": 0, "phase": 0},
        {"type": "pwl", "points": [0, 0, 1e-3, 2e-3]},
    ],
)
@pytest.mark.parametrize("quantity", ["c", "p"])
@pytest.mark.parametrize("analysis", [{"type": "tran", "tstep": 1e-5, "tstop": 0.002}, {"type": "op"}])
def test_saves_of_current_source_with_waveform_rejected(
    waveform: dict[str, Any], quantity: str, analysis: dict[str, Any]
) -> None:
    ir = with_bjt()  # I1 is a current source
    ir["elements"][1]["waveform"] = waveform
    ir["analysis"] = analysis
    ir["saves"].append({"device": "i1", "quantity": quantity})
    message = rejected(ir)
    assert f"saves[3]: cannot save {quantity} of current source I1 because it has a waveform" in message
    assert f"ngspice 47 reports @i1[{quantity}] from the source's DC value during a transient" in message
    # Without the save the same circuit is fine, and other devices' saves still work.
    ir["saves"].pop()
    CircuitIR.model_validate(ir)


def test_saves_of_current_source_with_waveform_via_api(client: TestClient) -> None:
    ir = with_bjt()
    ir["saves"] = [{"device": "I1", "quantity": "c"}]
    for path in ("/v1/jobs", "/v1/netlist"):
        response = client.post(path, headers=AUTH, json={"ir": ir})
        assert response.status_code == 422
        error = response.json()["error"]
        assert error["code"] == "INVALID_IR"
        assert "current source I1 because it has a waveform" in error["message"]
        assert json.loads(error["detail"])[0]["type"] == "current_source_waveform_save"


# --- ground --------------------------------------------------------------------------


def _floating() -> dict[str, Any]:
    ir = base()
    ir["elements"][0]["nodes"] = ["N_IN", "N_GND"]
    ir["elements"][2]["nodes"] = ["N_MID", "N_GND"]
    return ir


def test_missing_ground_rejected() -> None:
    assert "no ground reference" in rejected(_floating())


def test_missing_ground_via_api(client: TestClient) -> None:
    for path in ("/v1/jobs", "/v1/netlist"):
        response = client.post(path, headers=AUTH, json={"ir": _floating()})
        assert response.status_code == 422
        error = response.json()["error"]
        assert error["code"] == "INVALID_IR"
        assert "ground" in error["message"]
        assert isinstance(error["detail"], str)


def test_api_rejects_raw_spice_text(client: TestClient) -> None:
    response = client.post("/v1/jobs", headers=AUTH, json={"netlist": "* x\nV1 1 0 1\n.control\nshell id\n.endc\n.end\n"})
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "INVALID_IR"
    response = client.post("/v1/jobs", headers=AUTH, json={"ir": base(), "netlist": "* x\n.end\n"})
    assert response.status_code == 422


def test_invalid_ir_error_shape(client: TestClient) -> None:
    response = client.post("/v1/jobs", headers=AUTH, json={"ir": mutate(base(), setitem(["elements", 1, "name"], "R1\n.control"))})
    assert response.status_code == 422
    error = response.json()["error"]
    assert error["code"] == "INVALID_IR"
    assert error["message"].startswith("Invalid circuit IR: ir.elements[1]")
    detail = json.loads(error["detail"])
    assert detail[0]["loc"][:3] == ["ir", "elements", 1]
    assert ".control" not in error["message"]  # user input is not echoed


def test_invalid_json_body(client: TestClient) -> None:
    response = client.post("/v1/jobs", headers={**AUTH, "content-type": "application/json"}, content=b"{not json")
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "INVALID_IR"


@pytest.mark.parametrize("timeout", [0, -1, "5", True])
def test_invalid_timeout_seconds(client: TestClient, timeout: Any) -> None:
    response = client.post("/v1/jobs", headers=AUTH, json={"ir": base(), "timeoutSeconds": timeout})
    assert response.status_code == 422


# --- MOSFET (M) and VCVS (E) elements --------------------------------------------------


def _mosfet(ir: dict[str, Any]) -> dict[str, Any]:
    return next(e for e in ir["elements"] if e["kind"] == "M")


def _vcvs(ir: dict[str, Any]) -> dict[str, Any]:
    return next(e for e in ir["elements"] if e["kind"] == "E")


def test_mosfet_and_vcvs_parse() -> None:
    ir = CircuitIR.model_validate(with_opamp())
    assert {el.kind for el in ir.elements} >= {"E", "R", "C", "V", "D"}
    mos = CircuitIR.model_validate(with_mosfet())
    assert [el.kind for el in mos.elements].count("M") == 1
    assert mos.models[0].type == "NMOS"


@pytest.mark.parametrize("nodes", [["A", "B", "0"], ["A", "B", "0", "0", "0"], "X_Q1_d N_Q1_2 0 0", ["A", "B", "0", "N\n.control"]])
def test_mosfet_and_vcvs_need_four_valid_nodes(nodes: Any) -> None:
    rejected(mutate(with_mosfet(), lambda ir: _mosfet(ir).__setitem__("nodes", nodes)))
    rejected(mutate(with_opamp(), lambda ir: _vcvs(ir).__setitem__("nodes", nodes)))


def test_mosfet_needs_a_mos_model() -> None:
    def to_npn(ir: dict[str, Any]) -> None:
        ir["models"][0] = {"name": ir["models"][0]["name"], "type": "NPN", "params": {"IS": 1e-14}}

    assert "NMOS or PMOS" in rejected(mutate(with_mosfet(), to_npn))
    assert "undefined model" in rejected(mutate(with_mosfet(), lambda ir: _mosfet(ir).__setitem__("model", "NOPE")))
    # A BJT cannot use a MOS card either.
    as_q = mutate(with_bjt(), setitem(["models", 0], {"name": "Q_NPN_GENERIC", "type": "PMOS", "params": {"VTO": -1}}))
    assert "NPN or PNP" in rejected(as_q)
    # PMOS is the other accepted type.
    CircuitIR.model_validate(mutate(with_mosfet(), setitem(["models", 0, "type"], "PMOS")))


@pytest.mark.parametrize("key", ["LEVEL", "W", "L", "BF", "N", "VTO ", "KP=1 .control", "UO", ""])
def test_mos_parameter_allow_list(key: str) -> None:
    assert "not allowed for type NMOS" in rejected(mutate(with_mosfet(), setitem(["models", 0, "params", key], 1.0)))


@pytest.mark.parametrize(
    ("key", "value"),
    [("KP", 0), ("KP", -0.1), ("KP", 1e4), ("TOX", 0), ("LAMBDA", -0.01), ("VTO", 200), ("VTO", -101), ("IS", 0),
     ("PB", 0), ("PHI", 0), ("CBD", -1e-12), ("CGSO", 1), ("MJ", 1), ("FC", 1), ("RD", -1), ("GAMMA", 11)],
)
def test_mos_parameter_bounds(key: str, value: float) -> None:
    message = rejected(mutate(with_mosfet(), setitem(["models", 0, "params", key], value)))
    assert f"parameter {key} must be" in message


@pytest.mark.parametrize(
    ("key", "value"),
    [("KP", 1e-6), ("VTO", -100), ("VTO", 0), ("LAMBDA", 0), ("TOX", 1e-8), ("GAMMA", 0.5), ("PHI", 0.6), ("MJ", 0.5), ("RS", 0)],
)
def test_mos_parameter_bounds_accept(key: str, value: float) -> None:
    CircuitIR.model_validate(mutate(with_mosfet(), setitem(["models", 0, "params", key], value)))


@pytest.mark.parametrize("gain", [math.nan, math.inf, -math.inf, "2", True, None, [1], 1.0000001e9, -2e9])
def test_vcvs_gain_must_be_a_bounded_number(gain: Any) -> None:
    rejected(mutate(with_opamp(), lambda ir: _vcvs(ir).__setitem__("gain", gain)))


@pytest.mark.parametrize("gain", [0, -1e9, 1e9, 0.5, -2.5])
def test_vcvs_gain_accepted(gain: float) -> None:
    CircuitIR.model_validate(mutate(with_opamp(), lambda ir: _vcvs(ir).__setitem__("gain", gain)))


def test_mosfet_and_vcvs_reject_extra_fields_and_wrong_prefix() -> None:
    assert "Extra inputs" in rejected(mutate(with_mosfet(), lambda ir: _mosfet(ir).__setitem__("w", 1e-4)))
    assert "Extra inputs" in rejected(mutate(with_opamp(), lambda ir: _vcvs(ir).__setitem__("value", "V(1)*2")))
    assert "must start with M" in rejected(mutate(with_mosfet(), lambda ir: _mosfet(ir).__setitem__("name", "Q1")))
    assert "must start with E" in rejected(mutate(with_opamp(), lambda ir: _vcvs(ir).__setitem__("name", "B1")))


def test_mosfet_saves() -> None:
    ir = with_mosfet()  # DC sweep
    ir["saves"] = [{"device": "M_Q1", "quantity": q} for q in ("id", "is", "ig", "ib", "p")]
    CircuitIR.model_validate(ir)
    rejected(mutate(ir, setitem(["saves", 0, "quantity"], "ic")))
    rejected(mutate(ir, setitem(["saves", 0, "quantity"], "vgs")))


@pytest.mark.parametrize("quantity", ["id", "is", "ib", "p"])
def test_mosfet_terminal_current_saves_rejected_in_transient(quantity: str) -> None:
    ir = with_mosfet()
    ir["analysis"] = {"type": "tran", "tstep": 1e-6, "tstop": 1e-4}
    ir["saves"].append({"device": "m_q1", "quantity": quantity})
    message = rejected(ir)
    assert f"saves[1]: cannot save {quantity} of MOSFET M_Q1 in a transient analysis" in message
    assert "gate-capacitance displacement currents" in message
    # The gate current stays allowed (it is exact), and so are the fixture's own saves.
    ir["saves"][-1]["quantity"] = "ig"
    CircuitIR.model_validate(ir)


def test_vcvs_saves() -> None:
    ir = with_opamp()
    ir["saves"] = [{"device": "E_U1_A", "quantity": "i"}, {"device": "E_U1_A", "quantity": "p"}]
    CircuitIR.model_validate(ir)
    rejected(mutate(ir, setitem(["saves", 0, "quantity"], "v")))
