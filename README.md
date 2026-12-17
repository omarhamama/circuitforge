# CircuitForge

Browser-based electronics design and simulation. Draw a schematic, get a real
electrical netlist from a deterministic connectivity engine, simulate analog
circuits with **ngspice** and logic circuits with an event-driven 4-state
simulator, inspect voltages, currents, waveforms and timing diagrams, and save
everything to your account. Lay the circuit out on a two-layer board, route
it, check it with a geometry-exact DRC, and inspect the assembled board in 3D.
Program an Arduino Uno: firmware is compiled by the real Arduino / AVR
toolchain and executed by an ATmega328P emulator in step with the circuit.
An optional AI assistant (Claude, or any OpenAI-compatible model including
local ones) explains circuits and proposes changes you review before applying.
The interface is available in English, French and Arabic (right-to-left).

> Status: Phases 1–8 (foundation, schematic editor, analog simulation,
> digital logic simulation with a digital→analog interface, two-layer PCB
> layout with routing and DRC, 3D board viewer, ATmega328P / Arduino Uno
> firmware, optional AI assistant) are working. Manufacturing exports,
> collaboration and ESP32 are not built yet. See
> [docs/STATUS.md](docs/STATUS.md) for exactly what works.

## Quick start (local development, macOS/Linux)

Prerequisites: Node ≥ 20.11 (24 recommended), pnpm 9, Python 3.12 via
[uv](https://docs.astral.sh/uv/), PostgreSQL 14+ binaries (`initdb`, `pg_ctl`),
and ngspice (`brew install ngspice` / `apt install ngspice`).

```bash
pnpm install                       # also generates the Prisma client
cp .env.example apps/web/.env      # then set SIMULATION_SERVICE_TOKEN to a long random string
pnpm db:start                      # project-local PostgreSQL on 127.0.0.1:54329 (data in .dev/)
pnpm db:migrate                    # apply migrations
pnpm db:seed                       # optional: demo account + example projects (see apps/web/prisma/seed.ts)
pnpm footprints:kicad              # optional: the KiCad footprint library (~200 MB download, ~140 MB converted)
pnpm symbols:kicad                 # optional: the KiCad symbol library, 22,694 parts (~290 MB download, ~230 MB converted)
pnpm models3d:kicad                # optional: KiCad's 3D models for the 3D view (3.4 GB of STEP fetched a library at a time, 531 MB converted, ~15 min on 8 cores)
```

Run the simulation service and the web app in two terminals (the token must
match `apps/web/.env`):

```bash
SIMULATION_SERVICE_TOKEN=<same token> pnpm sim:dev
```

```bash
pnpm dev                           # http://localhost:3000
```

### Firmware builds (optional)

The Firmware tab compiles with real toolchains through the simulation service:
**arduino-cli** with the official **arduino:avr** core (Arduino sketches) and
**avr-gcc** + avr-libc (AVR C). The service finds them automatically when the
Arduino IDE 2 is installed (its bundled `arduino-cli` and `~/Library/Arduino15`
on macOS), or from these variables:

| Variable | Meaning |
|---|---|
| `ARDUINO_CLI` | Path of `arduino-cli` (default: on `PATH`, or the Arduino IDE bundle) |
| `ARDUINO_DATA_DIR` | Arduino data directory with the `arduino:avr` core installed (default `~/Library/Arduino15` or `~/.arduino15`); used read-only |
| `AVR_GCC_DIR` | `bin` directory of avr-gcc (default: on `PATH`, or the core's bundled toolchain) |
| `FIRMWARE_SANDBOX` | `sandbox-exec` (macOS, default when available) or `container` (the service runs in a dedicated, network-less container). Without a sandbox builds are refused |
| `FIRMWARE_TIMEOUT_S`, `FIRMWARE_MAX_CONCURRENCY`, `FIRMWARE_CACHE_DIR` | Build time limit (90 s), parallel builds (2), compiled-core cache |

`GET http://127.0.0.1:8100/healthz` reports which languages are available.

### AI assistant (optional)

The Assistant tab explains circuits, reviews them, diagnoses simulation and
DRC problems, and proposes schematic changes that you review, edit and apply
yourself. It is off until the web server is configured (in `apps/web/.env`;
keys never reach the browser):

| Variable | Meaning |
|---|---|
| `AI_BASE_URL`, `AI_MODEL` | Any OpenAI-compatible server, e.g. `http://127.0.0.1:11434/v1` and `gemma4:12b` for a local Ollama model |
| `AI_API_KEY` | Key for that server, if it needs one |
| `AI_REASONING_EFFORT` | Sent as `reasoning_effort` (`none` turns thinking off on Ollama — much faster for local models) |
| `ANTHROPIC_API_KEY` (or `AI_PROVIDER=anthropic` + `AI_API_KEY`) | Use Claude; `AI_MODEL` defaults to `claude-opus-5-5`, `AI_EFFORT` to `high` |
| `AI_TIMEOUT_S`, `AI_MAX_TOKENS` | Per-request time limit (120 s) and reply size cap (16000 tokens) |

AI suggestions are not proof of electrical correctness: applied changes are
marked untested until ERC is clean and a simulation has run on them.

## Tests

```bash
pnpm test          # TypeScript unit tests (core model, connectivity, netlisting, …)
pnpm test:sim      # simulation service, against real ngspice
pnpm test:e2e      # Playwright: needs the DB and simulation service running
pnpm typecheck
```

## Docker

```bash
cat > .env <<'EOF'
POSTGRES_PASSWORD=change-me
SIMULATION_SERVICE_TOKEN=change-me-to-32-random-bytes
APP_ORIGIN=http://localhost:8080
EOF
docker compose up --build          # http://localhost:8080
```

The simulation container runs read-only, without capabilities, on an internal
network with no internet access; nginx never routes to it.

## Repository layout

```
apps/web                    Next.js app: UI + /api/v1 (auth, projects, simulation proxy)
services/simulation         FastAPI service: ngspice simulation and sandboxed firmware builds
packages/core-model         Versioned document schema, migrations, engineering units
packages/component-library  Component definitions: symbols, pins, parameters, SPICE mapping
packages/schematic-engine   Geometry, connectivity, ERC, netlist IR, SPICE renderer, digital build, editing ops
packages/digital-simulator  Event-driven 4-state (0/1/X/Z) logic simulator
packages/pcb-engine         Footprint library, board geometry, connectivity, ratsnest, DRC, schematic sync, 3D scene
packages/mcu-emulator       ATmega328P emulation (avr8js) and its lockstep co-simulation with the logic simulator
packages/shared-types       Simulation IR, result and firmware build contracts shared with Python
infra/                      Dockerfiles, nginx, dev scripts
docs/                       Architecture, status, API, testing
tests/                      Cross-language fixtures (incl. compiled firmware) and Playwright tests
```

Read next: [architecture](docs/architecture/README.md) ·
[status & roadmap](docs/STATUS.md) · [API](docs/api/README.md) ·
[testing](docs/testing/README.md)

## License

Copyright 2026 Omar Hamama. CircuitForge is source-available under the
[PolyForm Noncommercial License 1.0.0](LICENSE.md): you may use, study, change
and share it for any noncommercial purpose, such as personal projects,
teaching and research. Commercial use is not permitted.

Third-party software and data keep their own licenses, listed in
[architecture, section 9](docs/architecture/README.md#9-external-dependencies-and-licenses).
The compiled sketches in `tests/fixtures/firmware` contain code from the
Arduino AVR core (LGPL-2.1). The KiCad libraries are not part of this
repository; the optional import scripts download them under CC-BY-SA 4.0 with
the KiCad libraries exception.
