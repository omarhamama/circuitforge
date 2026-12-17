import type { Point } from '@circuitforge/core-model';
import type { CircuitElement, ModelCard, SaveRequest } from '@circuitforge/shared-types';
import type { DigitalDeviceSpec } from '@circuitforge/digital-simulator';

/** Fill styles: "none" (stroke only), "stroke" (filled with stroke color), "body" (filled with body color). */
export type Fill = 'none' | 'stroke' | 'body';

export type SymbolPrimitive =
  | { type: 'polyline'; points: [number, number][]; closed?: boolean; fill?: Fill; width?: number }
  | { type: 'rect'; x: number; y: number; w: number; h: number; fill?: Fill }
  | { type: 'circle'; cx: number; cy: number; r: number; fill?: Fill }
  /** Angles in degrees, measured clockwise from +x on screen, drawn from start to end clockwise. */
  | { type: 'arc'; cx: number; cy: number; r: number; start: number; end: number }
  | { type: 'text'; x: number; y: number; text: string; size: number; align?: 'left' | 'center' | 'right' };

export type PinElectricalType = 'passive' | 'input' | 'output' | 'bidirectional' | 'power_in' | 'power_out';

export interface PinDefinition {
  number: string;
  name: string;
  /** Connection point in symbol-local coordinates (on the 10-unit grid). */
  position: Point;
  /** Direction from the connection point toward the symbol body (pin line is drawn that way). */
  toward: 'left' | 'right' | 'up' | 'down';
  length: number;
  electrical: PinElectricalType;
  /** Show the pin name inside the symbol (ICs, transistors). */
  showName?: boolean;
  /** Leaving the pin unconnected is normal (spare outputs, unused enable/preset/clear). No ERC warning. */
  optional?: boolean;
}

export interface ParameterOption {
  value: string;
  label: string;
}

export interface ParameterDefinition {
  key: string;
  label: string;
  kind: 'quantity' | 'enum' | 'text';
  /** Unit symbol for quantities ("Ω", "F", "V"). */
  unit?: string;
  default: string;
  options?: ParameterOption[];
  /** Quantity bounds (after unit parsing). */
  min?: number;
  minExclusive?: boolean;
  max?: number;
  /** Quantity may be left empty (e.g. optional initial condition). */
  optional?: boolean;
  description?: string;
  /** Whether the value affects simulation (vs. BOM-only metadata). */
  affectsSimulation: boolean;
}

/** Values a message mentions, for translated messages ("min", "input", …). */
export type MessageParams = Record<string, string | number>;

export class ParameterError extends Error {
  constructor(
    readonly key: string,
    message: string,
    /**
     * Why the value was rejected ("required", "atMost", a parse reason from
     * parseErrorDetail, …) and the values the message mentions. "other" means
     * the message has no structured form.
     */
    readonly reason = 'other',
    readonly params: MessageParams = {},
  ) {
    super(message);
    this.name = 'ParameterError';
  }
}

export interface SpiceContext {
  reference: string;
  /** SPICE node name of the net attached to a pin (by pin number). */
  node(pin: string): string;
  /** Whether the pin's net reaches anything besides this pin. */
  connected(pin: string): boolean;
  /** Parsed quantity parameter; throws ParameterError when invalid. */
  quantity(key: string): number;
  /** Parsed quantity or undefined when the (optional) parameter is empty. */
  optionalQuantity(key: string): number | undefined;
  /** Raw text/enum parameter value. */
  text(key: string): string;
  /** Element name derived from the reference, valid for the given SPICE kind. */
  elementName(kind: CircuitElement['kind'], suffix?: string): string;
  /** Model card name unique to this instance, e.g. "DZ_D1". */
  instanceModelName(prefix: string): string;
  /** A private SPICE node for this instance (e.g. between a source and its internal resistance). */
  internalNode(suffix: string): string;
}

/** How to read the current flowing *into* a pin from the simulation results. */
export interface PinCurrentMapping {
  /** Lower-case ngspice vector name. */
  vector: string;
  /** current_into_pin = scale * vector */
  scale: 1 | -1;
}

export interface SpiceContribution {
  elements: CircuitElement[];
  models: ModelCard[];
  saves: SaveRequest[];
  pinCurrents: Record<string, PinCurrentMapping>;
}

export interface SimulationMapping {
  /** Human description of the model, shown in the UI. */
  description: string;
  build(ctx: SpiceContext): SpiceContribution;
}

export interface DigitalContext {
  reference: string;
  /** Digital net index of the net attached to a pin (by pin number). */
  net(pin: string): number;
  /** Like `net`, but null when the pin is not connected to anything (an unused optional input). */
  optionalNet(pin: string): number | null;
  quantity(key: string): number;
  text(key: string): string;
  /** A time parameter (seconds) as whole picoseconds. */
  picoseconds(key: string): number;
  /**
   * A net private to this instance, between the primitives a part is composed
   * of (the same name returns the same net). Internal nets are simulated but
   * belong to no schematic net, so the net list and logic analyzer never show them.
   */
  internal(name: string): number;
}

export interface DigitalMapping {
  description: string;
  /** Pins that drive their net. All other pins are inputs. */
  outputs: string[];
  build(ctx: DigitalContext): DigitalDeviceSpec[];
}

/**
 * How the canvas shows a part's state: a logic part's inputs during logic
 * simulation, or an analog part's LEDs (lit while the pin current exceeds
 * 0.5 mA) after an analog simulation.
 */
export type DigitalIndicator =
  | { kind: 'lamp'; pin: string; center: Point; radius: number; colorParam: string }
  | { kind: 'segments'; colorParam: string; segments: { pin: string; primitives: SymbolPrimitive[] }[] };

/** Parts the user can operate while a live logic simulation runs. */
export type Interaction = { kind: 'toggle'; param: string; values: [string, string] } | { kind: 'momentary'; param: string };

export type ComponentKind = 'device' | 'ground' | 'power';

/** A pad tied to a supply net on the board: ground, or the logic supply net (PCB settings, "VCC"). */
export type SupplyTie = 'GND' | 'SUPPLY';

export interface FootprintMapping {
  /** Footprint library names. */
  default: string;
  alternatives: string[];
  /** Per footprint: schematic pin number → pad number. Pins not listed use the pad with the same number. */
  pinMap?: Record<string, Record<string, string>>;
  /** Per footprint: pads that connect to a supply net regardless of the schematic (hidden power pins, unused inputs). */
  supplyPads?: Record<string, Record<string, SupplyTie>>;
  /** Pins that must be tied to a supply on the board when they are unconnected in the schematic (inactive by default). */
  unconnectedTies?: Record<string, SupplyTie>;
  /** Shown in the UI: which real part the pinout follows. */
  pinoutNote?: string;
  /**
   * Simulation parts with a physical stand-in (an ideal source → an input
   * connector): not placed on the board unless the instance chooses one of
   * the footprints. `default` is then the suggested choice.
   */
  optional?: boolean;
  /** Footprint name patterns the part is meant for (KiCad's "ki_fp_filters": * and ? wildcards). */
  filters?: string[];
}

export interface ComponentMetadata {
  manufacturer?: string;
  partNumber?: string;
  datasheetUrl?: string;
  /** Where the symbol and model came from, and under what terms. */
  symbolSource: string;
  modelSource: string;
}

export interface ComponentDefinition {
  id: string;
  name: string;
  category: ComponentCategory;
  description: string;
  keywords: string[];
  kind: ComponentKind;
  referencePrefix: string;
  symbol: {
    primitives: SymbolPrimitive[];
    /** Extra primitives drawn only when a parameter has a given value (e.g. switch state). */
    conditional?: { param: string; value: string; primitives: SymbolPrimitive[] }[];
    /** Local-space placement of the reference and value texts. */
    referencePosition: Point;
    valuePosition: Point;
    hideReference?: boolean;
    hideValue?: boolean;
  };
  pins: PinDefinition[];
  parameters: ParameterDefinition[];
  /** Key of the parameter mirrored into the instance `value` field. */
  primaryParameter: string | null;
  /** null = no SPICE model. Ground/power ports also use null. */
  simulation: SimulationMapping | null;
  /** Logic-simulator model (digital parts). */
  digital?: DigitalMapping;
  indicator?: DigitalIndicator;
  interaction?: Interaction;
  footprint: FootprintMapping | null;
  /** Parts without a footprint whose net is tied to a supply on the board (logic HIGH/LOW). */
  pcbTie?: SupplyTie;
  /** Microcontroller boards: which emulated board runs the firmware, and its GPIO pins in external-device order. */
  mcu?: { board: 'uno'; target: 'atmega328p'; gpio: string[]; rails: Record<string, 'high' | 'low'> };
  metadata: ComponentMetadata;
}

export type ComponentCategory =
  | 'passive'
  | 'sources'
  | 'semiconductors'
  | 'analog-ics'
  | 'control'
  | 'connectors'
  | 'logic'
  | 'logic-ics'
  | 'sequential'
  | 'digital-io'
  | 'microcontrollers'
  | 'power-symbols'
  /** Parts imported into a project from KiCad symbol libraries (no simulation model). */
  | 'imported';

export const CATEGORY_LABELS: Record<ComponentCategory, string> = {
  passive: 'Passive',
  sources: 'Sources',
  semiconductors: 'Semiconductors',
  'analog-ics': 'Analog ICs',
  control: 'Switches',
  connectors: 'Connectors',
  logic: 'Logic gates',
  'logic-ics': 'Logic ICs',
  sequential: 'Flip-flops & counters',
  'digital-io': 'Digital I/O',
  microcontrollers: 'Microcontrollers',
  'power-symbols': 'Power & Ground',
  imported: 'Imported parts',
};

/** A part is simulated by the logic simulator, by ngspice, or not at all. */
export function simulationDomain(def: { simulation: SimulationMapping | null; digital?: DigitalMapping }): 'analog' | 'digital' | 'none' {
  if (def.digital) return 'digital';
  if (def.simulation) return 'analog';
  return 'none';
}
