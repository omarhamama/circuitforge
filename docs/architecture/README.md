# CircuitForge — Architecture

CircuitForge is a browser-based EDA platform: schematic capture, real SPICE
simulation, (later) PCB layout, 3D board view and firmware emulation. This
document records the architecture, the engineering decisions behind it and the
hard boundaries between components. It is kept current as phases land; see
[`../STATUS.md`](../STATUS.md) for what works today.

## 1. Guiding rules

1. **One canonical model.** Every workspace (schematic, simulation, PCB, 3D,
   export) reads and writes the same versioned `ProjectDocument`. Rendering,
   hit-testing, connectivity, netlisting and serialization share one geometry
   implementation (`@circuitforge/schematic-engine/geometry`).
2. **Engine code is UI-free.** `core-model`, `component-library` and
   `schematic-engine` are plain TypeScript with no DOM/React imports, are unit
   tested in Node, and can run in a Web Worker or on the server.
3. **No invented numbers.** Every voltage, current, power or waveform shown in
   the UI comes from an ngspice run on the netlist derived from the user's
   schematic. If the engine is unavailable or the circuit is invalid, the UI
   shows the error — never a placeholder value.
4. **Untrusted input everywhere.** Project files, parameters, netlists and
   (later) firmware are untrusted. The simulation service never accepts raw
   SPICE text: it accepts a typed circuit IR, validates it, and renders the
   netlist itself.

## 2. Repository layout

```
apps/web                    Next.js (App Router) UI + application API (/api/v1)
services/simulation         FastAPI simulation service (Python): ngspice jobs and sandboxed firmware builds
packages/core-model         Document schema (zod), types, migrations, units
packages/component-library  Component definitions: symbols, pins, params, SPICE mapping
packages/schematic-engine   Geometry, spatial index, connectivity, ERC, circuit IR, SPICE text
packages/shared-types       Cross-service contracts (simulation IR + results)
packages/digital-simulator  Event-driven 4-state logic simulator (Phase 4)
packages/pcb-engine         Footprint library, board geometry, connectivity, ratsnest, DRC, sync (Phase 5), 3D scene model (Phase 6)
packages/mcu-emulator       ATmega328P on avr8js, Intel HEX loading, board pin maps, MCU ↔ logic co-simulation (Phase 7)
infra/docker, infra/nginx   Container images and reverse proxy
docs/                       Architecture, API, testing docs
tests/fixtures              Cross-language fixtures (IR -> expected SPICE netlist)
tests/e2e                   Playwright end-to-end tests
```

Workspace tooling: pnpm workspaces. Packages export TypeScript sources and are
compiled by Next.js (`transpilePackages`) and Vitest directly — no separate
build step for internal packages.

## 3. Runtime topology

```
Browser ──HTTPS──> nginx ──> apps/web (Next.js)
                               │  ├─ /api/v1/*  auth, projects, components, simulation proxy
                               │  └─ Prisma ──> PostgreSQL
                               └─ HTTP + bearer token ──> services/simulation (FastAPI)
                                                             └─ ngspice subprocess per job
                                                                (temp dir, rlimits, timeout,
                                                                 kill-on-cancel)
```

* The simulation service is **internal only** — it is not routed by nginx and
  requires `SIMULATION_SERVICE_TOKEN`. The browser talks to it only through the
  authenticated Next.js API, which checks project access first.
* Redis is provisioned in compose for the next step (shared rate limiting,
  Celery/RQ job queue, collaboration presence). The MVP job queue is an
  in-process asyncio queue inside the simulation service with bounded
  concurrency; it is behind a `JobManager` interface so it can be replaced by
  a Redis-backed queue without changing the API.

## 4. Document model (`@circuitforge/core-model`)

`ProjectDocument` (schema version 3) is JSON:

```
ProjectDocument
├─ format: "circuitforge.project", schemaVersion: 1
├─ settings { gridSize }
├─ schematic { sheets: Sheet[], activeSheetId }
│   └─ Sheet { id, name, components[], wires[], junctions[], labels[], texts[], probes[] }
├─ simulation { activeAnalysis, dc{...}, tran{...}, digital{stopTime, liveSpeed, vdd, outputResistance, edgeTime} }
└─ pcb: null | { board, footprints, tracks, vias, texts, holes, zones, rules, settings }  (nanometres)
```

* `ComponentInstance` stores `position`, `rotation` (0/90/180/270), `mirror`,
  string parameter values (`"4.7k"`) and **world-space pin positions**. Pin
  positions are always recomputed by one function
  (`computePinPositions(definition, instance)`) whenever a component is
  placed, moved, rotated or mirrored, and re-validated on load.
* Wires are **single orthogonal segments** `{id, start, end}`. A drawn
  polyline becomes several segments sharing endpoints (as in KiCad). This makes
  per-segment selection, deletion and rubber-band dragging simple and exact.
* Coordinates are integer schematic units; the default grid is 10 units.
  Pins of all library symbols lie on the 10-unit grid.
* Nets are **derived**, not authored. They are recomputed from geometry on
  every change and persisted alongside the document as a cache
  (`derived.nets`) for consumers that do not run the engine (e.g. BOM export).
* Migrations: `migrateDocument(json)` upgrades any older `schemaVersion` step
  by step and then validates with zod. Unknown future versions are rejected.

## 5. Connectivity rules (`@circuitforge/schematic-engine`)

Deterministic union-find over pins, wire segments, junctions and labels:

| Situation                                              | Connected? |
|--------------------------------------------------------|------------|
| Wire endpoint on a pin                                 | yes |
| Wire endpoint on another wire's endpoint               | yes |
| Wire endpoint on another wire's interior ("T")         | yes (junction dot drawn) |
| Two wire interiors crossing                            | **no** |
| Two wire interiors crossing at an explicit junction    | yes |
| Pin on a wire interior                                 | yes |
| Two pins at the same point                             | yes |
| Net labels with the same name (local: per sheet; global: all sheets) | yes |
| Power ports with the same net name (all sheets)        | yes |
| Ground symbols                                         | all joined to `GND` (SPICE node 0) |

Net naming priority: ground → power port name → label name → automatic
`N_<ref>_<pin>` from the lexicographically first pin. Naming is stable under
moves and independent of insertion order. Power ports only *name* a net; they
do not supply voltage (add a source for that). A spatial hash (cell size 40
units) keeps connectivity and hit-testing near-linear.

## 6. Simulation pipeline

```
ProjectDocument
 → buildConnectivity()          nets, pin→net map, junction dots
 → runErc()                     unconnected pins, dangling wires, label conflicts
 → buildCircuitIR()             typed elements + models + analysis + saves
       ↳ errors: MISSING_GROUND, FLOATING_NODE, NO_DC_PATH,
                 UNSUPPORTED_COMPONENT, INVALID_PARAMETER, DUPLICATE_REFERENCE
 → POST /api/v1/simulation/jobs (auth + project access check, persisted SimulationJob)
 → simulation service: validate IR (pydantic, allow-lists) → render SPICE
 → ngspice -b -r out.raw (ASCII raw), sandboxed subprocess
 → parse raw file → vectors {name, kind, unit, values}
 → SimulationResult persisted → UI: probes, OP table, waveform viewer
```

* **Circuit IR** (`@circuitforge/shared-types`, mirrored by pydantic models)
  contains only identifiers matching `^[A-Za-z][A-Za-z0-9_]*$`, finite
  numbers, an allow-listed set of element kinds (R, C, L, V, I, D, Q, M for
  level-1 MOSFETs, E for voltage-controlled voltage sources) and allow-listed,
  bounded model parameters. ICs such as the op-amp and the 78xx regulator are
  macromodels the component library expands into these primitives (with
  private internal nodes), so no subcircuit or behavioural-expression text
  ever reaches ngspice. User text never reaches the netlist, so
  `.control`, `.include`, `shell` and similar injection is impossible by
  construction.
* The TypeScript renderer (used for "Export SPICE netlist") and the Python
  renderer (used to run) must produce byte-identical netlists for the shared
  fixtures in `tests/fixtures/simulation/` — both test suites check this.
* Numbers are formatted canonically: integers as integers, everything else in
  shortest round-trip exponent form (`4.7e-6`), avoiding SPICE's `M` = milli
  ambiguity.
* Analyses: `.op`, `.dc`, `.tran` (MVP). Transient output uses
  `.options interp` so vectors are on the requested `tstep` grid.
* Sandbox: per-job temp dir, `HOME` pointed at it (no user `.spiceinit`),
  RLIMIT_CPU / RLIMIT_FSIZE / RLIMIT_NOFILE (+ RLIMIT_AS on Linux), wall-clock
  timeout, process-group kill on cancel/timeout, output size cap. In Docker the
  worker runs as non-root with no network and a read-only root filesystem.
* Staleness: a result describes the circuit, so it becomes stale when
  anything but the board layout changes (`circuitChanged`, comparing the
  document's top-level parts by identity); board edits leave it current.
  LEDs light from a current result only, by one rule shared by the schematic,
  the PCB canvas and the 3D view (`features/editor/canvas/led-glow.ts`; the
  3D view makes a lit LED's non-metal parts emissive and adds an additive
  halo sprite that ignores picking).

## 6a. Digital simulation (`@circuitforge/digital-simulator`)

A separate, deterministic, event-driven logic simulator (pure TypeScript; runs
in a Web Worker in the browser and in Node on the server).

* **Values**: `0`, `1`, `X` (unknown), `Z` (high impedance). Inputs that see
  `Z` read it as `X` (a floating CMOS input is undefined).
* **Drivers and resolution**: every output is a driver with a strength
  (strong, weak = pull resistor, or Z). A net resolves to the strong drivers'
  value if they agree, `X` if they conflict, otherwise the weak drivers' value,
  otherwise `Z`. Ground symbols drive strong `0`; power ports drive strong `1`.
* **Time** is an integer number of picoseconds. Each output has a propagation
  delay with **inertial** semantics: a pulse shorter than the delay is
  swallowed (a pending change is cancelled when the input changes back).
* **Scheduler**: a binary heap ordered by (time, sequence number), so equal
  inputs always produce identical event orderings. Zero-delay changes run as
  delta cycles at the same timestamp; more than 1000 delta cycles at one time
  is reported as a combinational oscillation, and an event budget bounds every
  run.
* **Models**: gates (AND/OR/NAND/NOR/XOR/XNOR, NOT, buffer, tri-state buffer),
  D and JK flip-flops (rising edge, active-low async preset/clear), a 4-bit
  synchronous counter, clock source, logic switch, push button, constants,
  pull-up/pull-down, logic indicator and seven-segment display. Sequential
  parts have an explicit power-up state (`0`, `1` or `X`). Setup/hold timing
  checks are not modeled.

### Mixed-signal interface (digital → analog only)

The first interface model is deliberately one-way and is the only coupling
CircuitForge claims:

* A net driven by a digital output that also touches analog parts gets a
  **D→A bridge**: an ideal source switching between `VOL = 0 V` and `VOH = VDD`
  behind an output resistance (project settings; defaults 5 V, 50 Ω, 5 ns
  edges). For `.op`/`.dc` the digital circuit is first run to a quiescent
  state and the bridge is a DC source; for `.tran` the digital run covers the
  analysis window and the bridge is a PWL source built from its transitions.
* A bridged output that is `X` or `Z` during the analysis is an error (there is
  no honest voltage for it).
* **Analog → digital is not supported**: a digital input on a net driven only
  by analog parts is an error. Analog loading does not affect logic levels.
* Clock sources require a transient analysis when analog parts are present.
* ngspice scans PWL tables linearly, so dense bridges are capped (10 000
  transitions per net) to stay within the job timeout.

### Logic ICs

Whole 74HC ICs (138, 4511, 595, 283, 157) are composed from the simulator's
primitives — gates, a transparent `latch`, D flip-flops and tri-state
buffers — through nets private to the instance (`DigitalContext.internal`).
Internal nets are numbered after every schematic net and keep no history, so
the net list, the logic analyzer and the netlist never show them. Gate
delays are split so the pin-to-pin delays match the datasheet values at 5 V.

### Where it runs

* **Logic analysis** (`activeAnalysis = 'digital'`): in a Web Worker in the
  browser — batch runs to the stop time, or **live** runs that advance with
  wall-clock time × speed, stream values ~30×/s, keep a rolling 20 s window
  of history, and accept switch/button operations. Results are not stored.
* **Mixed analog analyses**: on the server, inside `POST /simulation/jobs`
  (`buildCircuitIR` runs the logic simulation, then ngspice). The logic
  traces are stored with the job's bindings so they survive reloads.

## 6b. PCB layout (`@circuitforge/pcb-engine`)

* **Units**: nanometres everywhere (1 mm = 10⁶ nm), angles counter-clockwise
  on screen. The board lives in the same `ProjectDocument` (`pcb`, schema v3):
  outline, footprints (each linked to a schematic component id), tracks, vias,
  silkscreen texts, mounting holes, zones (schema only for now), design rules.
* **Nets come from the schematic.** `buildPcbNetlist` maps every footprint
  pad to a schematic net through the part's pin→pad map (e.g. diode pad 1 =
  cathode, SOT-23 BJT 1 = B / 2 = E / 3 = C), hidden supply pads of logic
  packages (to `GND` and the logic supply net, default `VCC`), ties for
  unconnected inactive inputs (preset/clear/enable to VCC), and logic
  HIGH/LOW net ties. Ideal sources and clocks have an *optional* footprint
  (`footprint.optional`): they stay off the board until the part chooses an
  input connector. Parts with no physical package (ideal indicators, the
  Arduino board) stay off it; `partsOffBoard` lists every such part with the
  reason, which the PCB panel shows. New footprints are placed by scanning
  the board for the first free spot that keeps a gap to every placed
  courtyard and hole; only what doesn't fit goes beside the board.
* **Geometry**: every copper feature is a convex polygon swept by a radius
  (circle = point + r, oval/track = segment + r, rect = polygon, roundrect =
  inner rect + r), so clearance is exactly `distance(polygons) − rA − rB`.
  Rendering, hit-testing, connectivity, ratsnest and DRC share it.
* **Connectivity**: union-find over copper items that share a layer and touch
  (THT pads and vias are on both layers). The **ratsnest** is a minimum
  spanning tree (Prim) between each net's copper islands.
* **DRC** (on demand, exact geometry): copper clearance and shorts between
  nets, nets joined through copper, track width, via diameter/drill/annular
  ring, drill-to-drill clearance, copper and holes outside the board,
  copper-to-edge clearance, unrouted connections, dangling track ends,
  courtyard overlaps, parts off the board, silkscreen over pads, missing
  footprints.
* **Autorouter** (`autoroutePcb`): a two-layer grid router. Copper of other
  nets, unassigned copper, NPTH holes and the board edge are rasterized as
  obstacles inflated by clearance + half the track width + half a cell
  diagonal, so any path through free cells is clear on the exact geometry;
  vias have their own map (via diameter, drill-to-drill and edge clearance).
  Each connection is an A* search from the net's routed tree to its other
  islands (8 directions, no corner cutting, bend and via costs, a preferred
  direction per layer). Several deterministic net orders are tried; the best
  result has the fewest failures, then vias, then length. Before a segment or
  via is kept it is re-checked exactly against every obstacle; failures are
  reported, not drawn. In the editor it runs in a Web Worker
  (`features/pcb/autoroute.worker.ts`) and its result is one undo step.
* **Sync** (`syncPcbFromSchematic`) adds/removes/updates footprints to match
  the schematic, arranges new parts, and re-derives each track's net from the
  pads its copper island touches.
* **Footprints** are generated parametrically by CircuitForge from standard
  package dimensions (IPC-7351-style nominal lands); they are not copied from
  any vendor or KiCad library and must be checked against the datasheet before
  fabrication.
* **KiCad footprints** (`kicad.ts`, `apps/web/scripts/import-kicad-footprints.ts`):
  the official KiCad footprint library, pinned to a release and commit, is
  converted to `FootprintDef`s (one static JSON file per footprint plus a
  search index, under `public/kicad-footprints/<version>/`, not in git). The
  reader is a bounded S-expression tokenizer — the files are external input,
  nothing is evaluated. Footprints are fetched when a project uses one and
  registered with `registerFootprints`; names keep the library prefix
  (`Resistor_SMD:R_1206_3216Metric`) so they never collide with built-ins.
  Board caches include the registry version, and the autoroute worker gets
  the definitions with each request. `canUseFootprint` decides what a part
  may use: any footprint whose numbered pads are exactly a generic part's
  pins, otherwise only a package the part already maps (`footprintMapping`
  falls back from `Lib:SOT-23` to the part's `SOT-23` pinout).
* **Imported files** (`ProjectDocument.library`, since schema v5): footprints
  and symbols a user imports are stored in the document, validated by zod
  with bounds like the rest of it (`core-model/src/library.ts`). A symbol is
  converted (`component-library/src/imported.ts`) to a part of type
  `imported:<name>:<content hash>` with no simulation model. The browser
  registers the open project's parts and footprints into the shared
  libraries before the document is drawn (idempotent: ids carry a content
  hash; imported footprint names are replaced by the open project's); the
  server builds a per-request library with `libraryWithProjectParts` for
  every route that handles a document, so untrusted uploads never grow a
  shared server-side registry. Imported parts are left out of the
  assistant's (cached) catalog but appear in the circuit it is shown.
* **KiCad symbols** (`features/editor/kicad-symbols.ts`,
  `apps/web/scripts/import-kicad-symbols.ts`): the official KiCad symbol
  library, pinned to a release and commit, is converted with the same
  converter as imported files (`convertKicadSymbolFiles` reads a KiCad 10
  library folder together, so `extends` resolves across files) into one
  validated `StoredSymbol` JSON per symbol plus a search index, under
  `public/kicad-symbols/<version>/`, not in git. Choosing one copies it into
  `doc.library.symbols` — the KiCad library is never needed to open a project.
  Multi-unit symbols are laid out as one part (units side by side, offsets on
  the grid); KiCad 10 pin-number lists expand to coincident pins, which
  connectivity joins. `ki_fp_filters` travel as `footprintFilters` →
  `FootprintMapping.filters` and `matchesFootprintFilters` (pcb-engine)
  narrows the footprint browser.
* **Storage**: the board is saved in its own `PCBDesign` row (the schematic in
  `SchematicDocument`); both are written in one transaction under the
  schematic's revision for optimistic concurrency.

## 6c. 3D board viewer (Phase 6)

* **One source of geometry.** `buildScene3D(boardModel)` (pcb-engine, no
  Three.js dependency) turns the same board model DRC uses into a
  renderer-independent description in millimetres: the outline and
  thickness, every drill (pads, vias, mounting holes), copper features per
  side (pad, track and via outlines from the exact shapes — convex polygon ⊕
  disk, arcs in ≤ 15° steps — with their drill), silkscreen strokes and
  texts (footprint references included), and component bodies placed through
  the footprint's real transform (back-side parts mirrored and hung under
  the board). Nothing in the 3D view is placed by hand.
* **World frame**: x = board x, z = board y, y = height, mid-plane at y = 0,
  so a camera above the board with "up" = −z sees the editor's layout. The
  bottom view turns the camera half-way round, flipping the board
  left-to-right as if it were turned over.
* **Layers** (Three.js via React Three Fiber, `apps/web/src/features/viewer3d`):
  FR-4 core extruded from the outline with drills cut; 35 µm copper extruded
  from each feature outline (exposed pads in the chosen finish, tented
  tracks/vias in bare copper); plated barrels in every plated drill; one
  translucent mask/silk plane per side, textured from a canvas painted in
  board coordinates (mask over copper drawn lighter, openings at exposed
  copper and drills, silk clipped by the openings, bottom text mirrored).
  Bodies are the footprints' simplified primitives (boxes, vertical and
  axial cylinders) plus through-hole leads that protrude 1.5 mm from the
  solder side — or KiCad's real 3D models, below.
* **KiCad 3D models** (`pcb-engine/src/models3d.ts`, `viewer3d/models.ts`,
  `viewer3d/glb.ts`, `apps/web/scripts/import-kicad-models3d.ts`).
  - *Library.* KiCad 10's 3D library (kicad-packages3D) is STEP only — it no
    longer ships VRML — 7,252 files, 3.4 GB. STEP is a B-rep CAD format a
    browser can't draw, so `pnpm models3d:kicad` tessellates each file once
    with OpenCascade (occt-import-js, WebAssembly, in the build tool only;
    0.02 mm chordal / 0.5 rad angular deflection, millimetres, the model's own
    frame) and writes binary glTF: one primitive per STEP face colour,
    positions quantized to 16 bits over the model's box
    (`KHR_mesh_quantization`, uniform scale so normals stay valid), normals to
    8 bits, `asset.copyright` naming the source and license. That is about a
    tenth of the STEP size, and three.js' own GLTFLoader reads it with no
    WebAssembly in the page (the production CSP has no `wasm-unsafe-eval`, so
    meshopt or Draco compression would need a CSP change). The release is
    pinned (tag and commit) and fetched one library at a time with a partial
    clone of that folder, so the 3.4 GB never sits on disk at once; output
    goes to `public/kicad-models3d/<version>/` (not in git) with
    `index.json`, `skipped.json`, LICENSE, CREDITS and the libraries' own
    credit files.
  - *References.* The footprint converter keeps each `(model …)` as written —
    path, offset, scale, rotate, hide, opacity — in `FootprintDef.models`.
    Built-in footprints that sit on the same pads as a KiCad footprint (28
    of 33: chips, SOIC/SOT/VSSOP, DIP, TO-92/220, axial and radial parts, LEDs,
    pin headers) carry that footprint's model with its offset moved by the
    origin difference (KiCad puts a through-hole part's origin on pad 1;
    `footprints/kicad-models.ts`, re-derived from the KiCad data by a test).
    `kicadModelFile` resolves only `${KICAD*_3DMODEL_DIR}/Lib.3dshapes/Name.step`
    (no absolute paths, other variables or `..`).
  - *Placement.* KiCad draws a model with
    `T(x, −y, z) · Rz(θ) · [back: Ry(π)·Rz(π)] · T(offset) · Rz(−rz) · Ry(−ry) · Rx(−rx) · S`
    in a frame with y up the board (render_3d_opengl.cpp, 10.0.7). Here the
    footprint part comes from the same transform that places the pads
    (`modelWorldMatrix`), so a model always lands on its pads, front or back,
    and is never mirror-imaged; a test checks it equals KiCad's composition
    for every rotation and side. `buildScene3D` emits `Model3D` entries (file +
    column-major world matrix) next to the box bodies, which stay as the
    fallback.
  - *Loading.* The viewer fetches `index.json` once (404 → "not installed",
    nothing else requested), then each model a board uses, six at a time,
    cached per page and shared by every instance. A footprint shows its
    model once one has loaded and its boxes (and leads) until then — or for
    good when the model is missing, too large, malformed or slow. Model
    meshes get the viewer's own materials (light unsaturated greys drawn as
    metal) and pick, hover and select like bodies.
* **Rendering**: on demand only (`frameloop="demand"`); orbit, pan and zoom
  with damping; camera near/far follow the orbit distance so the 12 µm gap
  between copper and mask never z-fights; image-based lighting from a
  locally generated room environment (no network assets). Three.js is loaded
  only when the 3D tab opens (`next/dynamic`, ~0.9 MB minified chunk).
* **State**: the mask colour is part of the board (saved, undoable); finish,
  layer visibility and camera are view state. Picking a body selects its
  footprint in the shared PCB selection, so the properties panel and the PCB
  editor agree. Screenshots re-render the current view and save it as PNG.
* **Failure handling**: no WebGL → an explanation instead of the canvas;
  context loss or a render error → a message with "Restart 3D view"; drills
  that cross the outline or another drill are not cut (DRC reports them) and
  footprints without a library footprint or 3D body are listed; the sidebar
  says how many parts show a KiCad model, or that the library isn't
  installed.

## 6d. Microcontrollers (Phase 7)

```
Firmware sources (document, schema v4)
  → POST /api/v1/firmware/builds (auth, rate limit, zod) → simulation service /v1/firmware/builds
      → arduino-cli + arduino:avr core  |  avr-gcc + avr-libc   (sandboxed, see below)
      → validated Intel HEX + diagnostics + sizes
  → logic worker: MixedSimulator = DigitalSimulator + ATmega328P (avr8js) in lockstep
      → GPIO ↔ nets, USART ↔ serial monitor, CPU state → MCU inspector
      → bridged nets' live levels → POST /simulation/jobs { bridgeLevels } → ngspice .op → LED glow
```

* **Board part**: `arduino_uno` is a digital part whose `digital.build` returns
  an `external` device (one entry per header pin, in `UNO_GPIO` order — the same
  order as the emulator's `ARDUINO_UNO` board definition) plus constant rails
  for 5V/3V3/GND. Its analog half (`simulation`) contributes ideal 5 V / 3.3 V
  sources so analog parts can be powered from the header. GPIO pins are
  bidirectional, so the digital ERC treats them like tri-state outputs.
* **External pins** (`digital-simulator`): each pin owns a strong and a weak
  driver slot, so output low/high, input (Z) and input-with-pull-up (weak 1)
  resolve through the normal net resolution. `driveExternal()` schedules
  *transport* events (no inertial filtering) at the exact time the CPU changed
  the pin.
* **Co-simulation** (`MixedSimulator`): time advances in 10 µs quanta. Per
  quantum each MCU samples its input pins from the nets at the quantum start,
  executes instructions to the quantum end (every pin change is queued at
  `cycle × 62.5 ns`), then the logic simulator runs to the quantum end. Outputs
  are cycle-exact on the shared timeline; inputs have ≤ 1 quantum of latency.
  Without MCUs it is the plain logic simulator. ADC channels read the pin
  net's logic level (0 V / VCC). Everything is deterministic.
* **Builds**: `services/simulation/app/firmware.py`. Each build gets a fresh
  private temp dir; tools run in their own process group with CPU, file-size and
  fd rlimits, a wall-clock limit, a scrubbed environment (`HOME`/`TMPDIR` in the
  build dir) and stdin closed. On macOS every tool runs under `sandbox-exec`
  with a generated profile: no network; writes only to the build dir and the
  shared core cache; reads under `/Users`, `/Volumes`, the temp roots and the
  work dir's parent are denied except the build dir, cache and toolchain
  (ancestor directories get metadata-only access, which Go's path resolution
  needs). In containers the operator sets `FIRMWARE_SANDBOX=container` (internal
  network, read-only root, no secrets); with no sandbox, builds are refused. The
  HEX is parsed and range-checked before it is returned, and build paths are
  replaced in logs. Admission control: 2 concurrent builds, 8 waiting, then 429.
* **Live analog readback** (`apps/web/src/features/editor/live-analog.ts`):
  bridged nets are digital outputs that drive analog parts. During a live run,
  each new combination of their levels is sent as `bridgeLevels` with an `op`
  analysis; `buildCircuitIR` turns the levels into DC bridge sources (every
  bridge needs one, unknown nets are rejected) and the job is stored as
  `op-live` so it never becomes the project's restored result. Results are
  cached per document version; the canvas lights LEDs from the solution for
  the current levels. Analog analyses without levels refuse firmware-driven
  bridges (`MCU_ANALOG`) instead of guessing.
* **Workspace**: the Firmware tab loads Monaco on demand (local ESM build and
  editor worker — no CDN, so the CSP is unchanged). Keystrokes update the
  document without undo steps (Monaco keeps text undo); builds flush pending
  editor text first.

## 6e. AI assistant (Phase 8)

```
Assistant panel (right sidebar: Properties | Assistant)
  → POST /api/v1/ai/assist { projectId, document, mode, prompt, history, extras }
      (auth, project viewer access, rate limit 6 + 1 per 10 s per user, zod; audit row with metadata only)
  → assist(): system prompt (rules + component catalog from the library)
              + circuit description (parts, values, nets, ERC, latest results summary, DRC)
  → provider ─ AnthropicProvider: Messages API, structured outputs (JSON schema), cached system prompt
             └ OpenAiCompatibleProvider: /chat/completions, json_schema (→ json_object fallback), streamed
  → { message, operations[] } → zod → one repair round if invalid → dry run (applyAiOperations)
  ← browser: live re-validation against the current document, edit / untick, preview SVG, ERC
  → Apply = one undo step (editor.commit); "Untested" until ERC is clean and a simulation runs after it
```

* **Optional and provider-agnostic** (`apps/web/src/server/ai/`): configured
  only by server environment variables (`AI_PROVIDER`, `AI_BASE_URL`,
  `AI_MODEL`, `AI_API_KEY` / `ANTHROPIC_API_KEY`, `AI_TIMEOUT_S`,
  `AI_MAX_TOKENS`, `AI_EFFORT`, `AI_REASONING_EFFORT`). Any OpenAI-compatible
  server works, including local ones (Ollama, LM Studio, vLLM, llama.cpp);
  Claude is called through the official `@anthropic-ai/sdk`. Keys never leave
  the server; `GET /api/v1/ai/status` tells the browser only whether it is
  configured, the model name and whether the endpoint is local. With nothing
  configured the panel says so and the API answers `503 AI_NOT_CONFIGURED`.
* **Structured edits, not coordinates** (`packages/schematic-engine/src/ai-edits.ts`):
  the model returns operations — `add_component`, `remove_component`,
  `set_parameter`, `connect` (pin to pin, to `GND`, to `net:NAME` or to
  `power:NAME`), `set_analysis`, `set_firmware` — as one flat schema with
  nullable fields so strict structured outputs work on every provider.
  `applyAiOperations` validates each one against the component library
  (catalog id, parameter keys and values, pins, references), applies it with
  per-operation rollback, and places new parts to the right of the existing
  circuit in signal-flow columns (sources and parts wired to the drawing
  first, each part one column right of what it connects from; two-pin parts
  are mirrored to face that connection). Pin-to-pin connections are drawn as
  **real wires** once every part is placed (`wire-router.ts`: a grid search
  for orthogonal paths with few bends that keeps out of part bodies and never
  touches another net's pin, label, junction or wire end, crossing other wires
  only at right angles). Each route is kept only if connectivity shows it
  joined exactly the two nets it meant to; otherwise, or with no path, the two
  pins get matching net labels. Ground, power and `net:` connections get a
  short stub with a ground symbol, power port or label (a label that names a
  global net becomes global; `net:<automatic name>` joins that existing net).
  Ground/power symbols the model adds as parts but never connects are removed
  again. A taken reference is renamed and the rest of the batch follows the
  rename. It then **verifies the result with the connectivity engine**: every
  requested connection must end up on the same net (ground aliases, power
  ports and global labels included), and nothing else may be shorted.
* **Grounding**: the prompt carries the real catalog and the real circuit, and
  only results the user has actually run ("Latest results") may be quoted;
  user project text is marked as data, not instructions. The assistant is told
  never to call a circuit tested; the UI shows "AI suggestions are not proof of
  electrical correctness" and labels an applied change **Untested** until ERC
  has no errors *and* a simulation (analog or logic) has completed after it.
* **Robustness with small local models**: replies are streamed (no header
  timeouts on slow models), a runaway generation (the same short sequence
  repeated) is cut off early and retried once, invalid JSON gets one
  correction round, and the reply is size-limited by zod. Provider failures
  map to typed errors (`AI_TIMEOUT` 504, `AI_RATE_LIMITED` 429,
  `AI_UNAVAILABLE` 503, `AI_REFUSED` 422, `AI_TRUNCATED` / `AI_DEGENERATE` /
  `AI_BAD_RESPONSE` / `AI_AUTH` 502).
* **Rendering**: replies are a small Markdown subset rendered as React text
  (no HTML, links shown as text), so model output can't inject markup.

## 7. Web application

* Next.js App Router, React 19, TypeScript strict, Tailwind v4, shadcn-style
  components on Radix primitives, Zustand for editor state, TanStack Query for
  server state.
* The schematic canvas is a custom **Canvas 2D renderer**. Pointer moves never
  re-render React: the editor store is subscribed to directly by the renderer,
  which redraws on `requestAnimationFrame` when the store changes. React only
  re-renders panels whose selected slice of state changed.
* Undo/redo: immutable document snapshots (structural sharing), one history
  entry per completed gesture (drag, wire, edit), capped at 200 entries.
* Auto-save: debounced (1.5 s) `PUT /api/v1/projects/:id/document` with the
  base revision; the server rejects stale writes with `409` (optimistic
  concurrency). Explicit "Save revision" creates a `ProjectVersion` snapshot.

### Interface languages (English, French, Arabic)

* **Locale**: `en`, `fr` or `ar` (`apps/web/src/i18n/config.ts`), chosen from
  the account or editor settings menu, or the select on the sign-in pages. The
  choice is a `cf-locale` cookie (one year); without one, the browser's
  `Accept-Language` decides. The root layout reads it on the server, so the
  first paint already has the right `<html lang dir>` and page titles; Arabic
  sets `dir="rtl"`.
* **Messages** are typed TypeScript objects per namespace
  (`i18n/messages/{en,fr,ar}/<area>.ts`). English is the source; every other
  locale is typed `Translation<typeof en>`, so a missing or extra key fails
  typecheck, and a unit test checks that placeholders match. Plurals use
  `Intl.PluralRules` (Arabic has six forms). The server sends only the active
  locale's messages; switching loads the other one on demand and updates the
  page without a reload.
* **Engine text stays English at the source.** Diagnostics (ERC, netlist,
  digital build, DRC) carry a stable `code` and `params` next to their English
  `message`; the UI renders `diag.<code>` templates and falls back to the
  English message. Component, parameter, category and example names are
  looked up by id (`i18n/domain.ts`). API errors are translated by error code.
  Raw tool output (ngspice, the compiler, the model's own words) is shown as
  it is.
* **Right-to-left**: layout uses logical utilities (`ms-*`, `ps-*`, `start-*`,
  `text-start`…), Radix menus and tooltips follow the document direction, and
  directional icons are mirrored. Canvases (schematic, PCB, 3D, waveform and
  logic plots), code and the serial monitor stay left-to-right: they are
  drawings and code, not text flow. Arabic uses Noto Sans Arabic alongside
  Inter, with letter spacing disabled (it would break joined letters), and
  keeps Latin digits for consistency with component values.
* **Engineering values are not localized**: `4.7k`, `0.25 mm`, `1e-6` keep the
  SPICE-style decimal point in every language, because that is what the value
  fields parse and what netlists contain.
* **The assistant** is told the interface language and answers in it, while
  references, net names, values and operation fields stay as they are.

## 8. Security

* Auth: email + password (scrypt, per-user salt, N=2^15), server-side
  sessions in PostgreSQL; the cookie holds a random token, the DB stores only
  its SHA-256. Cookies are `HttpOnly`, `SameSite=Lax`, `Secure` in production.
* CSRF: SameSite cookies plus an `Origin`/`Host` check on every mutating API
  request.
* Authorization: every project route resolves the caller's role
  (owner / editor / viewer / public-read) via one function and rejects
  otherwise; queries are always scoped by project id and membership.
* Rate limiting: token buckets on auth, save and simulation endpoints
  (in-memory in the MVP; Redis-backed for multi-instance deployments), plus
  per-IP nginx limits. Client addresses come from `X-Real-IP` only when
  `TRUST_PROXY=1` (nginx overwrites it); otherwise proxy headers are ignored so
  they can't be spoofed to dodge limits. `CF_RELAX_RATE_LIMITS=1` relaxes
  limits for local e2e runs and is ignored in production.
* Validation: zod on every request body; documents are validated and migrated
  on both import and save; size limits on documents (5 MB) and IR.
* AI assistant: provider keys and endpoints are server-only environment
  variables; the browser talks only to `/api/v1/ai/*`, which requires a
  session and project access and is rate limited per user. Model output is
  untrusted: operations are validated against the library and the
  connectivity engine, applied only by the user, and replies are rendered
  without HTML.
* 3D model files are untrusted even though they come from the converted
  library: a download is cut off at 16 MB (header or stream) and 30 s, and
  `inspectGlb` accepts only what the converter writes before three.js sees
  it — GLB 2.0 with every byte inside the file (no URIs at all), triangle
  meshes with plain colours, no images/textures/animations/skins/cameras, no
  extension other than mesh quantization, accessors and views inside their
  buffers, a node tree without cycles, at most 2 M triangles. The loader's
  URL hook maps any request to an empty `data:` URL. glTF has no scripting.
  Converting STEP runs in child processes with a 64 MB input cap, a 2 M
  triangle cap and a 5-minute limit per file.
* Secure headers (CSP, frame-ancestors, nosniff, referrer policy) are set in
  `next.config` and nginx. Audit log rows are written for auth events and
  project create/delete/share.

## 9. External dependencies and licenses

| Dependency | License | Use |
|-----------|---------|-----|
| ngspice | BSD-3-Clause (modified) | Analog simulation, run as a separate process |
| Next.js, React | MIT | Web app |
| Prisma | Apache-2.0 | ORM + migrations |
| Radix UI, react-resizable-panels, lucide | MIT / ISC | UI primitives, icons |
| Zustand, TanStack Query, zod, immer | MIT | State, validation |
| three, @react-three/fiber | MIT | 3D board viewer |
| avr8js | MIT | ATmega328P emulation |
| monaco-editor | MIT | Firmware code editor |
| KiCad footprint library (optional, converted by `pnpm footprints:kicad`) | CC-BY-SA 4.0 with the KiCad libraries exception | PCB footprints; designs made with them carry no license obligation, the converted collection keeps the license and attribution (its LICENSE.md and README.md are written next to it) |
| KiCad symbol library (optional, converted by `pnpm symbols:kicad`) | CC-BY-SA 4.0 with the KiCad libraries exception | Schematic parts (pins and drawings, no simulation models); same terms and attribution as the footprints, and every converted part names its source and license |
| KiCad 3D model library (optional, converted by `pnpm models3d:kicad`) | CC-BY-SA 4.0 with the KiCad libraries exception | Component models in the 3D view; same terms as the footprints; the converted collection keeps LICENSE, CREDITS and an attribution README, each GLB names its source and license, and the 3D sidebar credits the library |
| occt-import-js (OpenCascade) | LGPL-2.1 | Tessellates STEP files in `pnpm models3d:kicad` only (a build tool; nothing of it is served to browsers) |
| Noto Sans Arabic (Google Fonts, via next/font) | OFL-1.1 | Arabic interface text |
| @anthropic-ai/sdk | MIT | Claude API client for the optional assistant (server only) |
| arduino-cli, arduino:avr core (avr-gcc, avr-libc) | GPL-3.0 / LGPL-2.1 / GPL + exceptions | Firmware builds, run as separate processes in the build service (not linked into CircuitForge) |
| FastAPI, pydantic, uvicorn | MIT / BSD | Simulation service |

Component symbols and SPICE model parameters in `component-library` are
original CircuitForge work (generic, approximate models — not vendor models),
marked as such in each definition's `metadata.modelSource`. Vendor models will
only be added with license metadata and permission. Proteus file formats are
not supported.

## 10. Roadmap boundaries

Phase status and known gaps live in [`../STATUS.md`](../STATUS.md). Features
not implemented are shown in the UI as disabled with their phase, never as
working controls.
