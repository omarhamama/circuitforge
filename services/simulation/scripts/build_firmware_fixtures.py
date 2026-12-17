"""Rebuild tests/fixtures/firmware/*.hex with the real toolchain (sandboxed, like the service).

Run from services/simulation: ``uv run python scripts/build_firmware_fixtures.py``
(or name fixtures to rebuild only those: ``... build_firmware_fixtures.py traffic_lights.ino``).
"""

from __future__ import annotations

import asyncio
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.firmware import FirmwareBuilder, FirmwareBuildRequest, detect_toolchain  # noqa: E402

FIXTURES = Path(__file__).resolve().parents[3] / "tests" / "fixtures" / "firmware"


async def main() -> int:
    toolchain = detect_toolchain()
    builder = FirmwareBuilder(toolchain, work_dir=None, cache_dir=str(Path(tempfile.gettempdir()) / "circuitforge-firmware-cache"), max_log_bytes=1 << 20, max_output_bytes=64 << 20)
    failed = 0
    only = set(sys.argv[1:])
    for source in sorted(FIXTURES.glob("*.ino")) + sorted(FIXTURES.glob("*.c")):
        if only and source.name not in only:
            continue
        language = "arduino" if source.suffix == ".ino" else "avr-c"
        req = FirmwareBuildRequest(target="atmega328p", language=language, files=[{"name": source.name, "content": source.read_text()}])
        result = await builder.build(req, 120)
        if result.status != "succeeded" or not result.hex:
            print(f"{source.name}: {result.status}\n{result.log}", file=sys.stderr)
            failed += 1
            continue
        source.with_suffix(".hex").write_text(result.hex)
        print(f"{source.name}: {result.size['flash']} bytes flash, {result.size['ram']} bytes RAM ({result.toolchain})")
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
