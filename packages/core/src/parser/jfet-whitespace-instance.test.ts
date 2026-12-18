import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parse } from './index.js';
import { ParseError } from '../errors.js';
import { parseJFETInstance } from './jfet-parser.js';

const deck = (parameters: string) => `JFET whitespace instance
Vd d 0 2
Vg g 0 -0.5
J1 d g 0 JM ${parameters}
.model JM NJF(VTO=-2 BETA=1m)
.op
.end
`;

describe('JFET whitespace instance parameters', () => {
  it('matches assigned M and ngspice-47 operating point', async () => {
    const whitespace = (await simulate(deck('M 2'))).dc!.current('Vd');
    const assigned = (await simulate(deck('M=2'))).dc!.current('Vd');
    expect(whitespace).toBe(assigned);
    expect(Math.abs(whitespace - -0.0045)).toBeLessThanOrEqual(1e-10);
  });

  it.each([1, 2, 3])('scales current with M %i', async m => {
    const spaced = (await simulate(deck(`M ${m}`))).dc!.current('Vd');
    const assigned = (await simulate(deck(`M=${m}`))).dc!.current('Vd');
    expect(spaced).toBe(assigned);
    expect(Math.abs(spaced - (-0.00225 * m))).toBeLessThanOrEqual(1e-10);
  });

  it.each([
    ['AREA 2', 'AREA=2'],
    ['TEMP 50', 'TEMP=50'],
    ['DTEMP 10', 'DTEMP=10'],
    ['AREA 2 M=3 TEMP 45 DTEMP=5', 'AREA=2 M=3 TEMP=45 DTEMP=5'],
    ['2 M 1k5 OFF IC=0.1,0.2', 'AREA=2 M=1k5 OFF IC=0.1,0.2'],
  ])('matches assigned parameters for %s', async (spaced, assigned) => {
    expect((await simulate(deck(spaced))).dc!.current('Vd'))
      .toBe((await simulate(deck(assigned))).dc!.current('Vd'));
  });

  it('handles a subcircuit instance', async () => {
    const subdeck = (param: string) => `JFET subcircuit
Vd d 0 2
Vg g 0 -0.5
X1 d g 0 cell
.subckt cell d g s
J1 d g s JM ${param}
.ends cell
.model JM NJF(VTO=-2 BETA=1m)
.op
.end`;
    const spaced = (await simulate(subdeck('M 2 AREA 2'))).dc!.current('Vd');
    const assigned = (await simulate(subdeck('M=2 AREA=2'))).dc!.current('Vd');
    expect(spaced).toBe(assigned);
    expect(Math.abs(spaced - -0.009)).toBeLessThanOrEqual(1e-10);
  });

  it.each([
    'M', 'AREA', 'TEMP', 'DTEMP', 'M 2 X=3', 'M 2 junk', 'X 2',
    'M 0', 'M -1', 'M 1e999', 'M nope', 'AREA 0', 'AREA -1', 'AREA 1e999',
    'M 2 OFF OFF', 'M 2 IC=1,2,3',
  ])('rejects invalid %s with public source context', card => {
    try {
      parse(deck(card));
      throw new Error('expected parse failure');
    } catch (error) {
      expect(error).toBeInstanceOf(ParseError);
      if (!(error instanceof ParseError)) throw error;
      expect(error.code).toBe('PARSE_ERROR');
      expect(error.line).toBe(4);
      expect(error.context).toContain(`J1 d g 0 JM ${card.replaceAll(',', ' ')}`);
    }
  });

  it.each([
    ['M 2 M=3', 'M=3'], ['AREA 2 AREA=3', 'AREA=3'], ['2 AREA 3', 'AREA=2'],
    ['TEMP 2 TEMP=3', 'TEMP=3'], ['DTEMP 2 DTEMP=3', 'DTEMP=3'],
  ])('accepts repeated scalar %s', async (repeated, final) => {
    expect((await simulate(deck(repeated))).dc!.current('Vd'))
      .toBe((await simulate(deck(final))).dc!.current('Vd'));
  });

  it('reports the original subcircuit source line for invalid parameters', async () => {
    const source = `JFET subcircuit
Vd d 0 2
Vg g 0 -0.5
X1 d g 0 cell
.subckt cell d g s
J1 d g s JM M 2 X=3
.ends cell
.model JM NJF(VTO=-2 BETA=1m)
.op
.end`;
    await expect(simulate(source)).rejects.toMatchObject({
      code: 'PARSE_ERROR', line: 6, context: expect.stringContaining('J1 d g s JM M 2 X=3'),
    });
  });

  it('retains native numeric prefix parsing', () => {
    expect(parseJFETInstance(['J1', 'd', 'g', '0', 'JM', 'AREA', '2k5', 'TEMP', '-2m5'], 4).params)
      .toEqual({ AREA: 2000, TEMP: -0.002 });
  });
});
