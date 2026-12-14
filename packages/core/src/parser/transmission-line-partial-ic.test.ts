import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parseTitleless } from './index.js';

// Self-authored MIT test deck. ngspice-47 TRA_IC fills omitted components with zero.
const deck = (parameters: string, uic = true) => `Partial IC lossless line
V1 source 0 PULSE(0 1 2n 100p 100p 20n 40n)
RS source input 50
T1 input 0 output 0 Z0=50 ${parameters}
RL output 0 50
.tran 20p 5n 0 20p${uic ? ' UIC' : ''}
.end
`;

describe('partial lossless transmission-line IC', () => {
  it.each([
    ['IC=1 TD=1n REL=1', 'TD=1n IC=1,0,0,0 REL=1'],
    ['TD=1n IC=1 REL=1', 'TD=1n IC=1,0,0,0 REL=1'],
    ['TD=1n IC=1,0.02 REL=1', 'TD=1n IC=1,0.02,0,0 REL=1'],
    ['IC=1 0.02 TD=1n REL=1', 'TD=1n IC=1,0.02,0,0 REL=1'],
    ['TD=1n IC=-1,0.02,-0.5 REL=1', 'TD=1n IC=-1,0.02,-0.5,0 REL=1'],
    ['IC=-1 0.02 -0.5 TD=1n', 'IC=-1,0.02,-0.5,0 TD=1n'],
    ['TD=1n IC=0', 'TD=1n IC=0,0,0,0'],
  ])('matches full IC for %s', async (partial, full) => {
    const actual = (await simulate(deck(partial))).transient!;
    const expected = (await simulate(deck(full))).transient!;
    expect(actual.time.length).toBeGreaterThan(2);
    expect(actual.time).toEqual(expected.time);
    for (const node of ['input', 'output']) expect(actual.voltage(node)).toEqual(expected.voltage(node));
  });

  it('preserves partial IC with reversed port polarity', async () => {
    const reverse = (parameters: string) => deck(parameters).replace('T1 input 0 output 0', 'T1 0 input 0 output');
    const actual = (await simulate(reverse('TD=1n IC=1,0.02,-0.5'))).transient!;
    const expected = (await simulate(reverse('TD=1n IC=1,0.02,-0.5,0'))).transient!;
    expect(actual.time).toEqual(expected.time);
    for (const node of ['input', 'output']) expect(actual.voltage(node)).toEqual(expected.voltage(node));
  });

  it.each(['IC=', 'IC=1,0,1,0,2', 'IC=1 IC=2', 'IC=1e999', 'IC=bad'])
    ('reports a structured element error for %s', ic => {
      expect(() => parseTitleless(`T1 in 0 out 0 Z0=50 TD=1n ${ic}`)).toThrowError(
        expect.objectContaining({ name: 'ParseError', line: 1, context: expect.stringContaining('T1') }),
      );
    });

  it('ignores partial IC without UIC', async () => {
    const actual = (await simulate(deck('TD=1n IC=1,0.02,-0.5', false))).transient!;
    const expected = (await simulate(deck('TD=1n', false))).transient!;
    expect(actual.time).toEqual(expected.time);
    for (const node of ['input', 'output']) expect(actual.voltage(node)).toEqual(expected.voltage(node));
  });
});
