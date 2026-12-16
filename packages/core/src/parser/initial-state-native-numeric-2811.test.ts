import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parse } from './index.js';

// MIT. ngspice-47: ngspice -n -b <deck> using this exact circuit.
const deck = (value: string) => `Initial state literal probe MIT
R1 x 0 1k
C1 x 0 1u
.ic V(x)=${value}
.tran 1n 2n uic
.print tran v(x)
.end`;

describe('initial-state native literals (#2811)', () => {
  it('matches ngspice UIC decay for 1k5 and explicit 1000', async () => {
    expect(parse(deck('1k5')).compile().initialConditions).toEqual([{ node: 'x', value: 1000 }]);
    const actual = (await simulate(deck('1k5'))).transient!;
    const explicit = (await simulate(deck('1000'))).transient!;
    const voltages = actual.voltage('x');
    const expected = explicit.voltage('x');
    expect([...actual.time]).toEqual([...explicit.time]);
    for (let i = 0; i < voltages.length; i++) expect(voltages[i]).toBeCloseTo(expected[i], 8);
    // Native .print tran values interpolated at these four times (relative tolerance 1e-5).
    for (const [time, oracle] of [[2e-13, 1000], [1e-9, 999.999], [1.5e-9, 999.9985], [2e-9, 999.998]]) {
      let i = 0;
      while (i + 1 < actual.time.length && actual.time[i + 1] < time) i++;
      const dt = actual.time[i + 1] - actual.time[i];
      const v = time === actual.time[i] ? voltages[i] : voltages[i] + (voltages[i + 1] - voltages[i]) * (time - actual.time[i]) / dt;
      expect(Math.abs(v - oracle) / Math.abs(oracle)).toBeLessThanOrEqual(1e-5);
    }
  });

  it.each(['ic', 'nodeset'] as const)('compiles native %s voltage literals and keeps resolved numparam values', kind => {
    const inputs: [string, number][] = [
      ['1k5', 1000], ['-2K7', -2000], ['+3Meg9', 3e6], ['1e-3', 1e-3],
      ['-2.5e2', -250], ['2.5m', 0.0025], ['4', 4], ['{v*1.5}', 1500],
    ];
    for (const [literal, value] of inputs) {
      const state = parse(`test\n.param v=1k\nR1 x 0 1k\n.${kind} V(x)=${literal}\n.op\n.end`).compile();
      expect(kind === 'ic' ? state.initialConditions : state.nodeSets).toEqual([{ node: 'x', value }]);
    }
  });

  // ngspice-47 inppas3.c:80 and :104 sends nodeset through INPevaluate.
  // https://github.com/ngspice/ngspice/blob/ngspice-47/src/spicelib/parser/inppas3.c
  it('compiles nodeset as its native explicit equivalent without forcing OP', async () => {
    const state = (literal: string) => parse(`test\nR1 x 0 1k\n.nodeset V(x)=${literal}\n.op\n.end`).compile().nodeSets;
    expect(state('1k5')).toEqual(state('1000'));
    expect(state('1k5')).toEqual([{ node: 'x', value: 1000 }]);
    const result = await simulate('Nodeset probe MIT\nV1 in 0 2\nR1 in x 1k\nR2 x 0 1k\n.nodeset V(x)=1k5\n.op\n.print op v(x)\n.end');
    expect(result.dc!.voltage('x')).toBeCloseTo(1, 8);
  });

  it.each(['ic', 'nodeset'].flatMap(kind =>
    ['1d-3', '1d+3', '1D-3', '1D+3'].map(literal => [kind, literal]),
  ))('rejects .%s signed D exponent %s with a line-aware error', (kind, literal) => {
    expect(() => parse(`test\nR1 x 0 1k\n.${kind} V(x)=${literal}\n.op\n.end`))
      .toThrow(expect.objectContaining({ code: 'PARSE_ERROR', line: 3 }));
  });

  it.each(['ic', 'nodeset'].flatMap(kind =>
    ['1+2', '1-2', '1*2', '1/2', '1k+2', '1e-3+2'].map(literal => [kind, literal]),
  ))('rejects .%s operator tail %s with a line-aware error', (kind, literal) => {
    expect(() => parse(`test\nR1 x 0 1k\n.${kind} V(x)=${literal}\n.op\n.end`).compile())
      .toThrow(expect.objectContaining({ code: 'PARSE_ERROR', line: 3 }));
  });

  it.each(['ic', 'nodeset'].flatMap(kind =>
    ['1e3.5', '1.2.3', '.5.2'].map(literal => [kind, literal]),
  ))('rejects .%s malformed numeric tail %s with a line-aware error', (kind, literal) => {
    expect(() => parse(`test\nR1 x 0 1k\n.${kind} V(x)=${literal}\n.op\n.end`).compile())
      .toThrow(expect.objectContaining({ code: 'PARSE_ERROR', line: 3 }));
  });

  it.each(['ic', 'nodeset'])('rejects malformed or nonfinite %s values with line-aware errors', kind => {
    for (const literal of ['bad', '1e999']) {
      expect(() => parse(`test\nR1 x 0 1k\n.${kind} V(x)=${literal}\n.op\n.end`))
        .toThrow(expect.objectContaining({ code: 'PARSE_ERROR', line: 3 }));
    }
  });
});
