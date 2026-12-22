import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parse } from './index.js';
import { Capacitor } from '../devices/capacitor.js';

// Self-authored MIT decks. Reference: ngspice-47, ngspice -n -b <deck>.
const deck = (card: string) => `Passive probe\nV1 in 0 AC 1\nR1 in out 1k\n${card}\n.ac lin 1 1k 1k\n.end\n`;

describe('unknown passive instance assignments', () => {
  it.each([
    'C1 out 0 1u TYPO=7', 'L1 out 0 1m TYPO=7',
    'C1 out 0 1u M 2 TYPO=7', 'L1 out 0 1m M 2 TYPO=7',
  ])('rejects %s with original context', async card => {
    const source = deck(card);
    const error = { code: 'PARSE_ERROR', line: 4, context: card, message: expect.stringMatching(/Unknown [CL] parameter 'TYPO' on [CL]1/) };
    expect(() => parse(source)).toThrow(expect.objectContaining(error));
    await expect(simulate(source)).rejects.toMatchObject(error);
  });

  it('rejects malformed inductor IND and keeps its original context', async () => {
    const card = 'L1 out 0 IND=1m2';
    const error = { code: 'PARSE_ERROR', line: 4, context: card, message: expect.stringContaining("'IND'") };
    expect(() => parse(deck(card))).toThrow(expect.objectContaining(error));
    await expect(simulate(deck(card))).rejects.toMatchObject(error);
  });

  // ngspice-47: ngspice -n -b <deck>, .print ac vr(out) vi(out).
  it.each([
    ['C1 out 0 1u M=2 IC=0.7 TEMP=37 TC1=0.01', '', 0.005206285, -0.0719665],
    ['C1 out 0 CMOD L=20u W=10u M=2', '.model CMOD C(CJ=0.01 CJSW=1n)', 1, -0.0000258867],
    ['L1 out 0 1m M=2 IC=0.7 TEMP=37 TC1=0.01', '', 0.00001194208, 0.003455711],
    ['L1 out 0 LMOD 1m NT=20 M=2', '.model LMOD L(IND=1m)', 0.000009869507, 0.003141562],
  ])('preserves numeric results for %s', async (card, model, real, imaginary) => {
    const source = deck(`${card}\n${model}`);
    const point = (await simulate(source)).ac!.voltage('out')[0];
    const radians = point.phase * Math.PI / 180;
    const close = (actual: number, expected: number) =>
      expect(Math.abs(actual - expected)).toBeLessThanOrEqual(1e-9 + Math.abs(expected) * 1e-5);
    close(point.magnitude * Math.cos(radians), real);
    close(point.magnitude * Math.sin(radians), imaginary);
  });

  it.each([
    ['C1 out 0 1u ESR=3 RPAR=1meg', 'C1 out 0 1u M 1 ESR=3 RPAR=1meg'],
    ['L1 out 0 1m RSER=3 CPAR=1n', 'L1 out 0 1m M 1 RSER=3 CPAR=1n'],
  ])('retains consumed passive extensions across forms', async (assigned, mixed) => {
    const a = (await simulate(deck(assigned))).ac!.voltage('out')[0];
    const b = (await simulate(deck(mixed))).ac!.voltage('out')[0];
    expect(a).toEqual(b);
  });

  it.each([
    ['C1 out 0 1u M 2 CAPACITANCE=2u', 'C1 out 0 2u M=2'],
    ['L1 out 0 1m M 2 INDUCTANCE=2m', 'L1 out 0 2m M=2'],
    ['C1 out 0 CAPACITANCE=2u', 'C1 out 0 C=2u'],
    ['L1 out 0 INDUCTANCE=2m', 'L1 out 0 L=2m'],
    ['C1 out 0 1u C=3u capacitance=2u', 'C1 out 0 2u'],
    ['L1 out 0 1m L=3m inductance=2m', 'L1 out 0 2m'],
    ['C1 out 0 1u CAPACITANCE=3u C=2u', 'C1 out 0 2u'],
    ['L1 out 0 1m INDUCTANCE=3m L=2m', 'L1 out 0 2m'],
  ])('uses the primary value alias in %s', async (card, equivalent) => {
    const actual = (await simulate(deck(card))).ac!.voltage('out')[0];
    const expected = (await simulate(deck(equivalent))).ac!.voltage('out')[0];
    expect(actual.magnitude).toBeCloseTo(expected.magnitude, 12);
    expect(actual.phase).toBeCloseTo(expected.phase, 10);
  });

  it('retains the capacitor model-first lead and assigned-value precedence', () => {
    const source = (card: string) => `precedence\n${card}\n.model CMOD C(CAP=5u)\n.op\n.end`;
    const value = (card: string) => {
      const device = parse(source(card)).compile().devices[0];
      expect(device).toBeInstanceOf(Capacitor);
      if (!(device instanceof Capacitor)) throw new Error('Expected capacitor');
      return device.getParameter();
    };
    expect(value('C1 out 0 CMOD 1u C=2u')).toBeCloseTo(1e-6, 12);
    expect(value('C1 out 0 CMOD 1u CAPACITANCE=2u')).toBeCloseTo(1e-6, 12);
    expect(value('C1 out 0 1u CAP=2u')).toBeCloseTo(2e-6, 12);
  });
});
