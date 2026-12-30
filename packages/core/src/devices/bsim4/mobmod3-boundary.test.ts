import { describe, expect, it } from 'vitest';
import { simulate } from '../../simulate.js';
import { setupBsim4Model } from './setup.js';

const deck = (analysis: string) => `BSIM4 mode 3 boundary\n.model DUT NMOS LEVEL=54 VERSION=4.8.2 MOBMOD=3\nVd d 0 0.7\nVg g 0 1.1\nM1 d g 0 0 DUT L=1u W=4u\n${analysis}\n.end\n`;

describe('BSIM4 mode 3 static boundary', () => {
  it('accepts OP', async () => {
    await expect(simulate(deck('.op'))).resolves.toBeDefined();
  });
  it.each(['.ac lin 2 1k 2k', '.tran 1n 2n', '.noise v(d) Vg dec 2 1k 10k'])('rejects %s', async analysis => {
    await expect(simulate(deck(analysis))).rejects.toThrow('MOBMOD=3 is supported only in OP/DC');
  });
  it('retains the default and rejects invalid selectors', () => {
    expect(setupBsim4Model({}).values.mobmod).toBe(0);
    for (const mobmod of [-1, 6, 7, 1.5]) expect(() => setupBsim4Model({ mobmod })).toThrow();
  });
});
