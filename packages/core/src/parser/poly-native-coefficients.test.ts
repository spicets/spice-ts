import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parse } from './index.js';
import { ParseError } from '../errors.js';
import { translatePolySource } from './controlled-source.js';
import { compileBehavioralExpression, parseBehavioralExpression } from './behavioral-expression.js';

// Self-authored MIT test. ngspice-47 provenance and license: benchmarks/SOURCES.md.
describe('native POLY coefficient literals', () => {
  it('reads embedded-looking and exponent-plus-scale coefficients at the card boundary', async () => {
    const result = await simulate(['native poly', 'v1 in 0 1',
      'e1 out 0 poly(1) in 0 0 4k7', 'r1 out 0 1k', '.op', '.end'].join('\n'));
    expect(result.dc!.voltage('out')).toBeCloseTo(4000, 9);
  });

  it('matches ngspice-47 for E/G/F/H, two controls, quadratic terms and multipliers', async () => {
    const result = await simulate([
      'native poly coefficients', 'v1 a 0 1', 'v2 b 0 2', 'vs1 a c 0', 'r1 c 0 1',
      'vs2 b d 0', 'r2 d 0 2',
      'e1 eo 0 poly(2) a 0 b 0 0 4k7 1e3k 2foo 3k9 4mfoo', 're eo 0 1k',
      'g1 0 go poly(2) a 0 b 0 0 4k7 1e3k 2foo 3k9 4mfoo m=2', 'rg go 0 1',
      'f1 0 fo poly(2) vs1 vs2 0 4k7 1e3k 2foo 3k9 4mfoo m=2', 'rf fo 0 1',
      'h1 ho 0 poly(2) vs1 vs2 0 4k7 1e3k 2foo 3k9 4mfoo', 'rh ho 0 1k',
      '.op', '.end',
    ].join('\n'));
    const references = { eo: 2010000.016, go: 4020000.032, fo: 2014000.008, ho: 1007000.004 };
    for (const [node, expected] of Object.entries(references)) {
      const actual = result.dc!.voltage(node);
      expect(Math.abs(actual - expected)).toBeLessThanOrEqual(1e-12 * Math.abs(expected) + 1e-12);
    }
  });

  it.each(['1d-3', '1d+3', '1d+3k', '1d-3volts'])('matches ngspice-47 for signed-D coefficient %s', async coefficient => {
    const result = await simulate(`signed D\nv1 in 0 1\ne1 out 0 poly(1) in 0 0 ${coefficient}\nr1 out 0 1k\n.op\n.end`);
    expect(result.dc!.voltage('out')).toBeCloseTo(1, 12);
  });

  it('ignores punctuation after an embedded-looking native literal tail', async () => {
    const result = await simulate('poly tail\nv1 in 0 1\ne1 out 0 poly(1) in 0 0 4k7!\nr1 out 0 1k\n.op\n.end');
    expect(result.dc!.voltage('out')).toBeCloseTo(4000, 9);
  });

  it('ignores punctuation after a native scale suffix', async () => {
    const result = await simulate('poly tail\nv1 in 0 1\ne1 out 0 poly(1) in 0 0 4k!\nr1 out 0 1k\n.op\n.end');
    expect(result.dc!.voltage('out')).toBeCloseTo(4000, 9);
  });

  it('preserves a nonzero subnormal coefficient through behavioral lowering', () => {
    const card = translatePolySource(['e1', 'out', '0', 'poly', '1', 'in', '0', '0', '12e-310'], 1, '');
    const expression = card!.split(' = ')[1].replace(/ spice2poly=1$/, '');
    const compiled = compileBehavioralExpression(parseBehavioralExpression(expression));
    // INPevaluate multiplies the integer mantissa by the rounded power of ten.
    expect(compiled.evaluate([1], new Float64Array(compiled.nodes.length))).toBe(12 * 1e-310);
  });

  it.each([
    ['2volts*3', 6], ['2kvolts+3', 2003], ['1e-3volts*2', 0.002],
    ['2volts>=2', 1], ['-2volts*3', -6],
  ])('preserves the coefficient expression %s with a unit tail', async (coefficient, expected) => {
    const result = await simulate(`poly unit expression\nv1 in 0 1\ne1 out 0 poly(1) in 0 0 ${coefficient}\nr1 out 0 1k\n.op\n.end`);
    expect(result.dc!.voltage('out')).toBeCloseTo(expected, 12);
  });

  it.each(['e', 'g', 'f', 'h'].flatMap(type => ['2*{gain}', "2*'gain'"].map(coefficient => [type, coefficient])))
  ('preserves deferred %s POLY coefficient %s', async (type, coefficient) => {
    const currentOutput = type === 'g' || type === 'f';
    const currentControl = type === 'f' || type === 'h';
    const card = `${type}1 ${currentOutput ? '0 out' : 'out 0'} poly(1) ${currentControl ? 'vsense' : 'in 0'} 0 ${coefficient}`;
    const result = await simulate([
      'deferred poly parameter', '.subckt amp in out params: gain=3',
      'vsense in sense 0', 'rsense sense 0 1', card, '.ends',
      'v1 in 0 1', 'x1 in out amp', 'rout out 0 1', '.op', '.end',
    ].join('\n'));
    expect(result.dc!.voltage('out')).toBeCloseTo(6, 12);
  });

  it('preserves ordinary coefficient expressions', async () => {
    const result = await simulate('poly expression\nv1 in 0 1\ne1 out 0 poly(1) in 0 0 2*3\nr1 out 0 1k\n.op\n.end');
    expect(result.dc!.voltage('out')).toBeCloseTo(6, 12);
  });

  it.each([
    ['2>1', 1], ['2<1', 0], ['2>=2', 1], ['2<=1', 0],
    ['2==1', 0], ['2!=1', 1], ['2&&0', 0], ['2||0', 1],
  ])('preserves the coefficient expression %s', async (coefficient, expected) => {
    const result = await simulate(`poly expression\nv1 in 0 1\ne1 out 0 poly(1) in 0 0 ${coefficient}\nr1 out 0 1k\n.op\n.end`);
    expect(result.dc!.voltage('out')).toBeCloseTo(expected, 12);
  });

  it('does not accept embedded-looking literals in direct B expressions', () => {
    expect(() => parse('direct b\nv1 in 0 1\nb1 out 0 v=4k7*v(in)\nr1 out 0 1k\n.op\n.end')).toThrow(ParseError);
  });

  it('rejects nonfinite coefficients with a structured parse error', () => {
    expect(() => parse('invalid\nv1 in 0 1\ne1 out 0 poly(1) in 0 0 1e999\nr1 out 0 1k\n.op\n.end')).toThrow(ParseError);
  });
});
