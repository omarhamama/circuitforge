import { HIGH, LOW, type DigitalDeviceSpec } from '@circuitforge/digital-simulator';
import type { ComponentDefinition, PinDefinition, SpiceContribution, SymbolPrimitive } from './types';
import { INDICATOR_COLORS } from './digital';

/**
 * Microcontroller boards. The CPU runs real compiled firmware in the AVR
 * emulator (@circuitforge/mcu-emulator, avr8js); in the logic simulator the
 * board is an `external` device whose GPIO pins the emulator drives. Pin order
 * of the external device = UNO_GPIO (the emulator's board definition uses the
 * same order).
 */

/** Uno header GPIO pins, in external-device order. */
export const UNO_GPIO = ['D0', 'D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8', 'D9', 'D10', 'D11', 'D12', 'D13', 'A0', 'A1', 'A2', 'A3', 'A4', 'A5'] as const;

const PWM = new Set(['D3', 'D5', 'D6', 'D9', 'D10', 'D11']);
const ALT: Record<string, string> = { D0: 'RX', D1: 'TX', D2: 'INT0', D3: 'INT1', D10: 'SS', D11: 'MOSI', D12: 'MISO', D13: 'SCK', A4: 'SDA', A5: 'SCL' };

function gpioPin(name: string, x: number, y: number, toward: PinDefinition['toward']): PinDefinition {
  return { number: name, name, position: { x, y }, toward, length: 20, electrical: 'bidirectional', optional: true };
}

const text = (t: string, x: number, y: number, size: number, align: 'left' | 'center' | 'right' = 'center'): SymbolPrimitive => ({ type: 'text', x, y, text: t, size, align });

// Body: x -80…80, y -110…70. Digital header on the right, power and analog on the left, title at the bottom.
const digitalPins = UNO_GPIO.slice(0, 14).map((name, i) => gpioPin(name, 100, -100 + i * 10, 'left'));
const analogPins = UNO_GPIO.slice(14).map((name, i) => gpioPin(name, -100, -40 + i * 10, 'right'));
const power = (name: string, y: number): PinDefinition => ({ number: name, name, position: { x: -100, y }, toward: 'right', length: 20, electrical: 'power_out', optional: true });
const powerPins: PinDefinition[] = [power('5V', -100), power('3V3', -90), power('GND', -70)];

/** Header labels as printed on the board: "MOSI ~D11", "A4 SDA". */
const pinLabels: SymbolPrimitive[] = [
  ...digitalPins.map((p) => text(`${ALT[p.name] ? `${ALT[p.name]} ` : ''}${PWM.has(p.name) ? '~' : ''}${p.name}`, 76, p.position.y, 7, 'right')),
  ...[...powerPins, ...analogPins].map((p) => text(`${p.name}${ALT[p.name] ? ` ${ALT[p.name]}` : ''}`, -76, p.position.y, 7, 'left')),
];

export /** Schematic pin → header pad (KiCad's Arduino_UNO_R3 numbering). */
const UNO_PADS: Record<string, string> = {
  '3V3': '4',
  '5V': '5',
  GND: '6',
  ...Object.fromEntries(['A0', 'A1', 'A2', 'A3', 'A4', 'A5'].map((pin, i) => [pin, String(9 + i)])),
  ...Object.fromEntries(Array.from({ length: 14 }, (_, i) => [`D${i}`, String(15 + i)])),
};

const arduinoUno: ComponentDefinition = {
  id: 'arduino_uno',
  name: 'Arduino Uno (ATmega328P)',
  category: 'microcontrollers',
  description:
    'Arduino Uno R3 board. Its ATmega328P runs your firmware (Arduino sketch or AVR C, compiled by the real toolchain) in an AVR emulator, driving and reading the circuit through D0–D13 and A0–A5. The on-board L LED follows D13.',
  keywords: ['arduino', 'uno', 'atmega328p', 'avr', 'microcontroller', 'mcu', 'firmware', 'board'],
  kind: 'device',
  referencePrefix: 'U',
  symbol: {
    primitives: [
      { type: 'rect', x: -80, y: -110, w: 160, h: 180, fill: 'body' },
      ...pinLabels,
      text('Arduino Uno', -14, 46, 11),
      text('ATmega328P · 16 MHz', -14, 60, 7),
      { type: 'rect', x: 44, y: 44, w: 18, h: 16, fill: 'none' },
      text('L', 40, 52, 7, 'right'),
    ],
    referencePosition: { x: -80, y: -118 },
    valuePosition: { x: 0, y: 80 },
    hideValue: true,
  },
  pins: [...powerPins, ...analogPins, ...digitalPins],
  parameters: [
    {
      key: 'ledColor',
      label: 'L LED color',
      kind: 'enum',
      default: 'yellow',
      options: Object.keys(INDICATOR_COLORS).map((c) => ({ value: c, label: c[0]!.toUpperCase() + c.slice(1) })),
      affectsSimulation: false,
    },
  ],
  primaryParameter: null,
  // The board's regulated supplies, for analog parts powered from its header.
  simulation: {
    description: 'Board supplies: ideal 5 V and 3.3 V sources referenced to GND (GPIO pins are simulated by the AVR emulator)',
    build: (ctx) => {
      const elements: SpiceContribution['elements'] = [];
      for (const [pin, volts] of [['5V', 5], ['3V3', 3.3]] as const) {
        if (ctx.connected(pin)) elements.push({ kind: 'V', name: ctx.elementName('V', pin), nodes: [ctx.node(pin), ctx.node('GND')], dc: volts });
      }
      return { elements, models: [], saves: [], pinCurrents: {} };
    },
  },
  digital: {
    description: 'ATmega328P running its firmware in the AVR emulator (avr8js); supplies are ideal rails',
    outputs: [...UNO_GPIO, '5V', '3V3', 'GND'],
    build: (ctx) => {
      const devices: DigitalDeviceSpec[] = [{ kind: 'external', name: ctx.reference, pins: UNO_GPIO.map((p) => ctx.net(p)) }];
      const rail = (pin: string, value: typeof HIGH | typeof LOW) => {
        const net = ctx.optionalNet(pin);
        if (net !== null) devices.push({ kind: 'constant', name: `${ctx.reference}.${pin}`, output: net, value, strength: 'strong' });
      };
      rail('5V', HIGH);
      rail('3V3', HIGH);
      rail('GND', LOW);
      return devices;
    },
  },
  // The board's own "L" LED on D13 (driven through a buffer on the real board).
  indicator: { kind: 'lamp', pin: 'D13', center: { x: 53, y: 52 }, radius: 5, colorParam: 'ledColor' },
  mcu: { board: 'uno', target: 'atmega328p', gpio: [...UNO_GPIO], rails: { '5V': 'high', '3V3': 'high', GND: 'low' } },
  // On a board: the Uno's outline and headers (a shield, or a board carrying it), pads numbered as KiCad's Arduino_UNO_R3.
  footprint: {
    default: 'Arduino_UNO_R3',
    // KiCad's Module:Arduino_UNO_R3 (and its variant with mounting holes) use the same pads.
    alternatives: [],
    pinMap: { Arduino_UNO_R3: UNO_PADS, Arduino_UNO_R3_WithMountingHoles: UNO_PADS },
    // The Uno's other two GND pins.
    supplyPads: { Arduino_UNO_R3: { '7': 'GND', '29': 'GND' }, Arduino_UNO_R3_WithMountingHoles: { '7': 'GND', '29': 'GND' } },
    pinoutNote: 'Arduino Uno R3 headers: 4 = 3V3, 5 = 5V, 6, 7, 29 = GND, 9–14 = A0–A5, 15–28 = D0–D13 (1 NC, 2 IOREF, 3 RESET, 8 VIN, 30 AREF, 31 SDA, 32 SCL not in the schematic)',
  },
  metadata: {
    manufacturer: 'Arduino',
    partNumber: 'A000066',
    symbolSource: 'CircuitForge original symbol',
    modelSource: 'ATmega328P instruction-level emulation by avr8js (MIT, Wokwi); firmware compiled with arduino-cli / avr-gcc',
  },
};

export const MCU_COMPONENTS: ComponentDefinition[] = [arduinoUno];
