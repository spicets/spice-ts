// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

describe('TABLE coordinate delimiters (#2859)', () => {
  it.each(['0 0 2 2', '(0,0), (2,2)'])('simulates %s', async coordinates => {
    const result = await simulate(`MIT TABLE\nV1 in 0 .5\nE1 out 0 TABLE {v(in)} = ${coordinates}\nR1 out 0 1k\n.op\n.end`);
    expect(result.dc!.voltage('out')).toBeCloseTo(.5, 9);
  });
});
