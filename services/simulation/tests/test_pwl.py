"""Piecewise-linear (PWL) source waveforms: validation, multi-line rendering, real ngspice runs."""

from __future__ import annotations

import math
from collections.abc import Callable
from typing import Any

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.config import MIB
from app.ir import MAX_PWL_POINTS, MAX_PWL_TOTAL_POINTS, PWL_PAIRS_PER_LINE, CircuitIR
from app.netlist import render_netlist
from app.numfmt import format_number

from .conftest import AUTH, FIXTURES, load_ir, run_ok, submit, vec, wait_for


def pwl_ir(
    points: list[Any],
    *,
    kind: str = "V",
    waveform_extra: dict[str, Any] | None = None,
    analysis: dict[str, Any] | None = None,
    saves: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    nodes = ["N_IN", "0"] if kind == "V" else ["0", "N_IN"]
    return {
        "irVersion": 1,
        "title": "pwl",
        "elements": [
            {"kind": kind, "name": f"{kind}1", "nodes": nodes, "dc": 0,
             "waveform": {"type": "pwl", "points": points, **(waveform_extra or {})}},
            {"kind": "R", "name": "R1", "nodes": ["N_IN", "0"], "resistance": 1000},
        ],
        "models": [],
        "analysis": analysis or {"type": "tran", "tstep": 1e-5, "tstop": 0.003},
        "saves": saves or [],
    }


def rejected(ir: dict[str, Any]) -> str:
    with pytest.raises(ValidationError) as info:
        CircuitIR.model_validate(ir)
    return str(info.value)


def render(ir: dict[str, Any]) -> str:
    return render_netlist(CircuitIR.model_validate(ir))


def square_wave(periods: int, period: float = 1e-6, edge: float = 1e-9, high: float = 5.0) -> list[float]:
    """4 pairs per period: low at kT, high after a 1 ns rise, low after a 1 ns fall at kT + T/2."""
    points: list[float] = []
    for k in range(periods):
        t0 = k * period
        points += [t0, 0.0, t0 + edge, high, t0 + period / 2, high, t0 + period / 2 + edge, 0.0]
    return points


def sample(result: dict[str, Any], name: str, t: float) -> float:
    """Value of ``name`` at the uniform (``.options interp``) grid point closest to ``t``."""
    time = vec(result, "time")
    i = min(range(len(time)), key=lambda k: abs(time[k] - t))
    assert math.isclose(time[i], t, rel_tol=1e-6, abs_tol=1e-15), (time[i], t)
    return vec(result, name)[i]


# --- validation ----------------------------------------------------------------------

STEP = [0, 0, 1e-3, 0, 1e-3, 5, 3e-3, 5]


def test_valid_pwl_shapes() -> None:
    CircuitIR.model_validate(pwl_ir([0, 0, 1e-3, 5]))  # minimum: 2 pairs
    CircuitIR.model_validate(pwl_ir(STEP))  # repeated time = ideal step
    CircuitIR.model_validate(pwl_ir([1e-3, 2, 1e-3, 2, 1e-3, -7]))  # t0 > 0, all times equal
    CircuitIR.model_validate(pwl_ir(STEP, kind="I"))
    ir = CircuitIR.model_validate(pwl_ir([0.0, 1.0] * MAX_PWL_POINTS))  # boundary
    assert len(ir.elements[0].waveform.points) == 2 * MAX_PWL_POINTS  # type: ignore[union-attr]


@pytest.mark.parametrize(
    ("points", "fragment"),
    [
        ([0, 0, 1e-3, 5, 2e-3], "even length"),
        ([0], "even length"),
        ([0, 0], "at least 2"),
        ([], "at least 2"),
        ([0, 0, 2e-3, 5, 1e-3, 0], "non-decreasing (points[4] < points[2])"),
        ([0, 0, 1e-3, 5, 1e-3, 0, 9.99e-4, 0], "non-decreasing (points[6] < points[4])"),
        ([-1e-9, 0, 1e-3, 5], ">= 0"),
        ([-0.5, 0, -0.25, 5], ">= 0"),
        ([0, math.nan, 1e-3, 5], "finite number"),
        ([0, 0, math.inf, 5], "finite number"),
        ([0, 0, 1e-3, -math.inf], "finite number"),
        ([0, 0, 1e-3, 1e400], "finite number"),
        ([0, 0, "1e-3", 5], "valid number"),
        ([0, 0, 1e-3, True], "valid number"),
        ([0, 0, 1e-3, None], "valid number"),
        ([[0, 0], [1e-3, 5]], "valid number"),
        ("0 0 1e-3 5", "valid list"),
        ([0.0, 1.0] * (MAX_PWL_POINTS + 1), f"too many (time, value) pairs ({MAX_PWL_POINTS + 1} > {MAX_PWL_POINTS})"),
    ],
)
def test_invalid_points_rejected(points: Any, fragment: str) -> None:
    for kind in ("V", "I"):
        assert fragment in rejected(pwl_ir(points, kind=kind))


def test_bad_numbers_fail_fast() -> None:
    """A huge list of junk yields one error, not one per item."""
    with pytest.raises(ValidationError) as info:
        CircuitIR.model_validate(pwl_ir(["x"] * 100_000))
    assert info.value.error_count() == 1


@pytest.mark.parametrize(
    "waveform",
    [
        {"type": "pwl", "points": STEP, "r": 0},
        {"type": "pwl", "points": STEP, "td": 1e-3},
        {"type": "pwl", "points": STEP, "values": [0, 5]},
        {"type": "pwl", "points": STEP, "v1": 0},
    ],
)
def test_unknown_pwl_fields_rejected(waveform: dict[str, Any]) -> None:
    ir = pwl_ir(STEP)
    ir["elements"][0]["waveform"] = waveform
    assert "Extra inputs are not permitted" in rejected(ir)


@pytest.mark.parametrize(
    ("waveform", "fragment"),
    [
        ({"type": "pwl"}, "Field required"),
        ({"type": "PWL", "points": STEP}, "does not match any of the expected tags"),
        ({"points": STEP}, "Unable to extract tag"),
    ],
)
def test_malformed_pwl_waveform(waveform: dict[str, Any], fragment: str) -> None:
    ir = pwl_ir(STEP)
    ir["elements"][0]["waveform"] = waveform
    assert fragment in rejected(ir)


def _sources_with_total_pairs(total: int) -> dict[str, Any]:
    """An IR whose PWL sources hold ``total`` pairs together (each <= MAX_PWL_POINTS, >= 2)."""
    sizes: list[int] = []
    left = total
    while left > 0:
        sizes.append(min(MAX_PWL_POINTS, left))
        left -= sizes[-1]
    if sizes[-1] < 2:
        sizes[-1] += 1
        sizes[-2] -= 1
    assert sum(sizes) == total and len(sizes) > 1
    elements: list[dict[str, Any]] = [
        {"kind": "V", "name": f"V{i}", "nodes": [f"N{i}", "0"], "dc": 0,
         "waveform": {"type": "pwl", "points": [0.0, 1.0] * size}}
        for i, size in enumerate(sizes)
    ]
    elements += [{"kind": "R", "name": f"R{i}", "nodes": [f"N{i}", "0"], "resistance": 1000} for i in range(len(sizes))]
    return {**pwl_ir(STEP), "elements": elements}


def test_total_pwl_pairs_cap() -> None:
    assert MAX_PWL_TOTAL_POINTS > MAX_PWL_POINTS
    CircuitIR.model_validate(_sources_with_total_pairs(MAX_PWL_TOTAL_POINTS))
    message = rejected(_sources_with_total_pairs(MAX_PWL_TOTAL_POINTS + 1))
    assert f"too many (time, value) pairs in total ({MAX_PWL_TOTAL_POINTS + 1} > {MAX_PWL_TOTAL_POINTS})" in message


def test_total_cap_holds_when_body_limit_is_raised(make_client: Callable[..., TestClient]) -> None:
    client = make_client(max_body_bytes=64 * MIB)
    response = client.post("/v1/netlist", headers=AUTH, json={"ir": _sources_with_total_pairs(MAX_PWL_TOTAL_POINTS + 1)})
    assert response.status_code == 422
    error = response.json()["error"]
    assert error["code"] == "INVALID_IR"
    assert "pairs in total" in error["message"]


def test_invalid_pwl_via_api(client: TestClient) -> None:
    for path in ("/v1/jobs", "/v1/netlist"):
        response = client.post(path, headers=AUTH, json={"ir": pwl_ir([0, 0, 2e-3, 5, 1e-3, 0])})
        assert response.status_code == 422
        error = response.json()["error"]
        assert error["code"] == "INVALID_IR"
        assert error["message"].startswith("Invalid circuit IR: ir.elements[0].V.waveform.pwl.points: ")
        assert "non-decreasing" in error["message"]


# --- rendering ---------------------------------------------------------------------


def test_fixture_has_one_continuation_line() -> None:
    text = (FIXTURES / "pwl_step.cir").read_text()
    assert render(load_ir("pwl_step")) == text
    lines = text.splitlines()
    assert lines[1].startswith("V1 N_IN 0 DC 0 PWL(") and not lines[1].endswith(")")
    assert len(lines[1].split("PWL(")[1].split()) == 2 * PWL_PAIRS_PER_LINE
    assert lines[2] == "+ 0.002500001 0 0.003 0)"
    assert sum(line.startswith("+") for line in lines) == 1


@pytest.mark.parametrize("pairs", [2, 7, 8, 9, 15, 16, 17, 33])
def test_chunking_matches_ts_algorithm(pairs: int) -> None:
    points = [float(x) for k in range(pairs) for x in (k * 1e-6, (k % 3) - 1)]
    # Independent re-statement of the TS renderer.
    numbers = [format_number(x) for x in points]
    per = 2 * PWL_PAIRS_PER_LINE
    expected = " PWL(" + "\n+ ".join(" ".join(numbers[i : i + per]) for i in range(0, len(numbers), per)) + ")"
    text = render(pwl_ir(points))
    assert f"V1 N_IN 0 DC 0{expected}\nR1 N_IN 0 1000\n" in text
    assert text.count("\n+ ") == math.ceil(pairs / PWL_PAIRS_PER_LINE) - 1


def test_pwl_numbers_use_canonical_format_and_follow_ac() -> None:
    ir = pwl_ir([0, -0.0, 1e-9, 1e15, 1.5e-4, -3.3, 1, 4.7e-6])
    ir["elements"][0]["ac"] = {"magnitude": 1, "phase": 0}
    assert "V1 N_IN 0 DC 0 AC 1 0 PWL(0 0 1e-9 1e+15 0.00015 -3.3 1 4.7e-6)\n" in render(ir)


def test_pwl_current_source_renders() -> None:
    assert "I1 0 N_IN DC 0 PWL(0 0 0.001 0 0.001 5 0.003 5)\n" in render(pwl_ir(STEP, kind="I"))


# --- real ngspice runs ---------------------------------------------------------------


def test_pwl_step_fixture_transient(client: TestClient, ngspice: str) -> None:
    result = run_ok(client, load_ir("pwl_step"))
    assert result["analysis"] == "tran" and result["independentVector"] == "time"
    assert math.isclose(vec(result, "time")[-1], 0.003, rel_tol=1e-9)
    for t, expected in ((0.5e-3, 0.0), (1.2e-3, 5.0), (1.7e-3, 0.0), (2.2e-3, 5.0), (2.8e-3, 0.0)):
        v = sample(result, "v(n_in)", t)
        assert abs(v - expected) <= 1e-6, (t, v)
        assert math.isclose(sample(result, "i(@r1[i])", t), v / 1000, rel_tol=1e-6, abs_tol=1e-12)
    # Ohm's law at every sample, edges included.
    for v, i in zip(vec(result, "v(n_in)"), vec(result, "i(@r1[i])"), strict=True):
        assert math.isclose(i, v / 1000, rel_tol=1e-6, abs_tol=1e-12)


def test_long_pwl_square_wave_multi_line(client: TestClient, ngspice: str) -> None:
    periods = 500  # 1 MHz for 0.5 ms -> 2000 pairs
    points = square_wave(periods)
    pairs = len(points) // 2
    assert pairs > 1000
    ir = pwl_ir(points, analysis={"type": "tran", "tstep": 1e-8, "tstop": 5e-4})

    response = client.post("/v1/netlist", headers=AUTH, json={"ir": ir})
    assert response.status_code == 200, response.text
    lines = response.json()["netlist"].split("\n")
    continuation = [line for line in lines if line.startswith("+ ")]
    assert len(continuation) == math.ceil(pairs / PWL_PAIRS_PER_LINE) - 1 == 249
    assert lines[1].startswith("V1 N_IN 0 DC 0 PWL(")
    assert lines[2 : 2 + len(continuation)] == continuation  # contiguous, right after the element line
    assert lines[1 + len(continuation)].endswith(")")
    assert lines[2 + len(continuation)] == "R1 N_IN 0 1000"
    pwl_text = " ".join([lines[1].split("PWL(", 1)[1], *(line[2:] for line in continuation)])
    assert pwl_text.removesuffix(")").split() == [format_number(x) for x in points]
    assert all(len(line[2:].split()) <= 2 * PWL_PAIRS_PER_LINE for line in continuation)

    result = run_ok(client, ir)
    time, v = vec(result, "time"), vec(result, "v(n_in)")
    assert math.isclose(time[-1], 5e-4, rel_tol=1e-9)
    rising = sum(1 for a, b in zip(v, v[1:], strict=False) if a < 2.5 <= b)
    assert rising == periods  # every edge, including those on the last continuation line
    for k in (0, 1, 123, 250, 497, periods - 1):
        assert abs(sample(result, "v(n_in)", k * 1e-6 + 0.25e-6) - 5.0) <= 1e-6
        assert abs(sample(result, "v(n_in)", k * 1e-6 + 0.75e-6)) <= 1e-6


def test_pwl_current_source_transient(client: TestClient, ngspice: str) -> None:
    # 0 until 1 ms, linear ramp to 2 mA at 2 ms, then hold; into 1 kOhm.
    # The current is measured through R1: saving @i1[c] / @i1[p] of a current
    # source with a waveform is rejected (ngspice 47 reports the DC value).
    ir = pwl_ir([0, 0, 1e-3, 0, 2e-3, 2e-3, 3e-3, 2e-3], kind="I", saves=[{"device": "R1", "quantity": "i"}])
    result = run_ok(client, ir)
    for t, amps in ((0.5e-3, 0.0), (1.5e-3, 1e-3), (1.75e-3, 1.5e-3), (2.5e-3, 2e-3)):
        assert abs(sample(result, "v(n_in)", t) - amps * 1000) <= 1e-6
        assert math.isclose(sample(result, "i(@r1[i])", t), amps, rel_tol=1e-6, abs_tol=1e-12)


def test_repeated_time_is_an_ideal_step(client: TestClient, ngspice: str) -> None:
    """ngspice warns ("Warning : ... non-increasing PWL time points.") but steps cleanly."""
    view = wait_for(client, submit(client, pwl_ir(STEP))["id"])
    assert view["status"] == "succeeded", view
    assert "non-increasing PWL time points" in view["log"]
    result = client.get(f"/v1/jobs/{view['id']}/result", headers=AUTH).json()
    assert abs(sample(result, "v(n_in)", 0.99e-3)) <= 1e-6
    assert abs(sample(result, "v(n_in)", 1.01e-3) - 5.0) <= 1e-6
    assert not any("PWL" in w for w in result["warnings"])
