import { describe, expect, it } from 'vitest';
import { library } from '@circuitforge/component-library';
import { createEmptyDocument, type ProjectDocument } from '@circuitforge/core-model';
import type { SimulationResultPayload } from '@circuitforge/shared-types';
import { applyAiOperations, buildCircuitIR, buildConnectivity, getExample, runErc } from '@circuitforge/schematic-engine';
import { assist } from './assistant';
import { readAiConfig } from './config';
import { createProvider } from './providers';

/**
 * Live check against a real model (opt-in, not part of `pnpm test`):
 *
 *   AI_LIVE=1 AI_BASE_URL=http://127.0.0.1:11434/v1 AI_MODEL=gemma4:12b AI_REASONING_EFFORT=none \
 *   SIMULATION_SERVICE_URL=http://127.0.0.1:8100 SIMULATION_SERVICE_TOKEN=… pnpm vitest run apps/web/src/server/ai/live.test.ts
 *
 * Natural language → operations → validated → applied → simulated by ngspice.
 * Model output varies, so these check physics and validity, not wording.
 */
const live = process.env.AI_LIVE === '1';
const config = readAiConfig();

async function simulate(doc: ProjectDocument): Promise<SimulationResultPayload> {
  const build = buildCircuitIR(doc, buildConnectivity(doc, library), library);
  expect(build.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  const url = process.env.SIMULATION_SERVICE_URL!.replace(/\/$/, '');
  const headers = { authorization: `Bearer ${process.env.SIMULATION_SERVICE_TOKEN}`, 'content-type': 'application/json' };
  const job = (await (await fetch(`${url}/v1/jobs`, { method: 'POST', headers, body: JSON.stringify({ ir: build.ir }) })).json()) as { id: string };
  for (let i = 0; i < 100; i++) {
    const view = (await (await fetch(`${url}/v1/jobs/${job.id}`, { headers })).json()) as { status: string };
    if (view.status === 'succeeded') return (await (await fetch(`${url}/v1/jobs/${job.id}/result`, { headers })).json()) as SimulationResultPayload;
    if (view.status !== 'queued' && view.status !== 'running') throw new Error(`simulation ${view.status}`);
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('simulation did not finish');
}

const current = (result: SimulationResultPayload, element: string) => {
  const v = result.vectors.find((x) => x.name.toLowerCase() === `i(@${element.toLowerCase()}[i])` || x.name.toLowerCase() === `i(@${element.toLowerCase()}[id])`);
  return v ? Math.abs(v.values[v.values.length - 1]!) : null;
};

describe.skipIf(!live || !config.ok)('assistant against a real model (opt-in)', () => {
  const provider = config.ok ? createProvider(config.config) : null!;

  it('drafts "5 V across 1 kΩ" from a sentence; it validates, applies and simulates to 5 mA', { timeout: 240_000 }, async () => {
    const doc = createEmptyDocument('Live');
    const result = await assist(provider, library, {
      doc,
      mode: 'edit',
      prompt: 'Create a circuit: a 5 V DC voltage source connected across a 1 kΩ resistor, with ground, and select the DC operating point analysis.',
      history: [],
      extras: {},
    });
    console.log('model reply:', result.reply.message, JSON.stringify(result.reply.operations));
    const applied = applyAiOperations(doc, library, result.reply.operations);
    console.log('applied:', JSON.stringify(applied.results), JSON.stringify(applied.verification));
    expect(applied.results.filter((r) => !r.ok)).toEqual([]);
    expect(applied.verification).toEqual({ ok: true, problems: [] });
    expect(runErc(applied.doc, buildConnectivity(applied.doc, library), library).filter((d) => d.severity === 'error')).toEqual([]);
    const sim = await simulate(applied.doc);
    const r = applied.doc.schematic.sheets[0]!.components.find((c) => c.type === 'resistor')!;
    expect(current(sim, `R_${r.reference}`) ?? current(sim, r.reference)).toBeCloseTo(0.005, 6);
  });

  it('adds an LED drawing about 10 mA from Example A; ngspice confirms the current is in range', { timeout: 240_000 }, async () => {
    const doc = getExample('dc-resistor')!.build(library);
    const result = await assist(provider, library, {
      doc,
      mode: 'edit',
      prompt: 'Add a red LED with its own current-limiting resistor, powered from the same 5 V source, so that about 10 mA flows through the LED. Keep R1 as it is.',
      history: [],
      extras: {},
    });
    console.log('model reply:', result.reply.message, JSON.stringify(result.reply.operations));
    const applied = applyAiOperations(doc, library, result.reply.operations);
    expect(applied.results.filter((r) => !r.ok)).toEqual([]);
    expect(applied.verification.ok).toBe(true);
    const sim = await simulate(applied.doc);
    const led = applied.doc.schematic.sheets[0]!.components.find((c) => c.type === 'led')!;
    const iLed = current(sim, `D_${led.reference}`) ?? current(sim, led.reference);
    console.log('LED current from ngspice:', iLed);
    expect(iLed).toBeGreaterThan(0.005);
    expect(iLed).toBeLessThan(0.02);
  });

  it('explains Example D without proposing edits', { timeout: 240_000 }, async () => {
    const doc = getExample('and-gate-led')!.build(library);
    const result = await assist(provider, library, { doc, mode: 'explain', prompt: 'What does this circuit do?', history: [], extras: {} });
    console.log('model reply:', result.reply.message);
    expect(result.reply.message).toMatch(/AND/i);
    expect(result.reply.operations).toEqual([]);
  });
});
