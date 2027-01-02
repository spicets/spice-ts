import { describe, expect, it } from 'vitest';
import { parse } from './parser/index.js';
import { simulate } from './index.js';
import { mesaInstanceState, mesaSeriesResistances, resolveMESAInstance, resolveMESAModel } from './devices/mesa-model.js';

const deck = (level: number, instance: string, model = '') => `MESA finite state
VD d 0 1
VG g 0 0
Z1 d g 0 h ${instance}
.model h nmf level=${level} ${model}
.end
`;

it('allows level 3 to ignore overflow in the level 2 beta while matching ngspice OP', async () => {
  const result = await simulate(`MESA level 3 inert beta
VD d 0 1
VG g 0 -0.5
VS s 0 0
Z1 d g s h L=1 W=1
.model h nmf level=3 zeta=1e308
.op
.end`);
  const reference = [-617.633893122282, 668.2181401535655, -50.5842470312838];
  for (const [i, source] of ['VD', 'VG', 'VS'].entries()) {
    expect(result.dc!.current(source)).toBeCloseTo(reference[i], 9);
  }
});

it('still rejects overflow in the level 2 active beta', () => {
  expect(() => parse(deck(2, 'L=1 W=1', 'zeta=1e308')).compile())
    .toThrow(/derived instance state beta must be finite/);
});

describe.each([2, 3])('MESA level %i finite state', level => {
  it('rejects overflowed active geometry while compiling a text deck', () => {
    expect(() => parse(deck(level, 'L=1e200 W=1e200')).compile())
      .toThrow(expect.objectContaining({ code: 'INVALID_CIRCUIT' }));
  });

  it('rejects overflowed temperature-scaled series resistance before expansion', () => {
    expect(() => parse(deck(level, 'TS=127 TD=127', 'RD=1e200 RTC1=1e200')).compile())
      .toThrow(expect.objectContaining({ code: 'INVALID_CIRCUIT' }));
  });

  it.each(['RD=1e200 RTC2=1e200', 'RDI=1e200 RTC2=1e200', 'RSI=1e200 RTC1=1e200'])(
    'rejects overflowed active resistance %s before stamping', model => {
      expect(() => parse(deck(level, 'TS=127 TD=127', model)).compile())
        .toThrow(expect.objectContaining({ code: 'INVALID_CIRCUIT' }));
    },
  );

  it.each([NaN, Infinity, -Infinity])('rejects nonfinite model input %s', value => {
    expect(() => resolveMESAModel({ name: 'h', type: 'NMF', params: { LEVEL: level, VTO: value } }))
      .toThrow(expect.objectContaining({ code: 'INVALID_CIRCUIT' }));
    const circuit = parse(deck(level, ''));
    circuit.addModel({ name: 'h', type: 'NMF', params: { LEVEL: level, VTO: value } });
    expect(() => circuit.compile()).toThrow(expect.objectContaining({ code: 'INVALID_CIRCUIT' }));
  });

  it.each([NaN, Infinity, -Infinity])('rejects nonfinite geometry %s', value => {
    expect(() => resolveMESAInstance({ L: value }))
      .toThrow(expect.objectContaining({ code: 'INVALID_CIRCUIT' }));
    expect(() => resolveMESAInstance({ W: value }))
      .toThrow(expect.objectContaining({ code: 'INVALID_CIRCUIT' }));
  });

  it('accepts default sentinel temperatures and representable geometry', () => {
    expect(resolveMESAModel({ name: 'h', type: 'NMF', params: { LEVEL: level } }).TLAMBDA)
      .toBe(Number.MAX_VALUE);
    expect(resolveMESAModel({ name: 'h', type: 'NMF', params: { LEVEL: level } }).TETA0)
      .toBe(Number.MAX_VALUE);
    expect(() => parse(deck(level, 'L=0.7u W=20u')).compile()).not.toThrow();
    expect(() => parse(deck(level, 'L=1e100 W=1e-100')).compile()).not.toThrow();
  });

  it('keeps zero resistances inert despite large temperature coefficients', () => {
    expect(() => parse(deck(level, 'TS=127 TD=127', 'RTC1=1e200')).compile()).not.toThrow();
  });

  it('accepts a representable scaled resistance despite an overflowing intermediate factor', () => {
    expect(() => parse(deck(level, 'TS=127 TD=127', 'RD=1e-200 RTC1=1e308')).compile()).not.toThrow();
    expect(() => parse(deck(level, 'TS=127 TD=127', 'RDI=1e-200 RTC1=1e308')).compile()).not.toThrow();
  });

  it('preserves nominal resistance when overflowing temperature terms cancel', () => {
    const model = resolveMESAModel({ name: 'h', type: 'NMF', params: {
      LEVEL: level, RD: 0.125, RDI: 0.125, RSI: 0.125, RTC1: 2 ** 1023, RTC2: -(2 ** 1022),
    } });
    const instance = resolveMESAInstance({ TS: 29, TD: 29 });
    expect(mesaSeriesResistances(model, instance).RD).toBe(0.125);
    expect(mesaInstanceState(model, instance).tRdi).toBe(0.125);
    expect(mesaInstanceState(model, instance).tRsi).toBe(0.125);
  });

  it('accepts inactive overflowed high-frequency lambda only when DELFO is zero', () => {
    expect(() => parse(deck(level, '', 'LAMBDA=0 TLAMBDA=-273.14 LAMBDAHF=1e308 DELFO=0')).compile()).not.toThrow();
    expect(() => parse(deck(level, '', 'LAMBDA=0 TLAMBDA=-273.14 LAMBDAHF=1e308 DELFO=1')).compile())
      .toThrow(/derived instance state tLambdahf must be finite/);
  });

  it('accepts an inert frequency corner when DELFO is zero', () => {
    expect(() => parse(deck(level, '', 'TF=-273.14 FLO=1 DELFO=0')).compile()).not.toThrow();
  });
});
