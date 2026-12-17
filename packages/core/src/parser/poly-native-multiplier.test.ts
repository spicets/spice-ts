import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parse } from './index.js';
import { ParseError } from '../errors.js';

// Self-authored MIT deck; ngspice-47 license and provenance: benchmarks/SOURCES.md.
describe('native POLY multipliers', () => {
  it('uses the native scale rather than RKM notation', async () => {
    const result = await simulate('poly multiplier\nv1 in 0 1\ng1 out 0 poly(1) in 0 0 1 m=1k5\nr1 out 0 1\n.op\n.end');
    expect(result.dc!.voltage('out')).toBeCloseTo(-1000, 9);
  });

  it('reports the original POLY card for a nonfinite multiplier', () => {
    const card = 'g1 out 0 poly(1) in 0 0 1 m=1e999';
    try {
      parse(`invalid\nv1 in 0 1\n${card}\nr1 out 0 1\n.op\n.end`);
      expect.fail('expected a parse error');
    } catch (error) {
      expect(error).toBeInstanceOf(ParseError);
      expect(error).toMatchObject({ line: 3, context: card });
    }
  });
});
