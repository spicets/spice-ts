import { describe, expect, it } from 'vitest';
import { ParseError } from '../errors.js';
import { simulate } from '../simulate.js';
import { parse } from './index.js';

// Self-authored MIT test deck. See the #2967 evidence receipt.
const deck = (flags: string, polarity = 1) => `BJT OFF parity
VC c 0 ${5 * polarity}
VB b 0 ${0.7 * polarity}
Q1 c b 0 qm ${flags}
.model qm ${polarity === 1 ? 'npn' : 'pnp'}
.op
.print op i(VC)
.end`;

describe('BJT assigned OFF parity', () => {
  it.each(['OFF=0', 'OFF=1', 'off = 0', 'oFf = 1'])('rejects %s with element and line', flags => {
    let error: unknown;
    try {
      parse(deck(flags)).compile();
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(ParseError);
    if (!(error instanceof ParseError)) throw new Error('Expected ParseError');
    expect(error.line).toBe(4);
    expect(error.message).toMatch(/Q1\b/i);
  });

  it.each([1, -1])('preserves converged operating current for bare OFF at polarity %i', async polarity => {
    const baseline = (await simulate(deck('', polarity))).dc!.current('VC');
    expect(Math.abs(baseline)).toBeGreaterThan(1e-6);
    for (const flags of ['OFF', 'OFF OFF', 'off OfF']) {
      expect(() => parse(deck(flags, polarity)).compile()).not.toThrow();
      const current = (await simulate(deck(flags, polarity))).dc!.current('VC');
      expect(Math.abs(current - baseline)).toBeLessThanOrEqual(1e-12 + 1e-9 * Math.abs(baseline));
    }
  });
});
