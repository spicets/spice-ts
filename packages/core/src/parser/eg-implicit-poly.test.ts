import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parse } from './index.js';
import { ParseError } from '../errors.js';

// Self-authored MIT deck, also run unchanged with ngspice-47 -b.
const oracleDeck = `implicit E G polynomial
V0 in0 0 -2
V1 in1 0 -1
V2 in2 0 0
V3 in3 0 1
V4 in4 0 2
E0 e0 0 in0 0 1 2 0.5
E1 e1 0 in1 0 1 2 0.5
E2 e2 0 in2 0 1 2 0.5
E3 e3 0 in3 0 1 2 0.5
E4 e4 0 in4 0 1 2 0.5
G0 0 g0 in0 0 1m 2m 0.5m
G1 0 g1 in1 0 1m 2m 0.5m
G2 0 g2 in2 0 1m 2m 0.5m
G3 0 g3 in3 0 1m 2m 0.5m
G4 0 g4 in4 0 1m 2m 0.5m
R0 e0 0 1k
R1 e1 0 1k
R2 e2 0 1k
R3 e3 0 1k
R4 e4 0 1k
R5 g0 0 1k
R6 g1 0 1k
R7 g2 0 1k
R8 g3 0 1k
R9 g4 0 1k
Erev 0 er in4 0 1 2 0.5
Grev gr 0 0 in4 1m 2m 0.5m
Rer er 0 1k
Rgr gr 0 1k
Em em 0 in4 0 1 2 0.5 m=2
Gm 0 gm in4 0 1m 2m 0.5m m=2
Rem em 0 1k
Rgm gm 0 1k
.op
.end`;

describe('implicit E/G polynomial coefficients', () => {
  it.each([
    'E1 out 0 in 0 2 3',
    'G1 0 out in 0 2m 3m',
  ])('evaluates %s', async source => {
    const result = await simulate(['implicit polynomial', 'V1 in 0 2', source, 'Rout out 0 1k', '.op', '.end'].join('\n'));
    expect(Math.abs(result.dc!.voltage('out') - 8)).toBeLessThanOrEqual(1e-9);
  });

  it('matches ngspice for quadratic controls, orientation and multipliers', async () => {
    const result = await simulate(oracleDeck);
    const expected = [-1, -0.5, 1, 3.5, 7];
    for (const [i, value] of expected.entries()) {
      expect(result.dc!.voltage(`e${i}`)).toBeCloseTo(value, 9);
      expect(result.dc!.voltage(`g${i}`)).toBeCloseTo(value, 9);
    }
    expect(result.dc!.voltage('er')).toBeCloseTo(-7, 9);
    expect(result.dc!.voltage('gr')).toBeCloseTo(1, 9);
    expect(result.dc!.voltage('em')).toBeCloseTo(7, 9);
    expect(result.dc!.voltage('gm')).toBeCloseTo(14, 9);
  });

  it('leaves single-gain sources linear', async () => {
    const result = await simulate('linear\nV1 in 0 2\nE1 e 0 in 0 3\nG1 0 g in 0 3m\nRe e 0 1k\nRg g 0 1k\n.op\n.end');
    expect(result.dc!.voltage('e')).toBeCloseTo(6, 9);
    expect(result.dc!.voltage('g')).toBeCloseTo(6, 9);
  });

  it('resolves subcircuit coefficient expressions after translation', async () => {
    const result = await simulate('subckt\n.subckt cell in out params: gain=3\nE1 out 0 in 0 2 2*{gain}\n.ends\nV1 in 0 2\nX1 in out cell gain=4\nR1 out 0 1k\n.op\n.end');
    expect(result.dc!.voltage('out')).toBeCloseTo(18, 9);
  });

  it.each([
    ['E1 out 0 in 0 2 {gain==3?4:5}', 12],
    ['G1 0 out in 0 2m {gain==3?4m:5m}', 12],
  ])('handles comparison expressions in subcircuit coefficients on %s', async (source, expected) => {
    const result = await simulate(`subckt\n.subckt cell in out params: gain=4\n${source}\n.ends\nV1 in 0 2\nX1 in out cell\nR1 out 0 1k\n.op\n.end`);
    expect(result.dc!.voltage('out')).toBeCloseTo(expected, 9);
  });

  it('leaves F and H linear sources unchanged', async () => {
    const result = await simulate('current controlled\nV1 in 0 1\nR1 in 0 1k\nF1 0 f V1 2\nH1 h 0 V1 1k\nRf f 0 1k\nRh h 0 1k\n.op\n.end');
    expect(result.dc!.voltage('f')).toBeCloseTo(-2, 9);
    expect(result.dc!.voltage('h')).toBeCloseTo(-1, 9);
  });

  it.each(['E1 out 0 in 0 2 3 bogus=1', 'G1 0 out in 0 2m 3m bogus=1'])('rejects unknown subcircuit fields on %s', async source => {
    await expect(simulate(`invalid\n.subckt cell in out\n${source}\n.ends\nV1 in 0 2\nX1 in out cell\nR1 out 0 1k\n.op\n.end`)).rejects.toThrow(/bogus/);
  });

  it.each(['E1 out 0 in 0 2 bogus', 'G1 out 0 in 0 2m bogus', 'E1 out 0 in 0 2 3 bogus=1', 'G1 out 0 in 0 2m 3m bogus=1'])('reports invalid extra coefficients on %s', source => {
    try {
      parse(`invalid\n${source}\n.end`);
      expect.fail('expected a ParseError');
    } catch (error) {
      expect(error).toBeInstanceOf(ParseError);
      expect(String(error)).toContain('line 2');
      expect(String(error)).toContain(source.split(' ')[0]);
      expect(String(error)).toContain('bogus');
    }
  });
});
