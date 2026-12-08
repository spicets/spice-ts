import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

describe('top-level saved device vectors', () => {
  it('saves resistor current in a DC sweep without a control block', async () => {
    const result = await simulate(`DC divider
V1 in 0 0
R1 in out 1k
R2 out 0 1k
.save @r1[i]
.dc V1 0 2 1
.end`);
    expect([...result.dcSweep!.deviceVectors.get('@r1[i]')!]).toEqual([0, 0.0005, 0.001]);
  });
});
