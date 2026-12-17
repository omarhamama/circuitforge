import 'server-only';
import type { CircuitIR, EngineJobView, FirmwareBuildRequest, FirmwareBuildResult, FirmwareToolchains, SimulationResultPayload } from '@circuitforge/shared-types';
import { ApiError } from './http';

/** Client for the internal simulation service. Never called from the browser. */

function config() {
  const url = process.env.SIMULATION_SERVICE_URL;
  const token = process.env.SIMULATION_SERVICE_TOKEN;
  if (!url || !token) throw new ApiError(503, 'ENGINE_UNAVAILABLE', 'Simulation service is not configured (SIMULATION_SERVICE_URL / SIMULATION_SERVICE_TOKEN)');
  return { url: url.replace(/\/$/, ''), token };
}

async function call<T>(path: string, init: RequestInit = {}, timeoutMs = 15_000): Promise<T> {
  const { url, token } = config();
  let res: Response;
  try {
    res = await fetch(`${url}${path}`, {
      ...init,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, ...(init.headers ?? {}) },
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    throw new ApiError(503, 'ENGINE_UNAVAILABLE', `Simulation service is unreachable at ${url}`, String(err));
  }
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = { error: { code: 'ENGINE_ERROR', message: text.slice(0, 500) } };
  }
  if (!res.ok) {
    const error = (body as { error?: { code?: string; message?: string; detail?: unknown } } | null)?.error;
    const detail = (body as { detail?: unknown } | null)?.detail;
    throw new ApiError(res.status === 422 ? 422 : res.status === 429 ? 429 : 502, error?.code ?? 'ENGINE_ERROR', error?.message ?? `Simulation service returned ${res.status}`, error?.detail ?? detail);
  }
  return body as T;
}

export const simulationService = {
  submit: (ir: CircuitIR, timeoutSeconds?: number) =>
    call<EngineJobView>('/v1/jobs', { method: 'POST', body: JSON.stringify({ ir, ...(timeoutSeconds ? { timeoutSeconds } : {}) }) }),
  get: (id: string) => call<EngineJobView>(`/v1/jobs/${encodeURIComponent(id)}`),
  result: (id: string) => call<SimulationResultPayload>(`/v1/jobs/${encodeURIComponent(id)}/result`),
  cancel: (id: string) => call<EngineJobView>(`/v1/jobs/${encodeURIComponent(id)}/cancel`, { method: 'POST' }),
  health: () => call<{ status: string; ngspice: { available: boolean; version: string | null } }>('/healthz'),
  firmwareToolchains: () => call<FirmwareToolchains>('/v1/firmware/toolchains'),
  /** Builds can take a while (the first Arduino build compiles the core); the service enforces its own limit. */
  buildFirmware: (req: FirmwareBuildRequest) => call<FirmwareBuildResult>('/v1/firmware/builds', { method: 'POST', body: JSON.stringify(req) }, 150_000),
};
