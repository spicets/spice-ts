import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

describe('resistor model T_REL_LOCAL', () => {
  it('warns and ignores the unsupported parameter', async () => {
    const result = await simulate(`resistor local temperature
V1 n 0 1
R1 n 0 RM
.model RM R (R=1000 TC1=0.01 T_REL_LOCAL=50)
.temp 27
.op
.end
`);
    expect(result.dc!.current('V1')).toBeCloseTo(-0.001, 12);
    expect(result.warnings.some(w => w.type === 'parse' && /RM/i.test(w.message)
      && /unrecognized parameter \(t_rel_local\) - ignored/i.test(w.message))).toBe(true);
  });
});
