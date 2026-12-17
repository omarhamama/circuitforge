"""The analog-IC parts (MOSFETs, op-amp, 78xx regulator) through real ngspice.

The fixtures are the exact IR the editor builds for these parts
(packages/schematic-engine/src/__tests__/analog-ics.test.ts checks that), so
these tests check the shipped models against closed-form or datasheet-typical
behaviour — not against their own earlier output.
"""

from __future__ import annotations

import math
from typing import Any

import pytest
from fastapi.testclient import TestClient

from .conftest import load_ir, mutate, run_ok, vec

pytestmark = pytest.mark.usefixtures("ngspice")


def element(ir: dict[str, Any], name: str) -> dict[str, Any]:
    return next(e for e in ir["elements"] if e["name"] == name)


def model_params(ir: dict[str, Any], name: str) -> dict[str, float]:
    return next(m for m in ir["models"] if m["name"] == name)["params"]


def set_value(name: str, key: str, value: Any):
    def apply(ir: dict[str, Any]) -> None:
        element(ir, name)[key] = value

    return apply


def op_at(ir: dict[str, Any], **sources: float) -> dict[str, Any]:
    """The same circuit as an operating point, with the given V sources' DC values."""

    def apply(out: dict[str, Any]) -> None:
        out["analysis"] = {"type": "op"}
        for name, value in sources.items():
            element(out, name)["dc"] = value

    return mutate(ir, apply)


# --- MOSFETs -------------------------------------------------------------------------


def nmos_saturation_current(p: dict[str, float], vgs: float, vds: float) -> float:
    """Shichman–Hodges (level 1, W/L = 1) drain current in saturation."""
    return p["KP"] / 2 * (vgs - p["VTO"]) ** 2 * (1 + p["LAMBDA"] * vds)


def test_nmos_square_law_in_saturation_and_cutoff(client: TestClient) -> None:
    ir = load_ir("nmos_dc_sweep")
    p = model_params(ir, "MN_Q1")
    vds = element(ir, "V1")["dc"]
    result = run_ok(client, ir)
    vgs = vec(result, "v(v-sweep)")
    i_d = vec(result, "i(v_q1_d)")
    i_s = vec(result, "i(v_q1_s)")
    i_g = vec(result, "i(@m_q1[ig])")
    assert len(vgs) == 21
    saturated = 0
    for v, d, s, g in zip(vgs, i_d, i_s, i_g, strict=True):
        if v <= p["VTO"]:
            assert abs(d) < 1e-9  # cutoff: only junction leakage / gmin
        else:
            assert v - p["VTO"] <= vds  # saturation for the whole sweep
            assert d == pytest.approx(nmos_saturation_current(p, v, vds), rel=1e-6, abs=1e-10)
            saturated += 1
        assert g == 0  # insulated gate at DC
        assert d + g + s == pytest.approx(0, abs=1e-12)  # the pin currents balance
    assert saturated == 12
    # The 5 V supply delivers the drain current.
    assert vec(result, "i(v1)")[-1] == pytest.approx(-i_d[-1], rel=1e-9)


def test_nmos_triode_and_on_resistance(client: TestClient) -> None:
    ir = load_ir("nmos_dc_sweep")
    p = model_params(ir, "MN_Q1")
    # Triode: ID = KP·((VGS − VTO)·VDS − VDS²/2)·(1 + λ·VDS).
    result = run_ok(client, op_at(ir, V1=0.5, V2=5.0))
    expected = p["KP"] * ((5 - p["VTO"]) * 0.5 - 0.5**2 / 2) * (1 + p["LAMBDA"] * 0.5)
    assert vec(result, "i(v_q1_d)")[0] == pytest.approx(expected, rel=1e-6)
    # Description: "about 1.25 Ω on-resistance at VGS = 10 V" (2N7000 datasheet typical: 1.2 Ω).
    result = run_ok(client, op_at(ir, V1=0.01, V2=10.0))
    r_on = 0.01 / vec(result, "i(v_q1_d)")[0]
    assert r_on == pytest.approx(1 / (p["KP"] * (10 - p["VTO"])), rel=0.01)
    assert r_on == pytest.approx(1.25, rel=0.01)


def test_pmos_mirrors_the_nmos(client: TestClient) -> None:
    ir = load_ir("pmos_dc_sweep")
    p = model_params(ir, "MP_Q1")
    assert p["VTO"] < 0
    result = run_ok(client, ir)
    v2 = vec(result, "v(v-sweep)")
    vg = vec(result, "v(n_q1_2)")
    vd = vec(result, "v(n_q1_1)")
    i_d = vec(result, "i(v_q1_d)")
    for sweep, gate, drain, d in zip(v2, vg, vd, i_d, strict=True):
        assert gate == pytest.approx(-sweep, abs=1e-12)  # V2's + terminal is grounded
        assert drain == pytest.approx(-5.0, abs=1e-12)
        vgs, vds = gate, drain  # source at ground
        if vgs >= p["VTO"]:
            assert abs(d) < 1e-9
        else:
            # Mirror of the square law: current flows out of the drain.
            expected = -p["KP"] / 2 * (vgs - p["VTO"]) ** 2 * (1 - p["LAMBDA"] * vds)
            assert d == pytest.approx(expected, rel=1e-6, abs=1e-10)
            assert d < 0
    # Description: "about 6 Ω on-resistance at VGS = −5 V".
    result = run_ok(client, op_at(ir, V1=0.01, V2=5.0))  # drain at -10 mV, gate at -5 V
    r_on = 0.01 / -vec(result, "i(v_q1_d)")[0]
    assert r_on == pytest.approx(1 / (p["KP"] * (5 + p["VTO"])), rel=0.01)
    assert 5.5 < r_on < 6.5


def test_mosfet_body_diode_conducts_in_reverse(client: TestClient) -> None:
    # Gate off, drain pulled 0.75 V below the source: the bulk–drain junction (body diode) conducts.
    ir = op_at(load_ir("nmos_dc_sweep"), V1=-0.75, V2=0.0)
    result = run_ok(client, ir)
    i_d = vec(result, "i(v_q1_d)")[0]
    is_ = model_params(ir, "MN_Q1")["IS"]
    vt = 8.617333262e-5 * 300.15
    assert i_d == pytest.approx(-is_ * (math.exp(0.75 / vt) - 1), rel=0.02)


def test_mosfet_gate_current_save_is_exact_in_a_transient(client: TestClient) -> None:
    """@m[ig] is allowed in transients: it equals the current measured by a series 0 V source."""
    ir = load_ir("nmos_dc_sweep")
    element(ir, "V2")["waveform"] = {"type": "pulse", "v1": 0, "v2": 5, "td": 1e-7, "tr": 1e-8, "tf": 1e-8, "pw": 4e-7, "per": 1e-6}
    ir["elements"] += [
        {"kind": "V", "name": "VSG", "nodes": ["N_Q1_2", "N_G2"], "dc": 0},
        {"kind": "R", "name": "RG", "nodes": ["N_G2", "N_GI"], "resistance": 100},
    ]
    element(ir, "M_Q1")["nodes"][1] = "N_GI"
    ir["elements"].append({"kind": "R", "name": "RD", "nodes": ["N_Q1_1", "N_DD"], "resistance": 100})
    element(ir, "V1")["nodes"][0] = "N_DD"
    ir["analysis"] = {"type": "tran", "tstep": 1e-9, "tstop": 1e-6, "tmax": 1e-9}
    result = run_ok(client, ir)
    i_sense = vec(result, "i(vsg)")
    i_g = vec(result, "i(@m_q1[ig])")
    assert max(abs(x) for x in i_sense) > 1e-3  # gate charge current flows on the edges
    for a, b in zip(i_sense, i_g, strict=True):
        assert b == pytest.approx(a, rel=1e-6, abs=1e-9)
    # The drain sense source measures the full drain terminal current; the pin currents balance at every step.
    for d, g, s in zip(vec(result, "i(v_q1_d)"), i_g, vec(result, "i(v_q1_s)"), strict=True):
        assert d + g + s == pytest.approx(0, abs=1e-9)


# --- Op-amp ---------------------------------------------------------------------------


def opamp_pin_currents(result: dict[str, Any], i: int) -> dict[str, float]:
    r_in = vec(result, "i(@r_u1_in[i])")[i]
    return {
        "OUT": -vec(result, "i(@r_u1_out[i])")[i],
        "IN+": r_in,
        "IN-": -r_in,
        "V+": vec(result, "i(v_u1_vp)")[i],
        "V-": vec(result, "i(v_u1_vn)")[i],
    }


def test_opamp_inverting_gain_and_rail_clamp(client: TestClient) -> None:
    ir = load_ir("opamp_inverting")
    r1 = element(ir, "R1")["resistance"]
    r2 = element(ir, "R2")["resistance"]
    vp, vn = element(ir, "V2")["dc"], -element(ir, "V3")["dc"]
    headroom = element(ir, "V_U1_HI")["dc"]
    rout = element(ir, "R_U1_OUT")["resistance"]
    result = run_ok(client, ir)
    vin = vec(result, "v(v-sweep)")
    vout = vec(result, "v(n_u1_out)")
    linear = 0
    for i, (x, y) in enumerate(zip(vin, vout, strict=True)):
        currents = opamp_pin_currents(result, i)
        assert sum(currents.values()) == pytest.approx(0, abs=1e-7)  # no hidden ground in the model
        if abs(x) * r2 / r1 <= vp - headroom - 0.5:
            if x != 0:
                assert y / x == pytest.approx(-r2 / r1, rel=1e-3)  # −R2/R1 within 0.1 %
                linear += 1
            else:
                assert abs(y) < 1e-6
        else:
            # Clamped: never past V± ∓ headroom, and short of it only by the output stage's drop under load.
            i_out = abs(currents["OUT"])
            if y > 0:
                assert vp - headroom - i_out * rout - 0.1 < y < vp - headroom + 0.01
            else:
                assert vn + headroom - 0.01 < y < vn + headroom + i_out * rout + 0.1
    assert linear == 10


def test_opamp_supply_currents(client: TestClient) -> None:
    """About 1 mA quiescent current from V+ to V−; sourcing current comes from V+, sinking current goes to V−."""
    ir = load_ir("opamp_inverting")
    quiet = opamp_pin_currents(run_ok(client, op_at(ir, V1=0.0)), 0)
    assert quiet["V+"] == pytest.approx(1e-3, rel=0.1)
    assert quiet["V-"] == pytest.approx(-quiet["V+"], rel=1e-3)
    sourcing = opamp_pin_currents(run_ok(client, op_at(ir, V1=-0.5)), 0)  # output +5 V into 2 k || 10 k
    assert sourcing["OUT"] < -2e-3
    assert sourcing["V+"] == pytest.approx(-sourcing["OUT"] + 0.3e-3, abs=0.2e-3)
    sinking = opamp_pin_currents(run_ok(client, op_at(ir, V1=0.5)), 0)
    assert sinking["OUT"] > 2e-3
    assert -sinking["V-"] == pytest.approx(sinking["OUT"] + 0.3e-3, abs=0.2e-3)


def test_opamp_follower_tracks_within_the_swing(client: TestClient) -> None:
    ir = load_ir("opamp_follower")
    vp = element(ir, "V2")["dc"]
    headroom = element(ir, "V_U1_HI")["dc"]
    result = run_ok(client, ir)
    vin = vec(result, "v(v-sweep)")
    vout = vec(result, "v(n_u1_out)")
    tracked = 0
    for x, y in zip(vin, vout, strict=True):
        if headroom + 0.25 <= x <= vp - headroom - 0.25:
            assert y == pytest.approx(x, rel=1e-3)  # voltage follower within 0.1 %
            tracked += 1
        # Single 5 V supply: the output stays within [headroom, 5 V − headroom].
        assert headroom - 0.05 < y < vp - headroom + 0.01
    assert tracked == 7
    assert vout[0] == pytest.approx(headroom, abs=0.05)
    assert vout[-1] == pytest.approx(vp - headroom, abs=0.05)


def test_opamp_follower_bandwidth_is_the_gain_bandwidth(client: TestClient) -> None:
    """Unity-gain follower with one dominant pole: a small step settles with τ = 1 / (2π·GBW)."""
    ir = load_ir("opamp_follower")
    gain = element(ir, "E_U1_A")["gain"]
    c = element(ir, "C_U1_P")["capacitance"]
    gbw = gain / (2 * math.pi * 1e6 * c)
    assert gbw == pytest.approx(1e6, rel=1e-9)
    element(ir, "V1")["waveform"] = {"type": "pulse", "v1": 2.5, "v2": 2.6, "td": 1e-7, "tr": 1e-10, "tf": 1e-10, "pw": 1e-5, "per": 2e-5}
    ir["analysis"] = {"type": "tran", "tstep": 2e-9, "tstop": 1.5e-6, "tmax": 2e-9}
    result = run_ok(client, ir)
    time = vec(result, "time")
    vout = vec(result, "v(n_u1_out)")
    tau = (1 + 1 / gain) / (2 * math.pi * gbw)
    for k in (1, 2, 4):
        t = 1e-7 + k * tau
        i = min(range(len(time)), key=lambda j: abs(time[j] - t))
        expected = 2.5 + 0.1 * (1 - math.exp(-(time[i] - 1e-7 - 5e-11) / tau))
        assert vout[i] == pytest.approx(expected, abs=0.002)


# --- 78xx regulator ---------------------------------------------------------------------


def regulator_currents(result: dict[str, Any], i: int) -> tuple[float, float, float]:
    return vec(result, "i(v_u1_in)")[i], vec(result, "i(v_u1_gnd)")[i], vec(result, "i(v_u1_out)")[i]


def test_regulator_regulates_and_drops_out(client: TestClient) -> None:
    ir = load_ir("regulator_7805")
    nominal = 5.0
    result = run_ok(client, ir)
    vin = vec(result, "v(v-sweep)")
    vout = vec(result, "v(n_r1_1)")
    regulated = dropout = 0
    for i, (x, y) in enumerate(zip(vin, vout, strict=True)):
        i_in, i_gnd, i_out = regulator_currents(result, i)
        assert i_in + i_gnd + i_out == pytest.approx(0, abs=1e-9)
        if x >= nominal + 3:
            assert y == pytest.approx(nominal, rel=0.02)
            assert 4e-3 < -i_gnd < 6e-3  # "about 5 mA flows out of GND"
            regulated += 1
        elif 3 <= x <= nominal + 1.5:
            # Too little input: the output follows the input minus the dropout (100 mA load).
            assert 1.4 < x - y < 2.3
            dropout += 1
    assert regulated == 17 and dropout >= 12
    slope = (vout[vin.index(6.0)] - vout[vin.index(4.0)]) / 2.0
    assert slope == pytest.approx(1.0, abs=0.05)
    # The output pin delivers the load current (5 V / 50 Ω).
    assert regulator_currents(result, vin.index(10.0))[2] == pytest.approx(-nominal / 50, rel=0.02)


@pytest.mark.parametrize(("nominal", "r_fb1"), [(3.3, 2050), (9.0, 7750), (12.0, 10750)])
def test_regulator_other_output_voltages(client: TestClient, nominal: float, r_fb1: float) -> None:
    ir = mutate(load_ir("regulator_7805"), set_value("R_U1_FB1", "resistance", r_fb1))
    element(ir, "R1")["resistance"] = nominal / 0.1  # 100 mA load
    result = run_ok(client, op_at(ir, V1=nominal + 3))
    assert vec(result, "v(n_r1_1)")[0] == pytest.approx(nominal, rel=0.02)


def test_regulator_dropout_and_current_limit_at_high_current(client: TestClient) -> None:
    ir = load_ir("regulator_7805")
    element(ir, "R1")["resistance"] = 5.0  # 1 A
    result = run_ok(client, op_at(ir, V1=6.5))
    out = vec(result, "v(n_r1_1)")[0]
    assert 1.8 < 6.5 - out < 2.4  # "dropout ≈ 2 V at 1 A" (7805 datasheet typical: 2 V)
    element(ir, "R1")["resistance"] = 0.01  # short circuit
    result = run_ok(client, op_at(ir, V1=10.0))
    i_short = -regulator_currents(result, 0)[2]
    assert 2.0 < i_short < 2.6  # "limits near 2.3 A" (7805 datasheet: 2.1–2.2 A short-circuit / peak)


def test_regulator_starts_up_in_a_transient(client: TestClient) -> None:
    ir = load_ir("regulator_7805")
    element(ir, "V1")["dc"] = 0
    element(ir, "V1")["waveform"] = {"type": "pulse", "v1": 0, "v2": 10, "td": 1e-5, "tr": 1e-5, "tf": 1e-5, "pw": 1, "per": 2}
    ir["elements"].append({"kind": "C", "name": "C1", "nodes": ["N_R1_1", "0"], "capacitance": 1e-6})
    ir["analysis"] = {"type": "tran", "tstep": 1e-6, "tstop": 2e-4, "tmax": 1e-6}
    result = run_ok(client, ir)
    vout = vec(result, "v(n_r1_1)")
    assert vout[0] == pytest.approx(0, abs=1e-6)
    assert vout[-1] == pytest.approx(5.0, rel=0.02)
    assert max(vout) < 5.0 * 1.1  # no large overshoot


# --- VCVS ----------------------------------------------------------------------------------


def test_vcvs_gain_and_saves(client: TestClient) -> None:
    ir = {
        "irVersion": 1,
        "title": "vcvs",
        "elements": [
            {"kind": "V", "name": "V1", "nodes": ["N_C", "0"], "dc": 2},
            {"kind": "R", "name": "R1", "nodes": ["N_C", "0"], "resistance": 1000},
            {"kind": "E", "name": "E1", "nodes": ["N_O", "N_REF", "N_C", "0"], "gain": -2.5},
            {"kind": "V", "name": "V2", "nodes": ["N_REF", "0"], "dc": 1},
            {"kind": "R", "name": "R2", "nodes": ["N_O", "0"], "resistance": 400},
        ],
        "models": [],
        "analysis": {"type": "op"},
        "saves": [{"device": "E1", "quantity": "i"}, {"device": "E1", "quantity": "p"}],
    }
    result = run_ok(client, ir)
    v_out = vec(result, "v(n_o)")[0]
    assert v_out == pytest.approx(1 - 2.5 * 2, rel=1e-9)
    # i(@e1[i]) is the current into the + node (like a V source): the load draws -4 V / 400 Ω.
    assert vec(result, "i(@e1[i])")[0] == pytest.approx(-(v_out / 400), rel=1e-9)
    assert vec(result, "i(e1)")[0] == pytest.approx(vec(result, "i(@e1[i])")[0], rel=1e-12)
    assert vec(result, "@e1[p]")[0] == pytest.approx((v_out - 1) * vec(result, "i(e1)")[0], rel=1e-9)
