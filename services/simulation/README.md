# CircuitForge simulation service

FastAPI service that accepts a **typed circuit IR** (never SPICE text), validates
it, renders the SPICE netlist itself, runs **ngspice** in a sandboxed subprocess
and returns parsed vectors. It is internal only: the browser reaches it through
the authenticated Next.js API (`/api/v1/simulation/*`).

The IR and result contracts mirror
[`packages/shared-types/src/simulation.ts`](../../packages/shared-types/src/simulation.ts);
the netlist renderer is byte-identical to the TypeScript one for the fixtures in
[`tests/fixtures/simulation`](../../tests/fixtures/simulation).

## Run

```bash
cd services/simulation
uv sync                                   # Python 3.12 (.python-version), deps from uv.lock
SIMULATION_SERVICE_TOKEN=dev-secret uv run uvicorn app.main:app --host 127.0.0.1 --port 8100
uv run pytest -q                          # needs ngspice on PATH or NGSPICE_PATH
```

From the repo root: `pnpm test:sim` and `pnpm sim:dev` (the latter needs
`SIMULATION_SERVICE_TOKEN` or `SIM_ALLOW_INSECURE_DEV=1` in the environment).

The tests run real ngspice (no mocks). They fail if ngspice is missing unless
`SIM_TESTS_ALLOW_NO_NGSPICE=1` is set (then engine tests are skipped).

## Endpoints

Every endpoint except `/healthz` requires `Authorization: Bearer <SIMULATION_SERVICE_TOKEN>`
(constant-time compare); otherwise `401 UNAUTHORIZED`. Errors always have the shape
`{"error": {"code": string, "message": string, "detail"?: string}}`.

| Method & path | Body | Response |
|---|---|---|
| `GET /healthz` | – | `{"status":"ok","ngspice":{"available":bool,"version":"47"\|null}}` |
| `POST /v1/netlist` | `{"ir": CircuitIR}` | `{"netlist": string}` (render only) |
| `POST /v1/jobs` | `{"ir": CircuitIR, "timeoutSeconds"?: number}` | `202` `EngineJobView` (status `queued`, `netlist` filled) |
| `GET /v1/jobs/{id}` | – | `EngineJobView` |
| `GET /v1/jobs/{id}/result` | – | `SimulationResultPayload` when `succeeded`; otherwise `409` |
| `POST /v1/jobs/{id}/cancel` | – | `EngineJobView` (`cancelled` / `CANCELLED`; no-op if already finished) |

Status codes:

* `422 INVALID_IR` — body is not valid JSON or the IR fails validation. `message`
  names the first failing path (`Invalid circuit IR: ir.elements[1].R.name: ...`),
  `detail` is a JSON string `[{"loc": [...], "msg": "...", "type": "..."}]`.
* `429 QUEUE_FULL` — `SIM_MAX_QUEUED` jobs are already waiting.
* `413 PAYLOAD_TOO_LARGE` — body larger than `SIM_MAX_BODY_BYTES`.
* `404 NOT_FOUND` — unknown (or expired) job id.
* `409` on `/result` — `JOB_NOT_FINISHED` while queued/running (`detail` = `status=<status>`),
  otherwise the job's own error (`SINGULAR_MATRIX`, `TIMEOUT`, `CANCELLED`, ...).

`EngineJobView`: `{id, status, createdAt, startedAt, finishedAt, netlist, log, error}`.
Timestamps are ISO-8601 UTC with milliseconds (`2026-10-21T08:15:02.123Z`, like JS
`toISOString()`). `log` is the combined ngspice stdout/stderr, truncated to
`SIM_MAX_LOG_BYTES` (head + tail kept).

`timeoutSeconds` defaults to `SIM_DEFAULT_TIMEOUT_S` and is silently capped at
`SIM_MAX_TIMEOUT_S`; it must be `> 0`.

## Configuration (environment)

| Variable | Default | Meaning |
|---|---|---|
| `SIMULATION_SERVICE_TOKEN` | – (required) | Bearer token. The service refuses to start without it… |
| `SIM_ALLOW_INSECURE_DEV` | `0` | …unless this is `1` (auth disabled — local development only). |
| `NGSPICE_PATH` | `shutil.which("ngspice")` | ngspice executable. Missing → jobs fail with `ENGINE_UNAVAILABLE`. |
| `SIM_MAX_CONCURRENCY` | `2` | Parallel ngspice processes (worker count). |
| `SIM_MAX_QUEUED` | `100` | Max jobs waiting in the queue (→ 429). |
| `SIM_JOB_TTL_S` | `3600` | Finished jobs (and results) are dropped after this many seconds. |
| `SIM_DEFAULT_TIMEOUT_S` | `20` | Default wall-clock limit per job. |
| `SIM_MAX_TIMEOUT_S` | `60` | Upper bound for `timeoutSeconds`. |
| `SIM_MAX_BODY_BYTES` | `2097152` | Request body limit (2 MiB). |
| `SIM_MAX_OUTPUT_BYTES` | `67108864` | Raw output file cap (RLIMIT_FSIZE) → `OUTPUT_TOO_LARGE`. |
| `SIM_MAX_LOG_BYTES` | `65536` | Captured log size per job. |
| `SIM_MAX_MEMORY_BYTES` | `1073741824` | RLIMIT_AS for ngspice (Linux only). |
| `SIM_WORK_DIR` | system temp | Parent dir of the per-job temp dirs. |

## IR limits (constants in `app/ir.py`)

Violations are `422 INVALID_IR`. The first group mirrors the TS contract; the
second is enforced by the service only.

| Constant | Value | Meaning |
|---|---|---|
| `MAX_ELEMENTS` | `5000` | Elements per circuit. |
| `MAX_TRAN_POINTS` | `200000` | Upper bound for `tstop / tstep`. |
| `MAX_DC_POINTS` | `100000` | Points of a DC sweep. |
| `MAX_PWL_POINTS` | `200000` | `(t, v)` pairs in one PWL waveform. |
| `PWL_PAIRS_PER_LINE` | `8` | Pairs per netlist line (rendering, not a limit). |
| `MAX_MODELS` / `MAX_SAVES` | `5000` / `20000` | `.model` cards / save requests (service only). |
| `MAX_PWL_TOTAL_POINTS` | `1000000` | `(t, v)` pairs summed over **all** PWL sources of one IR (service only), so a request cannot render an enormous netlist (~15–45 bytes per pair). With the default 2 MiB body limit it cannot be reached; it matters when `SIM_MAX_BODY_BYTES` is raised. |

### PWL sources

`{"type": "pwl", "points": [t0, v0, t1, v1, ...]}` is allowed as `waveform` on V
and I elements. `points` must have even length, 2..`MAX_PWL_POINTS` pairs, finite
numbers, `t0 >= 0` and non-decreasing times. It renders as
`PWL(t0 v0 ... )` with `PWL_PAIRS_PER_LINE` pairs per line and `\n+ ` between
chunks, so such an element spans several netlist lines (nothing in the service
assumes one line per element; ngspice joins `+` lines into one card).

ngspice 47 behaviour (measured):

* A repeated time is an ideal step (the value exactly at that time is the earlier
  one). ngspice prints `Warning : voltage source v1 has non-increasing PWL time
  points.` (or `current source`) once per repeated time. Note the space before
  the colon: it is not a `Warning:` line, so it stays in the log and is not
  added to `warnings`.
* An odd number of PWL values is accepted **silently** by ngspice: the dangling
  time is read as `(t, 0)`, so the waveform ramps to 0 V. The service therefore
  validates the length itself.
* No line-length limit was observed (a 3.1 MB single-line PWL parses fine).
  Parsing is cheap (~0.2 s for 200k pairs).
* Simulation cost grows roughly quadratically with the number of pairs when the
  breakpoints are spread over the run, because ngspice scans the PWL table
  linearly at every timestep. 1 MHz square wave, `tstop/tstep` = 200k on an M-series Mac:
  20k pairs ≈ 2 s, 50k ≈ 11 s, 100k ≈ 34 s, 200k ≈ 125 s. Dense PWLs therefore
  hit `SIM_DEFAULT_TIMEOUT_S` / `SIM_MAX_TIMEOUT_S` (`TIMEOUT`) well before
  `MAX_PWL_POINTS` (roughly above 70k / 130k pairs on that machine).

### MOSFETs (`M`) and voltage-controlled voltage sources (`E`)

* `{"kind": "M", "name": "M...", "nodes": [drain, gate, source, bulk], "model": name}`
  renders as `M1 d g s b MODEL` and must reference an `NMOS` or `PMOS` card. These
  are ngspice level 1 (Shichman–Hodges) with the default W = L = 100 µm, so `KP` is
  the device's own: `ID = KP/2·(VGS − VTO)²·(1 + LAMBDA·VDS)` in saturation.
  Allowed card parameters: VTO KP GAMMA PHI LAMBDA RD RS CBD CBS IS PB CGSO CGDO
  CGBO MJ FC TOX (no LEVEL, W, L), each within `MOS_PARAMETER_BOUNDS` (e.g. KP in
  (0, 1000], TOX in (0, 1e-4]).
* `{"kind": "E", "name": "E...", "nodes": [n+, n-, nc+, nc-], "gain": number}` renders
  as `E1 n+ n- nc+ nc- gain`; `|gain| <= MAX_VCVS_GAIN` (1e9). Only linear gain —
  no `VALUE=`/`TABLE` expressions.
* Saves: `M` allows `id is ig ib p`, `E` allows `i p` (vectors `i(@m1[id])`,
  `i(@e1[i])`, `@e1[p]`). In a **transient**, `id`/`is`/`ib`/`p` of a MOSFET are
  rejected: ngspice 47 leaves the gate-capacitance displacement currents out of them
  (and kept a stale 18 µA "drain current" after a switching edge in our test), while
  `@m[ig]` matched a series 0 V source exactly. The library parts therefore measure
  drain and source currents with 0 V sources and save only `ig`.

## Sandbox

Per job:

* fresh `mkdtemp` dir (mode 0700) containing only `circuit.cir`, deleted afterwards;
* `ngspice -b -r out.raw circuit.cir`, `cwd` = temp dir, stdin = `/dev/null`,
  stdout+stderr captured;
* environment contains **only** `PATH`, `HOME=<tempdir>` (no user `.spiceinit`),
  `SPICE_ASCIIRAWFILE=1`, `LC_ALL=C`;
* own session / process group (`start_new_session=True`); on timeout, cancel or
  shutdown the whole group gets `SIGKILL`;
* rlimits via `preexec_fn`: `RLIMIT_CPU` = ceil(timeout)+2 s, `RLIMIT_FSIZE` =
  `SIM_MAX_OUTPUT_BYTES`, `RLIMIT_NOFILE` = 64, `RLIMIT_CORE` = 0, and
  `RLIMIT_AS` = `SIM_MAX_MEMORY_BYTES` on Linux only (macOS does not support it well);
* wall-clock timeout via asyncio → status `timed_out`, code `TIMEOUT`.

In Docker the service runs as a non-root user; run it with `--read-only`, a
`tmpfs` on `/tmp` (the work dir) and no external network.

Injection is impossible by construction: every identifier must match
`^[A-Za-z][A-Za-z0-9_]*$` (nodes may also be `"0"`), titles match
`TITLE_PATTERN` (no newline), numbers must be finite and are printed canonically,
model parameters and save quantities are allow-listed, unknown fields are rejected.

## Results and error mapping

ngspice may exit 0 although an analysis failed, so a job **succeeds only if**
the raw file exists, parses, contains the expected plot (`Operating Point`,
`DC transfer characteristic`, `Transient Analysis`) with at least one point, a
transient reaches `tstop`, and the log contains no fatal marker. Results are
never synthesized.

| Log / condition | Code |
|---|---|
| `error on line`, `unknown model`, `unknown device`, `unable to find definition`, `circuit not parsed` | `NETLIST_ERROR` |
| `singular matrix` (anywhere — even if ngspice then "recovers" via transient-op) | `SINGULAR_MATRIX` |
| `timestep too small` | `TIMESTEP_TOO_SMALL` |
| `no convergence`, `iteration limit`, `gmin stepping failed`, `source stepping failed` (only when the run failed) | `NON_CONVERGENCE` |
| raw file ≥ `SIM_MAX_OUTPUT_BYTES` or killed by SIGXFSZ | `OUTPUT_TOO_LARGE` |
| wall-clock timeout or SIGXCPU | `TIMEOUT` (status `timed_out`) |
| executable missing / not executable | `ENGINE_UNAVAILABLE` |
| anything else | `ENGINE_ERROR` (`detail` = log tail) |

Vectors: names are lower-case ngspice names (`v(n_r1_1)`, `i(v1)`, `i(@r1[i])`,
`@r1[p]`, `i(@q1[ic])`, `i(@i1[c])`, `time`, `v(v-sweep)`, `i(i-sweep)`). Kinds:
`time` (`s`), `sweep` (first vector of a DC plot, `V`/`A`), `voltage` (`V`),
`current` (`A`), `power` (`W`), else `other` (`""`). `independentVector` is
`"time"` for tran, the sweep vector name for dc and `null` for op.
`warnings` holds ngspice `Warning:` lines (except the always-present
`Interpolated raw file data!`) plus notes about omitted vectors.

ngspice 47 quirks handled here:

* With `.options interp` plus `uic` (or `tstart > 0`) the raw file repeats the
  variable list after extra `Values:` lines, and the first sample is at
  `tstart + tstep` (no `t = 0` point). The grid is still uniform.
* `@d1[p]` (diode power) is reported as `inf`/`nan`; vectors with non-finite
  values are **omitted** with a warning instead of failing the whole job.
* A `.save` of an unknown vector yields a zero-filled vector; such vectors are
  omitted (validation already prevents this).
* `Flags: complex` (AC analysis) is not supported yet → `ENGINE_ERROR`.
* During a transient, `@i1[c]` and `@i1[p]` of a current source with a waveform
  (`pwl`, `pulse` or `sin`) are computed from its `dc` value, not the waveform
  (`c` stays constant at `dc`; `p` = `-dc·v`). Validation therefore **rejects any
  `saves` entry for an `I` element that has a `waveform`** (`422 INVALID_IR`,
  type `current_source_waveform_save`), whatever the analysis. Saves of DC-only
  current sources stay allowed: their values are correct. Voltage-source
  quantities (`i(v1)`, `@v1[i]`, `@v1[p]`) are correct with any waveform. To
  observe a waveform current source, save the current of a series element
  (e.g. `@r1[i]`).

## Debian ngspice version caveat

The Docker image installs ngspice from Debian (`apt-get install ngspice`), whose
version can differ from the ngspice 47 used in development (check `/healthz`).
Only basic, long-stable netlist features are used, but the raw-file quirks above
were verified on 47 only; run `uv run pytest` inside the image to confirm.

## Layout

```
app/config.py    Settings from env (ConfigError if the token is missing)
app/ir.py        pydantic v2 IR models (strict, extra="forbid") + semantic checks
app/numfmt.py    canonical number formatting (matches JS String/toExponential)
app/netlist.py   IR -> SPICE netlist
app/runner.py    sandboxed ngspice run, log classification, engine detection
app/rawparse.py  ASCII raw parser -> result vectors
app/jobs.py      JobManager interface + in-memory asyncio implementation
app/main.py      FastAPI app, auth, body limit, error envelopes
```
