import { describe, expect, it } from 'vitest';
import { parse } from '../parser/index.js';
import { simulate } from '../simulate.js';

// Self-authored MIT deck, matching the forced-bias model in issue #2757.
const deck = (instance: string, type: string, parallel = false) => `MES transient equivalence
Vd d 0 1
Vg g 0 pwl(0 -0.5 10n -0.4 20n -0.5)
Z1 d g 0 mod ${instance}
${parallel ? 'Z2 d g 0 mod area=1 m=1' : ''}
.model mod ${type} (level=1 vto=-2 beta=2.5m rd=10 rs=10 cgs=1p cgd=0.3p)
.tran 1n 20n 0 0.01n
.end`;

describe('MES M public transport and non-UIC transient', () => {
  it.each([[1, 2], [2, 0.5]])('preserves independent AREA=%s M=%s across serialization', (area, m) => {
    const input = deck(`area=${area} m=${m}`, 'NMF');
    const serialized = parse(input).toNetlist();
    const device = serialized.split('\n').find(line => /^Z1\s/i.test(line));
    expect(device).toMatch(new RegExp(`\\barea=${area}\\b`, 'i'));
    expect(device).toMatch(new RegExp(`\\bm=${m}\\b`, 'i'));
    const roundtrip = parse(serialized).toNetlist();
    expect(roundtrip.split('\n').find(line => /^Z1\s/i.test(line))).toBe(device);
  });

  it.each(['NMF', 'NHFET'])('compares omitted M and parallel M=1 devices for %s', async type => {
    const inputs = [deck('area=1', type), deck('area=1 m=1', type),
      deck('area=1 m=2', type), deck('area=1 m=1', type, true)];
    const results = await Promise.all(inputs.map(async input => (await simulate(input)).transient!));
    for (const [a, b] of [[0, 1], [2, 3]]) {
      const x = results[a], y = results[b];
      const xt = Array.from(x.time), yt = Array.from(y.time);
      expect(xt.length).toBeGreaterThan(2);
      for (const source of ['vd', 'vg']) {
        const xv = x.current(source), yv = y.current(source);
        for (let k = 0; k <= 20; k++) {
          const t = k * 1e-9;
          const sample = (times: number[], values: ArrayLike<number>) => {
            const i = times.findIndex(v => v >= t - 1e-22);
            expect(i).toBeGreaterThanOrEqual(0);
            if (i <= 0) return values[0];
            const f = (t - times[i - 1]) / (times[i] - times[i - 1]);
            return values[i - 1] + f * (values[i] - values[i - 1]);
          };
          const actual = sample(xt, xv), expected = sample(yt, yv);
          expect(Math.abs(actual - expected) / Math.max(Math.abs(expected), 1e-12)).toBeLessThanOrEqual(1e-5);
        }
      }
    }
  });
});
