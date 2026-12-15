// Self-authored test decks, MIT licensed. Reference: ngspice-47 (BSD-3-Clause),
// https://github.com/ngspice/ngspice/blob/ngspice-47/src/spicelib/devices/dio/dioparam.c
// https://github.com/ngspice/ngspice/blob/ngspice-47/src/spicelib/devices/dio/dioload.c
// OFF affects INITJCT/INITFIX; MODETRANOP+MODEUIC takes precedence in dioload.
// ngspice-47 rejects positional `D1 a 0 dm 2 OFF`; named AREA=2 is accepted.
import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parse } from '../parser/index.js';
import { MNAAssembler } from '../mna/assembler.js';
import { Diode } from './diode.js';
import { ParseError } from '../errors.js';
import { parseDiodeInstanceParams } from '../parser/diode-parser.js';

const deck = (fields: string, analysis = '.op') => `diode OFF regression
V1 a 0 0.6
D1 a 0 dm ${fields}
.model dm D(IS=1e-14 N=1)
${analysis}
.end`;

describe('diode OFF initialization (#2760)', () => {
  it('accepts OFF through public simulate and solves the forward operating point', async () => {
    const result = await simulate(deck('OFF'));
    expect(result.dc!.current('V1')).toBeCloseTo(-0.000118720, 8);
  });

  it('uses zero local junction voltage in junction and fixed phases only', () => {
    const compiled = parse(deck('OFF')).compile();
    const diode = compiled.devices.find(d => d instanceof Diode)!;
    const stamp = (phase: 'junction' | 'fixed' | 'floating') => {
      const a = new MNAAssembler(compiled.nodeCount, compiled.branchCount);
      a.solution.fill(0.3);
      a.operatingPointPhase = phase;
      diode.stamp(a.getStampContext());
      return Array.from(a.b);
    };
    expect(stamp('junction')).toEqual(stamp('fixed'));
    expect(stamp('junction')).not.toEqual(stamp('floating'));
  });

  it.each([
    [0.6, -1.18719629558707e-4],
    [-0.6, 8.319744539810298e-13],
  ])('matches ngspice-47 at %s V, with and without OFF', async (bias, expected) => {
    for (const fields of ['', 'OFF']) {
      const source = deck(fields).replace('V1 a 0 0.6', `V1 a 0 ${bias}`);
      const current = (await simulate(source)).dc!.current('V1');
      expect(Math.abs(current - expected)).toBeLessThanOrEqual(Math.max(1e-12, 1e-5 * Math.abs(expected)));
    }
  });

  it('retains named AREA and parameters following OFF through serialization and simulation', async () => {
    const fields = 'AREA=2 OFF M=3 TEMP=30 IC=0.1';
    expect(parseDiodeInstanceParams(['D1', 'a', '0', 'dm', ...fields.split(' ')], 4))
      .toEqual({ AREA: 2, OFF: 1, M: 3, TEMP: 30, IC: 0.1 });
    const serialized = parse(deck(fields)).toNetlist();
    expect(parse(serialized).toNetlist()).toBe(serialized);
    const actual = (await simulate(deck(fields))).dc!.current('V1');
    expect(Math.abs(actual - -8.92021021767635e-4)).toBeLessThan(8.92021021767635e-9);
  });

  it.each(['', 'OFF'])('matches ngspice-47 DC sweep for %s', async fields => {
    const expected = [8.319744539810298e-13, 3.099973078463452e-13, 0, -1.08987537512536e-9, -1.18719629558707e-4];
    const values = (await simulate(deck(fields, '.dc V1 -0.6 0.6 0.3'))).dcSweep!.current('V1');
    expect(values.length).toBe(expected.length);
    expected.forEach((value, i) => expect(Math.abs(values[i] - value)).toBeLessThanOrEqual(Math.max(1e-12, 1e-5 * Math.abs(value))));
  });

  it('preserves self-heating operating point with OFF', async () => {
    const input = `self authored diode thermal\nV1 a 0 0.5\nD1 a 0 tj dm thermal OFF\nRt tj 0 100\n.model dm D(IS=1e-14 N=1 RTH0=100)\n.op\n.end`;
    const current = (await simulate(input)).dc!.current('V1');
    expect(Math.abs(current - -2.48563821954329e-6)).toBeLessThan(2.48563821954329e-11);
  });

  it.each(['', ' uic'])('preserves the no-OFF waveform and matches bounded ngspice-47 samples%s', async uic => {
    const transientDeck = (off: string) => `diode OFF waveform MIT self-authored\nV1 in 0 PULSE(0 0.6 1u 0.1u 0.1u 3u 8u)\nR1 in out 1k\nD1 out 0 dm${off}\nC1 out 0 10p\n.model dm D(IS=1e-14 N=1)\n.tran 0.1u 5u 0 0.02u${uic}\n.end`;
    const plain = (await simulate(transientDeck(''))).transient!;
    const result = (await simulate(transientDeck(' OFF'))).transient!;
    expect(Array.from(result.time)).toEqual(Array.from(plain.time));
    expect(Array.from(result.voltage('out'))).toEqual(Array.from(plain.voltage('out')));
    const times = Array.from(result.time);
    const voltages = result.voltage('out');
    const samples = uic ? [0, 0, 0.24021112563315922, 0.5669362074921085, 0.05999999939710285, 0]
      : [0, 0, 0.24018680993835162, 0.5669362074921162, 0.05999999939710288, 0];
    [0, 1e-6, 1.05e-6, 1.5e-6, 4.2e-6, 5e-6].forEach((time, j) => {
      const i = times.findIndex(t => t >= time);
      const actual = i <= 0 ? voltages[i < 0 ? voltages.length - 1 : 0]
        : voltages[i - 1] + (voltages[i] - voltages[i - 1]) * (time - times[i - 1]) / (times[i] - times[i - 1]);
      expect(Math.abs(actual - samples[j])).toBeLessThan(1e-4);
    });
  });

  it('round-trips the OFF hint through the public netlist serializer', () => {
    const serialized = parse(deck('OFF')).toNetlist();
    expect(serialized).toMatch(/D1 a 0 dm OFF(?:\s|$)/i);
    expect(() => parse(serialized)).not.toThrow();
  });

  it.each(['OFF OFF', 'OFF bogus', 'OFF=1'])('rejects malformed %s with line context', fields => {
    try {
      parse(deck(fields));
      throw new Error('expected parse failure');
    } catch (error) {
      expect(error).toBeInstanceOf(ParseError);
      expect(String(error)).toContain('line 3');
      expect(String(error)).toContain('D1 a 0 dm');
    }
  });
});
