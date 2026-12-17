# Firmware fixtures

Small ATmega328P programs used by the emulator tests (`packages/mcu-emulator`).
Each `.hex` was compiled from the source next to it by the real toolchain,
through the same sandboxed builder the simulation service uses:

```bash
cd services/simulation && uv run python scripts/build_firmware_fixtures.py
```

Name fixtures to rebuild only those, e.g. `… build_firmware_fixtures.py traffic_lights.ino`
(the traffic-light sketch is Example G's, `TRAFFIC_LIGHTS_SKETCH` in the schematic engine).

Built with arduino-cli 1.5.1, the `arduino:avr` 1.8.8 core (FQBN
`arduino:avr:uno`) and avr-gcc 7.3.0. The `.ino` images contain compiled code
from the Arduino AVR core, which is LGPL-2.1
(source: https://github.com/arduino/ArduinoCore-avr). Rebuilding with other
toolchain versions produces different bytes; the tests check behaviour
(timing, pin levels, serial output), not bytes.
