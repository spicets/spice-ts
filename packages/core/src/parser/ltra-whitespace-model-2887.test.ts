// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parse } from './index.js';

const deck = (model: string) => `Native whitespace LTRA model
V1 in 0 DC 0 AC 1
O1 in 0 out 0 line
R1 out 0 50
.model line LTRA(${model})
.ac lin 3 1k 3k
.print ac vr(out) vi(out)
.end`;

describe('LTRA whitespace model parameters (#2887)', () => {
  it('simulates whitespace-separated model values like equals values', async () => {
    const whitespace = (await simulate(deck('R 1 L 1u G 0 C 1n LEN 1'))).ac!;
    const equals = (await simulate(deck('R=1 L=1u G=0 C=1n LEN=1'))).ac!;
    expect(whitespace.voltage('out')).toEqual(equals.voltage('out'));
  });

  // ngspice-47 ASCII raw output, identical self-authored MIT deck, 15-digit components.
  const reference = [
    [1000, 0.9803921604510425, -0.0001238237648008779, -0.01960784360128229, -0.000003745110186744106],
    [2000, 0.9803921712159321, -0.0002476475420023290, -0.01960784499336452, -0.000007490220314691228],
    [3000, 0.9803921891574096, -0.0003714713440074310, -0.01960784731350177, -0.00001123533032498847],
  ];
  it.each([
    'R 1 L 1u G 0 C 1n LEN 1',
    'R=1 L=1u G=0 C=1n LEN=1',
    'r 1 LININTERP l=1u g 0 QUADINTERP c=1n len 1',
  ])('matches native AC voltage and source current for %s', async model => {
    const ac = (await simulate(deck(model))).ac!;
    const phasors = [ac.voltage('out'), ac.current('V1')];
    let worst = 0;
    for (const [i, [frequency, vr, vi, ir, ii]] of reference.entries()) {
      expect(ac.frequencies[i]).toBe(frequency);
      for (const [j, [real, imaginary]] of [[vr, vi], [ir, ii]].entries()) {
        const { magnitude, phase } = phasors[j][i];
        const actual = [magnitude * Math.cos(phase * Math.PI / 180), magnitude * Math.sin(phase * Math.PI / 180)];
        for (const [k, expected] of [real, imaginary].entries()) {
          const error = Math.abs(actual[k] - expected);
          worst = Math.max(worst, error / Math.abs(expected));
          expect(error).toBeLessThanOrEqual(Math.abs(expected) > 1e-12 ? 1e-5 * Math.abs(expected) : 1e-12);
        }
      }
    }
    console.info('LTRA native AC max component relative error', model, worst);
  });

  it('retains native numeric literal and selector presence semantics in mixed syntax', () => {
    const params = parse(deck('r 1k5 LININTERP l=1u5 g 0 QUADINTERP=0 c 1n5 len 1mil5'))
      .compile().models.get('line')!.params;
    expect(params).toMatchObject({ R: 1000, L: 1e-6, G: 0, C: 1e-9, QUADINTERP: 1 });
    expect(params.LEN).toBeCloseTo(25.4e-6, 15);
    expect(params.LININTERP).toBeUndefined();
  });

  it.each([
    ['R', /Missing value.*R/],
    ['R L 1u', /Invalid value 'L'.*R/],
    ['R=1 L=1u C=1n LEN=1 BOGUS', /Unsupported.*BOGUS/],
    ['R=1 L=1u C=1n LEN=1 42', /Unsupported.*42/],
  ])('reports malformed model %s with line and context', async (model, message) => {
    await expect(simulate(deck(model))).rejects.toMatchObject({
      code: 'PARSE_ERROR', line: 5, context: expect.stringContaining('.model line'), message: expect.stringMatching(message),
    });
  });

  it.each(['R=1 R=2 L=1u C=1n LEN=1', 'R 1 R 2 L 1u C 1n LEN 1'])
  ('uses the last assignment for %s', async model => {
    const repeated = (await simulate(deck(model))).ac!;
    const final = (await simulate(deck('R=2 L=1u C=1n LEN=1'))).ac!;
    expect(repeated.voltage('out')).toEqual(final.voltage('out'));
  });
});
