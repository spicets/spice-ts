import { describe, expect, it } from 'vitest';
import { parseTitleless as parse } from './index.js';
import { simulate } from '../simulate.js';

describe('lossless transmission-line ZO alias', () => {
  it('accepts ZO through the public simulation API', async () => {
    const deck = `ZO alias
V1 in 0 1
R1 in a 50
T1 a 0 out 0 ZO=50 TD=1n
R2 out 0 50
.op
.end`;
    const result = await simulate(deck);
    const reference = await simulate(deck.replace('ZO=50', 'Z0=50'));
    expect(result.dc!.voltage('out')).toEqual(reference.dc!.voltage('out'));
    expect(result.dc!.current('V1')).toEqual(reference.dc!.current('V1'));
    expect(result.dc!.voltage('out')).toBeCloseTo(0.5, 9);
    expect(result.dc!.current('V1')).toBeCloseTo(-0.01, 9);
  });

  it.each(['ZO', 'zo', 'Zo', 'zO'])('parses %s with F/NL, IC and tolerance controls', alias => {
    const line = parse(`T1 in 0 out 0 NL=.25 ${alias}=50 IC=1,20m,1,20m REL=.5 F=50meg ABS=2`).compile().devices[0];
    expect(line).toMatchObject({ impedance: 50, delay: 5e-9, initialConditions: [1, 0.02, 1, 0.02], relativeTolerance: 0.5, absoluteTolerance: 2 });
  });

  it.each([
    ['ZO=25 Z0=100', 100], ['Z0=100 ZO=25', 25],
    ['ZO=25 ZO=100', 100], ['Z0=25 Z0=100', 100],
  ])('uses the last impedance assignment in %s, as ngspice-47 does', (parameters, impedance) => {
    const line = parse(`T1 in 0 out 0 ${parameters} TD=1n`).compile().devices[0];
    expect(line).toMatchObject({ impedance });
  });

  it.each(['ZO=0', 'zo=-2', 'ZO=1e999', 'ZO=50 BOGUS=1'])('keeps structured errors for %s', parameters => {
    expect(() => parse(`T1 in 0 out 0 ${parameters} TD=1n`)).toThrowError(
      expect.objectContaining({ name: 'ParseError', line: 1, context: expect.stringContaining('T1') }),
    );
  });

  it('matches Z0 and ngspice-47 on the AC response', async () => {
    const deck = `ZO AC
V1 src 0 AC 1
R1 src in 50
T1 in 0 out 0 ZO=50 TD=1n
R2 out 0 50
.ac lin 1 125meg 125meg
.end`;
    const actual = (await simulate(deck)).ac!.voltage('out')[0];
    const reference = (await simulate(deck.replace('ZO=50', 'Z0=50'))).ac!.voltage('out')[0];
    expect(actual).toEqual(reference);
    expect(actual.magnitude).toBeCloseTo(0.5, 9);
    expect(actual.phase).toBeCloseTo(-45, 7);
  });

  it.each(['TD=5n', 'F=50meg NL=.25'])('matches Z0 and ngspice-47 on a short pulse with %s', async delay => {
    const deck = `ZO pulse
V1 source 0 PULSE(0 1 1n 100p 100p 3n 20n)
RS source input 50
T1 input 0 output 0 ZO=50 ${delay}
RL output 0 50
.tran 50p 12n 0 50p
.end`;
    const actual = (await simulate(deck)).transient!;
    const reference = (await simulate(deck.replace('ZO=50', 'Z0=50'))).transient!;
    expect(actual.time).toEqual(reference.time);
    expect(actual.voltage('output')).toEqual(reference.voltage('output'));
    for (const [time, expected] of [[5e-9, 0], [7e-9, 0.5], [11e-9, 0]]) {
      const index = actual.time.findIndex(value => value >= time);
      expect(index).toBeGreaterThanOrEqual(0);
      expect(actual.voltage('output')[index]).toBeCloseTo(expected, 9);
    }
  });
});
