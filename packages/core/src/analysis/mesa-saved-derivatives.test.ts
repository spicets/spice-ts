import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

// Self-authored MIT circuit. Reference: ngspice-47, nominal OP.
const deck = `MESA derivatives
Vd d 0 1
Vg g 0 -0.5
Z1 d g 0 mod l=1u w=20u
.model mod nmf level=2
.options reltol=1e-10 abstol=1e-14 vntol=1e-12
.save @Z1[GM] @z1[gds]
.op
.end`;

describe('MESA saved derivatives', () => {
  it('saves native nominal OP derivatives', async () => {
    const result = await simulate(deck);
    for (const [key, expected] of [['gm', 2.134882918284593e-3], ['gds', 2.372524630160349e-4]] as const) {
      const actual = result.dc!.deviceVectors.get(`@z1[${key}]`)?.[0];
      expect(actual).toBeDefined();
      expect(Math.abs(actual! - expected)).toBeLessThanOrEqual(expected * 1e-4);
    }
  });
});
