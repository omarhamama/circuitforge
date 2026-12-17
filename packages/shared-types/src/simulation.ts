/**
 * Simulation contract shared by the web app and the simulation service.
 *
 * The browser/web server never sends SPICE text to the simulation service. It
 * sends this typed circuit IR; the service validates it (see
 * services/simulation/app/ir.py, which mirrors these types) and renders the
 * netlist itself. Both renderers must produce byte-identical output for the
 * fixtures in tests/fixtures/simulation.
 */

export const IR_VERSION = 1 as const;

/** SPICE ground is always "0". Other nodes match NODE_NAME_PATTERN. */
export const GROUND_NODE = '0';
export const NODE_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
export const ELEMENT_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,31}$/;
export const MODEL_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,31}$/;
export const TITLE_PATTERN = /^[A-Za-z0-9 _\-.(),/]{0,80}$/;

export const MAX_ELEMENTS = 5000;
export const MAX_TRAN_POINTS = 200_000;
export const MAX_DC_POINTS = 100_000;

export type NodeName = string;

export interface ResistorElement {
  kind: 'R';
  name: string;
  nodes: [NodeName, NodeName];
  resistance: number;
}

export interface CapacitorElement {
  kind: 'C';
  name: string;
  nodes: [NodeName, NodeName];
  capacitance: number;
  /** Initial condition in volts (used with tran uic). */
  ic?: number;
}

export interface InductorElement {
  kind: 'L';
  name: string;
  nodes: [NodeName, NodeName];
  inductance: number;
  /** Initial condition in amps (used with tran uic). */
  ic?: number;
}

export interface PulseWaveform {
  type: 'pulse';
  v1: number;
  v2: number;
  td: number;
  tr: number;
  tf: number;
  pw: number;
  per: number;
}

export interface SinWaveform {
  type: 'sin';
  vo: number;
  va: number;
  freq: number;
  td: number;
  theta: number;
  phase: number;
}

/**
 * Piecewise-linear source. `points` is flattened [t0, v0, t1, v1, ...]:
 * times non-decreasing, t0 >= 0, 2..MAX_PWL_POINTS pairs. Used to drive analog
 * nets from digital outputs (the digital-to-analog interface model).
 */
export interface PwlWaveform {
  type: 'pwl';
  points: number[];
}

export const MAX_PWL_POINTS = 200_000;
/** Pairs per netlist line; longer lists continue on "+ " lines. */
export const PWL_PAIRS_PER_LINE = 8;

export type SourceWaveform = PulseWaveform | SinWaveform | PwlWaveform;

export interface SourceAc {
  magnitude: number;
  phase: number;
}

export interface VoltageSourceElement {
  kind: 'V';
  name: string;
  /** [positive, negative] */
  nodes: [NodeName, NodeName];
  dc: number;
  ac?: SourceAc;
  waveform?: SourceWaveform;
}

export interface CurrentSourceElement {
  kind: 'I';
  name: string;
  /** Current flows from nodes[0] through the source to nodes[1]. */
  nodes: [NodeName, NodeName];
  dc: number;
  ac?: SourceAc;
  waveform?: SourceWaveform;
}

export interface DiodeElement {
  kind: 'D';
  name: string;
  /** [anode, cathode] */
  nodes: [NodeName, NodeName];
  model: string;
}

export interface BjtElement {
  kind: 'Q';
  name: string;
  /** [collector, base, emitter] */
  nodes: [NodeName, NodeName, NodeName];
  model: string;
}

/**
 * MOSFET (SPICE level 1, Shichman–Hodges) with the simulator's default
 * W = L = 100 µm, so KP is the device's transconductance parameter:
 * ID = KP/2 · (VGS − VTO)² · (1 + λ·VDS) in saturation (NMOS).
 */
export interface MosfetElement {
  kind: 'M';
  name: string;
  /** [drain, gate, source, bulk] */
  nodes: [NodeName, NodeName, NodeName, NodeName];
  /** Name of an NMOS or PMOS model card. */
  model: string;
}

/** Largest |gain| of a voltage-controlled voltage source. */
export const MAX_VCVS_GAIN = 1e9;

/** Voltage-controlled voltage source: v(n+) − v(n−) = gain · (v(nc+) − v(nc−)). */
export interface VcvsElement {
  kind: 'E';
  name: string;
  /** [n+, n−, nc+, nc−]; the control nodes draw no current. */
  nodes: [NodeName, NodeName, NodeName, NodeName];
  /** Finite, |gain| <= MAX_VCVS_GAIN. */
  gain: number;
}

export type CircuitElement =
  | ResistorElement
  | CapacitorElement
  | InductorElement
  | VoltageSourceElement
  | CurrentSourceElement
  | DiodeElement
  | BjtElement
  | MosfetElement
  | VcvsElement;

export type ModelType = 'D' | 'NPN' | 'PNP' | 'NMOS' | 'PMOS';

/** MOSFET level-1 parameters accepted on NMOS / PMOS cards (all recognized by ngspice 47). */
const MOS_LEVEL1_PARAMETERS = [
  'VTO', 'KP', 'GAMMA', 'PHI', 'LAMBDA', 'RD', 'RS', 'CBD', 'CBS', 'IS', 'PB', 'CGSO', 'CGDO', 'CGBO', 'MJ', 'FC', 'TOX',
] as const;

/** Allow-listed .model parameters per model type. Anything else is rejected. */
export const MODEL_PARAMETERS: Record<ModelType, readonly string[]> = {
  D: ['IS', 'N', 'RS', 'BV', 'IBV', 'CJO', 'VJ', 'M', 'TT', 'EG', 'XTI', 'FC'],
  NPN: [
    'IS', 'BF', 'BR', 'NF', 'NR', 'VAF', 'VAR', 'IKF', 'IKR', 'ISE', 'NE', 'ISC', 'NC',
    'RB', 'RE', 'RC', 'CJE', 'VJE', 'MJE', 'CJC', 'VJC', 'MJC', 'TF', 'TR', 'XTB', 'EG', 'XTI', 'FC',
  ],
  PNP: [
    'IS', 'BF', 'BR', 'NF', 'NR', 'VAF', 'VAR', 'IKF', 'IKR', 'ISE', 'NE', 'ISC', 'NC',
    'RB', 'RE', 'RC', 'CJE', 'VJE', 'MJE', 'CJC', 'VJC', 'MJC', 'TF', 'TR', 'XTB', 'EG', 'XTI', 'FC',
  ],
  NMOS: MOS_LEVEL1_PARAMETERS,
  PMOS: MOS_LEVEL1_PARAMETERS,
};

/**
 * Bounds of the MOSFET parameters (the simulation service rejects values
 * outside them): [min, max], inclusive unless `exclusiveMin`. Units are SPICE's
 * (V, A/V², 1/V, Ω, F, F/m, A, m).
 */
export const MOS_PARAMETER_BOUNDS: Record<(typeof MOS_LEVEL1_PARAMETERS)[number], { min: number; max: number; exclusiveMin?: boolean }> = {
  VTO: { min: -100, max: 100 },
  KP: { min: 0, max: 1e3, exclusiveMin: true },
  GAMMA: { min: 0, max: 10 },
  PHI: { min: 0, max: 2, exclusiveMin: true },
  LAMBDA: { min: 0, max: 10 },
  RD: { min: 0, max: 1e6 },
  RS: { min: 0, max: 1e6 },
  CBD: { min: 0, max: 1e-6 },
  CBS: { min: 0, max: 1e-6 },
  IS: { min: 0, max: 1, exclusiveMin: true },
  PB: { min: 0, max: 5, exclusiveMin: true },
  CGSO: { min: 0, max: 1e-3 },
  CGDO: { min: 0, max: 1e-3 },
  CGBO: { min: 0, max: 1e-3 },
  MJ: { min: 0, max: 0.9 },
  FC: { min: 0, max: 0.95 },
  TOX: { min: 0, max: 1e-4, exclusiveMin: true },
};

export interface ModelCard {
  name: string;
  type: ModelType;
  params: Record<string, number>;
}

export interface OpAnalysis {
  type: 'op';
}

export interface DcAnalysis {
  type: 'dc';
  /** Name of a V or I element in the circuit. */
  source: string;
  start: number;
  stop: number;
  step: number;
}

export interface TranAnalysis {
  type: 'tran';
  tstep: number;
  tstop: number;
  tstart?: number;
  tmax?: number;
  uic?: boolean;
}

export type AnalysisSpec = OpAnalysis | DcAnalysis | TranAnalysis;
export type AnalysisType = AnalysisSpec['type'];

/** Device quantities that may be requested with `.save @dev[q]`, per element kind. */
export const SAVE_QUANTITIES: Record<CircuitElement['kind'], readonly string[]> = {
  R: ['i', 'p'],
  C: ['i', 'p'],
  L: ['i', 'p'],
  V: ['i', 'p'],
  I: ['c', 'p'],
  D: ['id', 'p'],
  Q: ['ic', 'ib', 'ie', 'p'],
  M: ['id', 'is', 'ig', 'ib', 'p'],
  E: ['i', 'p'],
};

/**
 * MOSFET quantities the service rejects in a transient analysis: ngspice 47's
 * @m[id] / @m[is] / @m[ib] (and @m[p], computed from them) leave out the
 * gate-capacitance displacement currents during a transient (and can keep a
 * stale offset afterwards), so measure a 0 V source in series instead.
 * @m[ig] is exact in every analysis.
 */
export const MOSFET_TRAN_UNSAFE_SAVES: readonly string[] = ['id', 'is', 'ib', 'p'];

/**
 * Note: the simulation service rejects saves on an `I` element that has a
 * waveform — ngspice 47 reports @i[c]/@i[p] from the DC value during a
 * transient, so those vectors would be wrong. Measure a series element instead.
 */
export interface SaveRequest {
  device: string;
  quantity: string;
}

export interface CircuitIR {
  irVersion: typeof IR_VERSION;
  title: string;
  elements: CircuitElement[];
  models: ModelCard[];
  analysis: AnalysisSpec;
  saves: SaveRequest[];
}

// ---------------------------------------------------------------------------
// Results

export type VectorKind = 'time' | 'sweep' | 'voltage' | 'current' | 'power' | 'other';

export interface ResultVector {
  /** Lower-case ngspice vector name, e.g. "v(n_r1_1)", "i(v1)", "i(@r1[i])", "@r1[p]". */
  name: string;
  kind: VectorKind;
  unit: 'V' | 'A' | 'W' | 's' | '';
  values: number[];
}

export interface SimulationResultPayload {
  analysis: AnalysisType;
  plotName: string;
  pointCount: number;
  /** Name of the x-axis vector ("time", "v(v-sweep)"/"i(i-sweep)") or null for .op */
  independentVector: string | null;
  vectors: ResultVector[];
  engine: { name: 'ngspice'; version: string };
  warnings: string[];
}

export type JobStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'timed_out';

export const TERMINAL_JOB_STATUSES: readonly JobStatus[] = ['succeeded', 'failed', 'cancelled', 'timed_out'];

export type SimulationErrorCode =
  | 'ENGINE_UNAVAILABLE'
  | 'INVALID_IR'
  | 'NETLIST_ERROR'
  | 'SINGULAR_MATRIX'
  | 'NON_CONVERGENCE'
  | 'TIMESTEP_TOO_SMALL'
  | 'TIMEOUT'
  | 'CANCELLED'
  | 'OUTPUT_TOO_LARGE'
  | 'QUEUE_FULL'
  | 'ENGINE_ERROR';

export interface SimulationError {
  code: SimulationErrorCode;
  message: string;
  detail?: string;
}

/** Job view returned by the simulation service (GET /v1/jobs/{id}). */
export interface EngineJobView {
  id: string;
  status: JobStatus;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  netlist: string;
  log: string;
  error: SimulationError | null;
}
