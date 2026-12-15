import { describe, expect, it } from 'vitest';
import { parse } from './index.js';
import { simulate } from '../simulate.js';

const deck = (m: string) => `Resistor instance numeric
V1 n 0 1
R1 n 0 1k M=${m}
.op
.end`;

describe('resistor native instance numeric values (#2778)', () => {
  it('public parse uses the native scale rather than RKM for M', () => {
    expect(parse(deck('1k5')).toNetlist()).toMatch(/M=1000\b/i);
  });

  it('public OP matches ngspice and M=1k, not M=1500', async () => {
    const embedded = (await simulate(deck('1k5'))).dc!.current('V1');
    const plain = (await simulate(deck('1k'))).dc!.current('V1');
    const rkm = (await simulate(deck('1500'))).dc!.current('V1');
    expect(Math.abs((embedded - -1) / -1)).toBeLessThanOrEqual(1e-5);
    expect(embedded).toBe(plain);
    expect(Math.abs((rkm - -1.5) / -1.5)).toBeLessThanOrEqual(1e-5);
  });
});
