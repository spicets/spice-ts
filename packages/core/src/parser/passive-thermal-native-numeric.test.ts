import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parse } from './index.js';

// Self-authored MIT netlists. Reference: ngspice-47 -b <deck>, using the
// identical .control commands below and set numdgt=15 to print complex v(out).
const deck = (kind: 'C' | 'L', parameters: string) => `thermal numeric
V1 in 0 AC 1
R1 in out 1k
${kind}1 out 0 ${kind === 'C' ? '1u' : '100m'} ${parameters}
.ac lin 1 1k 1k
.control
set numdgt=15
run
print v(out)
.endc
.end`;

const cases = [
  ['DTEMP=2k5 TC1=1m', [0.002806578272493995, -0.0529027540955512], [0.7803673725919943, 0.4139977492521691]],
  ['TEMP=77 TC2=1e-2m', [0.02354214529809748, -0.151617652972405], [0.2931713906305056, 0.4552163511411702]],
  ['TEMP=2k5 TC1=1m', [0.002857640620959128, -0.053380469378234], [0.7772526060261117, 0.4160901253956042]],
  ['TEMP=47 DTEMP=2k5 TC1=1e-3', [0.02376801711256755, -0.152325633020527], [0.2911488735088901, 0.4542919842605572]],
  ['TEMP=77 TC1=1e-2m TC2=1e-5u SCALE=2m5', [0.9998419533512258, -0.0125706670479767], [0.000001580713815998845, 0.001257263424005756]],
] as const;

describe('passive thermal native numeric literals', () => {
  it.each(['C', 'L'] as const)('%s agrees with ngspice-47 complex AC for thermal settings', async kind => {
    for (const [parameters, capacitor, inductor] of cases) {
      const point = (await simulate(deck(kind, parameters))).ac!.voltage('out')[0];
      const actual = [point.magnitude * Math.cos(point.phase * Math.PI / 180), point.magnitude * Math.sin(point.phase * Math.PI / 180)];
      const reference = kind === 'C' ? capacitor : inductor;
      actual.forEach((value, i) => {
        expect(Math.abs(value - reference[i]), `${kind} ${parameters}, component ${i}: ${value} vs ${reference[i]}`)
          .toBeLessThanOrEqual(1e-6 * Math.abs(reference[i]) + 1e-10);
      });
    }
  });

  it('rejects a long malformed thermal value without quadratic backtracking', () => {
    const line = `C1 n 0 1u TEMP=${'1'.repeat(64000)}!`;
    const start = performance.now();
    expect(() => parse(`bad thermal\n${line}\n.end`)).toThrow();
    expect(performance.now() - start).toBeLessThan(1000);
  });

  it.each(['C', 'L'] as const)('%s preserves malformed-value original context', async kind => {
    const line = `${kind}1 a b 1u MOD TEMP=bogus`;
    await expect(simulate(`bad thermal\n.subckt x a b\n${line}\n.ends\nX1 a 0 x\n.model MOD ${kind}\n.end`))
      .rejects.toMatchObject({ line: 3, context: line });
  });

  it.each(['C', 'L'] as const)('%s accepts whitespace thermal values with the same native semantics', async kind => {
    const assigned = (await simulate(deck(kind, 'TEMP=2k5 TC1=1m5 SCALE=1e0m'))).ac!.voltage('out');
    const spaced = (await simulate(deck(kind, 'TEMP 2k5 TC1 1m5 SCALE 1e0m'))).ac!.voltage('out');
    expect(spaced).toEqual(assigned);
    expect(assigned).toEqual((await simulate(deck(kind, 'TEMP=2000 TC1=0.001 SCALE=0.001'))).ac!.voltage('out'));
  });

  it('continues rejecting native-invalid inductor width', () => {
    expect(() => parse(deck('L', 'W 3u'))).toThrow();
  });

  it('retains positional RKM and existing instance and geometry semantics', () => {
    const text = parse('passive\nC1 n 0 1k5 M=1k5 IC=-2m5 L=2u W=3u\nL1 n 0 1k5 M=1k5 IC=-2m5\n.end').toNetlist();
    expect(text).toMatch(/C1 n 0 1500/i);
    expect(text).toMatch(/L1 n 0 1500/i);
    expect(text).toMatch(/M=1000/i);
    expect(text).toMatch(/IC=-0\.002/i);
    expect(text).toMatch(/W=0\.000003/i);
  });
});
