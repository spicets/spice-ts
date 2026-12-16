import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

// Self-authored MIT test. ngspice-47 provenance and license: benchmarks/SOURCES.md.
describe('native POLY coefficient literals', () => {
  it('reads embedded-looking and exponent-plus-scale coefficients at the card boundary', async () => {
    const result = await simulate(['native poly', 'v1 in 0 1',
      'e1 out 0 poly(1) in 0 0 4k7', 'r1 out 0 1k', '.op', '.end'].join('\n'));
    expect(result.dc!.voltage('out')).toBeCloseTo(4000, 9);
  });
});
