# CircuitForge API

Two HTTP APIs:

* **Application API** — `/api/v1/*`, served by `apps/web`. Used by the browser.
  Machine-readable spec: [`openapi.yaml`](openapi.yaml) (OpenAPI 3.1).
* **Simulation service API** — internal only, see
  [`services/simulation/README.md`](../../services/simulation/README.md). FastAPI
  also serves its own generated schema at `/openapi.json`.

## Conventions

* JSON in and out. Errors: `{"error": {"code": "NOT_FOUND", "message": "...", "details"?: ...}}`.
  Validation failures return `422 VALIDATION_ERROR` with `details: [{path, message}]`.
* Auth: session cookie `cf_session` (HttpOnly, SameSite=Lax) set by
  `/auth/register` and `/auth/login`. Endpoints marked *auth* return `401` without it.
* CSRF: every `POST/PUT/PATCH/DELETE` must come from the app's own origin
  (`Origin` header check) → otherwise `403`.
* Authorization: a project you cannot see returns `404` (not `403`), so ids
  can't be probed. Editing needs owner/editor access; visibility, archive and
  delete need the owner.
* Rate limits: `429 RATE_LIMITED` (sign-up, sign-in, saves, simulation jobs).
* Concurrency: `PUT /projects/{id}/document` takes `baseRevision`; a stale
  revision returns `409 CONFLICT` with `details.currentRevision`.

## Endpoints

| Method | Path | Notes |
|---|---|---|
| GET | `/health` | DB and simulation-service status |
| POST | `/auth/register` | `{email, name, password≥10}` → sets session |
| POST | `/auth/login` | `{email, password}` → sets session |
| POST | `/auth/logout` | clears session |
| GET | `/auth/me` | current user |
| GET | `/projects?q=&archived=&limit=&offset=` | *auth*, your projects |
| POST | `/projects` | *auth*, `{name, description?, template?}` (`blank`, `dc-resistor`, `rc-charging`, `voltage-divider`, `led-current`) |
| POST | `/projects/import` | *auth*, `{document, name?}` — any supported schema version |
| GET | `/projects/{id}` | metadata + your access level (public projects readable without auth) |
| PATCH | `/projects/{id}` | `{name?, description?, archived?, visibility?}` |
| DELETE | `/projects/{id}` | owner only; cascades revisions and simulation data |
| GET | `/projects/{id}/document` | `{document, revision, access}` (migrated to the current schema on read) |
| PUT | `/projects/{id}/document` | `{baseRevision, document}` → `{revision}` |
| POST | `/projects/{id}/duplicate` | copy owned by the caller |
| GET/POST | `/projects/{id}/versions` | list / snapshot the saved document `{message?}` |
| GET | `/projects/{id}/versions/{versionId}` | a revision's document |
| POST | `/projects/{id}/validate` | `{document?}` → nets, ERC, simulation readiness |
| POST | `/projects/{id}/export` | `{format: json\|spice\|bom\|svg, sheetId?, document?}` → file |
| GET | `/projects/{id}/thumbnail` | SVG preview |
| GET | `/components?q=&category=&offset=&limit=` | built-in component catalog (paginated) |
| GET | `/components/{id}` | one definition (symbol, pins, parameters, model info) |
| GET | `/templates` | example projects |
| POST | `/simulation/jobs` | *auth*, `{projectId, document, documentRevision?}`; `422 CIRCUIT_INVALID` with diagnostics if the circuit can't be simulated. Analog analyses only (`op`/`dc`/`tran`); digital parts are simulated first and bridged into the netlist. The logic analysis runs in the browser and is rejected here. |
| GET | `/simulation/jobs?projectId=&status=&limit=` | *auth*, recent jobs |
| GET | `/simulation/jobs/{id}` | *auth*, status (refreshed from the service) |
| POST | `/simulation/jobs/{id}/cancel` | *auth* |
| GET | `/simulation/jobs/{id}/results` | *auth*, `{job, payload, bindings}`; `409` until succeeded |

`payload` is a `SimulationResultPayload` and `bindings` a `SimulationBindings`
(see `packages/shared-types` and `packages/schematic-engine/src/netlist.ts`):
vectors are named as ngspice reports them (`v(n_r1_1)`, `i(@r1[i])`, `i(v1)`), and
the bindings map them back to nets, pins and probes.

WebSocket channels (collaboration, push-based job status) are not implemented
yet; job status is polled.
