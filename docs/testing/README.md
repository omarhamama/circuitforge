# Testing

| Layer | Tool | Location | Command |
|---|---|---|---|
| Core model, units, migrations | Vitest | `packages/core-model/src/*.test.ts` | `pnpm test` |
| Logic simulator (4-state truth tables, delays, inertial filtering, buses, flip-flops, counter, transparent latch, internal nets, oscillation, determinism, VCD) | Vitest | `packages/digital-simulator/src/*.test.ts` | `pnpm test` |
| PCB engine (shape geometry, pad nets via pin maps, sync and free-space placement, parts off the board, ratsnest, every DRC rule, track following incl. twin-leg switches, footprint library invariants and every new package, every library part with every footprint on one board (DRC clean, 3D body), Example E, autorouter, 3D scene model, KiCad 3D model placement) | Vitest | `packages/pcb-engine/src/**/*.test.ts` | `pnpm test` |
| 3D model files (the converter's GLB read back by three.js; everything else refused before parsing; loader fallbacks) | Vitest | `apps/web/src/features/viewer3d/*.test.ts` | `pnpm test` |
| Geometry, hit-testing, connectivity, ERC, netlisting, operations, result mapping | Vitest | `packages/schematic-engine/src/__tests__/` | `pnpm test` |
| MCU emulator (Intel HEX, real compiled firmware in the co-simulator, Example F end to end) | Vitest | `packages/mcu-emulator/src/*.test.ts` | `pnpm test` |
| Web server utilities (rate limiter) | Vitest | `apps/web/src/server/*.test.ts` | `pnpm test` |
| AI assistant (operation schema, validation against the library, auto layout, reference renames, connectivity verification, providers' request shapes and error mapping, streaming and runaway cut-off, JSON repair) | Vitest | `packages/schematic-engine/src/__tests__/ai-edits.test.ts`, `apps/web/src/server/ai/ai.test.ts` | `pnpm test` |
| Interface languages (locale negotiation, Arabic plural forms, every message present in fr/ar with the same placeholders, Arabic punctuation; library/category/example/model-source entries complete with English equal to the packages; every engine diagnostic code has a template and the English template reproduces the engine message on 681 real diagnostics; assistant operation descriptions) | Vitest | `apps/web/src/i18n/*.test.ts`, `apps/web/src/features/assistant/describe.test.ts`, `packages/component-library/src/catalog.test.ts` | `pnpm test` |
| AI assistant against a real model (opt-in) | Vitest | `apps/web/src/server/ai/live.test.ts` | see below |
| Simulation service (IR validation, sandbox, real ngspice physics; real arduino-cli / avr-gcc builds and their sandbox) | pytest | `services/simulation/tests/` | `pnpm test:sim` |
| Browser + HTTP API end-to-end | Playwright | `tests/e2e/` | `pnpm test:e2e` |

## Cross-language contract

`tests/fixtures/simulation/*.ir.json` hold circuit IRs and `*.cir` the exact
expected SPICE netlists; `number_format.json` holds canonical number
formatting cases. The TypeScript renderer (`renderSpice`) and the Python
renderer (`app/netlist.py`) are both tested against these files, so the
netlist a user exports is byte-for-byte the one that runs.

## Engineering reference checks

Simulations are checked against closed-form results, never against recorded
output:

* 5 V across 1 kΩ: I = 5 mA, P = 25 mW (relative tolerance 1e-6).
* Two equal resistors from 10 V: midpoint 5 V.
* RC step response (R = 1 kΩ, C = 1 µF): V(τ) = 5·(1 − e⁻¹) within 0.5 % (service) / 1 % (e2e), V(5τ) within 0.5 %.
* LED + 220 Ω DC sweep: diode current monotonic, Vf between 1.7 and 2.2 V at 5 V.
* AND gate: all four input combinations, both in the logic simulator and through
  the live UI; through the D→A interface the LED current is ≈ 8.2 mA for 1·1
  and < 1 µA otherwise (ngspice).
* 4-bit counter on a 2 Hz clock: Q0…Q3 change 16/8/4/2 times in 8 s.
* PCB clearance: a track placed 0.1 mm from a pad of another net is reported
  with exactly that gap; the routed Example E board has zero violations and
  zero unrouted connections; deliberately broken copies trip the courtyard,
  short, outside-board and unrouted rules.
* New parts, checked against closed-form or datasheet-typical values in real
  ngspice (`services/simulation/tests/test_analog_parts.py`): NMOS square law
  to 1e-6 relative, triode R_on, PMOS mirror and body diode; op-amp inverting
  gain −R2/R1 and follower within 0.1 %, output clamped below the rails,
  τ = 1/(2π·GBW); 78xx within 2 % of nominal at IN = nominal + 3 V for all
  four options, dropout and current limit at 1 A. Through the API: Schottky
  0.295 V at 10 mA vs 0.730 V silicon, push button 4.9995 mA pressed / 50 nA
  released, SPDT routes all current to the chosen throw, each 7-segment
  segment 9.41 mA at 1.896 V through 330 Ω. Logic ICs: exhaustive function
  tables from the datasheets (138: 64 combinations, 283: 512, 157: 1024,
  4511: all 16 codes with LT/BI/LE), 595 shift/latch/clear/OE sequences,
  datasheet delays, and a counter → 4511 → display chain counting 0–9.
* Autorouter: Example E with its tracks removed, and boards created from the
  LED and AND-gate schematics, route completely with zero DRC errors and no
  dangling ends; a top-layer barrier is crossed on the bottom layer through
  vias, and with vias disabled the two blocked nets are reported as failed
  (still DRC clean apart from the unrouted connections); wider clearance and
  track rules are honoured; results are deterministic. In the browser: one
  click routes the AND-gate board DRC clean, undo removes it in one step, the
  top-layer-only option leaves no vias, and the result survives a reload.
* 3D scene: every box body's corners equal the footprint-local box carried
  through the real placement transform (front, back side, and rotations of
  30/90/180/270°); outlines of circles, tracks and round rectangles keep every
  vertex exactly r from the skeleton and at least sin θ / θ of the exact area;
  Example E's tallest feature is the 8.5 mm header pin, so the assembled
  height is 0.8 + 0.035 + 8.5 mm above the mid-plane. In the browser, the
  rendered pixels are checked for the mask colour (green, then blue after
  changing it and reloading), and the screenshot is a real PNG.

* Firmware (fixtures in `tests/fixtures/firmware/`, compiled by the real
  toolchain — rebuild with `uv run python scripts/build_firmware_fixtures.py`
  in `services/simulation`): Blink toggles D13 every 500 ms ± 0.5 ms from
  `delay()` on Timer0; `analogWrite(9, 64)` is 64/255 duty at 490.2 Hz;
  `INPUT_PULLUP` reads high until a button pulls the pin low; the USART echo
  returns upper-cased bytes; `analogRead(A0)` gives 1023 / 0 for a net tied
  high / low; bare avr-libc `_delay_ms(250)` toggles every 250 ms; Example F's
  LED carries 11.45 mA with D13 high (ngspice). Example G's compiled
  traffic-light sketch (`traffic_lights.hex`) runs a full 16 s cycle in the
  emulator: each street shows exactly one lamp at every moment, North–South
  and East–West alternate green → yellow → all red, and the serial output
  names each phase; every street's three LEDs are on their own pins through
  220 Ω to ground; the e2e test builds it with the real toolchain, then sees
  the pins and LED currents of the first two phases. The build tests check that
  `#include` of a file outside the build directory fails under the sandbox and
  that no server path appears in logs.

* Arduino Uno on the PCB: the built-in Arduino_UNO_R3 has the Uno's
  header geometry (2.54 mm pitch, 48.26 mm between the headers, D8 4.06 mm
  after D7) and, with the KiCad library installed, the same pads as KiCad's
  Module:Arduino_UNO_R3 moved to the board centre; every Uno pin lands on its
  pad (D0 → 15 … D13 → 28, A0–A5 → 9–14, 5V → 5, 3V3 → 4, GND → 6, 7 and 29
  tied to ground) in it and KiCad's two variants. Example G's new board is
  sized for the Uno and all 25 parts land on it DRC clean with the lights'
  nets on the header pads; a small circuit keeps 50 × 40 mm. An Arduino
  added to a schematic whose 50 × 40 mm board is full (also with a part
  moved to its middle) makes the board grow right and down with placed parts
  unmoved; a board that isn't a rectangle doesn't grow. The e2e test creates
  Example G's board and finds U1 on it with its pads' nets.
* KiCad footprints: the converter turns hand-written samples of every
  construct (roundrect/oval/custom/trapezoid pads, slots, three-point and
  legacy arcs, rectangles, curves, paste-only apertures) into the expected
  nanometre geometry, and skips back-layer pads, offset drills, pad-less
  footprints and malformed or deeply nested files with a reason; generic parts
  take any footprint whose pads are exactly their pins, package-dependent
  parts only packages they map (a KiCad SOT-23 gives an NPN the same pad nets
  as its own SOT-23). With the library installed, a sample of ~180
  footprints across all libraries builds a board, DRC and a 3D scene, and an
  e2e test picks a KiCad footprint for R1, autoroutes the board DRC clean and
  shows the KiCad source in the PCB properties (skipped when the library
  isn't installed).
* KiCad file import: a hand-written symbol library converts pins (KiCad's
  y-up 2.54 mm grid → our 10-unit grid, directions toward the body), every
  drawing primitive, pin names, properties (reference prefix, footprint,
  datasheet, description, keywords, footprint filters) and derived symbols
  (across the files of a library folder, through derived parents, loops
  refused), lays multi-unit symbols out as one part labelled A, B, C with the
  shared unit 0 drawing in each and the De Morgan drawing left out, expands
  KiCad 10 pin lists (`[2,4-6]`) to coincident pins, skips power symbols and
  bad pin numbers with reasons, and gives the same id for the same content; an imported part with an imported footprint is
  placed with pin-by-number pad nets, passes DRC and is left out of the
  analog simulation with a warning; v4 documents migrate to v5 and
  out-of-bounds imported data is rejected. The e2e test imports a .kicad_mod
  and a .kicad_sym through the dialog, places the part, reloads (the server
  keeps it), and creates the board with the imported footprint.
* KiCad symbols: footprint filters match like KiCad's (wildcards, case,
  library-qualified filters); when the converted library is present, every
  100th symbol validates against the document schema with unique pins and
  its license in the source, 200 of them are placed and connectivity builds,
  and an LM358 with KiCad's SOIC-8 goes on a board DRC clean (it waits off
  the board until a footprint is chosen). The e2e test searches "LM358" from
  the library panel, adds and places it, picks the SOIC-8 among the
  suggested packages and creates the board (skipped when either library
  isn't installed).
* LED footprint default: a new LED goes on a new board as the 5 mm
  through-hole LED with its cathode net on the square pad 1, and the 0805
  stays a choice; the v5 → v6 migration pins the footprint of an LED already
  on a board (others keep following the default), leaves documents without a
  board alone, and malformed input fails validation instead of crashing.
* LED glow: dark up to 0.5 mA and in reverse, brighter with more current
  and full from about 10 mA, in the LED's colour, following a transient's
  cursor; nothing lit without a current result. `circuitChanged` ignores
  board-only edits. The e2e test runs the LED example, creates the board (D1
  lit, with its current in the status bar), rotates D1 (still lit), changes R1
  (stale, dark).
* LED glow in 3D: the halo sits at the middle of the LED body, reaches twice
  its width (at least 6 mm) and ignores the leads. The e2e test runs the LED
  example, creates the board and opens 3D (D1 listed as lit with its current,
  a halo over it), then changes R1 (stale: no halo, nothing listed).
* KiCad 3D models: model placement equals KiCad's own renderer composition
  (render_3d_opengl.cpp) for rotations of 0–333.5° on both sides and is never
  mirror-imaged; a point on the footprint lands where its pad does; KiCad's
  rotate signs, offset and scale order; references resolve only inside the
  KiCad 3D library (absolute paths, other variables and `..` refused); the
  converter keeps `model` nodes (legacy inch offsets, both `hide` forms,
  opacity) and drops impossible values; Example E's parts carry their KiCad
  twins' models with origins on the KiCad origin (pad 1 of the header).
  With the footprint library installed, all 28 built-in twins are re-derived
  (same pads, the recorded origin shift, the model moved by it). With the 3D
  library installed too, real models of SOIC-8, 0805, LQFP-100, SOT-23, a
  5 mm LED, a pin header, DIP-8 and TO-220 contain every pad of their
  footprint at three rotations on both sides, SMD parts sit on the copper
  surface and through-hole leads go through the board. The viewer's GLB check
  accepts the converter's output, which three.js reads back to the same
  millimetres and colours, and refuses 17 kinds of tampered file (external or
  data URIs, images, textures, animations, other extensions, out-of-bounds
  accessors and views, cycles in the node tree, cameras, …) before three.js
  sees them; the loader gives null (box kept) for a missing library — then
  only the index is requested — a model not in it, server errors, oversized
  files (by header or while streaming) and malformed files. The e2e test
  checks Example E shows KiCad's models for J1 and R1 while D1, whose model
  fails to download, keeps its box ("2 of 3 parts"), picks R1 by its model,
  and gives an op-amp KiCad's SOIC-8 and sees that model on a new board
  (skipped when the 3D library isn't installed).
* AI wiring: an LED circuit and a five-part RC ladder proposed as operations
  come out with every pin-to-pin connection drawn as an orthogonal wire, no
  labels, no unintended connection, ERC clean and netlistable; a new part
  wired into Example A joins its existing net; `net:<automatic name>` joins
  that net; an off-grid pin falls back to matching labels; a ground symbol
  the model adds but never connects is removed; chained connections can't
  join two differently named nets.
* AI edits (live, opt-in): a model drafts "5 V across 1 kΩ" from a sentence;
  the operations validate, ERC is clean, and ngspice gives 5 mA (1e-6
  relative); asked to add an LED drawing about 10 mA to Example A, the ngspice
  current is between 5 and 20 mA. In the browser (model mocked at
  `/api/v1/ai/*`): a proposal edited from 1 kΩ to 2 kΩ before applying gives
  2.5 mA in ngspice, an invalid operation blocks Apply until unticked, the
  change is one undo step, and replies render without HTML.

## Live AI checks (opt-in)

`apps/web/src/server/ai/live.test.ts` runs only with `AI_LIVE=1` and a
configured provider, for example a local Ollama model:

```bash
AI_LIVE=1 AI_BASE_URL=http://127.0.0.1:11434/v1 AI_MODEL=gemma4:12b AI_REASONING_EFFORT=none \
  SIMULATION_SERVICE_URL=http://127.0.0.1:8100 SIMULATION_SERVICE_TOKEN=… \
  pnpm vitest run apps/web/src/server/ai/live.test.ts
```

Model output varies, so these tests check validity and physics, not wording.
The e2e suite never calls a model: it mocks `/api/v1/ai/status` and
`/api/v1/ai/assist` with Playwright routes.

## Languages

The English end-to-end suite is the regression check for English text: it
selects by visible text, roles and labels, and the browser it uses sends
`Accept-Language: en-US`. `tests/e2e/i18n.spec.ts` covers the language
choice itself: a French browser gets French on first visit, the sign-in page
switches to Arabic (`<html dir="rtl">`, translated labels and title) and back,
the choice survives a reload, and a signed-in user switches from the account
menu. French and Arabic screens of every workspace were also checked by
screenshot.

## End-to-end prerequisites

1. `pnpm db:start && pnpm db:migrate`
2. Simulation service with the same `SIMULATION_SERVICE_TOKEN` as `apps/web/.env`: `pnpm sim:dev`
   (the firmware tests also need its toolchain: arduino-cli with the arduino:avr core, and avr-gcc —
   `GET /healthz` reports `"firmware": {"arduino": true, "avr-c": true}` when they are found;
   without it the three firmware e2e tests skip, and the service's firmware build tests skip only
   with `FIRMWARE_TESTS_ALLOW_NO_TOOLCHAIN=1`, which GitHub CI sets because its runners have
   neither the toolchain nor a build sandbox)
3. `pnpm test:e2e` (starts `pnpm dev` if nothing is listening on :3000; set
   `CF_RELAX_RATE_LIMITS=1` in `apps/web/.env` when reusing a running dev server,
   because the suite creates several accounts per run).

Tests create their own accounts (`e2e-*@circuitforge.test`, random passwords)
and read editor state through development-only hooks: `window.__CF_EDITOR__`
(including firmware build state, MCU reports and live analog results)
(editor state, to convert schematic coordinates to screen positions),
`window.__CF_PCB__` (pad centres) and `window.__CF_3D__` (camera pose, mesh
counts, the KiCad models drawn per part, and where a part's 3D body or model
lands on screen, for picking). The hooks are
not present in production builds. The 3D tests need WebGL; Playwright's
Chromium provides it in headless mode.

