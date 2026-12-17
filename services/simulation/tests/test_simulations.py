"""Real ngspice runs through the HTTP API (no mocks)."""

from __future__ import annotations

import math

import pytest
from fastapi.testclient import TestClient

from .conftest import load_ir, run_ok, vec

pytestmark = pytest.mark.usefixtures("ngspice")


def close(actual: float, expected: float, rel: float = 1e-6) -> bool:
    return math.isclose(actual, expected, rel_tol=rel)


def test_dc_resistor(client: TestClient) -> None:
    result = run_ok(client, load_ir("dc_resistor"))
    assert result["analysis"] == "op"
    assert result["plotName"] == "Operating Point"
    assert result["pointCount"] == 1
    assert result["independentVector"] is None
    assert result["engine"]["name"] == "ngspice"
    assert result["engine"]["version"] == client.get("/healthz").json()["ngspice"]["version"]
    assert close(vec(result, "v(n_r1_1)")[0], 5.0)
    assert close(vec(result, "i(@r1[i])")[0], 5e-3)
    assert close(vec(result, "@r1[p]")[0], 25e-3)
    assert close(vec(result, "i(v1)")[0], -5e-3)
    kinds = {v["name"]: (v["kind"], v["unit"]) for v in result["vectors"]}
    assert kinds["v(n_r1_1)"] == ("voltage", "V")
    assert kinds["i(@r1[i])"] == ("current", "A")
    assert kinds["@r1[p]"] == ("power", "W")


def test_divider(client: TestClient) -> None:
    result = run_ok(client, load_ir("divider"))
    assert close(vec(result, "v(n_mid)")[0], 5.0)
    assert close(vec(result, "v(n_in)")[0], 10.0)
    assert close(vec(result, "i(@r1[i])")[0], 5e-4)


def test_rc_tran(client: TestClient) -> None:
    result = run_ok(client, load_ir("rc_tran"))
    assert result["analysis"] == "tran"
    assert result["plotName"] == "Transient Analysis"
    assert result["independentVector"] == "time"
    time = vec(result, "time")
    vout = vec(result, "v(n_out)")
    assert len(time) == len(vout) == result["pointCount"]
    assert result["vectors"][0]["kind"] == "time" and result["vectors"][0]["unit"] == "s"
    # .options interp: uniform grid at tstep (ngspice 47 omits t=0 when uic is set)
    tstep = 1e-5
    steps = [b - a for a, b in zip(time, time[1:], strict=False)]
    assert all(math.isclose(s, tstep, rel_tol=1e-6) for s in steps)
    assert math.isclose(time[-1], 5e-3, rel_tol=1e-9)

    def at(t: float) -> float:
        i = min(range(len(time)), key=lambda k: abs(time[k] - t))
        assert math.isclose(time[i], t, rel_tol=1e-6)
        return vout[i]

    assert math.isclose(at(1e-3), 5 * (1 - math.exp(-1)), rel_tol=5e-3)
    assert math.isclose(at(5e-3), 5 * (1 - math.exp(-5)), rel_tol=5e-3)
    assert "Warning: Interpolated raw file data!" not in result["warnings"]


def test_led_dc_sweep(client: TestClient) -> None:
    result = run_ok(client, load_ir("led_dc_sweep"))
    assert result["analysis"] == "dc"
    assert result["plotName"] == "DC transfer characteristic"
    assert result["pointCount"] == 101
    assert result["independentVector"] == "v(v-sweep)"
    sweep = result["vectors"][0]
    assert sweep["name"] == "v(v-sweep)" and sweep["kind"] == "sweep" and sweep["unit"] == "V"
    assert math.isclose(sweep["values"][-1], 5.0) and sweep["values"][0] == 0
    current = vec(result, "i(@d1[id])")
    assert all(b >= a for a, b in zip(current, current[1:], strict=False))
    v_led = vec(result, "v(n_d1_1)")[-1]
    assert 1.7 <= v_led <= 2.2
    # KCL: resistor current equals diode current
    assert math.isclose(vec(result, "i(@r1[i])")[-1], current[-1], rel_tol=1e-6)


def test_format_coverage(client: TestClient) -> None:
    result = run_ok(client, load_ir("format_coverage"))
    assert result["pointCount"] == 201
    names = [v["name"] for v in result["vectors"]]
    assert {"time", "i(@q1[ic])", "i(@q1[ib])", "i(@l1[i])", "i(l1)", "v(n_3)"} <= set(names)
    assert all(math.isfinite(x) for v in result["vectors"] for x in v["values"])


def test_current_source_saves_and_current_sweep(client: TestClient) -> None:
    ir = {
        "irVersion": 1,
        "title": "current source",
        "elements": [
            {"kind": "I", "name": "I1", "nodes": ["0", "N_A"], "dc": 1e-3},
            {"kind": "R", "name": "R1", "nodes": ["N_A", "0"], "resistance": 1000},
        ],
        "models": [],
        "analysis": {"type": "dc", "source": "I1", "start": 0, "stop": 2e-3, "step": 1e-3},
        "saves": [{"device": "I1", "quantity": "c"}, {"device": "I1", "quantity": "p"}],
    }
    result = run_ok(client, ir)
    assert result["independentVector"] == "i(i-sweep)"
    assert result["vectors"][0]["kind"] == "sweep" and result["vectors"][0]["unit"] == "A"
    assert [round(v, 9) for v in vec(result, "v(n_a)")] == [0, 1, 2]
    assert [round(v, 12) for v in vec(result, "i(@i1[c])")] == [0, 1e-3, 2e-3]
    assert vec(result, "@i1[p]")[2] == pytest.approx(-4e-3, rel=1e-6)


def test_dc_only_current_source_saves_in_transient(client: TestClient) -> None:
    """Saves stay allowed (and are correct) for a current source without a waveform."""
    ir = {
        "irVersion": 1,
        "title": "dc current source tran",
        "elements": [
            {"kind": "I", "name": "I1", "nodes": ["0", "N_A"], "dc": 1e-3},
            {"kind": "R", "name": "R1", "nodes": ["N_A", "0"], "resistance": 2000},
        ],
        "models": [],
        "analysis": {"type": "tran", "tstep": 1e-5, "tstop": 1e-3},
        "saves": [{"device": "I1", "quantity": "c"}, {"device": "I1", "quantity": "p"}, {"device": "R1", "quantity": "i"}],
    }
    result = run_ok(client, ir)
    assert result["pointCount"] > 50
    for v, c, p, i_r in zip(
        vec(result, "v(n_a)"), vec(result, "i(@i1[c])"), vec(result, "@i1[p]"), vec(result, "i(@r1[i])"), strict=True
    ):
        assert close(v, 2.0) and close(c, 1e-3) and close(i_r, 1e-3)
        assert close(p, -2e-3)  # ngspice sign convention: -v * i


def test_bjt_quantities_op(client: TestClient) -> None:
    ir = {
        "irVersion": 1,
        "title": "bjt bias",
        "elements": [
            {"kind": "V", "name": "V1", "nodes": ["N_VCC", "0"], "dc": 5},
            {"kind": "R", "name": "RC", "nodes": ["N_VCC", "N_C"], "resistance": 1000},
            {"kind": "R", "name": "RB", "nodes": ["N_VCC", "N_B"], "resistance": 100000},
            {"kind": "Q", "name": "Q1", "nodes": ["N_C", "N_B", "0"], "model": "QN"},
        ],
        "models": [{"name": "QN", "type": "NPN", "params": {"bf": 100, "IS": 1e-14}}],
        "analysis": {"type": "op"},
        "saves": [{"device": "Q1", "quantity": q} for q in ("ic", "ib", "ie", "p")],
    }
    result = run_ok(client, ir)
    ic, ib, ie = (vec(result, f"i(@q1[{q}])")[0] for q in ("ic", "ib", "ie"))
    assert ic > 0 and ib > 0
    assert math.isclose(ic + ib, -ie, rel_tol=1e-6)
    assert 50 < ic / ib < 101
    assert vec(result, "@q1[p]")[0] > 0


def test_diode_power_is_omitted_not_invented(client: TestClient) -> None:
    """ngspice 47 reports @d1[p] as inf/nan; the service omits it with a warning."""
    ir = load_ir("led_dc_sweep")
    ir["saves"].append({"device": "D1", "quantity": "p"})
    result = run_ok(client, ir)
    names = [v["name"] for v in result["vectors"]]
    if "@d1[p]" not in names:
        assert any(w.startswith("@d1[p]: omitted") for w in result["warnings"])
    else:  # a future ngspice that fixes this must produce finite values
        assert all(math.isfinite(x) for x in vec(result, "@d1[p]"))
