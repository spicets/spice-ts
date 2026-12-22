import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

// Self-authored test deck, MIT. Reference: ngspice-47, ngspice -b, numdgt=15.
const deck = (temperature: number, analysis: string) => `MES temperature test
Vdd supply 0 3
Vgg gate 0 -0.5
Rd supply drain 100
Z1 drain gate 0 mod
.model mod NMF (level=1)
.temp ${temperature}
${analysis}
.end
`;

describe('MES circuit temperature (#2985)', () => {
  it('accepts a nonnominal temperature through the public simulation API', async () => {
    const result = await simulate(deck(0, '.op'));
    expect(result.dc!.voltage('drain')).toBeCloseTo(2.612068965205034, 3);
  });
});
