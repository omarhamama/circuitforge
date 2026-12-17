import { describe, expect, it } from 'vitest';
import { writeGlb, type MeshPart } from '../../../scripts/kicad-models3d/glb';
import { inspectGlb, MAX_MODEL_BYTES } from './glb';
import { parseModel } from './models';

/** A 2 × 1 × 0.5 mm box in two colours, as the converter writes it. */
function box(): MeshPart[] {
  const p = [
    [-1, -0.5, 0],
    [1, -0.5, 0],
    [1, 0.5, 0],
    [-1, 0.5, 0],
    [-1, -0.5, 0.5],
    [1, -0.5, 0.5],
    [1, 0.5, 0.5],
    [-1, 0.5, 0.5],
  ].flat();
  const sides = [0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7];
  return [
    { color: [0.1, 0.1, 0.1], positions: p, normals: null, indices: [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7] },
    { color: [0.65, 0.64, 0.57], positions: p, normals: null, indices: sides },
  ];
}
const asset = { generator: 'test', copyright: 'test' };
const good = () => writeGlb(box(), asset).glb;

/** The GLB's JSON and binary chunk, to tamper with. */
function split(glb: Uint8Array) {
  const v = new DataView(glb.buffer, glb.byteOffset);
  const jsonLength = v.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jsonLength)));
  const bin = glb.subarray(20 + jsonLength + 8);
  return { json, bin };
}
function join(json: object, bin: Uint8Array): Uint8Array {
  let text = new TextEncoder().encode(JSON.stringify(json));
  const padded = new Uint8Array(Math.ceil(text.length / 4) * 4).fill(0x20);
  padded.set(text);
  text = padded;
  const out = new Uint8Array(12 + 8 + text.length + 8 + bin.length);
  const v = new DataView(out.buffer);
  v.setUint32(0, 0x46546c67, true);
  v.setUint32(4, 2, true);
  v.setUint32(8, out.length, true);
  v.setUint32(12, text.length, true);
  v.setUint32(16, 0x4e4f534a, true);
  out.set(text, 20);
  v.setUint32(20 + text.length, bin.length, true);
  v.setUint32(24 + text.length, 0x004e4942, true);
  out.set(bin, 28 + text.length);
  return out;
}
const tampered = (change: (json: any) => void) => {
  const { json, bin } = split(good());
  change(json);
  return join(json, bin);
};

describe('model files (GLB) as the viewer accepts them', () => {
  it('accepts what the converter writes: quantized positions, one primitive per colour, copyright in the asset', () => {
    const glb = good();
    expect(inspectGlb(glb)).toEqual({ ok: true, triangles: 12 });
    const { json } = split(glb);
    expect(json.meshes[0].primitives).toHaveLength(2);
    expect(json.extensionsRequired).toEqual(['KHR_mesh_quantization']);
    expect(json.asset.copyright).toBe('test');
  });

  it('three.js reads it back: the same box in millimetres, the STEP colours in sRGB', async () => {
    const parts = (await parseModel(good()))!;
    expect(parts.map((p) => p.color)).toEqual(['#1a1a1a', '#a6a391']);
    for (const part of parts) {
      part.geometry.computeBoundingBox();
      const b = part.geometry.boundingBox!.clone().applyMatrix4(part.matrix);
      expect([b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z].map((v) => Math.round(v * 1e4) / 1e4 + 0)).toEqual([-1, -0.5, 0, 1, 0.5, 0.5]);
      // Normals are computed for files without them.
      expect(part.geometry.getAttribute('normal')).toBeDefined();
    }
  });

  it('refuses anything else, before three.js sees it', async () => {
    const cases: [string, Uint8Array][] = [
      ['not a GLB', new TextEncoder().encode('solid cube\nendsolid cube\n'.repeat(4))],
      ['length mismatch', good().subarray(0, good().length - 4)],
      ['external buffer', tampered((j) => (j.buffers[0].uri = 'https://example.com/steal.bin'))],
      ['data URI buffer', tampered((j) => (j.buffers[0].uri = 'data:application/octet-stream;base64,AAAA'))],
      ['images', tampered((j) => (j.images = [{ uri: 'x.png' }]))],
      ['textures', tampered((j) => (j.textures = [{ source: 0 }]))],
      ['animations', tampered((j) => (j.animations = []))],
      ['other extensions', tampered((j) => (j.extensionsRequired = ['EXT_meshopt_compression']))],
      ['material extensions', tampered((j) => (j.materials[0].extensions = { KHR_materials_unlit: {} }))],
      ['accessor past its view', tampered((j) => (j.accessors[0].count = 1_000_000))],
      ['view past the file', tampered((j) => (j.bufferViews[0].byteLength = 1 << 30))],
      ['sparse accessor', tampered((j) => (j.accessors[0].sparse = { count: 1 }))],
      ['lines', tampered((j) => (j.meshes[0].primitives[0].mode = 1))],
      ['node cycle', tampered((j) => (j.nodes = [{ mesh: 0, children: [1] }, { children: [0] }]))],
      ['node own child', tampered((j) => (j.nodes[0].children = [0]))],
      ['camera', tampered((j) => (j.nodes[0].camera = 0))],
      ['bad scene', tampered((j) => (j.scenes[0].nodes = [7]))],
    ];
    for (const [name, bytes] of cases) {
      expect(inspectGlb(bytes).ok, name).toBe(false);
      expect(await parseModel(bytes), name).toBeNull();
    }
    expect(inspectGlb(new Uint8Array(MAX_MODEL_BYTES + 1))).toEqual({ ok: false, reason: 'file too large' });
  });
});
