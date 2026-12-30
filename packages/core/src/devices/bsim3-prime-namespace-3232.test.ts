import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { InvalidCircuitError } from '../errors.js';

function deck(node: string, side: 'drain' | 'source', other: boolean, acm: number, polarity: 'N' | 'P', rsh = 1e9, version = '3.3.0', gateVoltage = 0.9): string {
  const d = !other && side === 'drain' ? node : 'd';
  const s = !other && side === 'source' ? node : 's';
  const sign = polarity === 'N' ? 1 : -1;
  return `* BSIM3 namespace probe
VD ${d} 0 ${0.3 * sign}
VG g 0 ${gateVoltage * sign}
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
    // ngspice-47, RSH=1k and |VGS|=3 V put both devices in conduction.
    { acm: 0, polarity: 'N', currents: [-2.96542e-5, 0, 2.965417e-5, 3.168223e-13] },
    { acm: 0, polarity: 'P', currents: [1.295907e-5, 0, -1.29591e-5, -3.13941e-13] },
    { acm: 1, polarity: 'N', currents: [-2.96544e-5, 0, 2.965403e-5, 3.367467e-10] },
    { acm: 1, polarity: 'P', currents: [1.295927e-5, 0, -1.29590e-5, -2.79117e-10] },
    { acm: 2, polarity: 'N', currents: [-2.96542e-5, 0, 2.965417e-5, 3.168223e-13] },
    { acm: 2, polarity: 'P', currents: [1.295907e-5, 0, -1.29591e-5, -3.13941e-13] },
  ] as const;
  it.each(references)('matches ngspice for the renamed ACM$acm $polarity control', async ({ acm, polarity, currents }) => {
    const result = await simulate(deck('renamed', 'drain', false, acm, polarity, 1e3, '3.3.0', 3));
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
  it.each(['drain', 'source'])('rejects an XSPICE digital output colliding with the %s prime node', async side => {
    const input = `* XSPICE digital collision
VIN in 0 5
VD d 0 0.3
VG g 0 3
A1 [in] [M1.${side.toUpperCase()}] adc
.model adc adc_bridge
M1 d g 0 0 mod L=1u W=2u
.model mod NMOS (LEVEL=8 VERSION=3.3.0 RSH=1k)
.op
.end`;
    await expect(simulate(input)).rejects.toBeInstanceOf(InvalidCircuitError);
    await expect(simulate(input)).rejects.toThrow(new RegExp(`M1.*${side}.*rename`, 'i'));
    const control = await simulate(input.replace(`M1.${side.toUpperCase()}`, 'renamed'));
    expect(control.dc!.current('VD')).toBeCloseTo(-0.00002965416543451873, 12);
  });
  it.each(['drain', 'source'])('rejects an XSPICE digital input colliding with the %s prime node', async side => {
    const input = `* XSPICE digital input collision
VD d 0 0.3
VG g 0 3
A1 [m1.${side}] [out] dac
.model dac dac_bridge
M1 d g 0 0 mod L=1u W=2u
.model mod NMOS (LEVEL=8 VERSION=3.3.0 RSH=1k)
.op
.end`;
    await expect(simulate(input)).rejects.toThrow(new RegExp(`M1.*${side}.*rename`, 'i'));
    const control = await simulate(input.replace(`m1.${side}`, 'renamed'));
    expect(control.dc!.current('VD')).toBeCloseTo(-0.00002965416543451873, 12);
  });
  it('rejects a collision with an XSPICE analog input', async () => {
    const input = `* XSPICE analog input collision
VD d 0 0.3
VG g 0 0.9
A1 m1.drain out amp
.model amp gain(gain=2)
M1 d g 0 0 mod L=1u W=2u
.model mod NMOS (LEVEL=8 VERSION=3.3.0 RSH=1k)
.op
.end`;
    await expect(simulate(input)).rejects.toThrow(/M1.*drain.*rename/i);
  });
  it('rejects a flattened XSPICE analog node collision', async () => {
    const input = `* scoped XSPICE collision
.subckt cell d g
A1 g M1.DRAIN amp
M1 d g 0 0 mod L=1u W=2u
.ends cell
VD d 0 0.3
VG g 0 0.9
X1 d g cell
.model amp gain(gain=2)
.model mod NMOS (LEVEL=8 VERSION=3.3.0 RSH=1k)
.op
.end`;
    await expect(simulate(input)).rejects.toThrow(/x1.*m1.*drain.*rename/i);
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
