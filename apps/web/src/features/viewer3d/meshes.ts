import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { COPPER_THICKNESS_MM, type Body3D, type Circle2, type CopperFeature3D, type P2, type Scene3D, type Side3D } from '@circuitforge/pcb-engine';
import { outlineBounds } from './surface';

/**
 * Three.js geometry for a Scene3D. Board-plane shapes are built in the XY
 * plane as (x, −y) and turned onto the board with rotateX(−π/2), which maps
 * a board point (x, y) to world (x, ·, y) — see the frame described in
 * pcb-engine/scene3d.
 */

/** Mask/silk planes float just above the copper so tented tracks show through the translucent mask. */
const SURFACE_LIFT = 0.012;

function boardShape(outline: P2[], holes: Circle2[]): THREE.Shape {
  const shape = new THREE.Shape(outline.map((p) => new THREE.Vector2(p.x, -p.y)));
  for (const h of holes) {
    const path = new THREE.Path();
    path.absarc(h.center.x, -h.center.y, h.radius, 0, Math.PI * 2, true);
    shape.holes.push(path);
  }
  return shape;
}

/** Laminate core with every drill cut. Groups: 0 = faces, 1 = milled edge (ExtrudeGeometry convention). */
export function boardGeometry(scene: Scene3D): THREE.BufferGeometry {
  const g = new THREE.ExtrudeGeometry(boardShape(scene.outline, scene.drills), { depth: scene.thickness, bevelEnabled: false, curveSegments: 32 });
  g.rotateX(-Math.PI / 2);
  g.translate(0, -scene.thickness / 2, 0);
  return g;
}

/** Copper features on one side merged into one geometry (null when there are none). */
export function copperGeometry(scene: Scene3D, side: Side3D, select: (c: CopperFeature3D) => boolean): THREE.BufferGeometry | null {
  const parts: THREE.BufferGeometry[] = [];
  const base = side === 'top' ? scene.thickness / 2 : -(scene.thickness / 2 + COPPER_THICKNESS_MM);
  for (const c of scene.copper) {
    if (c.side !== side || !select(c)) continue;
    const g = new THREE.ExtrudeGeometry(boardShape(c.outline, c.hole ? [c.hole] : []), { depth: COPPER_THICKNESS_MM, bevelEnabled: false, curveSegments: 16 });
    g.rotateX(-Math.PI / 2);
    g.translate(0, base, 0);
    parts.push(g);
  }
  return mergeOrNull(parts);
}

/** Plated hole walls (pads, vias, plated mounting holes). */
export function barrelGeometry(scene: Scene3D): THREE.BufferGeometry | null {
  const length = scene.thickness + 2 * COPPER_THICKNESS_MM;
  const parts = scene.drills
    .filter((d) => d.plated)
    .map((d) => {
      const g = new THREE.CylinderGeometry(d.radius, d.radius, length, 24, 1, true);
      g.translate(d.center.x, 0, d.center.y);
      return g;
    });
  return mergeOrNull(parts);
}

/** Mask/silk plane for one side, UV-mapped to the paintSurface canvas. */
export function surfaceGeometry(scene: Scene3D, side: Side3D): THREE.BufferGeometry {
  const g = new THREE.ShapeGeometry(boardShape(scene.outline, scene.drills), 32);
  const b = outlineBounds(scene.outline);
  const w = Math.max(b.maxX - b.minX, 1e-3);
  const h = Math.max(b.maxY - b.minY, 1e-3);
  const pos = g.getAttribute('position');
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = -pos.getY(i); // back to board y (down)
    uv[i * 2] = (x - b.minX) / w;
    uv[i * 2 + 1] = 1 - (y - b.minY) / h;
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.rotateX(-Math.PI / 2);
  const lift = scene.thickness / 2 + COPPER_THICKNESS_MM + SURFACE_LIFT;
  g.translate(0, side === 'top' ? lift : -lift, 0);
  return g;
}

const bodyGeometryCache = new Map<string, THREE.BufferGeometry>();

/** Shared geometry for a body primitive's shape (positioned by its mesh). */
export function bodyGeometry(b: Body3D): THREE.BufferGeometry {
  const s = b.shape;
  const key = s.kind === 'box' ? `box:${s.size.x}:${s.size.y}:${s.size.z}` : s.kind === 'cylinder' ? `cyl:${s.radius}:${s.height}` : `axial:${s.radius}:${s.length}`;
  let g = bodyGeometryCache.get(key);
  if (!g) {
    if (s.kind === 'box') g = new THREE.BoxGeometry(s.size.x, s.size.y, s.size.z);
    else if (s.kind === 'cylinder') g = new THREE.CylinderGeometry(s.radius, s.radius, s.height, 32);
    else {
      g = new THREE.CylinderGeometry(s.radius, s.radius, s.length, 32);
      g.rotateZ(Math.PI / 2);
    }
    bodyGeometryCache.set(key, g);
  }
  return g;
}

function mergeOrNull(parts: THREE.BufferGeometry[]): THREE.BufferGeometry | null {
  if (parts.length === 0) return null;
  for (const p of parts) p.clearGroups();
  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  return merged;
}
