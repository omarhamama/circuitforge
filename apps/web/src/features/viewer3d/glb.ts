/**
 * Checks a binary glTF model before three.js parses it. Model files are
 * served from the converted KiCad 3D library, but are treated as untrusted
 * input all the same: only what the converter writes is accepted — triangle
 * meshes with plain colours, every byte inside the file — within size limits.
 * No textures or images (nothing for the browser to decode), no external
 * URIs (nothing fetched), no animation, skins or cameras, no extensions other
 * than mesh quantization, and nothing that decodes to more memory than the
 * file declares. glTF has no scripting; this keeps the parser on its plainest
 * path.
 */

export const MAX_MODEL_BYTES = 16 * 1024 * 1024;
export const MAX_MODEL_TRIANGLES = 2_000_000;
const MAX_JSON_BYTES = 1024 * 1024;
const MAX_ACCESSOR_COUNT = 8_000_000;

const ALLOWED_KEYS = new Set(['asset', 'extensionsUsed', 'extensionsRequired', 'scene', 'scenes', 'nodes', 'meshes', 'materials', 'accessors', 'bufferViews', 'buffers', 'extras']);
const ALLOWED_EXTENSIONS = new Set(['KHR_mesh_quantization']);
const COMPONENT_BYTES: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const TYPE_COMPONENTS: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };

export type GlbCheck = { ok: true; triangles: number } | { ok: false; reason: string };

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const list = (v: unknown): Json[] | null => (v === undefined ? [] : Array.isArray(v) && v.every(isObject) ? v : null);
const index = (v: unknown, n: number) => Number.isInteger(v) && (v as number) >= 0 && (v as number) < n;

export function inspectGlb(bytes: Uint8Array): GlbCheck {
  const fail = (reason: string): GlbCheck => ({ ok: false, reason });
  if (bytes.byteLength > MAX_MODEL_BYTES) return fail('file too large');
  if (bytes.byteLength < 28) return fail('not a GLB file');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== 0x46546c67 || view.getUint32(4, true) !== 2) return fail('not a glTF 2.0 binary');
  if (view.getUint32(8, true) !== bytes.byteLength) return fail('length mismatch');
  const jsonLength = view.getUint32(12, true);
  if (view.getUint32(16, true) !== 0x4e4f534a || jsonLength > MAX_JSON_BYTES || 20 + jsonLength > bytes.byteLength) return fail('bad JSON chunk');
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(20, 20 + jsonLength)));
  } catch {
    return fail('unreadable JSON');
  }
  // The binary chunk, if any, follows the JSON chunk and ends the file.
  let binLength = 0;
  const binAt = 20 + jsonLength;
  if (binAt < bytes.byteLength) {
    if (binAt + 8 > bytes.byteLength || view.getUint32(binAt + 4, true) !== 0x004e4942) return fail('bad binary chunk');
    binLength = view.getUint32(binAt, true);
    if (binAt + 8 + binLength !== bytes.byteLength) return fail('bad binary chunk');
  }

  if (!isObject(json)) return fail('unreadable JSON');
  for (const key of Object.keys(json)) if (!ALLOWED_KEYS.has(key)) return fail(`unsupported glTF content: ${key}`);
  for (const key of ['extensionsUsed', 'extensionsRequired']) {
    const ext = json[key] ?? [];
    if (!Array.isArray(ext) || !ext.every((e) => typeof e === 'string' && ALLOWED_EXTENSIONS.has(e))) return fail('unsupported extension');
  }
  const buffers = list(json.buffers);
  const views = list(json.bufferViews);
  const accessors = list(json.accessors);
  const meshes = list(json.meshes);
  const nodes = list(json.nodes);
  const materials = list(json.materials);
  if (!buffers || !views || !accessors || !meshes || !nodes || !materials) return fail('malformed glTF');
  // One buffer: the file's own binary chunk.
  if (buffers.length > 1 || buffers.some((b) => 'uri' in b || 'extensions' in b || typeof b.byteLength !== 'number' || b.byteLength > binLength)) return fail('external or oversized buffer');
  for (const v of views) {
    const offset = (v.byteOffset ?? 0) as number;
    const length = v.byteLength as number;
    if ('extensions' in v || !index(v.buffer, buffers.length) || !Number.isInteger(offset) || !Number.isInteger(length) || offset < 0 || length < 0 || offset + length > binLength) return fail('buffer view outside the file');
    if (v.byteStride !== undefined && (!Number.isInteger(v.byteStride) || (v.byteStride as number) < 4 || (v.byteStride as number) > 252)) return fail('bad byte stride');
  }
  for (const a of accessors) {
    const size = COMPONENT_BYTES[a.componentType as number];
    const components = TYPE_COMPONENTS[a.type as string];
    const count = a.count as number;
    if ('sparse' in a || 'extensions' in a || !size || !components || !Number.isInteger(count) || count < 1 || count > MAX_ACCESSOR_COUNT || !index(a.bufferView, views.length)) return fail('unsupported accessor');
    const v = views[a.bufferView as number]!;
    const stride = (v.byteStride as number | undefined) ?? size * components;
    const end = ((a.byteOffset ?? 0) as number) + stride * (count - 1) + size * components;
    if (!Number.isInteger(a.byteOffset ?? 0) || end > (v.byteLength as number)) return fail('accessor outside its buffer view');
  }
  let triangles = 0;
  for (const m of meshes) {
    const primitives = list(m.primitives);
    if (!primitives || primitives.length === 0) return fail('malformed mesh');
    for (const p of primitives) {
      if ((p.mode ?? 4) !== 4 || 'targets' in p || 'extensions' in p) return fail('only triangle meshes are supported');
      if (!isObject(p.attributes) || !index(p.attributes.POSITION, accessors.length)) return fail('mesh without positions');
      for (const [name, a] of Object.entries(p.attributes)) if (!['POSITION', 'NORMAL', 'COLOR_0'].includes(name) || !index(a, accessors.length)) return fail(`unsupported attribute ${name}`);
      if (p.material !== undefined && !index(p.material, materials.length)) return fail('malformed mesh');
      const count = p.indices !== undefined ? (index(p.indices, accessors.length) ? (accessors[p.indices as number]!.count as number) : NaN) : (accessors[p.attributes.POSITION as number]!.count as number);
      if (!Number.isFinite(count)) return fail('malformed mesh');
      triangles += Math.floor(count / 3);
    }
  }
  for (const n of nodes) if ('camera' in n || 'skin' in n || 'weights' in n || 'extensions' in n || (n.mesh !== undefined && !index(n.mesh, meshes.length))) return fail('unsupported node');
  // Nodes form a forest: one parent at most and no cycles (the loader recurses through children).
  if (nodes.length > 10_000) return fail('too many nodes');
  const parent = new Array<number>(nodes.length).fill(-1);
  for (const [i, n] of nodes.entries()) {
    const children = n.children ?? [];
    if (!Array.isArray(children)) return fail('malformed node');
    for (const c of children) {
      if (!index(c, nodes.length) || parent[c as number] !== -1 || c === i) return fail('malformed node tree');
      parent[c as number] = i;
    }
  }
  for (let i = 0; i < nodes.length; i++) {
    let steps = 0;
    for (let j = parent[i]!; j !== -1; j = parent[j]!) if (++steps > nodes.length) return fail('malformed node tree');
  }
  const scenes = list(json.scenes);
  if (!scenes || scenes.some((s) => !Array.isArray(s.nodes ?? []) || ((s.nodes ?? []) as unknown[]).some((n) => !index(n, nodes.length)))) return fail('malformed scene');
  if (json.scene !== undefined && !index(json.scene, scenes.length)) return fail('malformed scene');
  for (const m of materials) if (Object.keys(m).some((k) => !['name', 'pbrMetallicRoughness', 'doubleSided', 'extras'].includes(k)) || (isObject(m.pbrMetallicRoughness) && Object.keys(m.pbrMetallicRoughness).some((k) => !['baseColorFactor', 'metallicFactor', 'roughnessFactor'].includes(k)))) return fail('unsupported material');
  if (triangles === 0) return fail('no triangles');
  if (triangles > MAX_MODEL_TRIANGLES) return fail('too many triangles');
  return { ok: true, triangles };
}
