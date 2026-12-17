import type { MeshPart } from './glb';

/** What occt-import-js returns for a STEP file (the fields used here). */
export interface OcctResult {
  success: boolean;
  meshes: {
    color?: number[];
    brep_faces?: { first: number; last: number; color: number[] | null }[];
    attributes: { position: { array: ArrayLike<number> }; normal?: { array: ArrayLike<number> } };
    index: { array: ArrayLike<number> };
  }[];
}

/** Faces without a colour in the STEP file (and no mesh colour): a neutral grey. */
export const DEFAULT_COLOR: [number, number, number] = [0.6, 0.6, 0.6];

/**
 * Splits occt-import-js meshes into one part per face colour, each with only
 * the vertices its triangles use. Colours come from the STEP file: a face's
 * own colour, else its solid's, else DEFAULT_COLOR.
 */
export function partsOf(result: OcctResult): MeshPart[] {
  const parts: MeshPart[] = [];
  for (const mesh of result.meshes) {
    const pos = mesh.attributes.position.array;
    const nor = mesh.attributes.normal?.array ?? null;
    const idx = mesh.index.array;
    const triangles = idx.length / 3;
    const meshColor = rgb(mesh.color) ?? DEFAULT_COLOR;
    // Colour of every triangle.
    const colorOf: [number, number, number][] = new Array(triangles).fill(meshColor);
    for (const face of mesh.brep_faces ?? []) {
      const c = rgb(face.color);
      if (!c) continue;
      for (let t = Math.max(0, face.first); t <= Math.min(triangles - 1, face.last); t++) colorOf[t] = c;
    }
    const groups = new Map<string, number[]>();
    for (let t = 0; t < triangles; t++) {
      const key = colorOf[t]!.join(',');
      let g = groups.get(key);
      if (!g) groups.set(key, (g = []));
      g.push(t);
    }
    for (const [key, tris] of groups) {
      const remap = new Map<number, number>();
      const positions: number[] = [];
      const normals: number[] | null = nor ? [] : null;
      const indices: number[] = [];
      for (const t of tris) {
        for (let k = 0; k < 3; k++) {
          const v = idx[t * 3 + k]!;
          let j = remap.get(v);
          if (j === undefined) {
            j = remap.size;
            remap.set(v, j);
            positions.push(pos[v * 3]!, pos[v * 3 + 1]!, pos[v * 3 + 2]!);
            normals?.push(nor![v * 3]!, nor![v * 3 + 1]!, nor![v * 3 + 2]!);
          }
          indices.push(j);
        }
      }
      parts.push({ color: key.split(',').map(Number) as [number, number, number], positions, normals, indices });
    }
  }
  return parts;
}

function rgb(c: number[] | null | undefined): [number, number, number] | null {
  if (!c || c.length < 3 || !c.slice(0, 3).every((v) => Number.isFinite(v))) return null;
  return [c[0]!, c[1]!, c[2]!].map((v) => Math.min(1, Math.max(0, v))) as [number, number, number];
}
