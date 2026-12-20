import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parse } from './index.js';

// Self-authored MIT deck. Native evidence is recorded in issue #2973.
const deck = (flags: string) => `MOS OFF parity
Vd d 0 1
Vg g 0 2
M1 d g 0 0 NM L=1u ${flags} W=10u
.model NM NMOS(LEVEL=1 VTO=0.7 KP=100u)
.op
.end`;

describe('MOS assigned OFF admission', () => {
  it('rejects OFF=1 on the public parse and simulation paths', async () => {
    const text = deck('OFF=1');
    const error = { code: 'PARSE_ERROR', line: 4, context: 'M1 d g 0 0 NM L=1u OFF=1 W=10u', message: expect.stringMatching(/M1.*OFF|OFF.*M1/i) };
    expect(() => parse(text)).toThrowError(expect.objectContaining(error));
    await expect(simulate(text)).rejects.toMatchObject(error);
  });
});
