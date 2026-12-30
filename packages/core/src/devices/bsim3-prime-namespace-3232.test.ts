import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { InvalidCircuitError } from '../errors.js';

function deck(node: string, side: 'drain' | 'source', other: boolean, acm: number, polarity: 'N' | 'P', rsh = 1e9, version = '3.3.0'): string {
  const d = !other && side === 'drain' ? node : 'd';
  const s = !other && side === 'source' ? node : 's';
  const sign = polarity === 'N' ? 1 : -1;
  return `* BSIM3 namespace probe
VD ${d} 0 ${0.3 * sign}
VG g 0 ${0.9 * sign}
VS ${s} 0 0
VB b 0 0
${other ? `RX ${node} 0 1k` : ''}
M1 ${d} g ${s} b mod L=1u W=2u NRD=1 NRS=1
.model mod ${polarity}MOS (LEVEL=8 VERSION=${version} ACM=${acm} RSH=${rsh})
.op
.end`;
}

describe('BSIM3 prime node namespace', () => {
  const references = [
    { acm: 0, polarity: 'N', currents: [-3.0969141647101177e-13, 0, 1.199077949743644e-18, 3.096902173930664e-13] },
    { acm: 0, polarity: 'P', currents: [3.096906536555343e-13, 0, -4.365569579539327e-19, -3.096902170985463e-13] },
    { acm: 1, polarity: 'N', currents: [-1.964531581493781e-10, 0, 1.3068225981942891e-19, 1.9645315801869584e-10] },
    { acm: 1, polarity: 'P', currents: [1.964531575207587e-10, 0, -4.850223771244681e-20, -1.964531574722565e-10] },
    { acm: 2, polarity: 'N', currents: [-3.0969141647101177e-13, 0, 1.199077949743644e-18, 3.096902173930664e-13] },
    { acm: 2, polarity: 'P', currents: [3.096906536555343e-13, 0, -4.365569579539327e-19, -3.096902170985463e-13] },
  ] as const;
  it.each(references)('matches ngspice for the renamed ACM$acm $polarity control', async ({ acm, polarity, currents }) => {
    const result = await simulate(deck('renamed', 'drain', false, acm, polarity));
    const actual = ['VD', 'VG', 'VS', 'VB'].map(source => result.dc!.current(source));
    actual.forEach((value, i) => expect(Math.abs(value - currents[i])).toBeLessThanOrEqual(1e-12 + 2e-5 * Math.abs(currents[i])));
    expect(Math.abs(actual.reduce((a, b) => a + b, 0))).toBeLessThanOrEqual(1e-12);
  });
  for (const side of ['drain', 'source'] as const) {
    for (const other of [false, true]) {
      for (const acm of [0, 1, 2]) {
        for (const polarity of ['N', 'P'] as const) {
          it(`rejects ${side} collision on ${other ? 'another element' : 'terminal'}, ACM${acm} ${polarity}`, async () => {
            const promise = simulate(deck(`m1.${side.toUpperCase()}`, side, other, acm, polarity));
            await expect(promise).rejects.toBeInstanceOf(InvalidCircuitError);
            await expect(promise).rejects.toThrow(new RegExp(`M1.*m1\\.${side}.*rename`, 'i'));
          });
        }
      }
    }
    it(`accepts ${side} node when resistance is zero`, async () => {
      await expect(simulate(deck(`m1.${side}`, side, false, 0, 'N', 0))).resolves.toBeDefined();
    });
    it(`accepts noncolliding ${side} node`, async () => {
      await expect(simulate(deck('unrelated', side, false, 0, 'N'))).resolves.toBeDefined();
    });
    it(`rejects ${side} collisions in supported 3.2 revision`, async () => {
      await expect(simulate(deck(`m1.${side}`, side, false, 0, 'N', 1e9, '3.2.4'))).rejects.toBeInstanceOf(InvalidCircuitError);
    });
  }
  it.each(['drain', 'source'])('rejects an XSPICE analog output colliding with the %s prime node', async side => {
    const input = `* XSPICE analog collision
VIN in 0 1
VD d 0 0.3
VG g 0 0.9
A1 in M1.${side.toUpperCase()} amp
.model amp gain(gain=2)
M1 d g 0 0 mod L=1u W=2u
.model mod NMOS (LEVEL=8 VERSION=3.3.0 RSH=1k)
.op
.end`;
    await expect(simulate(input)).rejects.toThrow(new RegExp(`M1.*${side}.*rename`, 'i'));
    await expect(simulate(input.replace(`M1.${side.toUpperCase()} amp`, 'renamed amp'))).resolves.toBeDefined();
  });
  it('rejects a collision with a flattened subcircuit instance', async () => {
    const input = `* subcircuit collision
.subckt cell d g s
M1 d g s 0 mod L=1u W=2u
.ends cell
VD d 0 0.3
VG g 0 0.9
VS s 0 0
RX X1.M1.DRAIN 0 1k
X1 d g s cell
.model mod NMOS (LEVEL=8 VERSION=3.3.0 RSH=1e9)
.op
.end`;
    await expect(simulate(input)).rejects.toThrow(/x1.*m1.*drain.*rename/i);
  });
});
