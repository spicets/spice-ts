import { describe, expect, it } from 'vitest';
import { parse } from './index.js';
import { simulate } from '../simulate.js';

const deck = (m: string, analysis = '.op') => `JFET numeric instance
Vd d 0 1
Vg g 0 -0.5
J1 d g 0 jm M=${m}
.model jm NJF(VTO=-2 BETA=2.5m)
${analysis}
.end`;

describe('JFET instance numeric parsing (#2776)', () => {
  it('public parse resolves embedded scale as ngspice INPevaluate', () => {
    expect(parse(deck('1k5')).toNetlist()).toMatch(/M=1000\b/i);
  });

  it('public OP agrees with ngspice and 1k rather than 1500', async () => {
    const embedded = (await simulate(deck('1k5'))).dc!.current('Vd');
    const scaled = (await simulate(deck('1k'))).dc!.current('Vd');
    const rkm = (await simulate(deck('1500'))).dc!.current('Vd');
    expect(Math.abs((embedded - -5) / -5)).toBeLessThanOrEqual(1e-5);
    expect(embedded).toBe(scaled);
    expect(Math.abs((rkm - -7.5) / -7.5)).toBeLessThanOrEqual(1e-5);
  });
});
