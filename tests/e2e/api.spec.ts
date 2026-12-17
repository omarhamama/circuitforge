import { expect, request as playwrightRequest, test } from '@playwright/test';
import { apiRegister, baseOrigin, testCredentials } from './helpers';

const origin = { origin: baseOrigin() };

test.describe('API security and isolation', () => {
  test('unauthenticated requests are rejected', async ({ request }) => {
    expect((await request.get('/api/v1/projects')).status()).toBe(401);
    expect((await request.post('/api/v1/simulation/jobs', { data: {}, headers: origin })).status()).toBe(401);
  });

  test('projects are isolated between users; cross-origin writes are blocked', async () => {
    const alice = await playwrightRequest.newContext({ baseURL: baseOrigin() });
    const bob = await playwrightRequest.newContext({ baseURL: baseOrigin() });
    await apiRegister(alice, testCredentials('alice'));
    await apiRegister(bob, testCredentials('bob'));

    const created = await alice.post('/api/v1/projects', { data: { name: 'Alice private', template: 'dc-resistor' }, headers: origin });
    expect(created.status()).toBe(201);
    const { project } = (await created.json()) as { project: { id: string } };

    // Bob cannot see, read, save, simulate or delete it — and can't tell it exists.
    expect((await bob.get(`/api/v1/projects/${project.id}`)).status()).toBe(404);
    expect((await bob.get(`/api/v1/projects/${project.id}/document`)).status()).toBe(404);
    expect((await bob.put(`/api/v1/projects/${project.id}/document`, { data: { baseRevision: 1, document: {} }, headers: origin })).status()).toBe(404);
    expect((await bob.delete(`/api/v1/projects/${project.id}`, { headers: origin })).status()).toBe(404);
    const bobList = (await (await bob.get('/api/v1/projects')).json()) as { projects: { id: string }[] };
    expect(bobList.projects.map((p) => p.id)).not.toContain(project.id);

    // Cross-origin mutation with Alice's own cookie is refused.
    expect((await alice.post('/api/v1/projects', { data: { name: 'csrf' }, headers: { origin: 'https://evil.example' } })).status()).toBe(403);

    // Optimistic concurrency: a stale revision is rejected with 409.
    const doc = (await (await alice.get(`/api/v1/projects/${project.id}/document`)).json()) as { document: unknown; revision: number };
    expect((await alice.put(`/api/v1/projects/${project.id}/document`, { data: { baseRevision: doc.revision, document: doc.document }, headers: origin })).status()).toBe(200);
    expect((await alice.put(`/api/v1/projects/${project.id}/document`, { data: { baseRevision: doc.revision, document: doc.document }, headers: origin })).status()).toBe(409);

    // Invalid documents are rejected by schema validation.
    const bad = await alice.put(`/api/v1/projects/${project.id}/document`, { data: { baseRevision: doc.revision + 1, document: { format: 'circuitforge.project', schemaVersion: 1 } }, headers: origin });
    expect(bad.status()).toBe(422);

    // Simulation through the API: 5 V / 1 kΩ gives exactly 5 mA from ngspice.
    const job = await alice.post('/api/v1/simulation/jobs', { data: { projectId: project.id, document: doc.document }, headers: origin });
    expect(job.status()).toBe(201);
    const { job: view } = (await job.json()) as { job: { id: string; status: string } };
    let status = view.status;
    for (let i = 0; i < 50 && (status === 'queued' || status === 'running'); i++) {
      await new Promise((r) => setTimeout(r, 200));
      status = ((await (await alice.get(`/api/v1/simulation/jobs/${view.id}`)).json()) as { job: { status: string } }).job.status;
    }
    expect(status).toBe('succeeded');
    const result = (await (await alice.get(`/api/v1/simulation/jobs/${view.id}/results`)).json()) as { payload: { vectors: { name: string; values: number[] }[] } };
    const current = result.payload.vectors.find((v) => v.name === 'i(@r1[i])')!.values[0]!;
    expect(current).toBeCloseTo(0.005, 9);
    // Bob cannot read Alice's job either.
    expect((await bob.get(`/api/v1/simulation/jobs/${view.id}/results`)).status()).toBe(404);

    // Owner deletes; it is gone.
    expect((await alice.delete(`/api/v1/projects/${project.id}`, { headers: origin })).status()).toBe(200);
    expect((await alice.get(`/api/v1/projects/${project.id}`)).status()).toBe(404);
    await alice.dispose();
    await bob.dispose();
  });

  test('simulation requests for invalid circuits return diagnostics', async () => {
    const ctx = await playwrightRequest.newContext({ baseURL: baseOrigin() });
    await apiRegister(ctx, testCredentials('diag'));
    const { project } = (await (await ctx.post('/api/v1/projects', { data: { name: 'Empty' }, headers: origin })).json()) as { project: { id: string } };
    const doc = (await (await ctx.get(`/api/v1/projects/${project.id}/document`)).json()) as { document: unknown };
    const res = await ctx.post('/api/v1/simulation/jobs', { data: { projectId: project.id, document: doc.document }, headers: origin });
    expect(res.status()).toBe(422);
    const body = (await res.json()) as { error: { code: string; details: { code: string }[] } };
    expect(body.error.code).toBe('CIRCUIT_INVALID');
    expect(body.error.details.map((d) => d.code)).toContain('EMPTY_CIRCUIT');
    await ctx.dispose();
  });
});
