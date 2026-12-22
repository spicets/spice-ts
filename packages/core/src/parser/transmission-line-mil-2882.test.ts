import { describe, expect, it } from 'vitest';
import { parse } from './index.js';
import { simulate } from '../simulate.js';

// Self-authored MIT circuit. Identical deck run with ngspice-47, issue #2882.
const deck = (td: string) => `T MIL oracle
V1 in 0 DC 0 AC 1
T1 in 0 out 0 Z0=50 TD=${td}
R1 out 0 50
.ac lin 3 100 300
.end`;

function close(actual: number, expected: number) {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(Math.abs(expected) > 1e-12 ? Math.abs(expected) * 1e-5 : 1e-12);
}

describe('lossless T native MIL numeric values (#2882)', () => {
  it('uses native MIL conversion for impedance, frequency, length and initial conditions', () => {
    const line = (fields: string) => parse(`T fields\nT1 in 0 out 0 ${fields}\n.end`).compile().devices[0];
    expect(line('Z0=1e6mil2ohm TD=1mil2sec IC=1mil2,-2mil3,3e1mil4,4milvolts')).toMatchObject({
      impedance: expect.closeTo(25.4, 12),
      delay: expect.closeTo(25.4e-6, 15),
      initialConditions: [expect.closeTo(25.4e-6, 15), expect.closeTo(-50.8e-6, 15), expect.closeTo(762e-6, 15), expect.closeTo(101.6e-6, 15)],
    });
    expect(line('Z0=50 F=1e6mil2hz NL=1mil2')).toMatchObject({ delay: expect.closeTo(1e-6, 15) });
  });

  it.each(['TD=mil2', 'TD=-1mil2', 'Z0=-1mil2 TD=1n'])('rejects invalid numeric or domain values with line diagnostics: %s', fields => {
    expect(() => parse(`T fields\nT1 in 0 out 0 Z0=50 ${fields}\n.end`)).toThrowError(
      expect.objectContaining({ name: 'ParseError', line: 2, context: expect.stringContaining('T1') }),
    );
  });

  it('parses MIL and matches native AC and the canonical delay', async () => {
    expect(parse(deck('1mil2')).compile().devices.find(d => d.name === 'T1')).toMatchObject({ delay: expect.closeTo(25.4e-6, 15) });
    const results = await Promise.all(['1mil2', '25.4u'].map(td => simulate(deck(td))));
    const native = [
      [0.9998726532234506, -0.0159586132197432],
      [0.9994906453282054, -0.0319131618835828],
      [0.9988540736092123, -0.0478595824708317],
    ];
    for (const result of results) {
      const ac = result.ac!;
      for (let i = 0; i < native.length; i++) {
        for (const [vector, expected] of [[ac.voltage('out')[i], native[i]], [ac.voltage('in')[i], [1, 0]], [ac.current('V1')[i], [-0.02, 0]]] as const) {
          close(vector.magnitude * Math.cos(vector.phase * Math.PI / 180), expected[0]);
          close(vector.magnitude * Math.sin(vector.phase * Math.PI / 180), expected[1]);
        }
      }
    }
  });
});
