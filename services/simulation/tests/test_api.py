from __future__ import annotations

import re
from collections.abc import Callable

import pytest
from fastapi.testclient import TestClient

from app.config import ConfigError, Settings
from app.main import create_app

from .conftest import AUTH, FIXTURES, LONG_TRAN_IR, TOKEN, load_ir, submit, wait_for

ISO_UTC = re.compile(r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$")


def test_healthz_needs_no_auth(client: TestClient, ngspice: str) -> None:
    response = client.get("/healthz")
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ok"
    assert body["ngspice"]["available"] is True
    assert body["ngspice"]["version"] == "47" or re.fullmatch(r"\d+(\.\d+)*", body["ngspice"]["version"])


@pytest.mark.parametrize(
    "headers",
    [
        {},
        {"Authorization": "Bearer wrong"},
        {"Authorization": f"Bearer {TOKEN}x"},
        {"Authorization": f"Bearer {TOKEN[:-1]}"},
        {"Authorization": f"Basic {TOKEN}"},
        {"Authorization": TOKEN},
        {"Authorization": "Bearer "},
        {"X-Token": TOKEN},
    ],
)
def test_auth_required(client: TestClient, headers: dict[str, str]) -> None:
    ir = load_ir("divider")
    calls = [
        client.post("/v1/netlist", headers=headers, json={"ir": ir}),
        client.post("/v1/jobs", headers=headers, json={"ir": ir}),
        client.get("/v1/jobs/whatever", headers=headers),
        client.get("/v1/jobs/whatever/result", headers=headers),
        client.post("/v1/jobs/whatever/cancel", headers=headers),
    ]
    for response in calls:
        assert response.status_code == 401
        assert response.json()["error"]["code"] == "UNAUTHORIZED"
        assert response.headers["www-authenticate"] == "Bearer"


def test_bearer_scheme_case_insensitive(client: TestClient) -> None:
    response = client.post("/v1/netlist", headers={"Authorization": f"bearer {TOKEN}"}, json={"ir": load_ir("divider")})
    assert response.status_code == 200


def test_unknown_job_404(client: TestClient) -> None:
    for response in (
        client.get("/v1/jobs/nope", headers=AUTH),
        client.get("/v1/jobs/nope/result", headers=AUTH),
        client.post("/v1/jobs/nope/cancel", headers=AUTH),
    ):
        assert response.status_code == 404
        assert response.json()["error"]["code"] == "NOT_FOUND"


def test_body_size_limit(make_client: Callable[..., TestClient]) -> None:
    client = make_client(max_body_bytes=10_000)
    response = client.post("/v1/jobs", headers={**AUTH, "content-type": "application/json"}, content=b" " * 10_001)
    assert response.status_code == 413
    assert response.json()["error"]["code"] == "PAYLOAD_TOO_LARGE"
    # streamed body without content-length
    def chunks():
        for _ in range(20):
            yield b" " * 1000

    response = client.post("/v1/netlist", headers={**AUTH, "content-type": "application/json"}, content=chunks())
    assert response.status_code == 413
    assert client.post("/v1/netlist", headers=AUTH, json={"ir": load_ir("divider")}).status_code == 200


def test_default_body_limit_is_2mb(client: TestClient) -> None:
    response = client.post("/v1/jobs", headers={**AUTH, "content-type": "application/json"}, content=b" " * (2 * 1024 * 1024 + 1))
    assert response.status_code == 413


def test_job_view_shape(client: TestClient, ngspice: str) -> None:
    view = submit(client, load_ir("divider"))
    assert set(view) == {"id", "status", "createdAt", "startedAt", "finishedAt", "netlist", "log", "error"}
    assert view["netlist"] == (FIXTURES / "divider.cir").read_text()
    assert view["startedAt"] is None and view["finishedAt"] is None and view["error"] is None
    assert ISO_UTC.match(view["createdAt"])
    done = wait_for(client, view["id"])
    assert done["status"] == "succeeded"
    assert ISO_UTC.match(done["startedAt"]) and ISO_UTC.match(done["finishedAt"])
    assert done["createdAt"] <= done["startedAt"] <= done["finishedAt"]
    assert "Circuit: * voltage divider" in done["log"]


def test_result_conflict_while_running_then_cancel(client: TestClient, ngspice: str) -> None:
    view = submit(client, LONG_TRAN_IR, timeoutSeconds=30)
    wait_for(client, view["id"], until={"running"})
    response = client.get(f"/v1/jobs/{view['id']}/result", headers=AUTH)
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "JOB_NOT_FINISHED"
    cancelled = client.post(f"/v1/jobs/{view['id']}/cancel", headers=AUTH).json()
    assert cancelled["status"] == "cancelled"
    response = client.get(f"/v1/jobs/{view['id']}/result", headers=AUTH)
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "CANCELLED"


def test_queue_full(make_client: Callable[..., TestClient], ngspice: str) -> None:
    client = make_client(max_concurrency=1, max_queued=1)
    running = submit(client, LONG_TRAN_IR, timeoutSeconds=30)
    wait_for(client, running["id"], until={"running"})
    queued = submit(client, LONG_TRAN_IR, timeoutSeconds=30)
    response = client.post("/v1/jobs", headers=AUTH, json={"ir": LONG_TRAN_IR})
    assert response.status_code == 429
    assert response.json()["error"]["code"] == "QUEUE_FULL"
    # cancelling a queued job frees its slot immediately
    assert client.post(f"/v1/jobs/{queued['id']}/cancel", headers=AUTH).json()["status"] == "cancelled"
    third = submit(client, LONG_TRAN_IR, timeoutSeconds=30)
    for job in (running, third):
        assert client.post(f"/v1/jobs/{job['id']}/cancel", headers=AUTH).json()["status"] == "cancelled"


def test_timeout_seconds_default_and_cap(client: TestClient) -> None:
    jobs = client.app.state.jobs  # type: ignore[attr-defined]
    a = submit(client, load_ir("divider"))
    b = submit(client, load_ir("divider"), timeoutSeconds=1000)
    c = submit(client, load_ir("divider"), timeoutSeconds=2.5)
    assert jobs.get(a["id"]).timeout_s == 20
    assert jobs.get(b["id"]).timeout_s == 60
    assert jobs.get(c["id"]).timeout_s == 2.5


def test_finished_jobs_expire_after_ttl(client: TestClient, ngspice: str) -> None:
    view = submit(client, load_ir("divider"))
    wait_for(client, view["id"])
    jobs = client.app.state.jobs  # type: ignore[attr-defined]
    assert jobs.expire() == 0
    finished = jobs.get(view["id"]).finished_monotonic
    assert jobs.expire(now=finished + 3601) == 1
    assert client.get(f"/v1/jobs/{view['id']}", headers=AUTH).status_code == 404


def test_janitor_runs(make_client: Callable[..., TestClient], ngspice: str) -> None:
    client = make_client(job_ttl_s=0.2)
    view = submit(client, load_ir("divider"))
    wait_for(client, view["id"])
    import time

    deadline = time.monotonic() + 5
    while client.get(f"/v1/jobs/{view['id']}", headers=AUTH).status_code != 404:
        assert time.monotonic() < deadline, "job was not expired by the janitor"
        time.sleep(0.05)


def test_settings_require_token() -> None:
    with pytest.raises(ConfigError, match="SIMULATION_SERVICE_TOKEN"):
        Settings(token=None)
    with pytest.raises(ConfigError, match="SIMULATION_SERVICE_TOKEN"):
        Settings.from_env({"NGSPICE_PATH": "/x"})
    settings = Settings.from_env({"SIM_ALLOW_INSECURE_DEV": "1", "NGSPICE_PATH": "/x", "SIM_MAX_CONCURRENCY": "3"})
    assert settings.auth_enabled is False and settings.max_concurrency == 3 and settings.ngspice_path == "/x"
    with pytest.raises(ConfigError):
        Settings.from_env({"SIMULATION_SERVICE_TOKEN": "t", "SIM_MAX_QUEUED": "lots"})
    with pytest.raises(ConfigError):
        Settings.from_env({"SIMULATION_SERVICE_TOKEN": "t", "SIM_DEFAULT_TIMEOUT_S": "90"})


def test_app_refuses_to_start_without_token(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("SIMULATION_SERVICE_TOKEN", raising=False)
    monkeypatch.delenv("SIM_ALLOW_INSECURE_DEV", raising=False)
    with pytest.raises(ConfigError):
        with TestClient(create_app()):
            pass


def test_app_reads_env(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("SIMULATION_SERVICE_TOKEN", "env-token")
    monkeypatch.setenv("NGSPICE_PATH", "/nonexistent/ngspice")
    with TestClient(create_app()) as client:
        health = client.get("/healthz").json()
        assert {k: health[k] for k in ("status", "ngspice")} == {"status": "ok", "ngspice": {"available": False, "version": None}}
        assert set(health["firmware"]) == {"arduino", "avr-c"}
        ok = client.post("/v1/netlist", headers={"Authorization": "Bearer env-token"}, json={"ir": load_ir("divider")})
        assert ok.status_code == 200


def test_insecure_dev_mode_disables_auth(make_client: Callable[..., TestClient]) -> None:
    client = make_client(token=None, allow_insecure_dev=True)
    assert client.post("/v1/netlist", json={"ir": load_ir("divider")}).status_code == 200
