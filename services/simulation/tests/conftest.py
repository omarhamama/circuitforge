from __future__ import annotations

import copy
import json
import os
import shutil
import time
from collections.abc import Callable, Iterator
from dataclasses import replace
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app

#: Shared cross-language fixtures (IR -> expected netlist) at the monorepo root.
FIXTURES = Path(
    os.environ.get("CF_SIM_FIXTURES") or Path(__file__).resolve().parents[3] / "tests" / "fixtures" / "simulation"
)
TOKEN = "test-token-6f1c2a9e8b"
AUTH = {"Authorization": f"Bearer {TOKEN}"}
NGSPICE = os.environ.get("NGSPICE_PATH") or shutil.which("ngspice")
TERMINAL = {"succeeded", "failed", "cancelled", "timed_out"}

FIXTURE_NAMES = sorted(p.name.removesuffix(".ir.json") for p in FIXTURES.glob("*.ir.json"))


def load_ir(name: str) -> dict[str, Any]:
    return json.loads((FIXTURES / f"{name}.ir.json").read_text())


def base_settings(**overrides: Any) -> Settings:
    settings = Settings(token=TOKEN, ngspice_path=NGSPICE)
    return replace(settings, **overrides)


@pytest.fixture
def ngspice() -> str:
    """Path of the real ngspice binary; these tests must run against it."""
    if not NGSPICE:
        if os.environ.get("SIM_TESTS_ALLOW_NO_NGSPICE") == "1":
            pytest.skip("ngspice not installed (SIM_TESTS_ALLOW_NO_NGSPICE=1)")
        pytest.fail("ngspice not found: install it or set NGSPICE_PATH")
    return NGSPICE


@pytest.fixture
def make_client() -> Iterator[Callable[..., TestClient]]:
    """Factory for started TestClients (lifespan running) with Settings overrides."""
    clients: list[TestClient] = []

    def factory(**overrides: Any) -> TestClient:
        client = TestClient(create_app(base_settings(**overrides)))
        client.__enter__()
        clients.append(client)
        return client

    yield factory
    for client in clients:
        client.__exit__(None, None, None)


@pytest.fixture
def client(make_client: Callable[..., TestClient]) -> TestClient:
    return make_client()


def submit(client: TestClient, ir: dict[str, Any], **extra: Any) -> dict[str, Any]:
    response = client.post("/v1/jobs", headers=AUTH, json={"ir": ir, **extra})
    assert response.status_code == 202, response.text
    view = response.json()
    assert view["status"] == "queued"
    return view


def wait_for(client: TestClient, job_id: str, timeout: float = 30.0, until: set[str] = TERMINAL) -> dict[str, Any]:
    deadline = time.monotonic() + timeout
    while True:
        response = client.get(f"/v1/jobs/{job_id}", headers=AUTH)
        assert response.status_code == 200, response.text
        view = response.json()
        if view["status"] in until:
            return view
        if time.monotonic() > deadline:
            raise AssertionError(f"job {job_id} still {view['status']} after {timeout} s")
        time.sleep(0.02)


def run_ok(client: TestClient, ir: dict[str, Any], timeout: float = 30.0) -> dict[str, Any]:
    """Submit, wait, assert success and return the SimulationResultPayload."""
    view = wait_for(client, submit(client, ir)["id"], timeout)
    assert view["status"] == "succeeded", view
    assert view["error"] is None
    response = client.get(f"/v1/jobs/{view['id']}/result", headers=AUTH)
    assert response.status_code == 200, response.text
    return response.json()


def vec(result: dict[str, Any], name: str) -> list[float]:
    for vector in result["vectors"]:
        if vector["name"] == name:
            return vector["values"]
    raise AssertionError(f"vector {name!r} not in {[v['name'] for v in result['vectors']]}")


def mutate(ir: dict[str, Any], fn: Callable[[dict[str, Any]], Any]) -> dict[str, Any]:
    out = copy.deepcopy(ir)
    fn(out)
    return out


#: A transient that takes far longer than any test timeout (tiny tmax).
LONG_TRAN_IR: dict[str, Any] = {
    "irVersion": 1,
    "title": "long transient",
    "elements": [
        {
            "kind": "V",
            "name": "V1",
            "nodes": ["N_IN", "0"],
            "dc": 0,
            "waveform": {"type": "sin", "vo": 0, "va": 1, "freq": 1e6, "td": 0, "theta": 0, "phase": 0},
        },
        {"kind": "R", "name": "R1", "nodes": ["N_IN", "N_OUT"], "resistance": 1000},
        {"kind": "C", "name": "C1", "nodes": ["N_OUT", "0"], "capacitance": 1e-9},
    ],
    "models": [],
    "analysis": {"type": "tran", "tstep": 1e-9, "tstop": 1.9e-4, "tstart": 0, "tmax": 1e-12},
    "saves": [],
}
