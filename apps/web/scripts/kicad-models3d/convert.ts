/**
 * Child process of import-kicad-models3d.ts: converts one STEP file to GLB
 * per message. It runs in its own process so that a file which hangs or
 * exhausts OpenCascade's memory can be killed without losing the run.
 * STEP files are external input: size and triangle counts are capped, and
 * OpenCascade only reads geometry (nothing in a STEP file is executable).
 */
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { writeGlb } from './glb';
import { partsOf, type OcctResult } from './parts';

export interface ConvertJob {
  id: number;
  step: string;
  glb: string;
  copyright: string;
}
export type ConvertResult = { id: number; ok: true; stepBytes: number; glbBytes: number; triangles: number } | { id: number; ok: false; reason: string };

const MAX_STEP_BYTES = 64 * 1024 * 1024;
const MAX_TRIANGLES = 2_000_000;
/** 0.02 mm chordal error, 0.5 rad between neighbouring facet normals; millimetres. */
const TESSELLATION = { linearUnit: 'millimeter', linearDeflectionType: 'absolute_value', linearDeflection: 0.02, angularDeflection: 0.5 };

type Occt = { ReadStepFile(content: Uint8Array, params: object | null): OcctResult };
const occt = await (createRequire(import.meta.url)('occt-import-js') as () => Promise<Occt>)();

process.on('message', (job: ConvertJob) => {
  let result: ConvertResult;
  try {
    const stepBytes = statSync(job.step).size;
    if (stepBytes > MAX_STEP_BYTES) throw new Error(`STEP file over ${MAX_STEP_BYTES / 1024 / 1024} MB`);
    const read = occt.ReadStepFile(new Uint8Array(readFileSync(job.step)), TESSELLATION);
    if (!read.success) throw new Error('OpenCascade could not read the file');
    const parts = partsOf(read);
    const triangles = parts.reduce((n, p) => n + p.indices.length / 3, 0);
    if (triangles === 0) throw new Error('no surfaces');
    if (triangles > MAX_TRIANGLES) throw new Error(`${triangles} triangles (limit ${MAX_TRIANGLES})`);
    const { glb } = writeGlb(parts, { generator: 'CircuitForge import-kicad-models3d', copyright: job.copyright });
    writeFileSync(job.glb, glb);
    result = { id: job.id, ok: true, stepBytes, glbBytes: glb.byteLength, triangles };
  } catch (err) {
    result = { id: job.id, ok: false, reason: (err as Error).message || String(err) };
  }
  process.send!(result);
});
process.send!({ ready: true });
