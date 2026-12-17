import { beforeEach, describe, expect, it, vi } from 'vitest';
import { writeGlb } from '../../../scripts/kicad-models3d/glb';
import { MAX_MODEL_BYTES } from './glb';

const SOIC = 'Package_SO.3dshapes/SOIC-8_3.9x4.9mm_P1.27mm';
const INDEX = { version: '10.0.7', count: 1, libraries: { Package_SO: ['SOIC-8_3.9x4.9mm_P1.27mm'] } };
const glb = () => writeGlb([{ color: [0.1, 0.1, 0.1], positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], normals: null, indices: [0, 1, 2] }], { generator: 't', copyright: 't' }).glb;

/** A fake server: the index, and model files by URL. Records what was requested. */
function server(files: Record<string, () => Response>, index: (() => Response) | null = () => Response.json(INDEX)) {
  const requested: string[] = [];
  const fetcher = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    requested.push(url);
    if (url.endsWith('/index.json')) return index ? index() : new Response('not found', { status: 404 });
    return files[url]?.() ?? new Response('not found', { status: 404 });
  }) as unknown as typeof fetch;
  return { fetcher, requested };
}

// The loader caches per page: each test gets a fresh module.
let models: typeof import('./models');
beforeEach(async () => {
  vi.resetModules();
  models = await import('./models');
});

describe('loading KiCad 3D models (the box stays whenever this gives null)', () => {
  it('loads a converted model once, however many parts use it', async () => {
    const url = models.modelUrl(SOIC);
    expect(url).toBe('/kicad-models3d/10.0.7/Package_SO.3dshapes/SOIC-8_3.9x4.9mm_P1.27mm.glb');
    const { fetcher, requested } = server({ [url]: () => new Response(glb()) });
    const [a, b] = await Promise.all([models.loadModel(SOIC, fetcher), models.loadModel(SOIC, fetcher)]);
    expect(a).not.toBeNull();
    expect(a).toBe(b);
    expect(requested.filter((u) => u === url)).toHaveLength(1);
    expect(models.useModels3d.getState()).toMatchObject({ library: 'ready', models: { [SOIC]: a } });
  });

  it('library not installed: nothing but the index is requested', async () => {
    const { fetcher, requested } = server({}, null);
    expect(await models.loadModel(SOIC, fetcher)).toBeNull();
    expect(requested).toEqual(['/kicad-models3d/10.0.7/index.json']);
    expect(models.useModels3d.getState()).toMatchObject({ library: 'missing', models: { [SOIC]: null } });
  });

  it('a model the library does not have is not requested', async () => {
    const { fetcher, requested } = server({});
    expect(await models.loadModel('TerminalBlock_WAGO.3dshapes/TerminalBlock_WAGO_236-116_1x16_P5.00mm_45Degree', fetcher)).toBeNull();
    expect(requested).toEqual(['/kicad-models3d/10.0.7/index.json']);
  });

  it('server errors, oversized and malformed files give null', async () => {
    const url = models.modelUrl(SOIC);
    const cases: (() => Response)[] = [
      () => new Response('oops', { status: 500 }),
      () => new Response(glb(), { headers: { 'content-length': String(MAX_MODEL_BYTES + 1) } }),
      // No length header: the body is cut off while it streams in.
      () => new Response(new Uint8Array(MAX_MODEL_BYTES + 1)),
      () => new Response(new TextEncoder().encode('<html>not a model</html>')),
      () => new Response(glb().subarray(0, 40)),
    ];
    for (const [i, respond] of cases.entries()) {
      vi.resetModules();
      models = await import('./models');
      expect(await models.loadModel(SOIC, server({ [url]: respond }).fetcher), `case ${i}`).toBeNull();
    }
  });

  it('a failed index request is retried by the next load', async () => {
    let up = false;
    const url = models.modelUrl(SOIC);
    const { fetcher } = server({ [url]: () => new Response(glb()) }, () => (up ? Response.json(INDEX) : new Response('down', { status: 503 })));
    expect(await models.loadModel(SOIC, fetcher)).toBeNull();
    expect(models.useModels3d.getState().library).toBe('failed');
    up = true;
    // Same page, another model file: the index is asked for again.
    expect(await models.loadModel(`${SOIC}_Other`, fetcher)).toBeNull();
    expect(models.useModels3d.getState().library).toBe('ready');
  });
});
