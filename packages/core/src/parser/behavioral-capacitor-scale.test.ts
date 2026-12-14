import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { ParseError } from '../errors.js';
import { preprocess } from './preprocessor.js';

// Self-authored MIT decks. ngspice-47 (BSD-3-Clause), pinned source:
// https://github.com/ngspice/ngspice/blob/a80f6e3e95d51534905b1f23410a951802666656/src/frontend/inpcom.c#L6910-L6995
// ngspice -b <deck> with .control: set numdgt=15; tran 10u 100u;
// linearize i(v1); print i(v1). All cases yielded the same values below.
const cards = [
  'C1 a 0 C={1u*(1+v(a))}',
  'C1 a 0 C={1u*(1+v(a))} scale=1',
  "C1 a 0 C='1u*(1+v(a))' SCALE=2",
  'C1 a 0 C={1u*(1+v(a))}\n+ ScAlE = 0.5',
  'C1 a 0 C={1u*(1+v(a))} scale={2+3}',
  "C1 a 0 C={1u*(1+v(a))} scale='2+3'",
  '.param factor=2\nC1 a 0 C={1u*(1+v(a))} scale={factor}',
  'X1 a 0 cell\n.subckt cell p n\nC1 p n C={1u*(1+v(p))} scale=2\n.ends cell',
];
const deck = (card: string) => `Scale oracle MIT
V1 a 0 PWL(0 0 1m 1)
${card}
.tran 10u 100u
.end`;
const reference = [
  -1.02000000000002e-3, -1.03000000000003e-3,
  -1.04000000000003e-3, -1.05000000000007e-3,
  -1.06000000000005e-3, -1.07000000000008e-3,
  -1.08000000000008e-3, -1.09000000000011e-3,
];

describe('ngspice-47 behavioral capacitor ignored SCALE', () => {
  it.each(cards)('matches reference at interior times: %s', async card => {
    const tran = (await simulate(deck(card))).transient!;
    const current = tran.current('V1');
    const errors: number[] = [];
    for (let k = 0; k < reference.length; k++) {
      const t = (k + 2) * 10e-6;
      const hi = tran.time.findIndex(time => time >= t);
      expect(hi).toBeGreaterThan(0);
      const lo = hi - 1;
      const fraction = (t - tran.time[lo]) / (tran.time[hi] - tran.time[lo]);
      const actual = current[lo] + fraction * (current[hi] - current[lo]);
      const error = Math.abs(actual - reference[k]);
      errors.push(error / Math.abs(reference[k]));
      expect(error).toBeLessThan(1e-12 + 1e-6 * Math.abs(reference[k]));
    }
    console.info(`SCALE parity max=${Math.max(...errors)} rms=${Math.sqrt(errors.reduce((sum, e) => sum + e * e, 0) / errors.length)}`);
  });

  it.each(['scale=', 'scale={}', 'scale={1', 'scale=2 mystery=4', 'temp=40'])(
    'keeps malformed or unsupported fields typed errors: %s', async parameter => {
      await expect(preprocess(`Cbad a 0 C={1u*(1+v(a))} ${parameter}`)).rejects.toBeInstanceOf(ParseError);
    },
  );

  it.each(['scale={ }', "scale=' '", 'scale={1+}', "scale='factor*'", 'scale={1 2}'])(
    'rejects malformed ignored SCALE expressions: %s', async parameter => {
      await expect(preprocess(`Cbad a 0 C={1u*(1+v(a))} ${parameter}`)).rejects.toBeInstanceOf(ParseError);
    },
  );

  it.each(['scale={unknown+2}', "scale='unknown*2'", 'scale={1/0}', 'scale={unknown**2}', 'scale={custom(unknown,2)}'])(
    'does not evaluate ignored SCALE expressions: %s', async parameter => {
      await expect(preprocess(`C1 a 0 C={1u*(1+v(a))} ${parameter}`)).resolves.toBeDefined();
    },
  );

  it('does not change ordinary capacitor SCALE', async () => {
    const tran = (await simulate(deck('C1 a 0 1u scale=2'))).transient!;
    const current = tran.current('V1');
    const i = tran.time.findIndex(time => time >= 50e-6);
    expect(Math.abs(current[i] + 2e-3)).toBeLessThan(1e-9);
  });
});
