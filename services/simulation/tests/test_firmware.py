"""Firmware builds: request validation, real toolchains, sandboxing, failures.

These run the real arduino-cli / avr-gcc found by ``detect_toolchain``. Set
FIRMWARE_TESTS_ALLOW_NO_TOOLCHAIN=1 to skip them on machines without one.
"""

from __future__ import annotations

import os
from collections.abc import Callable, Iterator
from dataclasses import replace
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.firmware import HexError, Toolchain, detect_toolchain, parse_diagnostics, parse_intel_hex, sandbox_profile
from app.main import create_app

from .conftest import AUTH, base_settings

TOOLCHAIN = detect_toolchain()
REPO_ROOT = Path(__file__).resolve().parents[3]

BLINK_INO = """\
void setup() {
  pinMode(LED_BUILTIN, OUTPUT);
  Serial.begin(9600);
  Serial.println("ready");
}

void loop() {
  digitalWrite(LED_BUILTIN, !digitalRead(LED_BUILTIN));
  delay(500);
}
"""

BLINK_C = """\
#include <avr/io.h>
#include <util/delay.h>
#include "led.h"

int main(void) {
  led_init();
  for (;;) {
    led_toggle();
    _delay_ms(500);
  }
}
"""
LED_H = "void led_init(void);\nvoid led_toggle(void);\n"
LED_C = '#include <avr/io.h>\n#include "led.h"\nvoid led_init(void) { DDRB |= _BV(PB5); }\nvoid led_toggle(void) { PORTB ^= _BV(PB5); }\n'


def need(language: str) -> None:
    ok, reason = TOOLCHAIN.availability(language)  # type: ignore[arg-type]
    if not ok:
        if os.environ.get("FIRMWARE_TESTS_ALLOW_NO_TOOLCHAIN") == "1":
            pytest.skip(f"{language} toolchain unavailable: {reason}")
        pytest.fail(f"{language} toolchain unavailable ({reason}); set FIRMWARE_TESTS_ALLOW_NO_TOOLCHAIN=1 to skip")


@pytest.fixture(scope="session")
def cache_dir(tmp_path_factory: pytest.TempPathFactory) -> str:
    return str(tmp_path_factory.mktemp("fw-cache"))


@pytest.fixture
def fw_client(cache_dir: str) -> Iterator[Callable[..., TestClient]]:
    clients: list[TestClient] = []

    def factory(toolchain: Toolchain = TOOLCHAIN, **overrides: Any) -> TestClient:
        settings = replace(base_settings(firmware_cache_dir=cache_dir), **overrides)
        client = TestClient(create_app(settings, toolchain))
        client.__enter__()
        clients.append(client)
        return client

    yield factory
    for c in clients:
        c.__exit__(None, None, None)


def build(client: TestClient, language: str, files: dict[str, str], **extra: Any) -> dict[str, Any]:
    body = {"target": "atmega328p", "language": language, "files": [{"name": n, "content": c} for n, c in files.items()], **extra}
    response = client.post("/v1/firmware/builds", headers=AUTH, json=body)
    assert response.status_code == 200, response.text
    return response.json()


# --- pure helpers ----------------------------------------------------------------


def record(addr: int, data: bytes) -> str:
    body = bytes([len(data), addr >> 8, addr & 0xFF, 0]) + data
    return ":" + (body + bytes([-sum(body) & 0xFF])).hex().upper() + "\n"


def test_intel_hex_validation() -> None:
    good = ":0400000001020304F2\n:00000001FF\n"
    assert parse_intel_hex(good) == 4
    for bad, why in [
        (":0400000001020304F3\n:00000001FF\n", "checksum"),
        (":0400000001020304F2\n", "end-of-file"),
        (":00000001FF\n", "no program data"),
        (record(0xFFF8, bytes(16)) + ":00000001FF\n", "beyond"),
        ("hello\n:00000001FF\n", "not an Intel HEX record"),
    ]:
        with pytest.raises(HexError, match=why):
            parse_intel_hex(bad, 32 * 1024)


def test_diagnostics_keep_user_files_and_linker_errors() -> None:
    text = (
        "blink.ino:7:3: error: 'foo' was not declared in this scope\n"
        "Arduino.h:12:1: note: declared here\n"
        "main.c:2: warning: unused variable 'x'\n"
    )
    diags = parse_diagnostics(text, {"blink.ino", "main.c"})
    assert [(d.severity, d.file, d.line, d.column) for d in diags] == [("error", "blink.ino", 7, 3), ("note", None, 12, 1), ("warning", "main.c", 2, None)]
    assert diags[1].message.startswith("Arduino.h: ")
    link = parse_diagnostics("main.c.o: In function `main':\nmain.c:(.text+0x8): undefined reference to `led_on'\n", {"main.c"})
    assert [d.message for d in link] == ["undefined reference to `led_on'"]


def test_sandbox_profile_denies_then_allows() -> None:
    profile = sandbox_profile("/private/var/folders/x/cf-fw-1", "/private/var/folders/x/cache", ['/Applications/Weird "Name".app'])
    assert "(deny network*)" in profile
    lines = profile.splitlines()
    deny = next(i for i, l in enumerate(lines) if l.startswith("(deny file-read*"))
    allow = next(i for i, l in enumerate(lines) if l.startswith("(allow file-read* "))
    assert deny < allow  # later rules win
    assert '(subpath "/Users")' in lines[deny] and '(subpath "/private/var/folders/x")' in lines[deny]
    assert r'"/Applications/Weird \"Name\".app"' in lines[allow]
    assert "(literal \"/private/var/folders\")" in profile  # metadata on ancestors only


# --- validation ------------------------------------------------------------------


@pytest.mark.parametrize(
    "body",
    [
        {"target": "atmega328p", "language": "avr-c", "files": [{"name": "../evil.c", "content": "int main(){}"}]},
        {"target": "atmega328p", "language": "avr-c", "files": [{"name": "dir/evil.c", "content": "int main(){}"}]},
        {"target": "atmega328p", "language": "avr-c", "files": [{"name": "evil.exe", "content": ""}]},
        {"target": "atmega328p", "language": "avr-c", "files": [{"name": "a.c", "content": "x"}, {"name": "A.c", "content": "y"}]},
        {"target": "atmega328p", "language": "avr-c", "files": [{"name": "a.h", "content": ""}]},
        {"target": "atmega328p", "language": "avr-c", "files": [{"name": "a.ino", "content": ""}]},
        {"target": "atmega328p", "language": "arduino", "files": [{"name": "a.cpp", "content": ""}]},
        {"target": "atmega328p", "language": "arduino", "files": [{"name": "a.ino", "content": ""}], "mainFile": "b.ino"},
        {"target": "atmega328p", "language": "avr-c", "files": [{"name": "a.c", "content": "int\x00 main"}]},
        {"target": "esp32", "language": "arduino", "files": [{"name": "a.ino", "content": ""}]},
        {"target": "atmega328p", "language": "avr-c", "files": [{"name": f"f{i}.c", "content": ""} for i in range(33)]},
        {"target": "atmega328p", "language": "avr-c", "files": [{"name": "a.c", "content": "x" * (256 * 1024 + 1)}]},
    ],
)
def test_invalid_requests_are_rejected(fw_client: Callable[..., TestClient], body: dict[str, Any]) -> None:
    response = fw_client().post("/v1/firmware/builds", headers=AUTH, json=body)
    assert response.status_code == 422, response.text
    assert response.json()["error"]["code"] == "INVALID_REQUEST"


def test_firmware_endpoints_need_auth(fw_client: Callable[..., TestClient]) -> None:
    client = fw_client()
    assert client.get("/v1/firmware/toolchains").status_code == 401
    assert client.post("/v1/firmware/builds", json={}).status_code == 401


def test_unavailable_toolchain_is_reported_not_faked(fw_client: Callable[..., TestClient]) -> None:
    client = fw_client(Toolchain(sandbox=None))
    caps = client.get("/v1/firmware/toolchains", headers=AUTH).json()
    assert caps["languages"]["arduino"]["available"] is False and "sandbox" in caps["languages"]["arduino"]["reason"]
    result = build(client, "avr-c", {"main.c": "int main(void){for(;;);}"})
    assert result["status"] == "failed" and result["hex"] is None
    assert result["error"]["code"] == "FIRMWARE_SANDBOX_UNAVAILABLE"
    no_gcc = fw_client(Toolchain(sandbox="sandbox-exec"))
    result = build(no_gcc, "avr-c", {"main.c": "int main(void){for(;;);}"})
    assert result["error"]["code"] == "FIRMWARE_TOOLCHAIN_UNAVAILABLE"


# --- real builds -----------------------------------------------------------------


def test_arduino_sketch_builds_with_the_real_core(fw_client: Callable[..., TestClient]) -> None:
    need("arduino")
    result = build(fw_client(), "arduino", {"blink.ino": BLINK_INO})
    assert result["status"] == "succeeded", result
    assert parse_intel_hex(result["hex"]) == result["size"]["flash"]
    assert 1000 < result["size"]["flash"] < 4000 and result["size"]["flashMax"] == 32256
    assert 0 < result["size"]["ram"] < 400 and result["size"]["ramMax"] == 2048
    assert "arduino:avr" in result["toolchain"]
    assert "Sketch uses" in result["log"]


def test_arduino_compile_error_points_at_the_sketch_line(fw_client: Callable[..., TestClient]) -> None:
    need("arduino")
    result = build(fw_client(), "arduino", {"blink.ino": BLINK_INO.replace("delay(500);", "delay(500);\n  notAFunction();")})
    assert result["status"] == "failed" and result["hex"] is None
    assert result["error"]["code"] == "BUILD_FAILED"
    errors = [d for d in result["diagnostics"] if d["severity"] == "error"]
    assert errors and errors[0]["file"] == "blink.ino" and errors[0]["line"] == 10
    assert "notAFunction" in errors[0]["message"]


def test_avr_c_multi_file_build(fw_client: Callable[..., TestClient]) -> None:
    need("avr-c")
    result = build(fw_client(), "avr-c", {"main.c": BLINK_C, "led.c": LED_C, "led.h": LED_H})
    assert result["status"] == "succeeded", result
    assert parse_intel_hex(result["hex"]) == result["size"]["flash"]
    assert result["size"] == {"flash": result["size"]["flash"], "flashMax": 32768, "ram": 0, "ramMax": 2048}
    assert result["toolchain"].startswith("avr-gcc ")


def test_avr_c_linker_error(fw_client: Callable[..., TestClient]) -> None:
    need("avr-c")
    result = build(fw_client(), "avr-c", {"main.c": BLINK_C, "led.h": LED_H})
    assert result["status"] == "failed"
    assert any("undefined reference to `led_init'" in d["message"] for d in result["diagnostics"])


def test_logs_do_not_leak_server_paths(fw_client: Callable[..., TestClient]) -> None:
    need("arduino")
    result = build(fw_client(), "arduino", {"blink.ino": BLINK_INO + "\nint unused_warning() { int x; return 0; }\n"})
    assert result["status"] == "succeeded"
    for leak in ("cf-fw-", str(Path.home()), "/private/var/folders"):
        assert leak not in result["log"], leak


def test_sandbox_blocks_reading_files_outside_the_build(fw_client: Callable[..., TestClient], tmp_path: Path) -> None:
    need("avr-c")
    if TOOLCHAIN.sandbox != "sandbox-exec":
        pytest.skip("filesystem isolation is the container's job in container mode")
    secret = tmp_path / "secret.h"
    secret.write_text('#error "TOP-SECRET-7f3a"\n')
    for target in (secret, REPO_ROOT / "README.md"):
        result = build(fw_client(), "avr-c", {"main.c": f'#include "{target}"\nint main(void) {{ for (;;); }}\n'})
        assert result["status"] == "failed"
        assert "Operation not permitted" in result["log"], result["log"]
        assert "TOP-SECRET" not in result["log"]
        assert "CircuitForge" not in result["log"]


def test_build_timeout(fw_client: Callable[..., TestClient]) -> None:
    need("avr-c")
    result = build(fw_client(firmware_timeout_s=0.05), "avr-c", {"main.c": BLINK_C, "led.c": LED_C, "led.h": LED_H})
    assert result["status"] == "timed_out"
    assert result["error"]["code"] == "TIMEOUT" and result["hex"] is None


def test_healthz_reports_firmware(fw_client: Callable[..., TestClient]) -> None:
    body = fw_client().get("/healthz").json()
    assert set(body["firmware"]) == {"arduino", "avr-c"}
