// SPDX-License-Identifier: MIT
// Self-authored deck. Native oracle: ngspice-47, ngspice -b -r out.raw deck.cir.
import { describe, expect, it } from 'vitest';
import { parse } from './index.js';
import { simulate } from '../simulate.js';
import { mapProtocolErrorV1 } from '../protocol/adapter.js';

const deck = (ic: string, analysis = '.op') => `LTRA IC operating point
V1 in 0 1
R1 out 0 50
O1 in 0 out 0 tx ${ic}
.model tx LTRA R=1 L=1u G=0 C=1n LEN=1
${analysis}
.end`;

describe('LTRA IC operating point', () => {
  it('accepts native IC without clamping the operating point', async () => {
    const result = await simulate(deck('IC=4,0.04,3,0.03'));
    expect(result.dc!.voltage('out')).toBeCloseTo(0.9803921568627451, 7);
    expect(result.dc!.current('V1')).toBeCloseTo(-0.0196078431372549, 9);
  });

  it('preserves OP and DC sweep values independently of IC hints', async () => {
    const result = (await simulate(deck('IC=-1m,+2u,3,-4', '.dc V1 -1 1 1'))).dcSweep!;
    const voltages = [-0.9803921568627451, 0, 0.9803921568627451];
    const currents = [0.0196078431372549, 0, -0.0196078431372549];
    for (let i = 0; i < 3; i++) {
      expect(Math.abs(result.voltage('out')[i] - voltages[i])).toBeLessThan(1e-10 + 1e-6 * Math.abs(voltages[i]));
      expect(Math.abs(result.current('V1')[i] - currents[i])).toBeLessThan(1e-10 + 1e-6 * Math.abs(currents[i]));
    }
  });

  it.each([
    ['IC=1', 'IC=1,0,0,0'],
    ['IC=1,2', 'IC=1,2,0,0'],
    ['IC=1,2,3', 'IC=1,2,3,0'],
    ['IC 1 2 3 4', 'IC=1,2,3,4'],
    ['IC=-1m,+2u,3,-4', 'IC=-0.001,0.000002,3,-4'],
    ['IC=4,0.04,3,0.03 IC=1', 'IC=1,0.04,3,0.03'],
  ])('round-trips %s', (ic, expected) => {
    const serialized = parse(deck(ic)).toNetlist();
    expect(serialized).toContain(expected);
    expect(parse(serialized).toNetlist()).toContain(expected);
  });

  it('retains the hint inside an expanded subcircuit', async () => {
    const source = `LTRA subcircuit
V1 in 0 1
R1 out 0 50
X1 in out cell
.subckt cell a b
O1 a 0 b 0 tx IC=4,0.04,3,0.03
.ends
.model tx LTRA R=1 L=1u G=0 C=1n LEN=1
.op
.end`;
    const serialized = parse(source).toNetlist();
    expect(serialized).toContain('IC=4,0.04,3,0.03');
    expect((await simulate(serialized)).dc!.voltage('out')).toBeCloseTo(0.9803921568627451, 7);
    expect(() => parse(source.replace('.op', '.tran 1n 2n UIC')).compile()).toThrowError(expect.objectContaining({ code: 'UNSUPPORTED_FEATURE' }));
  });

  it.each(['IC=', 'IC=bad', 'IC=1e999', 'IC=1,2,3,4,5', 'FOO=1', 'IC=1 Z0 50'])('reports structured parse error for %s', ic => {
    expect(() => parse(deck(ic))).toThrowError(expect.objectContaining({
      name: 'ParseError', line: 4, context: expect.stringContaining('O1'),
    }));
  });

  it('rejects UIC rather than silently discarding the hints', () => {
    expect(() => parse(deck('IC=1,2,3,4', '.tran 1n 2n UIC')).compile())
      .toThrowError(expect.objectContaining({ code: 'UNSUPPORTED_FEATURE' }));
  });
  it('maps UIC rejection to the public unsupported-feature protocol code', () => {
    try {
      parse(deck('IC=1', '.tran 1n 2n UIC')).compile();
      expect.fail('expected rejection');
    } catch (error) {
      expect(mapProtocolErrorV1(error)).toMatchObject({ code: 'UNSUPPORTED_FEATURE' });
    }
  });
});
