/** Library messages for packages/component-library/src/logic-ics.ts (same shape as `library.components`). */
export const logicIcs = {
  decoder_74hc138: {
    name: '74HC138 3-to-8 decoder',
    description:
      '3-to-8 line decoder/demultiplexer (74HC138). While enabled (E1 and E2 low, E3 high), the output Y0–Y7 selected by A2 A1 A0 goes low and the others stay high; otherwise all outputs are high. Outputs and E1, E2 are active low; unconnected enables are enabled. Typical delay at 5 V (TI CD74HC138, 15 pF): 13 ns from address to output; the enables are modelled with the same delay.',
    logicModel: 'Gate-level 4-state model: input buffers and inverters (4 ns) feeding eight 6-input NAND gates (9 ns)',
  },
  bcd_decoder_74hc4511: {
    name: '74HC4511 BCD to 7-segment decoder',
    description:
      'BCD to 7-segment latch/decoder/driver (74HC4511). Segment outputs a–g are active high, for a common-cathode display (wire them straight to the seven-segment display). D0 is the least significant bit; codes 10–15 blank the display, and 6 and 9 are shown without tails. LT low lights every segment, BI low blanks the display, and LE high holds the digit present when LE went high. Unconnected LE is transparent; unconnected BI and LT are inactive. Typical delays at 5 V (TI CD74HC4511, 15 pF): data 25 ns, LE 23 ns, BI 18 ns, LT 13 ns.',
    logicModel: 'Gate-level 4-state model: input buffers, four transparent latches (unknown until loaded), a BCD minterm decoder, and blanking and lamp-test gates',
  },
  shift_register_74hc595: {
    name: '74HC595 shift register',
    description:
      "8-bit serial-in shift register with output latches (74HC595). Each rising SRCLK shifts SER into the first stage (QH' is the last stage, for chaining the next 595); a rising RCLK copies the shift register into the latches, which drive QA–QH while OE is low (high impedance while OE is high). SRCLR low clears the shift register. Unconnected SRCLR is inactive and unconnected OE enables the outputs. Typical delays (TI SN74HC595, 4.5 V, 50 pF): SRCLK to QH' 17 ns, RCLK to QA–QH 17 ns, OE to outputs 15 ns.",
    logicModel: '4-state model: 8 shift flip-flops (rising SRCLK, async clear), 8 storage flip-flops (rising RCLK) and 8 tri-state output buffers',
    params: {
      initial: { label: 'Power-up state', description: 'Contents of the shift register and the output latches at power-up.' },
    },
    options: {
      initial: { '0': '0 (cleared)', X: 'Unknown (X) until shifted in or cleared' },
    },
  },
  adder_74hc283: {
    name: '74HC283 4-bit adder',
    description:
      '4-bit binary full adder with fast carry (74HC283): Σ1–Σ4 with carry out C4 is A + B + C0, where A1, B1 and Σ1 are the least significant bits. Chain adders by wiring C4 to the next C0. Unconnected C0 is 0. Typical delays at 5 V (TI CD74HC283, 15 pF): C0 to Σ 13–19 ns, A/B to Σ 18 ns, to C4 16 ns.',
    logicModel: 'Gate-level 4-state model: propagate (XOR) and generate (AND) gates, two-level carry lookahead, and sum XOR gates',
  },
  mux_74hc157: {
    name: '74HC157 quad 2-input multiplexer',
    description:
      'Quad 2-input multiplexer with common select and enable (74HC157): each output nY follows nI0 while S is low and nI1 while S is high. E is active low: E high forces every output low, and an unconnected E is enabled. Typical delays at 5 V (TI CD74HC157, 15 pF): data 10 ns, E 11 ns, S 12 ns.',
    logicModel: 'Gate-level 4-state model: select and enable inverters (2 ns, 1 ns), AND gates (4 ns) and OR gates (6 ns)',
  },
};
