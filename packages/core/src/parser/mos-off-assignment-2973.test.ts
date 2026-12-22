import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parse } from './index.js';
import { parseMOSInstanceParams } from './mos-instance-parser.js';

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
  it.each(['OFF=0', 'off=1', 'oFf = 2', 'OFF=-1', 'OFF=foo'])('rejects assigned flag %s', async flags => {
    const text = deck(flags);
    expect(() => parse(text)).toThrowError(expect.objectContaining({ code: 'PARSE_ERROR', line: 4, message: expect.stringMatching(/M1.*OFF|OFF.*M1/i) }));
    await expect(simulate(text)).rejects.toMatchObject({ code: 'PARSE_ERROR', line: 4 });
  });

  it('rejects assigned OFF in a subcircuit with source context', async () => {
    const text = `MOS subcircuit\nVd d 0 1\nVg g 0 2\n.subckt cell d g\nM1 d g 0 0 NM L=1u off=0 W=10u\n.ends cell\nX1 d g cell\n.model NM NMOS(LEVEL=1 VTO=0.7 KP=100u)\n.op\n.end`;
    await expect(simulate(text)).rejects.toMatchObject({ code: 'PARSE_ERROR', line: 5, context: 'M1 d g 0 0 NM L=1u off=0 W=10u', message: expect.stringMatching(/OFF.*M1/i) });
  });

  it('preserves the shared Z numeric parser and MOS extensions', () => {
    expect(parseMOSInstanceParams(['Z1', 'd', 'g', 's', 'mod', 'OFF=1', 'W=1u5'], 5)).toEqual({ OFF: 1, W: 1e-6 });
    expect(() => parse(deck('OFF THERMAL off TEMP=27 M=2'))).not.toThrow();
  });
});

const referenceDeck = (flags: string, polarity: number, mode: 'op' | 'dc') => `MOS OFF parity
Vd d 0 ${polarity}
Vg g 0 ${2 * polarity}
M1 d g 0 0 NM L=1u ${flags} W=10u
.model NM ${polarity === 1 ? 'NMOS' : 'PMOS'}(LEVEL=1 VTO=${0.7 * polarity} KP=100u)
${mode === 'op' ? '.op' : `.dc Vd ${0.5 * polarity} ${2 * polarity} ${0.5 * polarity}`}
.print ${mode} i(Vd)
.end`;

const close = (actual: number, expected: number) => {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(1e-10 + 1e-6 * Math.abs(expected));
};

describe('bare MOS OFF native parity', () => {
  for (const polarity of [1, -1]) {
    for (const flags of ['OFF', 'off OFF']) {
      it(`matches ngspice OP and DC for polarity ${polarity}, ${flags}`, async () => {
        close((await simulate(referenceDeck(flags, polarity, 'op'))).dc!.current('Vd'), -polarity * 0.0008);
        const currents = (await simulate(referenceDeck(flags, polarity, 'dc'))).dcSweep!.current('Vd');
        expect(currents).toHaveLength(4);
        for (const [i, expected] of [0.000525, 0.0008, 0.000845, 0.000845].entries()) {
          close(currents[i], -polarity * expected);
        }
      });
    }
  }
});
