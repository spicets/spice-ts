import { expect, it } from 'vitest';
import { ParseError } from '../errors.js';
import { parse } from './index.js';
import { simulate } from '../simulate.js';
import { parseJFETInstance } from './jfet-parser.js';

it('accepts a single JFET initial condition without consuming OFF', () => {
  expect(parseJFETInstance(['J1', 'd', 'g', '0', 'JM', 'IC=0.2', 'OFF'], 2).params)
    .toEqual({ ICVDS: 0.2, ICVGS: 0, OFF: true });
});

it.each(['AREA=2', 'M=2', 'TEMP=30', 'DTEMP=3', 'OFF'])('preserves following %s', keyword => {
  const instance = parseJFETInstance(['J1', 'd', 'g', '0', 'JM', 'IC=0.2', keyword], 3);
  expect(instance.params).toMatchObject({ ICVDS: 0.2, ICVGS: 0 });
  expect(Object.keys(instance.params!)).toHaveLength(3);
});

it('preserves explicit second values', () => {
  const params = parseJFETInstance(['J1', 'd', 'g', '0', 'JM', 'IC=0.2', '-0.3', 'M=2'], 3).params!;
  expect(params).toMatchObject({ ICVDS: 0.2, M: 2 });
  expect(params.ICVGS).toBeCloseTo(-0.3, 14);
  expect(parseJFETInstance(['J1', 'd', 'g', '0', 'JM', 'IC=0.2', '2'], 3).params)
    .toEqual({ ICVDS: 0.2, ICVGS: 2 });
});

it.each([
  ['IC=1 IC=2', 'IC=2,0'],
  ['IC=1 IC=2,-1', 'IC=2,-1'],
  ['IC=1,-0.5 IC=2', 'IC=2,-0.5'],
  ['IC=1,-0.5 IC=2,0', 'IC=2,0'],
])('updates supplied IC components for %s', (instance, final) => {
  const deck = `JFET repeated IC\nJ1 d g 0 jm ${instance}\n.model jm NJF\n.end`;
  expect(parse(deck).toNetlist()).toContain(final);
});

it('matches ngspice-47 on unforced nodes after a partial repeated IC', async () => {
  const result = await simulate(`JFET repeated IC
V1 v 0 5
R1 v d 1k
R2 g 0 10k
J1 d g 0 jm IC=1,-0.5 IC=2 M=2
.model jm NJF LEVEL=1 CGS=1n CGD=0.5n
.tran 1n 10n uic
.end`);
  const transient = result.transient!;
  const index = transient.time.findIndex(time => Math.abs(time - 2e-12) < 1e-20);
  expect(index).toBeGreaterThanOrEqual(0);
  // ngspice-47, identical netlist at 2 ps; absolute error below 1 uV.
  expect(transient.voltage('d')[index]).toBeCloseTo(2.0000127255117865, 6);
  expect(transient.voltage('g')[index]).toBeCloseTo(-0.49999681567833654, 6);
});

it.each(['IC=', 'IC=nan', 'IC=1e999', 'IC=1,2,3', 'IC=1,oops'])
('rejects malformed %s with element and line context', instance => {
  const deck = `bad JFET\nJ1 d g 0 jm ${instance}\n.model jm NJF\n.end`;
  try {
    parse(deck);
    expect.fail('expected a parse error');
  } catch (error) {
    expect(error).toBeInstanceOf(ParseError);
    expect(String(error)).toContain('J1');
    expect(String(error)).toMatch(/2/);
  }
});

for (const level of [1, 2]) for (const sign of [-1, 1]) for (const voltage of [-0.2, 0.2]) {
  it(`runs single IC for level ${level}, polarity ${sign}, VDS ${voltage}`, async () => {
    const deck = (ic: string, analysis: string) => `JFET single IC
Vd d 0 ${sign}
Vg g 0 0
J1 d g 0 jm IC=${voltage}${ic} M=2
.model jm ${sign === 1 ? 'NJF' : 'PJF'} LEVEL=${level} CGS=1n CGD=0.5n
${analysis}
.end`;
    for (const analysis of ['.op', '.tran 0.1u 1u uic']) {
      const a = await simulate(deck('', analysis));
      const b = await simulate(deck(',0', analysis));
      if (a.dc) {
        expect(a.dc.voltage('d')).toBe(b.dc!.voltage('d'));
        expect(a.dc.current('Vd')).toBe(b.dc!.current('Vd'));
      } else {
        expect(Array.from(a.transient!.voltage('d'))).toEqual(Array.from(b.transient!.voltage('d')));
        expect(Array.from(a.transient!.voltage('g'))).toEqual(Array.from(b.transient!.voltage('g')));
      }
    }
  });
}
