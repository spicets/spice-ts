import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parse } from './index.js';

const deck = readFileSync(new URL('../../../../benchmarks/ac-native-literals/rc.cir', import.meta.url), 'utf8');
const oracle = [
  [1000, 0.7169568003248978, -0.4504772433683887],
  [2000, 0.3877266367391515, -0.48723166143231855],
  [3000, 0.21963262740800574, -0.4139977492521691],
];

describe('AC native frequency literals (#2827)', () => {
  it('matches ngspice full precision RC response', async () => {
    const ac = (await simulate(deck)).ac!;
    expect([...ac.frequencies]).toEqual(oracle.map(row => row[0]));
    const voltage = ac.voltage('out');
    const errors = oracle.map(([, re, im], i) => {
      const { magnitude, phase } = voltage[i];
      const radians = phase * Math.PI / 180;
      return Math.hypot(magnitude * Math.cos(radians) - re, magnitude * Math.sin(radians) - im);
    });
    console.info('complex errors', errors, 'max', Math.max(...errors), 'rms', Math.sqrt(errors.reduce((a, b) => a + b * b, 0) / errors.length));
    for (const error of errors) expect(error).toBeLessThanOrEqual(1e-9);
  });

  it.each([
    ['1e+3', 1000], ['1e-3', 0.001], ['1k', 1000], ['1k5', 1000],
    ['3Meg9', 3e6], ['2.5m', 0.0025], ['10Hz', 10], ['1kHz', 1000],
    ['{f*2}', 2000],
  ])('parses %s as %s in both frequency bounds', (literal, value) => {
    const parsed = parse(`test\n.param f=1k\nR1 x 0 1k\n.ac lin 2 ${literal} ${literal}\n.end`).compile();
    expect(parsed.analyses[0]).toEqual({ type: 'ac', variation: 'lin', points: 2, startFreq: value, stopFreq: value });
  });

  it.each(['bad', '1e999', '1+2', '1.2.3'])('rejects invalid frequency %s with a structured error', literal => {
    expect(() => parse(`test\nR1 x 0 1k\n.ac lin 2 ${literal} 10\n.end`)).toThrow(expect.objectContaining({ code: 'PARSE_ERROR', line: 3 }));
  });

  it('retains positional resistor RKM values', async () => {
    const result = await simulate('test\nV1 in 0 3\nR1 in out 1k5\nR2 out 0 1k\n.op\n.end');
    expect(result.dc!.voltage('out')).toBeCloseTo(1.2, 10);
  });
});
