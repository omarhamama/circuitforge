/** Library messages for packages/component-library/src/analog-ics.ts (same shape as `library.components`). */
export const analogIcs = {
  nmos: {
    name: 'N-channel MOSFET',
    description:
      'Generic small-signal N-channel enhancement MOSFET (2N7000 / 2N7002 class): threshold ≈ 2 V, about 1.25 Ω on-resistance at VGS = 10 V. The body is tied to the source (body diode included).',
    simulationModel: 'SPICE M element (level 1, body tied to the source), 0 V sources measuring the drain and source currents',
    params: {
      vth: { label: 'Threshold voltage (VTO)', description: 'Gate–source voltage at which the channel starts to conduct.' },
      kp: { label: 'Transconductance parameter (KP)', description: 'Saturation current ID = KP/2 · (VGS − VTO)² · (1 + λ·VDS).' },
      lambda: { label: 'Channel-length modulation (λ)' },
    },
  },
  pmos: {
    name: 'P-channel MOSFET',
    description:
      'Generic small-signal P-channel enhancement MOSFET (BSS84 class): threshold ≈ −1.7 V, about 6 Ω on-resistance at VGS = −5 V. The body is tied to the source (body diode included).',
    simulationModel: 'SPICE M element (level 1, body tied to the source), 0 V sources measuring the drain and source currents',
    params: {
      vth: { label: 'Threshold voltage (VTO)', description: 'Gate–source voltage at which the channel starts to conduct (negative for a P-channel MOSFET).' },
      kp: { label: 'Transconductance parameter (KP)', description: 'Saturation current ID = KP/2 · (VGS − VTO)² · (1 + λ·VDS).' },
      lambda: { label: 'Channel-length modulation (λ)' },
    },
  },
  opamp: {
    name: 'Operational amplifier',
    description:
      'Generic single op-amp macromodel: finite open-loop gain (default 100 dB), one dominant pole (default 1 MHz gain-bandwidth), input and output resistance, and an output that stays the headroom away from each supply rail. Draws about 1 mA from the supplies; the load current comes from V+ or V−. Slew rate, offset, bias currents, input common-mode limits and output current limiting are not modeled.',
    simulationModel:
      'Macromodel from SPICE primitives: input resistance, VCVS gain stage with one RC pole referenced to mid-supply, diode clamps at the supply rails minus the headroom, and a class-AB output stage powered from V+ and V−',
    params: {
      gain: { label: 'Open-loop gain' },
      gbw: { label: 'Gain-bandwidth product' },
      rin: { label: 'Input resistance', description: 'Differential resistance between IN+ and IN−.' },
      rout: { label: 'Output resistance', description: 'Open-loop output resistance.' },
      headroom: { label: 'Output headroom', description: 'How close the output gets to each supply rail: it swings between V− + headroom and V+ − headroom (less under load).' },
    },
  },
  regulator_78xx: {
    name: 'Linear regulator (78xx)',
    description:
      'Fixed positive linear voltage regulator of the 78xx type (e.g. 7805). Needs about 2 V more at the input than the output voltage (dropout ≈ 2 V at 1 A); with less, the output follows the input minus the dropout. About 5 mA flows out of GND; the output current limits near 2.3 A. No thermal shutdown or temperature drift is modeled.',
    simulationModel:
      'Macromodel from SPICE primitives: 1.25 V reference, VCVS error amplifier with a shunt transistor, PNP drive current source, NPN Darlington pass transistor with current limiting, output divider; 0 V sources measure the pin currents',
    params: {
      voltage: { label: 'Output voltage' },
    },
    options: {
      voltage: { '3.3': '3.3 V', '5': '5 V', '9': '9 V', '12': '12 V' },
    },
  },
};
