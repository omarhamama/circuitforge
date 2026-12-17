import {
  AVRADC,
  AVRClock,
  AVREEPROM,
  AVRIOPort,
  AVRSPI,
  AVRTimer,
  AVRTWI,
  AVRUSART,
  AVRWatchdog,
  CPU,
  EEPROMMemoryBackend,
  PinState,
  adcConfig,
  avrInstruction,
  clockConfig,
  eepromConfig,
  portBConfig,
  portCConfig,
  portDConfig,
  spiConfig,
  timer0Config,
  timer1Config,
  timer2Config,
  twiConfig,
  usart0Config,
  watchdogConfig,
} from 'avr8js';
import type { PinDrive } from '@circuitforge/digital-simulator';

/**
 * ATmega328P on avr8js (MIT, wokwi/avr8js): the AVR CPU executing the real
 * firmware image instruction by instruction, plus GPIO ports B/C/D, timers
 * 0/1/2 (with PWM outputs), USART0, ADC, SPI, TWI, EEPROM, watchdog and the
 * clock prescaler. This class only wires peripherals together and reports
 * pin changes with their exact CPU cycle; it never synthesizes behaviour.
 */

export const ATMEGA328P = { flashBytes: 32 * 1024, sramBytes: 2048, eepromBytes: 1024, defaultClockHz: 16_000_000 } as const;

export type PortName = 'B' | 'C' | 'D';
export const PORTS: readonly PortName[] = ['B', 'C', 'D'];

export interface CpuState {
  /** Byte address of the next instruction. */
  pc: number;
  sp: number;
  sreg: number;
  registers: number[];
  cycles: number;
  ports: Record<PortName, { ddr: number; port: number; pin: number }>;
}

export function pinDriveOf(state: PinState): PinDrive {
  switch (state) {
    case PinState.Low:
      return 'low';
    case PinState.High:
      return 'high';
    case PinState.InputPullUp:
      return 'pullup';
    default:
      return 'z';
  }
}

const PORT_CONFIG = { B: portBConfig, C: portCConfig, D: portDConfig } as const;

export class ATmega328P {
  readonly cpu: CPU;
  readonly clockHz: number;
  readonly ports: Record<PortName, AVRIOPort>;
  readonly usart: AVRUSART;
  readonly adc: AVRADC;
  readonly spi: AVRSPI;
  readonly twi: AVRTWI;
  readonly eeprom: AVREEPROM;
  readonly timers: AVRTimer[];
  private readonly lastDrive: Record<PortName, PinDrive[]>;
  /** Called synchronously whenever a pin's drive changes, with the CPU cycle it happened on. */
  onPinChange: ((port: PortName, bit: number, drive: PinDrive, cycle: number) => void) | null = null;
  onSerialByte: ((byte: number, cycle: number) => void) | null = null;

  constructor(flash: Uint8Array, clockHz: number = ATMEGA328P.defaultClockHz) {
    if (flash.length !== ATMEGA328P.flashBytes) throw new Error(`The ATmega328P has ${ATMEGA328P.flashBytes} bytes of flash`);
    this.clockHz = clockHz;
    this.cpu = new CPU(new Uint16Array(flash.slice().buffer), ATMEGA328P.sramBytes);
    const clock = new AVRClock(this.cpu, clockHz, clockConfig);
    this.timers = [new AVRTimer(this.cpu, timer0Config), new AVRTimer(this.cpu, timer1Config), new AVRTimer(this.cpu, timer2Config)];
    this.usart = new AVRUSART(this.cpu, usart0Config, clockHz);
    this.adc = new AVRADC(this.cpu, adcConfig);
    this.spi = new AVRSPI(this.cpu, spiConfig, clockHz);
    this.twi = new AVRTWI(this.cpu, twiConfig, clockHz);
    this.eeprom = new AVREEPROM(this.cpu, new EEPROMMemoryBackend(ATMEGA328P.eepromBytes), eepromConfig);
    new AVRWatchdog(this.cpu, watchdogConfig, clock);
    this.ports = { B: new AVRIOPort(this.cpu, PORT_CONFIG.B), C: new AVRIOPort(this.cpu, PORT_CONFIG.C), D: new AVRIOPort(this.cpu, PORT_CONFIG.D) };
    this.lastDrive = { B: Array(8).fill('z'), C: Array(8).fill('z'), D: Array(8).fill('z') };
    for (const name of PORTS) {
      const port = this.ports[name];
      port.addListener(() => {
        const last = this.lastDrive[name];
        for (let bit = 0; bit < 8; bit++) {
          const drive = pinDriveOf(port.pinState(bit));
          if (drive === last[bit]) continue;
          last[bit] = drive;
          this.onPinChange?.(name, bit, drive, this.cpu.cycles);
        }
      });
    }
    this.usart.onByteTransmit = (byte) => this.onSerialByte?.(byte, this.cpu.cycles);
  }

  /** Execute instructions until the cycle counter reaches `cycle`. */
  runUntilCycle(cycle: number): void {
    const cpu = this.cpu;
    while (cpu.cycles < cycle) {
      avrInstruction(cpu);
      cpu.tick();
    }
  }

  /** Execute exactly one instruction (plus any interrupt it triggers). */
  step(): void {
    avrInstruction(this.cpu);
    this.cpu.tick();
  }

  pinDrive(port: PortName, bit: number): PinDrive {
    return this.lastDrive[port][bit]!;
  }

  /** The level an external circuit presents on a pin (what PINx reads when the pin is an input). */
  setInput(port: PortName, bit: number, high: boolean): void {
    this.ports[port].setPin(bit, high);
  }

  state(): CpuState {
    const cpu = this.cpu;
    const reg = (cfg: { DDR: number; PORT: number; PIN: number }) => ({ ddr: cpu.data[cfg.DDR]!, port: cpu.data[cfg.PORT]!, pin: cpu.data[cfg.PIN]! });
    return {
      pc: cpu.pc * 2,
      sp: cpu.SP,
      sreg: cpu.SREG,
      registers: Array.from(cpu.data.subarray(0, 32)),
      cycles: cpu.cycles,
      ports: { B: reg(PORT_CONFIG.B), C: reg(PORT_CONFIG.C), D: reg(PORT_CONFIG.D) },
    };
  }
}
