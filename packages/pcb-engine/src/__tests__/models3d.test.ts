import { describe, expect, it } from 'vitest';
import { mm } from '@circuitforge/core-model';
import { footprintTransform } from '../geometry';
import { applyMat4, determinant3, kicadModelFile, kicadModelMatrix, modelWorldMatrix, multiplyMat4, type Mat4 } from '../models3d';
import { copperSurfaceY } from '../scene3d';

const close = (a: number[], b: number[], digits = 9) => a.forEach((v, i) => expect(v, `component ${i}`).toBeCloseTo(b[i]!, digits));
const identity = { offset: [0, 0, 0] as [number, number, number], rotate: [0, 0, 0] as [number, number, number], scale: [1, 1, 1] as [number, number, number] };

/** KiCad's own composition (render_3d_opengl.cpp, KiCad 10.0.7), in KiCad's frame: x right, y up, z out of the top. */
function kicadRenderer(x: number, y: number, zpos: number, orientation: number, flipped: boolean, model: typeof identity): Mat4 {
  const rad = (d: number) => (d * Math.PI) / 180;
  const rz = (a: number): Mat4 => [Math.cos(a), Math.sin(a), 0, 0, -Math.sin(a), Math.cos(a), 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const ry = (a: number): Mat4 => [Math.cos(a), 0, -Math.sin(a), 0, 0, 1, 0, 0, Math.sin(a), 0, Math.cos(a), 0, 0, 0, 0, 1];
  const t = (a: number, b: number, c: number): Mat4 => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, a, b, c, 1];
  const fp = multiplyMat4(t(x, -y, zpos), rz(rad(orientation)), ...(flipped ? [ry(Math.PI), rz(Math.PI)] : []));
  return multiplyMat4(fp, kicadModelMatrix(model));
}
/** KiCad's frame → the scene's world frame (x, y = height, z = board y). */
const KICAD_TO_WORLD: Mat4 = [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1];

describe('KiCad 3D model placement', () => {
  it('maps model references inside the KiCad 3D library, and nothing else', () => {
    expect(kicadModelFile('${KICAD10_3DMODEL_DIR}/Package_SO.3dshapes/SOIC-8_3.9x4.9mm_P1.27mm.step')).toBe('Package_SO.3dshapes/SOIC-8_3.9x4.9mm_P1.27mm');
    expect(kicadModelFile('${KICAD10_3DMODEL_DIR}/Connector_PinHeader_2.54mm.3dshapes/PinHeader_1x02_P2.54mm_Vertical.step')).toBe('Connector_PinHeader_2.54mm.3dshapes/PinHeader_1x02_P2.54mm_Vertical');
    expect(kicadModelFile('${KICAD6_3DMODEL_DIR}/LED_THT.3dshapes/LED_D5.0mm.wrl')).toBe('LED_THT.3dshapes/LED_D5.0mm');
    expect(kicadModelFile('${KISYS3DMOD}/Resistor_SMD.3dshapes/R_0805_2012Metric.STEP')).toBe('Resistor_SMD.3dshapes/R_0805_2012Metric');
    for (const bad of [
      '/usr/share/kicad/3dmodels/Package_SO.3dshapes/SOIC-8.step',
      '${MY_MODELS}/Package_SO.3dshapes/SOIC-8.step',
      '${KICAD10_3DMODEL_DIR}/../secret.3dshapes/x.step',
      '${KICAD10_3DMODEL_DIR}/Package_SO.3dshapes/../../x.step',
      '${KICAD10_3DMODEL_DIR}/Package_SO.3dshapes/.hidden.step',
      '${KICAD10_3DMODEL_DIR}/Package_SO/SOIC-8.step',
      '${KICAD10_3DMODEL_DIR}/Package_SO.3dshapes/SOIC-8.glb',
      '${KICAD10_3DMODEL_DIR}/Package_SO.3dshapes/SOIC%2F8.step',
      'https://example.com/Package_SO.3dshapes/SOIC-8.step',
    ])
      expect(kicadModelFile(bad), bad).toBeNull();
  });

  it("applies KiCad's model transform: scale, then rotations by −x, −y, −z, then the offset", () => {
    // rotate (0 0 90) turns +x to −y: KiCad negates the angles.
    close(applyMat4(kicadModelMatrix({ ...identity, rotate: [0, 0, 90] }), [1, 0, 0]), [0, -1, 0]);
    close(applyMat4(kicadModelMatrix({ ...identity, rotate: [90, 0, 0] }), [0, 1, 0]), [0, 0, -1]);
    // The offset is applied last, in millimetres, unrotated.
    close(applyMat4(kicadModelMatrix({ offset: [1, 2, 3], rotate: [0, 0, 90], scale: [2, 2, 2] }), [0, 0, 0]), [1, 2, 3]);
    close(applyMat4(kicadModelMatrix({ offset: [1, 2, 3], rotate: [0, 0, 90], scale: [2, 2, 2] }), [1, 0, 0]), [1, 0, 3]);
  });

  it('places a model on a front footprint: model x along board x, model y up the board (−board y), model z off the surface', () => {
    const fp = { position: { x: mm(10), y: mm(5) }, rotation: 0, side: 'front' as const };
    const surface = copperSurfaceY(1.6, 'top');
    const m = modelWorldMatrix(footprintTransform(fp), 'top', surface, identity);
    close(applyMat4(m, [0, 0, 0]), [10, surface, 5]);
    close(applyMat4(m, [1, 2, 3]), [11, surface + 3, 3]);
    // Rotated 90° counter-clockwise on screen: the model's +x points up the board (−y).
    const r = modelWorldMatrix(footprintTransform({ ...fp, rotation: 90 }), 'top', surface, identity);
    close(applyMat4(r, [1, 0, 0]), [10, surface, 4]);
  });

  it('a back footprint gets its model mirrored like its pads and hanging below the board — turned over, never mirror-imaged', () => {
    const fp = { position: { x: mm(10), y: mm(5) }, rotation: 0, side: 'back' as const };
    const surface = copperSurfaceY(1.6, 'bottom');
    const m = modelWorldMatrix(footprintTransform(fp), 'bottom', surface, identity);
    close(applyMat4(m, [1, 0, 0]), [9, surface, 5]);
    close(applyMat4(m, [0, 0, 2]), [10, surface - 2, 5]);
    expect(determinant3(m)).toBeCloseTo(1, 9);
  });

  it("matches KiCad's renderer for every rotation and side, so models line up with their pads", () => {
    const model = { offset: [0.4, -1.27, 0.1] as [number, number, number], rotate: [-90, 0, 30] as [number, number, number], scale: [1, 1, 1] as [number, number, number] };
    for (const side of ['front', 'back'] as const) {
      for (const rotation of [0, 30, 90, 180, 270, 333.5]) {
        const fp = { position: { x: mm(12.7), y: mm(-3.3) }, rotation, side };
        const transform = footprintTransform(fp);
        const s3 = side === 'front' ? 'top' : 'bottom';
        const surface = copperSurfaceY(1.6, s3);
        const ours = modelWorldMatrix(transform, s3, surface, model);
        // A KiCad footprint flipped to the back mirrors its pads about x; CircuitForge mirrors about y.
        // Same pads when KiCad's orientation is ours + 180°.
        const theirs = multiplyMat4(KICAD_TO_WORLD, kicadRenderer(12.7, -3.3, surface, side === 'back' ? rotation + 180 : rotation, side === 'back', model));
        close(ours, theirs, 9);
        expect(determinant3(ours), `${side} ${rotation}`).toBeCloseTo(1, 9);
        // A point on the footprint (a pad centre at local (1.5, −0.8) mm, height 0) lands where the pad does.
        const pad = transform({ x: mm(1.5), y: mm(-0.8) });
        close(applyMat4(modelWorldMatrix(transform, s3, surface, identity), [1.5, 0.8, 0]), [pad.x / 1e6, surface, pad.y / 1e6]);
      }
    }
  });
});
