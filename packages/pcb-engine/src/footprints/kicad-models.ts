import type { FootprintDef } from '../footprint-types';

/**
 * KiCad 3D models for built-in footprints.
 *
 * A built-in footprint takes the model of the KiCad footprint it shares its
 * pads with — the same pad numbers, every KiCad pad centre on the built-in
 * pad of that number — moved by the difference between the two origins
 * (KiCad puts a through-hole part's origin on pad 1, CircuitForge on the
 * package centre). `shift` is where the KiCad footprint's origin lies in the
 * built-in footprint (mm, footprint axes, y down). Each KiCad footprint here
 * uses its own model with no offset, rotation or scale.
 * kicad-library.test.ts re-derives every entry from the converted KiCad
 * library (pnpm footprints:kicad).
 *
 * The model files are KiCad's (CC-BY-SA 4.0 with the KiCad libraries
 * exception) and are only drawn when the converted KiCad 3D library is
 * installed (pnpm models3d:kicad); otherwise the built-in box body is.
 */
export const KICAD_TWINS: Record<string, { footprint: string; shift: [number, number] }> = {
  R_0603_1608Metric: { footprint: 'Resistor_SMD:R_0603_1608Metric', shift: [0, 0] },
  R_0805_2012Metric: { footprint: 'Resistor_SMD:R_0805_2012Metric', shift: [0, 0] },
  C_0603_1608Metric: { footprint: 'Capacitor_SMD:C_0603_1608Metric', shift: [0, 0] },
  C_0805_2012Metric: { footprint: 'Capacitor_SMD:C_0805_2012Metric', shift: [0, 0] },
  L_1210_3225Metric: { footprint: 'Inductor_SMD:L_1210_3225Metric', shift: [0, 0] },
  LED_0805_2012Metric: { footprint: 'LED_SMD:LED_0805_2012Metric', shift: [0, 0] },
  'D_SOD-123': { footprint: 'Diode_SMD:D_SOD-123', shift: [0, 0] },
  'SOT-23': { footprint: 'Package_TO_SOT_SMD:SOT-23', shift: [0, 0] },
  'SOT-23-5': { footprint: 'Package_TO_SOT_SMD:SOT-23-5', shift: [0, 0] },
  'SOIC-8_3.9x4.9mm_P1.27mm': { footprint: 'Package_SO:SOIC-8_3.9x4.9mm_P1.27mm', shift: [0, 0] },
  'SOIC-14_3.9x8.7mm_P1.27mm': { footprint: 'Package_SO:SOIC-14_3.9x8.7mm_P1.27mm', shift: [0, 0] },
  'SOIC-16_3.9x9.9mm_P1.27mm': { footprint: 'Package_SO:SOIC-16_3.9x9.9mm_P1.27mm', shift: [0, 0] },
  'VSSOP-8_2.3x2mm_P0.5mm': { footprint: 'Package_SO:VSSOP-8_2.3x2mm_P0.5mm', shift: [0, 0] },
  'DIP-8_W7.62mm': { footprint: 'Package_DIP:DIP-8_W7.62mm', shift: [-3.81, -3.81] },
  'DIP-14_W7.62mm': { footprint: 'Package_DIP:DIP-14_W7.62mm', shift: [-3.81, -7.62] },
  'DIP-16_W7.62mm': { footprint: 'Package_DIP:DIP-16_W7.62mm', shift: [-3.81, -8.89] },
  'R_Axial_DIN0207_P10.16mm': { footprint: 'Resistor_THT:R_Axial_DIN0207_L6.3mm_D2.5mm_P10.16mm_Horizontal', shift: [-5.08, 0] },
  'D_DO-35_SOD27_P7.62mm_Horizontal': { footprint: 'Diode_THT:D_DO-35_SOD27_P7.62mm_Horizontal', shift: [-3.81, 0] },
  'D_DO-41_SOD81_P10.16mm_Horizontal': { footprint: 'Diode_THT:D_DO-41_SOD81_P10.16mm_Horizontal', shift: [-5.08, 0] },
  'C_Disc_D5.0mm_W2.5mm_P5.00mm': { footprint: 'Capacitor_THT:C_Disc_D5.0mm_W2.5mm_P5.00mm', shift: [-2.5, 0] },
  'CP_Radial_D5.0mm_P2.00mm': { footprint: 'Capacitor_THT:CP_Radial_D5.0mm_P2.00mm', shift: [-1, 0] },
  'LED_D5.0mm': { footprint: 'LED_THT:LED_D5.0mm', shift: [-1.27, 0] },
  'TO-92_Inline': { footprint: 'Package_TO_SOT_THT:TO-92_Inline', shift: [-1.27, 0] },
  'TO-220-3_Vertical': { footprint: 'Package_TO_SOT_THT:TO-220-3_Vertical', shift: [-2.54, 0] },
  'PinHeader_1x02_P2.54mm_Vertical': { footprint: 'Connector_PinHeader_2.54mm:PinHeader_1x02_P2.54mm_Vertical', shift: [0, -1.27] },
  'PinHeader_1x03_P2.54mm_Vertical': { footprint: 'Connector_PinHeader_2.54mm:PinHeader_1x03_P2.54mm_Vertical', shift: [0, -2.54] },
  'PinHeader_1x04_P2.54mm_Vertical': { footprint: 'Connector_PinHeader_2.54mm:PinHeader_1x04_P2.54mm_Vertical', shift: [0, -3.81] },
};

/** Gives a built-in footprint its KiCad twin's model reference, if it has a twin (once, when the library loads). */
export function attachKicadModel(def: FootprintDef): void {
  const twin = KICAD_TWINS[def.name];
  if (!twin) return;
  const [library, name] = twin.footprint.split(':');
  const [dx, dy] = twin.shift;
  // KiCad's model frame has y up: a shift down the footprint is a negative y offset.
  def.models = [{ path: `\${KICAD10_3DMODEL_DIR}/${library}.3dshapes/${name}.step`, offset: [dx, -dy || 0, 0], scale: [1, 1, 1], rotate: [0, 0, 0] }];
}
