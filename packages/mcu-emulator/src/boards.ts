import type { PortName } from './atmega328p';

/** A board header pin and the MCU port bit behind it. */
export interface BoardPin {
  name: string;
  port: PortName;
  bit: number;
  /** ADC channel when the pin is an analog input. */
  adc?: number;
  /** Alternate functions, as printed on the board or in the datasheet. */
  functions: string[];
}

export interface BoardDefinition {
  id: string;
  name: string;
  mcu: 'atmega328p';
  clockHz: number;
  /** Logic and supply voltage. */
  vcc: number;
  /** GPIO header pins, in the order the board's external device lists them. */
  pins: BoardPin[];
}

const d = (n: number, port: PortName, bit: number, functions: string[] = []): BoardPin => ({ name: `D${n}`, port, bit, functions });
const a = (n: number): BoardPin => ({ name: `A${n}`, port: 'C', bit: n, adc: n, functions: [`ADC${n}`, ...(n === 4 ? ['SDA'] : n === 5 ? ['SCL'] : [])] });

/** Arduino Uno R3 pinout (ATmega328P at 16 MHz, 5 V). */
export const ARDUINO_UNO: BoardDefinition = {
  id: 'uno',
  name: 'Arduino Uno',
  mcu: 'atmega328p',
  clockHz: 16_000_000,
  vcc: 5,
  pins: [
    d(0, 'D', 0, ['RX']),
    d(1, 'D', 1, ['TX']),
    d(2, 'D', 2, ['INT0']),
    d(3, 'D', 3, ['INT1', 'PWM']),
    d(4, 'D', 4),
    d(5, 'D', 5, ['PWM']),
    d(6, 'D', 6, ['PWM']),
    d(7, 'D', 7),
    d(8, 'B', 0),
    d(9, 'B', 1, ['PWM']),
    d(10, 'B', 2, ['PWM', 'SS']),
    d(11, 'B', 3, ['PWM', 'MOSI']),
    d(12, 'B', 4, ['MISO']),
    d(13, 'B', 5, ['SCK', 'LED']),
    a(0),
    a(1),
    a(2),
    a(3),
    a(4),
    a(5),
  ],
};

export const BOARDS: Record<string, BoardDefinition> = { uno: ARDUINO_UNO };
