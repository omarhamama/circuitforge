import { describe, expect, it } from 'vitest';
import { convertKicadSymbolFiles, convertKicadSymbolLibrary, importedPartDefinition, libraryWithProjectParts } from './imported';
import { library } from './catalog';

/** A hand-written library in the KiCad 9/10 symbol format. */
const LIB = `(kicad_symbol_lib (version 20241209) (generator "hand")
  (symbol "Sensor_X" (pin_names (offset 0.254)) (in_bom yes) (on_board yes)
    (property "Reference" "U" (at -5.08 7.62 0))
    (property "Value" "Sensor_X" (at 5.08 7.62 0))
    (property "Footprint" "Package_SO:SOIC-8_3.9x4.9mm_P1.27mm" (at 0 0 0))
    (property "Datasheet" "https://example.com/sensor-x.pdf" (at 0 0 0))
    (property "Description" "A test sensor with an I2C bus" (at 0 0 0))
    (property "ki_keywords" "sensor i2c test" (at 0 0 0))
    (symbol "Sensor_X_0_1"
      (rectangle (start -5.08 5.08) (end 5.08 -5.08) (stroke (width 0.254)) (fill (type background)))
      (polyline (pts (xy -2.54 0) (xy 2.54 0)) (stroke (width 0)) (fill (type none)))
      (circle (center 0 2.54) (radius 1.27) (stroke (width 0)) (fill (type none)))
      (arc (start 2.54 -2.54) (mid 0 -0.0) (end -2.54 -2.54) (stroke (width 0)))
      (text "X" (at 0 -3.81 0) (effects (font (size 1.27 1.27)))))
    (symbol "Sensor_X_1_1"
      (pin power_in line (at 0 7.62 270) (length 2.54) (name "VDD") (number "8"))
      (pin power_in line (at 0 -7.62 90) (length 2.54) (name "GND") (number "4"))
      (pin bidirectional line (at -7.62 2.54 0) (length 2.54) (name "SDA") (number "5"))
      (pin input line (at -7.62 -2.54 0) (length 2.54) (name "SCL") (number "6"))
      (pin output line (at 7.62 0 180) (length 2.54) (name "~") (number "1"))
      (pin passive line (at 7.62 0 180) (length 2.54) (name "OUT") (number "1"))))
  (symbol "Sensor_X_Lite" (extends "Sensor_X")
    (property "Reference" "U" (at 0 0 0)) (property "Value" "Sensor_X_Lite" (at 0 0 0)) (property "Description" "Lite variant" (at 0 0 0)))
  (symbol "Dual_Gate" (property "Reference" "U" (at 0 0 0)) (property "ki_fp_filters" "SOIC*3.9x4.9mm*P1.27mm* DIP*W7.62mm*" (at 0 0 0))
    (symbol "Dual_Gate_0_1" (circle (center 2.54 0) (radius 0.254) (stroke (width 0)) (fill (type none))))
    (symbol "Dual_Gate_1_1" (pin input line (at 0 0 0) (length 2.54) (name "A") (number "1")))
    (symbol "Dual_Gate_1_2" (pin input line (at 0 0 0) (length 2.54) (name "A") (number "9")))
    (symbol "Dual_Gate_2_1" (unit_name "Second") (pin input line (at 0 0 0) (length 2.54) (name "A") (number "5")))
    (symbol "Dual_Gate_3_0" (pin power_in line (at 0 2.54 270) (length 2.54) (name "V+") (number "8"))
      (bezier (pts (xy 0 0) (xy 1.27 1.27) (xy 2.54 1.27) (xy 3.81 0)) (stroke (width 0)) (fill (type none)))))
  (symbol "Logo" (on_board no) (property "Reference" "#G" (at 0 0 0)) (property "Footprint" "Logo:X" (at 0 0 0))
    (symbol "Logo_1_1" (pin passive line (at 0 0 0) (length 0) (name "") (number "1"))))
  (symbol "+5V" (power) (property "Reference" "#PWR" (at 0 0 0))
    (symbol "+5V_1_1" (pin power_in line (at 0 0 90) (length 0) (name "+5V") (number "1"))))
  (symbol "Stacked_GND" (property "Reference" "U" (at 0 0 0))
    (symbol "Stacked_GND_1_1" (pin power_in line (at 0 -5.08 90) (length 2.54) (name "GND") (number "[2,4-6]"))))
  (symbol "Odd_Pins" (property "Reference" "J" (at 0 0 0))
    (symbol "Odd_Pins_1_1" (pin passive line (at 0 0 0) (length 2.54) (name "A") (number "1 2"))))
)`;

describe('KiCad symbol import', () => {
  const { symbols, skipped } = convertKicadSymbolLibrary(LIB, 'sensors.kicad_sym');
  const sensor = symbols.find((s) => s.name === 'Sensor_X')!;

  it('converts a symbol: pins on our grid with KiCad pin numbers, directions toward the body, y flipped', () => {
    expect(sensor.referencePrefix).toBe('U');
    expect(sensor.footprint).toBe('Package_SO:SOIC-8_3.9x4.9mm_P1.27mm');
    expect(sensor.datasheet).toBe('https://example.com/sensor-x.pdf');
    expect(sensor.description).toBe('A test sensor with an I2C bus');
    expect(sensor.keywords).toEqual(['sensor', 'i2c', 'test']);
    // 2.54 mm = 10 units; KiCad +y is up, ours is down. Stacked pins sharing number 1 keep one connection point.
    expect(sensor.pins.map((p) => [p.number, p.name, p.position.x, p.position.y, p.toward, p.length, p.electrical])).toEqual([
      ['8', 'VDD', 0, -30, 'down', 10, 'power_in'],
      ['4', 'GND', 0, 30, 'up', 10, 'power_in'],
      ['5', 'SDA', -30, -10, 'right', 10, 'bidirectional'],
      ['6', 'SCL', -30, 10, 'right', 10, 'input'],
      ['1', '', 30, 0, 'left', 10, 'output'],
    ]);
    expect(sensor.primitives[0]).toEqual({ type: 'rect', x: -20, y: -20, w: 40, h: 40, fill: 'body' });
    expect(sensor.primitives.map((p) => p.type)).toEqual(['rect', 'polyline', 'circle', 'arc', 'text', 'text', 'text', 'text', 'text']);
    // Pin names are drawn inside the body, next to their pin (offset 0.254 mm = 1 unit).
    expect(sensor.primitives.find((p) => p.type === 'text' && p.text === 'SDA')).toEqual({ type: 'text', x: -19, y: -10, text: 'SDA', size: 5, align: 'left' });
    expect(sensor.primitives.find((p) => p.type === 'circle')).toMatchObject({ cx: 0, cy: -10, r: 5 });
    expect(sensor.id).toMatch(/^imported:Sensor_X:[0-9a-f]{8}$/);
    expect(sensor.source).toMatch(/sensors\.kicad_sym .*no simulation model/);
  });

  it('a derived symbol takes its parent drawing and pins with its own properties', () => {
    const lite = symbols.find((s) => s.name === 'Sensor_X_Lite')!;
    expect(lite.pins.map((p) => p.number)).toEqual(sensor.pins.map((p) => p.number));
    expect(lite.description).toBe('Lite variant');
    expect(lite.id).not.toBe(sensor.id);
  });

  it('skips what it cannot represent, saying why', () => {
    expect(skipped.map((s) => [s.name, s.reason])).toEqual([
      ['+5V', 'power symbol: use CircuitForge’s ground and power ports'],
      ['Odd_Pins', 'pin number "1 2" can\'t be used'],
    ]);
    expect(convertKicadSymbolLibrary('(footprint "x")', 'a.kicad_sym').skipped[0]!.reason).toBe('not a KiCad symbol library');
    expect(convertKicadSymbolLibrary('(kicad_symbol_lib', 'b.kicad_sym').skipped[0]!.reason).toMatch(/^unreadable/);
  });

  it('lays the units of a multi-unit symbol side by side as one part, labelled A, B, C', () => {
    const dual = symbols.find((s) => s.name === 'Dual_Gate')!;
    // Unit 1 spans x 0…11 (its pin and the shared circle); the next unit starts two grid steps further, offsets staying on the grid.
    expect(dual.pins.map((p) => [p.number, p.position.x, p.position.y])).toEqual([
      ['1', 0, 0],
      ['5', 40, 0],
      ['8', 80, -10],
    ]);
    // The De Morgan drawing (style 2, pin 9) is left out; unit 0's drawing is repeated in every unit.
    expect(dual.primitives.filter((p) => p.type === 'circle').map((p) => p.type === 'circle' && p.cx)).toEqual([10, 50, 90]);
    expect(dual.primitives.filter((p) => p.type === 'text' && p.align === 'center' && p.size === 5 && /^[A-C]( |$)/.test(p.text)).map((p) => p.type === 'text' && p.text)).toEqual(['A', 'B Second', 'C']);
    expect(dual.primitives.find((p) => p.type === 'polyline')).toMatchObject({ type: 'polyline' });
    expect(dual.footprint).toBeNull();
    expect(dual.footprintFilters).toEqual(['SOIC*3.9x4.9mm*P1.27mm*', 'DIP*W7.62mm*']);
    expect(importedPartDefinition(dual).footprint).toMatchObject({ optional: true, filters: ['SOIC*3.9x4.9mm*P1.27mm*', 'DIP*W7.62mm*'] });
  });

  it('a KiCad 10 pin standing for several pads becomes one pin per pad at the same point', () => {
    const gnd = symbols.find((s) => s.name === 'Stacked_GND')!;
    expect(gnd.pins.map((p) => [p.number, p.name, p.position.x, p.position.y])).toEqual([
      ['2', 'GND', 0, 20],
      ['4', '', 0, 20],
      ['5', '', 0, 20],
      ['6', '', 0, 20],
    ]);
  });

  it('a symbol that is not put on the board names no footprint', () => {
    expect(symbols.find((s) => s.name === 'Logo')).toMatchObject({ footprint: null, referencePrefix: 'G' });
  });

  it('resolves "extends" across the files of a KiCad 10 library folder, through derived parents', () => {
    const file = (body: string) => `(kicad_symbol_lib (version 20251024) ${body})`;
    const files = [
      { label: 'Amp.kicad_symdir/LM358.kicad_sym', text: file('(symbol "LM358" (extends "LM2904") (property "Reference" "U" (at 0 0 0)) (property "Description" "LM358" (at 0 0 0)))') },
      { label: 'Amp.kicad_symdir/LM2904.kicad_sym', text: file('(symbol "LM2904" (extends "Base") (property "Reference" "U" (at 0 0 0)) (property "Datasheet" "https://example.com/lm2904.pdf" (at 0 0 0)))') },
      { label: 'Amp.kicad_symdir/Base.kicad_sym', text: file('(symbol "Base" (property "Reference" "U" (at 0 0 0)) (property "Description" "base" (at 0 0 0)) (symbol "Base_1_1" (pin input line (at 0 0 0) (length 2.54) (name "IN") (number "3"))))') },
      { label: 'Amp.kicad_symdir/Loop.kicad_sym', text: file('(symbol "Loop" (extends "Loop"))') },
    ];
    const out = convertKicadSymbolFiles(files, { source: 'KiCad library test' });
    const lm358 = out.symbols.find((s) => s.name === 'LM358')!;
    expect(lm358).toMatchObject({ description: 'LM358', datasheet: 'https://example.com/lm2904.pdf', source: 'KiCad library test' });
    expect(lm358.pins.map((p) => p.number)).toEqual(['3']);
    expect(out.symbols.map((s) => s.name).sort()).toEqual(['Base', 'LM2904', 'LM358']);
    expect(out.skipped).toEqual([{ name: 'Loop', reason: 'extends "Loop" in a loop' }]);
    expect(convertKicadSymbolFiles(files.slice(0, 1)).skipped[0]!.reason).toBe('extends "LM2904", which isn\'t in the file');
    expect(convertKicadSymbolFiles(files, { maxSymbols: 2 }).skipped.at(-1)).toEqual({ name: '2 more symbols', reason: 'at most 2 symbols at a time' });
  });

  it('the same content gives the same id (importing twice adds nothing)', () => {
    const again = convertKicadSymbolLibrary(LIB, 'sensors.kicad_sym').symbols.find((s) => s.name === 'Sensor_X')!;
    expect(again.id).toBe(sensor.id);
  });

  it('becomes a part without a simulation model, its footprint by KiCad pin numbering', () => {
    const def = importedPartDefinition(sensor);
    expect(def).toMatchObject({ category: 'imported', kind: 'device', simulation: null, referencePrefix: 'U', footprint: { default: 'Package_SO:SOIC-8_3.9x4.9mm_P1.27mm', alternatives: [] } });
    const lib = libraryWithProjectParts(library, { footprints: [], symbols: [sensor] });
    expect(lib.get(sensor.id)?.name).toBe('Sensor_X');
    expect(lib.get('resistor')).toBe(library.get('resistor'));
    expect(library.get(sensor.id)).toBeUndefined(); // the shared library is untouched
    const noFootprint = importedPartDefinition({ ...sensor, footprint: null });
    expect(noFootprint.footprint).toMatchObject({ optional: true });
  });
});
