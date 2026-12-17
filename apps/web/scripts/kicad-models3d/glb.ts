/**
 * Tessellated STEP model → binary glTF (GLB), as the 3D viewer loads it.
 *
 * One mesh with one primitive per colour. Positions are quantized to 16-bit
 * integers over the model's bounding box (KHR_mesh_quantization, uniform
 * scale so normals stay valid; ≤ 2 µm steps for parts up to 130 mm), normals
 * to 8 bits. Nothing else: no textures, no external buffers, no extensions
 * beyond quantization — which is all the viewer accepts (see
 * src/features/viewer3d/glb.ts).
 */

export interface MeshPart {
  /** sRGB colour, 0…1 per channel. */
  color: [number, number, number];
  /** x, y, z triplets in millimetres. */
  positions: ArrayLike<number>;
  /** Unit normals per vertex, or null to let the viewer compute them. */
  normals: ArrayLike<number> | null;
  /** Triangle list. */
  indices: ArrayLike<number>;
}

export interface GlbStats {
  triangles: number;
  vertices: number;
  min: [number, number, number];
  max: [number, number, number];
}

const ARRAY_BUFFER = 34962;
const ELEMENT_ARRAY_BUFFER = 34963;
const BYTE = 5120;
const SHORT = 5122;
const UNSIGNED_SHORT = 5123;
const UNSIGNED_INT = 5125;
const Q = 32767;

const srgbToLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const round4 = (v: number) => Math.round(v * 1e4) / 1e4;

/** Builds the GLB. Parts with the same colour are merged; empty parts are dropped. */
export function writeGlb(parts: MeshPart[], asset: { generator: string; copyright: string }): { glb: Uint8Array<ArrayBuffer>; stats: GlbStats } {
  // Merge by colour (8 bits per channel, as displayed).
  const byColor = new Map<string, MeshPart[]>();
  for (const p of parts) {
    if (p.indices.length < 3) continue;
    const key = p.color.map((c) => Math.round(Math.min(1, Math.max(0, c)) * 255)).join(',');
    byColor.set(key, [...(byColor.get(key) ?? []), p]);
  }
  if (byColor.size === 0) throw new Error('no triangles');

  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const list of byColor.values())
    for (const p of list)
      for (let i = 0; i < p.positions.length; i += 3)
        for (let k = 0; k < 3; k++) {
          const v = p.positions[i + k]!;
          if (!Number.isFinite(v)) throw new Error('non-finite vertex');
          if (v < min[k]!) min[k] = v;
          if (v > max[k]!) max[k] = v;
        }
  const center = min.map((v, k) => (v + max[k]!) / 2) as [number, number, number];
  const half = Math.max(...min.map((v, k) => (max[k]! - v) / 2), 1e-6);
  const scale = half / Q;

  const chunks: Uint8Array[] = [];
  let byteLength = 0;
  const bufferViews: object[] = [];
  const accessors: object[] = [];
  const add = (data: Uint8Array, target: number, byteStride?: number) => {
    bufferViews.push({ buffer: 0, byteOffset: byteLength, byteLength: data.byteLength, ...(byteStride ? { byteStride } : {}), target });
    chunks.push(data);
    byteLength += data.byteLength;
    const pad = (4 - (byteLength % 4)) % 4;
    if (pad) {
      chunks.push(new Uint8Array(pad));
      byteLength += pad;
    }
    return bufferViews.length - 1;
  };

  const materials: object[] = [];
  const primitives: object[] = [];
  let triangles = 0;
  let vertices = 0;
  for (const [key, list] of byColor) {
    const vertexCount = list.reduce((n, p) => n + p.positions.length / 3, 0);
    const indexCount = list.reduce((n, p) => n + p.indices.length, 0);
    const pos = new Int16Array(vertexCount * 4);
    const withNormals = list.every((p) => p.normals && p.normals.length === p.positions.length);
    const nor = withNormals ? new Int8Array(vertexCount * 4) : null;
    const idx = vertexCount > 0xffff ? new Uint32Array(indexCount) : new Uint16Array(indexCount);
    const qMin = [Q, Q, Q];
    const qMax = [-Q, -Q, -Q];
    let v0 = 0;
    let i0 = 0;
    for (const p of list) {
      const n = p.positions.length / 3;
      for (let v = 0; v < n; v++) {
        for (let k = 0; k < 3; k++) {
          const q = Math.max(-Q, Math.min(Q, Math.round((p.positions[v * 3 + k]! - center[k]!) / scale)));
          pos[(v0 + v) * 4 + k] = q;
          if (q < qMin[k]!) qMin[k] = q;
          if (q > qMax[k]!) qMax[k] = q;
        }
        if (nor) {
          const nx = p.normals![v * 3]!;
          const ny = p.normals![v * 3 + 1]!;
          const nz = p.normals![v * 3 + 2]!;
          const len = Math.hypot(nx, ny, nz) || 1;
          nor[(v0 + v) * 4] = Math.round((nx / len) * 127);
          nor[(v0 + v) * 4 + 1] = Math.round((ny / len) * 127);
          nor[(v0 + v) * 4 + 2] = Math.round((nz / len) * 127);
        }
      }
      for (let i = 0; i < p.indices.length; i++) {
        const j = p.indices[i]!;
        if (!Number.isInteger(j) || j < 0 || j >= n) throw new Error('index out of range');
        idx[i0 + i] = v0 + j;
      }
      v0 += n;
      i0 += p.indices.length;
    }
    const attributes: Record<string, number> = {};
    accessors.push({ bufferView: add(new Uint8Array(pos.buffer), ARRAY_BUFFER, 8), componentType: SHORT, count: vertexCount, type: 'VEC3', min: qMin, max: qMax });
    attributes.POSITION = accessors.length - 1;
    if (nor) {
      accessors.push({ bufferView: add(new Uint8Array(nor.buffer), ARRAY_BUFFER, 4), componentType: BYTE, normalized: true, count: vertexCount, type: 'VEC3' });
      attributes.NORMAL = accessors.length - 1;
    }
    accessors.push({ bufferView: add(new Uint8Array(idx.buffer), ELEMENT_ARRAY_BUFFER), componentType: idx instanceof Uint32Array ? UNSIGNED_INT : UNSIGNED_SHORT, count: indexCount, type: 'SCALAR' });
    const rgb = key.split(',').map((c) => round4(srgbToLinear(Number(c) / 255)));
    materials.push({ pbrMetallicRoughness: { baseColorFactor: [...rgb, 1], metallicFactor: 0, roughnessFactor: 0.6 } });
    primitives.push({ attributes, indices: accessors.length - 1, material: materials.length - 1 });
    triangles += indexCount / 3;
    vertices += vertexCount;
  }

  const json = {
    asset: { version: '2.0', ...asset },
    extensionsUsed: ['KHR_mesh_quantization'],
    extensionsRequired: ['KHR_mesh_quantization'],
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, translation: center, scale: [scale, scale, scale] }],
    meshes: [{ primitives }],
    materials,
    accessors,
    bufferViews,
    buffers: [{ byteLength }],
  };
  return { glb: pack(json, chunks, byteLength), stats: { triangles, vertices, min, max } };
}

function pack(json: object, chunks: Uint8Array[], binLength: number): Uint8Array<ArrayBuffer> {
  let text = new TextEncoder().encode(JSON.stringify(json));
  const jsonLength = Math.ceil(text.length / 4) * 4;
  const total = 12 + 8 + jsonLength + 8 + binLength;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x46546c67, true); // "glTF"
  view.setUint32(4, 2, true);
  view.setUint32(8, total, true);
  view.setUint32(12, jsonLength, true);
  view.setUint32(16, 0x4e4f534a, true); // "JSON"
  out.fill(0x20, 20, 20 + jsonLength); // padded with spaces
  out.set(text, 20);
  text = new Uint8Array(0);
  let o = 20 + jsonLength;
  view.setUint32(o, binLength, true);
  view.setUint32(o + 4, 0x004e4942, true); // "BIN"
  o += 8;
  for (const c of chunks) {
    out.set(c, o);
    o += c.byteLength;
  }
  return out;
}
