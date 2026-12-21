import { describe, expect, it } from 'vitest';
import { parse } from './index.js';
import type { VoltageSource } from '../devices/voltage-source.js';
import type { CurrentSource } from '../devices/current-source.js';
import { simulate } from '../simulate.js';
import { parseNumber } from './tokenizer.js';
import { createHash } from 'node:crypto';

// Original project-authored deck, MIT license. Captured with ngspice-47 -b -r.
const deck = `Native DISTOF diode oracle
V1 in 0 DC 0.4 DISTOF1 1m5
D1 in out DM
R1 out 0 1k
.model DM D IS=1e-14 TT=0.1n CJO=2p
.disto dec 1 1k 1k
.end
`;

describe('native DISTOF source literals', () => {
  it.each(['V1', 'I1'])('parses both tones on %s using native source numbers', name => {
    const source = parse(`native DISTOF\n${name} in 0 DC 0 AC 1 SIN(0 1 1k) DISTOF1 1m5 1e3k DISTOF2 2k5 2m5\nR1 in 0 1k\n.end`)
      .compile().devices.find(device => device.name === name) as VoltageSource | CurrentSource;
    expect(source.waveform).toMatchObject({ type: 'sin', dc: 0, offset: 0, amplitude: 1, frequency: 1000, ac: { magnitude: 1, phase: 0 } });
    expect(source.waveform.distortionF1).toEqual({ magnitude: 0.001, phase: 1e6 });
    expect(source.waveform.distortionF2).toEqual({ magnitude: 2000, phase: 0.002 });
  });

  it('keeps numparam expressions and the generic RKM parser', () => {
    const source = parse('expressions\n.param amp=2m angle=30\nV1 in 0 DC 0 DISTOF1 {amp} {angle+5}\nR1 in 0 1k\n.end')
      .compile().devices.find(device => device.name === 'V1') as VoltageSource;
    expect(source.waveform.distortionF1).toEqual({ magnitude: 0.002, phase: 35 });
    expect(parseNumber('1m5')).toBe(0.0015);
  });

  it.each(['bogus', '1e999'])('reports source line for invalid literal %s', literal => {
    expect(() => parse(`bad literal\nV1 in 0 DC 0 DISTOF1 ${literal}\nR1 in 0 1k\n.end`))
      .toThrow(new RegExp(`line 2[\\s\\S]*V1 in 0 DC 0 DISTOF1 ${literal}`));
  });

  it('matches ngspice-47 harmonic voltages for the identical diode deck', async () => {
    expect(createHash('sha256').update(deck).digest('hex')).toBe('4e1f106e4f0bc12c49915a34f584e2423f1680941b2314c323a82dc2a89d48e4');
    const result = await simulate(deck);
    const expected = [
      { real: 1.9292146122178393e-8, imaginary: 5.492995762352499e-12 },
      { real: 1.2331848054971748e-10, imaginary: -8.18359675928874e-15 },
    ];
    for (const [index, harmonic] of ([2, 3] as const).entries()) {
      const actual = result.distortion!.voltage('out', harmonic)[0];
      for (const part of ['real', 'imaginary'] as const) {
        expect(Math.abs(actual[part] - expected[index][part]))
          .toBeLessThanOrEqual(Math.abs(expected[index][part]) > 1e-12 ? Math.abs(expected[index][part]) * 1e-6 : 1e-12);
      }
    }
  });
});
