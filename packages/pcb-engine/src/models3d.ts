import type { FootprintModel, FpPoint } from './footprint-types';

/**
 * KiCad 3D models on the board: where a footprint's model goes in the 3D
 * scene (scene3d.ts frame: x = board x, y = height, z = board y, mm).
 *
 * KiCad's renderer (3d-viewer/3d_rendering/opengl/render_3d_opengl.cpp,
 * KiCad 10.0.7) draws a model of a footprint at (x, y) rotated θ with
 *
 *   translate(x, −y, z_surface) · rotZ(θ) · [back side: rotY(π) · rotZ(π)]
 *     · translate(offset) · rotZ(−rz) · rotY(−ry) · rotX(−rx) · scale(s)
 *
 * in its own frame: x right, y up (= −board y), z out of the top of the
 * board; models are in millimetres. The first line — the footprint's
 * placement — is taken here from the same transform that places the pads,
 * so a model always lands on its pads, front or back. KiCad's frame then
 * maps to the scene's world as (x, y, z) → (x, ±z, −y).
 */

/** 4 × 4 matrix, column-major (Three.js `Matrix4.fromArray` order). */
export type Mat4 = number[];

export function multiplyMat4(...ms: Mat4[]): Mat4 {
  return ms.reduce((a, b) => {
    const out = new Array<number>(16).fill(0);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) out[c * 4 + r]! += a[k * 4 + r]! * b[c * 4 + k]!;
    return out;
  });
}

export function applyMat4(m: Mat4, p: [number, number, number]): [number, number, number] {
  const [x, y, z] = p;
  return [0, 1, 2].map((r) => m[r]! * x + m[4 + r]! * y + m[8 + r]! * z + m[12 + r]!) as [number, number, number];
}

/** Determinant of the linear (3 × 3) part: negative for a mirror image. */
export function determinant3(m: Mat4): number {
  return m[0]! * (m[5]! * m[10]! - m[9]! * m[6]!) - m[4]! * (m[1]! * m[10]! - m[9]! * m[2]!) + m[8]! * (m[1]! * m[6]! - m[5]! * m[2]!);
}

const translation = (x: number, y: number, z: number): Mat4 => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
const scaling = (x: number, y: number, z: number): Mat4 => [x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0, 0, 0, 0, 1];
/** Right-handed rotation about an axis, in degrees. */
function rotation(axis: 'x' | 'y' | 'z', degrees: number): Mat4 {
  const a = (degrees * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  if (axis === 'x') return [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1];
  if (axis === 'y') return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1];
  return [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}

/** KiCad's own model transform (offset, rotate, scale), in KiCad's frame. */
export function kicadModelMatrix(m: Pick<FootprintModel, 'offset' | 'rotate' | 'scale'>): Mat4 {
  return multiplyMat4(translation(...m.offset), rotation('z', -m.rotate[2]), rotation('y', -m.rotate[1]), rotation('x', -m.rotate[0]), scaling(...m.scale));
}

/**
 * Model millimetres → scene world for a placed footprint. `transform` is the
 * footprint's placement (footprint-local nm → board nm, mirrored on the back);
 * `surfaceY` the height of the copper surface the part sits on.
 */
export function modelWorldMatrix(transform: (p: FpPoint) => FpPoint, side: 'top' | 'bottom', surfaceY: number, model: Pick<FootprintModel, 'offset' | 'rotate' | 'scale'>): Mat4 {
  // Board position of the footprint origin and of its local unit axes (1 m long, for precision).
  const L = 1e9;
  const o = transform({ x: 0, y: 0 });
  const ex = transform({ x: L, y: 0 });
  const ey = transform({ x: 0, y: L });
  const ax = { x: (ex.x - o.x) / L, y: (ex.y - o.y) / L };
  const ay = { x: (ey.x - o.x) / L, y: (ey.y - o.y) / L };
  const up = side === 'top' ? 1 : -1;
  // KiCad (X, Y, Z) is footprint-local (X, −Y) at height Z; local axes land on the board as ax, ay.
  const placement: Mat4 = [ax.x, 0, ax.y, 0, -ay.x, 0, -ay.y, 0, 0, up, 0, 0, o.x / 1e6, surfaceY, o.y / 1e6, 1];
  return multiplyMat4(placement, kicadModelMatrix(model));
}

const SAFE_NAME = /^[A-Za-z0-9_.+\-,()[\] ]{1,200}$/;

/**
 * Where a KiCad model reference points inside the KiCad 3D library, as
 * "Library.3dshapes/Name" without the extension (the converted library has
 * one Name.glb per STEP file). Null for anything else — paths outside the
 * library (absolute, other variables, "..") are never fetched.
 */
export function kicadModelFile(path: string): string | null {
  const m = /^\$\{(?:KICAD\d*_3DMODEL_DIR|KISYS3DMOD)\}\/([^/]+)\.3dshapes\/([^/]+)\.(?:step|stp|wrl)$/i.exec(path);
  if (!m) return null;
  const [, library, name] = m;
  if (!SAFE_NAME.test(library!) || !SAFE_NAME.test(name!) || library!.startsWith('.') || name!.startsWith('.')) return null;
  return `${library}.3dshapes/${name}`;
}
