import { describe, expect, it } from 'vitest';
import { parse } from './index.js';
import { simulate } from '../simulate.js';

const deck = (value: string) => `options temp native numeric
V1 in 0 1
R1 in 0 1k tc1=0.001
R2 t 0 {1000+temper}
.options temp=${value}
.op
.end
`;

describe('.options TEMP native numeric literals (#2818)', () => {
  it('uses the native scale prefix for circuit temperature and TEMPER', async () => {
    const circuit = parse(deck('1k5'));
    expect(circuit.temperature).toBe(1000);
    expect(circuit.toNetlist()).toMatch(/R2 t 0 2000/i);
    const actual = (await simulate(deck('1k5'))).dc!.current('V1');
    const explicit = (await simulate(deck('1000'))).dc!.current('V1');
    expect(actual).toBe(explicit);
    expect(Math.abs((actual - -5.06842e-4) / -5.06842e-4)).toBeLessThanOrEqual(1e-6);
  });
});
