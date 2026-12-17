import { plural } from '../types';

/** Simulation results: the bottom panel (problems, results, waveforms, logic analyzer, console, netlist) and run messages. */
export const sim = {
  tabs: {
    problems: 'Problems',
    results: 'Results',
    waveforms: 'Waveforms',
    logic: 'Logic analyzer',
    drc: 'DRC',
    build: 'Build',
    serial: 'Serial',
    mcu: 'MCU',
    console: 'Console',
    netlist: 'Netlist',
  },
  /** Job / run states. English shows the raw state names. */
  phases: {
    idle: 'idle',
    submitting: 'submitting',
    queued: 'queued',
    running: 'running',
    succeeded: 'succeeded',
    failed: 'failed',
    cancelled: 'cancelled',
    timed_out: 'timed_out',
  },
  problems: {
    sources: { sim: 'Simulation', logic: 'Logic', erc: 'ERC' },
    liveAnalogFailed: "Analog parts can't follow the live run",
    simFailed: 'Simulation failed',
    simTimedOut: 'Simulation timed out',
    simCancelled: 'Simulation cancelled',
    logicFailed: 'Logic simulation failed',
    none: 'No problems. Every pin is connected and the schematic passes the electrical rule check.',
  },
  results: {
    inProgress: 'Simulation in progress…',
    empty: 'No simulation results yet. Choose an analysis and press Run (F5).',
    /** Shown instead of ngspice's plot name in the other languages. */
    analysisNames: { op: 'Operating Point', dc: 'DC transfer characteristic', tran: 'Transient Analysis' },
    points: plural({ one: '{count} point', other: '{count} points' }),
    at: 'at {value} (pin a different point in Waveforms)',
    stale: 'Schematic changed since this run — re-run to update',
    restored: 'From previous session',
    net: 'Net',
    voltage: 'Voltage',
    part: 'Part',
    current: 'Current',
    power: 'Power',
    currentInto: 'Current into pin {pin}',
    footnote: "Currents flow into the part's first pin; power is absorbed power (negative = delivering). Values come from ngspice {version}.",
  },
  waveforms: {
    groups: { probes: 'Probes', nodes: 'Node voltages', currents: 'Currents' },
    exportCsv: 'Export CSV',
    selectSignals: 'Select signals to plot.',
    opOnly: 'The operating point is a single solution — see the Results tab. Choose DC sweep or Transient to plot waveforms.',
    /** Name of the x variable of a DC sweep in the readout ("sweep = 2.5 V"). */
    sweep: 'sweep',
    hint: 'Hover to read · click to pin cursor · drag to zoom · double-click to reset',
  },
  logic: {
    empty: 'No logic traces yet. Choose the Logic analysis and press Run (or start Live), or run a transient analysis on a circuit that mixes digital and analog parts.',
    live: 'Live',
    mixed: 'From mixed-signal run',
    logicRun: 'Logic run',
    stale: 'Stale',
    exportVcd: 'Export VCD',
    exportCsv: 'Export CSV',
    truncated: '…truncated',
    liveTime: 't = {time} · {speed}× real time',
    time: 't = {time}',
    cursor: 'cursor {time} — the schematic shows this moment',
    hint: 'Click to inspect a moment on the schematic · drag to zoom · double-click to reset',
    rows: 'rows {from}–{to} of {total} (scroll)',
  },
  console: {
    status: 'status:',
    job: 'job:',
    analysis: 'analysis:',
    engineTime: 'engine time:',
    engine: 'engine:',
    empty: 'Engine output appears here after a run.',
  },
  netlist: {
    description: 'SPICE netlist generated from the current schematic (exactly what the simulation service runs).',
    copy: 'Copy',
    cannotNetlist: 'The schematic cannot be netlisted yet:',
  },
  /**
   * Errors of the analog simulation (simulation service and API). English
   * shows the service's own message; the other languages use these.
   */
  errors: {
    codes: {
      CIRCUIT_INVALID: 'Fix the problems below before simulating',
      ENGINE_UNAVAILABLE: 'The simulation engine is not available',
      INVALID_IR: 'The simulation service rejected the circuit description',
      NETLIST_ERROR: 'ngspice rejected the netlist',
      SINGULAR_MATRIX:
        'The circuit matrix is singular: check for floating nodes, nodes connected only through capacitors or current sources, or loops of voltage sources/inductors',
      NON_CONVERGENCE: 'The simulation did not converge',
      TIMESTEP_TOO_SMALL: 'The simulation failed: timestep too small',
      TIMEOUT: 'The simulation exceeded its time limit',
      CANCELLED: 'The simulation was cancelled',
      OUTPUT_TOO_LARGE: 'The simulation output is too large: reduce the time range or increase the step',
      QUEUE_FULL: 'The simulation queue is full; retry later',
      ENGINE_ERROR: 'The simulation engine reported an error',
      JOB_NOT_FINISHED: 'The simulation has not finished yet',
      INTERNAL_ERROR: 'The simulation service had an internal error',
      CANCEL_FAILED: 'The simulation could not be cancelled',
    },
    singularNodes:
      'The circuit matrix is singular: check for floating nodes, nodes connected only through capacitors or current sources, or loops of voltage sources/inductors (ngspice reports: check node {nodes})',
    timeLimit: 'Simulation exceeded the {seconds} s time limit',
    cpuLimit: 'CPU time limit exceeded',
    outputLimit: 'Simulation output exceeds the {bytes} byte limit',
    resultTooLarge: 'Result is too large to store; reduce the time range or increase the step',
    engineMissing: 'ngspice is not available on the simulation server',
    serviceNotConfigured: 'Simulation service is not configured',
    serviceUnreachable: 'Simulation service is unreachable',
    engineStart: 'ngspice could not be started',
    engineSignal: 'ngspice was terminated by signal {signal}',
    noValidResult: 'ngspice did not produce a valid result',
    internal: 'Internal error while running the simulation',
    jobLost: 'The simulation service no longer has this job (it may have restarted)',
    submitFailed: 'Failed to submit the job',
    serviceShutDown: 'Simulation service shut down',
    cancelledBeforeStart: 'Cancelled before it started',
    jobCancelled: 'Job was cancelled',
  },
  /** Analog parts following a live logic run. */
  liveAnalog: {
    opStatus: 'Operating point {status}',
  },
  /** Logic (digital) simulation messages. */
  logicErrors: {
    crashed: 'Logic simulator crashed: {message}',
    noDigitalParts: 'There are no digital parts to simulate. Place logic gates, flip-flops or digital I/O from the library.',
    fixProblems: 'Fix the problems below before running the logic simulation',
    stopTime: 'Logic stop time',
    liveSpeed: 'Live speed',
    invalid: '{label}: {problem}',
    mustBePositive: 'must be greater than zero',
    /** Messages from the logic simulator (worker), by code. */
    worker: {
      OSCILLATION: 'Combinational loop does not settle: more than {limit} zero-delay updates at t = {time}',
      EVENT_LIMIT: 'Event budget of {limit} exceeded at t = {time} (runaway oscillation or a very fast clock)',
      MCU_BATCH_LIMIT:
        'With firmware running, a logic run is limited to {seconds} s of simulated time (every instruction is executed). Use a shorter stop time, or live mode.',
    },
    serialDropped: plural({ one: '[{count} bytes of serial output dropped]', other: '[{count} bytes of serial output dropped]' }),
  },
  /** Errors from parsing an engineering value ("10m", "1k"). */
  values: {
    empty: 'Value is empty',
    tooLong: 'Value is too long',
    unknownPrefix: 'Unknown prefix "{prefix}"',
    notANumber: '"{input}" is not a number',
    unexpected: 'Unexpected "{rest}" in "{input}"',
    unexpectedWithUnit: 'Unexpected "{rest}" in "{input}" (unit: {unit})',
    outOfRange: '"{input}" is out of range',
  },
};
