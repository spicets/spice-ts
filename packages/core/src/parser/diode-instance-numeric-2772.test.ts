import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parse } from './index.js';

const deck = (field: string) => `diode numeric
V1 x 0 0.6
D1 x 0 dm ${field}
.model dm D(IS=1e-14)
.op
.end`;

describe('diode instance numbers (#2772)', () => {
  it('uses native suffix semantics for named M in the public API', async () => {
    expect(() => parse(deck('M=1k5'))).not.toThrow();
    const actual = (await simulate(deck('M=1k5'))).dc!.current('V1');
    const expected = (await simulate(deck('M=1000'))).dc!.current('V1');
    expect(Math.abs(actual - expected)).toBeLessThanOrEqual(Math.max(1e-12, 1e-5 * Math.abs(expected)));
  });
});
