import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parse } from './index.js';

// Self-authored MIT test deck.
const deck = (params: string) => `MOS assignment
Vd d 0 1
Vg g 0 2
M1 d g 0 0 NM ${params}
.model NM NMOS(LEVEL=1 VTO=0.7 KP=100u)
.op
.end`;

describe('unknown MOS instance assignments', () => {
  it('rejects unknown assignments on public parse and simulation', async () => {
    const text = deck('L=1u W=10u TYPO=7');
    const error = { code: 'PARSE_ERROR', line: 4, context: 'M1 d g 0 0 NM L=1u W=10u TYPO=7', message: expect.stringMatching(/M1.*TYPO|TYPO.*M1/i) };
    expect(() => parse(text)).toThrowError(expect.objectContaining(error));
    await expect(simulate(text)).rejects.toMatchObject(error);
  });

  it('rejects unknown assignments in subcircuits with the original source context', async () => {
    const text = `MOS subcircuit
Vd d 0 1
Vg g 0 2
.subckt amp d g
M1 d g 0 0 NM L=1u TYPO=7 W=10u
.ends amp
X1 d g amp
.model NM NMOS(LEVEL=1 VTO=0.7 KP=100u)
.op
.end`;
    await expect(simulate(text)).rejects.toMatchObject({
      code: 'PARSE_ERROR', line: 5, context: 'M1 d g 0 0 NM L=1u TYPO=7 W=10u',
      message: expect.stringMatching(/M1.*TYPO|TYPO.*M1/i),
    });
  });
});
