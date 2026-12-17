import type { Body3D } from '@circuitforge/pcb-engine';

/** Where a footprint's halo goes and how big it is, from its box bodies (centre, mid-height, extent in mm). */
export function haloPlacement(bodies: Body3D[]): { position: [number, number, number]; size: number } | null {
  const parts = bodies.filter((b) => b.role === 'body');
  if (parts.length === 0) return null;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const b of parts) {
    const s = b.shape;
    const half = s.kind === 'box' ? { x: s.size.x / 2, y: s.size.y / 2, z: s.size.z / 2 } : s.kind === 'cylinder' ? { x: s.radius, y: s.height / 2, z: s.radius } : { x: s.length / 2, y: s.radius, z: s.length / 2 };
    // A yawed box reaches at most its half-diagonal in x and z.
    const reach = s.kind === 'box' ? Math.hypot(half.x, half.z) : Math.max(half.x, half.z);
    minX = Math.min(minX, b.center.x - reach);
    maxX = Math.max(maxX, b.center.x + reach);
    minZ = Math.min(minZ, b.center.z - reach);
    maxZ = Math.max(maxZ, b.center.z + reach);
    minY = Math.min(minY, b.center.y - half.y);
    maxY = Math.max(maxY, b.center.y + half.y);
  }
  const extent = Math.max(maxX - minX, maxZ - minZ);
  return { position: [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2], size: Math.max(extent * 2, 6) };
}
