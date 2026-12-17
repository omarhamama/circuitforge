from __future__ import annotations

import json
import math
import random
import shutil
import struct
import subprocess

import pytest

from app.numfmt import format_number

from .conftest import FIXTURES

CASES = json.loads((FIXTURES / "number_format.json").read_text())["cases"]


@pytest.mark.parametrize(("value", "expected"), CASES, ids=[c[1] for c in CASES])
def test_number_format_fixture(value: float, expected: str) -> None:
    assert format_number(value) == expected


def test_negative_zero_and_ints() -> None:
    assert format_number(-0.0) == "0"
    assert format_number(0) == "0"
    assert format_number(10**14) == "100000000000000"
    assert format_number(10**15) == "1e+15"
    assert format_number(2**53) == "9.007199254740992e+15"


@pytest.mark.parametrize("bad", [math.nan, math.inf, -math.inf])
def test_rejects_non_finite(bad: float) -> None:
    with pytest.raises(ValueError):
        format_number(bad)


def test_rejects_bool() -> None:
    with pytest.raises(TypeError):
        format_number(True)


def _js_format(values: list[float]) -> list[str]:
    script = (
        "const xs = JSON.parse(require('fs').readFileSync(0, 'utf8'));"
        "const f = (x) => { if (x === 0) return '0'; const a = Math.abs(x);"
        " if (a < 1e15 && Number.isInteger(x)) return String(x);"
        " if (a >= 1e-4 && a < 1e15) return String(x); return x.toExponential(); };"
        "process.stdout.write(JSON.stringify(xs.map(f)));"
    )
    out = subprocess.run(["node", "-e", script], input=json.dumps(values), capture_output=True, text=True, check=True)
    return json.loads(out.stdout)


@pytest.mark.skipif(shutil.which("node") is None, reason="node not installed (cross-language check)")
def test_matches_javascript_on_random_doubles() -> None:
    rng = random.Random(1234)
    values: list[float] = []
    for _ in range(3000):
        exponent = rng.uniform(-30, 25)
        values.append(rng.choice([1, -1]) * 10**exponent)
    for _ in range(2000):  # arbitrary bit patterns
        x = struct.unpack("<d", rng.getrandbits(64).to_bytes(8, "little"))[0]
        if math.isfinite(x):
            values.append(x)
    values += [0.1 + 0.2, 1 / 3, 1e15 - 0.5, 1e15 + 0.5, 9.999999999999999e-5, 1e-4, 4.7e-6, 220.0, 1e21]
    expected = _js_format(values)
    mismatches = [(v, e, format_number(v)) for v, e in zip(values, expected, strict=True) if format_number(v) != e]
    assert not mismatches[:10]
