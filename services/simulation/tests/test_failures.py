"""Failure modes: timeout, cancellation, missing engine, singular circuits, limits."""

from __future__ import annotations

import os
import time
from collections.abc import Callable
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.runner import classify_log

from .conftest import AUTH, LONG_TRAN_IR, load_ir, submit, wait_for


def _process_gone(pid: int) -> bool:
    try:
        os.killpg(pid, 0)
    except ProcessLookupError:
        return True
    except PermissionError:
        return False
    return False


def _internal(client: TestClient, job_id: str) -> Any:
    return client.app.state.jobs.get(job_id)  # type: ignore[attr-defined]


def _wait_spawned(client: TestClient, job_id: str) -> Any:
    deadline = time.monotonic() + 10
    while (job := _internal(client, job_id)).pid is None:
        assert time.monotonic() < deadline
        time.sleep(0.01)
    return job


def test_timeout_kills_process_group(client: TestClient, ngspice: str) -> None:
    start = time.monotonic()
    view = submit(client, LONG_TRAN_IR, timeoutSeconds=1)
    job = _wait_spawned(client, view["id"])
    pid, workdir = job.pid, job.workdir
    done = wait_for(client, view["id"], timeout=15)
    assert time.monotonic() - start < 8
    assert done["status"] == "timed_out"
    assert done["error"]["code"] == "TIMEOUT"
    assert _process_gone(pid)
    assert not os.path.exists(workdir)
    response = client.get(f"/v1/jobs/{view['id']}/result", headers=AUTH)
    assert response.status_code == 409 and response.json()["error"]["code"] == "TIMEOUT"


def test_cancel_running_job(client: TestClient, ngspice: str) -> None:
    view = submit(client, LONG_TRAN_IR, timeoutSeconds=30)
    job = _wait_spawned(client, view["id"])
    pid, workdir = job.pid, job.workdir
    time.sleep(0.2)
    assert not _process_gone(pid)
    response = client.post(f"/v1/jobs/{view['id']}/cancel", headers=AUTH)
    assert response.status_code == 200
    cancelled = response.json()
    assert cancelled["status"] == "cancelled"
    assert cancelled["error"]["code"] == "CANCELLED"
    assert cancelled["finishedAt"] is not None
    assert _process_gone(pid)
    assert not os.path.exists(workdir)
    # idempotent
    again = client.post(f"/v1/jobs/{view['id']}/cancel", headers=AUTH).json()
    assert again["status"] == "cancelled"


def test_cancel_queued_job(make_client: Callable[..., TestClient], ngspice: str) -> None:
    client = make_client(max_concurrency=1)
    first = submit(client, LONG_TRAN_IR, timeoutSeconds=30)
    wait_for(client, first["id"], until={"running"})
    second = submit(client, load_ir("divider"))
    cancelled = client.post(f"/v1/jobs/{second['id']}/cancel", headers=AUTH).json()
    assert cancelled["status"] == "cancelled" and cancelled["startedAt"] is None
    client.post(f"/v1/jobs/{first['id']}/cancel", headers=AUTH)
    # worker moves on and skips the cancelled job
    third = submit(client, load_ir("divider"))
    assert wait_for(client, third["id"])["status"] == "succeeded"
    assert wait_for(client, second["id"])["status"] == "cancelled"


def test_cancel_finished_job_is_noop(client: TestClient, ngspice: str) -> None:
    view = submit(client, load_ir("divider"))
    wait_for(client, view["id"])
    assert client.post(f"/v1/jobs/{view['id']}/cancel", headers=AUTH).json()["status"] == "succeeded"
    assert client.get(f"/v1/jobs/{view['id']}/result", headers=AUTH).status_code == 200


def test_engine_unavailable(make_client: Callable[..., TestClient]) -> None:
    client = make_client(ngspice_path="/nonexistent/bin/ngspice")
    assert client.get("/healthz").json()["ngspice"] == {"available": False, "version": None}
    view = submit(client, load_ir("divider"))
    done = wait_for(client, view["id"])
    assert done["status"] == "failed"
    assert done["error"]["code"] == "ENGINE_UNAVAILABLE"
    response = client.get(f"/v1/jobs/{view['id']}/result", headers=AUTH)
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "ENGINE_UNAVAILABLE"


def test_engine_not_executable(make_client: Callable[..., TestClient], tmp_path: Any) -> None:
    fake = tmp_path / "ngspice"
    fake.write_text("#!/bin/sh\necho hi\n")
    fake.chmod(0o644)
    client = make_client(ngspice_path=str(fake))
    done = wait_for(client, submit(client, load_ir("divider"))["id"])
    assert done["error"]["code"] == "ENGINE_UNAVAILABLE"


def test_fake_engine_without_output_is_engine_error(make_client: Callable[..., TestClient], tmp_path: Any) -> None:
    """An engine that exits 0 without writing a raw file must not count as success."""
    fake = tmp_path / "ngspice"
    fake.write_text("#!/bin/sh\necho 'ngspice-47 : fake'\nexit 0\n")
    fake.chmod(0o755)
    client = make_client(ngspice_path=str(fake))
    done = wait_for(client, submit(client, load_ir("divider"))["id"])
    assert done["status"] == "failed"
    assert done["error"]["code"] == "ENGINE_ERROR"
    assert "raw output file" in done["error"]["detail"]


def _floating_cap_ir() -> dict[str, Any]:
    return {
        "irVersion": 1,
        "title": "floating capacitor node",
        "elements": [
            {"kind": "V", "name": "V1", "nodes": ["N_IN", "0"], "dc": 5},
            {"kind": "R", "name": "R1", "nodes": ["N_IN", "0"], "resistance": 1000},
            {"kind": "C", "name": "C1", "nodes": ["N_IN", "N_X"], "capacitance": 1e-6},
        ],
        "models": [],
        "analysis": {"type": "op"},
        "saves": [],
    }


def test_floating_capacitor_node_is_not_success(client: TestClient, ngspice: str) -> None:
    done = wait_for(client, submit(client, _floating_cap_ir())["id"])
    assert done["status"] == "failed"
    assert done["error"]["code"] == "SINGULAR_MATRIX"
    assert "n_x" in done["error"]["message"]
    assert done["log"]
    assert client.get(f"/v1/jobs/{done['id']}/result", headers=AUTH).status_code == 409


def test_voltage_source_loop_is_singular(client: TestClient, ngspice: str) -> None:
    ir = {
        "irVersion": 1,
        "title": "voltage loop",
        "elements": [
            {"kind": "V", "name": "V1", "nodes": ["N_A", "0"], "dc": 5},
            {"kind": "V", "name": "V2", "nodes": ["N_A", "0"], "dc": 3},
        ],
        "models": [],
        "analysis": {"type": "op"},
        "saves": [],
    }
    done = wait_for(client, submit(client, ir)["id"])
    assert done["status"] == "failed"
    assert done["error"]["code"] == "SINGULAR_MATRIX"


def test_output_too_large(make_client: Callable[..., TestClient], ngspice: str) -> None:
    client = make_client(max_output_bytes=20_000)
    done = wait_for(client, submit(client, load_ir("rc_tran"))["id"])
    assert done["status"] == "failed"
    assert done["error"]["code"] == "OUTPUT_TOO_LARGE"


def test_log_is_truncated(make_client: Callable[..., TestClient], ngspice: str) -> None:
    client = make_client(max_log_bytes=200)
    done = wait_for(client, submit(client, load_ir("rc_tran"))["id"])
    assert done["status"] == "succeeded"
    assert "bytes of output omitted" in done["log"]
    assert len(done["log"]) < 300


@pytest.mark.parametrize(
    ("log", "fatal", "soft"),
    [
        ("Warning: singular matrix:  check node n_x\nNote: Transient op finished successfully", "SINGULAR_MATRIX", None),
        ("Error: Transient op failed, timestep too small", "TIMESTEP_TOO_SMALL", None),
        ("doAnalyses: TRAN:  Timestep too small; cause unrecorded.", "TIMESTEP_TOO_SMALL", None),
        ("Error on line 3 or its substitute:\n  d1 n_a 0 dnope", "NETLIST_ERROR", None),
        ("unknown model type", "NETLIST_ERROR", None),
        ("Unable to find definition of model x", "NETLIST_ERROR", None),
        ("Warning: Dynamic gmin stepping failed\nWarning: source stepping failed\nNote: Transient op finished successfully", None, "NON_CONVERGENCE"),
        ("iteration limit reached\nrun simulation(s) aborted", "ENGINE_ERROR", "NON_CONVERGENCE"),
        ("Note: No compatibility mode selected!\nCircuit: * ok", None, None),
    ],
)
def test_log_classification(log: str, fatal: str | None, soft: str | None) -> None:
    got_fatal, got_soft = classify_log(log)
    assert got_fatal == fatal
    assert got_soft == soft


def test_sandbox_environment_and_limits(
    make_client: Callable[..., TestClient], tmp_path: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A stand-in engine reports what the sandbox gives it: env, cwd, stdin, rlimits, session."""
    monkeypatch.setenv("CF_PARENT_SECRET", "must-not-leak")
    fake = tmp_path / "ngspice"
    fake.write_text(
        "#!/bin/sh\n"
        "echo \"ARGS=$*\"\n"
        "echo \"CWD=$(pwd -P)\"\n"
        "echo \"FILES=$(ls)\"\n"
        "echo \"NOFILE=$(ulimit -n)\"\n"
        "echo \"CORE=$(ulimit -c)\"\n"
        "echo \"CPU=$(ulimit -t)\"\n"
        "echo \"STDIN=$(cat | wc -c | tr -d ' ')\"\n"
        "echo \"PGID=$(ps -o pgid= -p $$ | tr -d ' ') PID=$$\"\n"
        "/usr/bin/env | sed 's/^/ENV:/'\n"
    )
    fake.chmod(0o755)
    client = make_client(ngspice_path=str(fake))
    done = wait_for(client, submit(client, load_ir("divider"), timeoutSeconds=3)["id"])
    log = done["log"]
    assert done["status"] == "failed"  # no raw file -> never a success
    lines = dict(line.split("=", 1) for line in log.splitlines() if "=" in line and not line.startswith("ENV:"))
    env = dict(line[4:].split("=", 1) for line in log.splitlines() if line.startswith("ENV:"))
    assert lines["ARGS"] == "-b -r out.raw circuit.cir"
    assert lines["FILES"] == "circuit.cir"
    assert os.path.basename(lines["CWD"]).startswith("cf-sim-")
    assert lines["NOFILE"] == "64"
    assert lines["CORE"] == "0"
    assert lines["CPU"] == "5"  # ceil(3) + 2
    assert lines["STDIN"] == "0"
    pgid, pid = lines["PGID"].split(" PID=")
    assert pgid == pid  # own process group
    assert env["HOME"] == lines["CWD"] or os.path.realpath(env["HOME"]) == lines["CWD"]
    assert env["SPICE_ASCIIRAWFILE"] == "1"
    assert env["LC_ALL"] == "C"
    assert "CF_PARENT_SECRET" not in env
    assert set(env) <= {"PATH", "HOME", "SPICE_ASCIIRAWFILE", "LC_ALL", "PWD", "SHLVL", "_", "OLDPWD"}
