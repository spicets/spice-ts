import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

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
    console.info('complex errors', errors, 'max', Math.max(...errors), 'rms', Math.sqrt(errors.reduce ( (a, b) => a + b * b, 0) / errors.length));
    for (const error of errors) expect(error).toBeLessThanOrEqual(1e-9);
  });
});
