'use client';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { create } from 'zustand';
import { inspectGlb, MAX_MODEL_BYTES } from './glb';

/**
 * KiCad 3D models for the viewer: the converted KiCad 3D library
 * (apps/web/scripts/import-kicad-models3d.ts), served as static files, one
 * GLB per model, fetched only when a board on screen uses it. A model that
 * is missing, too large, malformed or slow simply isn't drawn: the footprint
 * keeps its box body.
 */

export const MODELS3D_VERSION = '10.0.7';
const BASE = `/kicad-models3d/${MODELS3D_VERSION}`;
/** Downloads at once (a board can use hundreds of models). */
const CONCURRENCY = 6;
const TIMEOUT_MS = 30_000;

/** One drawable piece of a model: model-space geometry, its placement inside the model, and a colour. */
export interface ModelPart {
  geometry: THREE.BufferGeometry;
  matrix: THREE.Matrix4;
  /** sRGB, "#rrggbb". */
  color: string;
}
export type ModelTemplate = ModelPart[];

type Library = 'idle' | 'loading' | 'ready' | 'missing' | 'failed';
/** Library status, and each model file's: a template, or null when it can't be drawn. */
export const useModels3d = create<{ library: Library; models: Record<string, ModelTemplate | null> }>(() => ({ library: 'idle', models: {} }));

let available: Promise<Set<string> | null> | null = null;

/** The list of converted models ("Library.3dshapes/Name"), or null when the library isn't installed. */
function loadIndex(fetcher: typeof fetch): Promise<Set<string> | null> {
  available ??= (async () => {
    useModels3d.setState({ library: 'loading' });
    try {
      const res = await fetcher(`${BASE}/index.json`);
      if (res.status === 404) {
        useModels3d.setState({ library: 'missing' });
        return null;
      }
      if (!res.ok) throw new Error(String(res.status));
      const raw = (await res.json()) as { libraries?: Record<string, string[]> };
      const set = new Set<string>();
      for (const [library, names] of Object.entries(raw.libraries ?? {})) if (Array.isArray(names)) for (const n of names) set.add(`${library}.3dshapes/${n}`);
      useModels3d.setState({ library: 'ready' });
      return set;
    } catch {
      available = null;
      useModels3d.setState({ library: 'failed' });
      return null;
    }
  })();
  return available;
}

const loading = new Map<string, Promise<ModelTemplate | null>>();
let active = 0;
const queue: (() => void)[] = [];
const slot = () => (active < CONCURRENCY ? Promise.resolve(active++) : new Promise<number>((ok) => queue.push(() => ok(active++))));
const release = () => {
  active--;
  queue.shift()?.();
};

/** URL of a model file ("Library.3dshapes/Name", as kicadModelFile gives it). */
export function modelUrl(file: string): string {
  const [library, name] = file.split('/');
  return `${BASE}/${encodeURIComponent(library!)}/${encodeURIComponent(name!)}.glb`;
}

/**
 * Loads a model once per page (later calls share it). Resolves to null — the
 * caller then keeps its box — when the library or the model isn't there or
 * the file is rejected.
 */
export function loadModel(file: string, fetcher: typeof fetch = fetch): Promise<ModelTemplate | null> {
  let p = loading.get(file);
  if (!p) {
    p = (async () => {
      const index = await loadIndex(fetcher);
      if (!index?.has(file)) return null;
      await slot();
      try {
        const bytes = await download(modelUrl(file), fetcher);
        return bytes ? await parseModel(bytes) : null;
      } catch {
        return null;
      } finally {
        release();
      }
    })().then((template) => {
      useModels3d.setState((s) => ({ models: { ...s.models, [file]: template } }));
      return template;
    });
    loading.set(file, p);
  }
  return p;
}

/** The body of a response, read up to MAX_MODEL_BYTES (null beyond that or on an error status). */
async function download(url: string, fetcher: typeof fetch): Promise<Uint8Array | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetcher(url, { signal: controller.signal });
    if (!res.ok || !res.body) return null;
    if (Number(res.headers.get('content-length') ?? 0) > MAX_MODEL_BYTES) return null;
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_MODEL_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    const out = new Uint8Array(size);
    let o = 0;
    for (const c of chunks) {
      out.set(c, o);
      o += c.byteLength;
    }
    return out;
  } finally {
    clearTimeout(timer);
  }
}

/** Checks the file, then lets three.js read it; its meshes become plain parts with our own materials. */
export async function parseModel(bytes: Uint8Array): Promise<ModelTemplate | null> {
  if (!inspectGlb(bytes).ok) return null;
  // Nothing outside the file may be fetched (inspectGlb already refuses URIs).
  const manager = new THREE.LoadingManager();
  manager.setURLModifier(() => 'data:,');
  const loader = new GLTFLoader(manager);
  const buffer = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? (bytes.buffer as ArrayBuffer) : (bytes.slice().buffer as ArrayBuffer);
  const gltf = await loader.parseAsync(buffer, '');
  gltf.scene.updateMatrixWorld(true);
  const parts: ModelTemplate = [];
  gltf.scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry.getAttribute('position')) return;
    const geometry = mesh.geometry;
    if (!geometry.getAttribute('normal')) geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
    const material = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.MeshStandardMaterial | undefined;
    parts.push({ geometry, matrix: mesh.matrixWorld.clone(), color: `#${material?.color?.getHexString() ?? '999999'}` });
    material?.dispose();
  });
  return parts.length ? parts : null;
}
