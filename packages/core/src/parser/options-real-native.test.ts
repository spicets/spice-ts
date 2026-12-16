import { describe, expect, it } from 'vitest';
import { parse } from './index.js';
import { simulate } from '../simulate.js';

// Self-authored MIT probe, also runnable unchanged with ngspice-47 -b.
// ngspice-47: frontend/inp.c -> variable.c cp_setparse -> parser/numparse.c
// ft_numparse -> spiceif.c if_option -> spicelib/analysis/cktsopt.c OPTtbl.
// https://github.com/ngspice/ngspice/blob/ngspice-47/src/frontend/parser/numparse.c
// https://github.com/ngspice/ngspice/blob/ngspice-47/src/spicelib/analysis/cktsopt.c
const deck = `native real options
V1 in 0 1
.options rshunt=1k5
.op
.end
`;
const option = (field: string) => `options test\n.options ${field}\n.end\n`;

describe('native real-valued .options', () => {
  it('uses the ngspice shunt value in public parse and simulation', async () => {
    expect(parse(deck).simulationOptions.rshunt).toBe(1000);
    const actual = (await simulate(deck)).dc!.current('V1');
    const decimal = (await simulate(deck.replace('1k5', '1000'))).dc!.current('V1');
    expect(Math.abs(actual - -0.001)).toBeLessThan(1e-12);
    expect(actual).toBe(decimal);
  });

  it.each([
    ['rshunt', 'rshunt'], ['xmu', 'xmu'], ['reltol', 'reltol'],
    ['abstol', 'abstol'], ['vntol', 'vntol'], ['gmin', 'deviceGmin'],
    ['trtol', 'trtol'], ['chgtol', 'chgtol'], ['ramptime', 'rampTime'],
  ] as const)('parses real %s using native suffix rules', (name, key) => {
    expect(parse(option(`${name}=1k5`)).simulationOptions[key]).toBe(1000);
    expect(parse(option(`${name}=2.5e-2k`)).simulationOptions[key]).toBe(0.025);
    expect(parse(option(`${name}=1d3`)).simulationOptions[key]).toBe(1);
    expect(parse(option(`${name}=1efoo`)).simulationOptions[key]).toBe(1);
    expect(parse(option(`${name}=1e0.5`)).simulationOptions[key]).toBeCloseTo(Math.sqrt(10), 14);
    expect(parse(option(`${name}=2.5`)).simulationOptions[key]).toBe(2.5);
  });

  it('keeps duplicates, shunt range warnings and integer option semantics', () => {
    expect(parse(option('reltol=1k5 reltol=2m5')).simulationOptions.reltol).toBe(0.002);
    expect(parse(option('rshunt=1k5 rshunt=0')).simulationOptions.rshunt).toBe(1000);
    expect(parse(option('itl1=1k5')).simulationOptions.maxIterations).toBe(1500);
    expect(parse(option('xmu=-1m5')).simulationOptions.xmu).toBe(-0.001);
    expect(() => parse(option('reltol=-1m5'))).toThrow(/line 2/i);
  });

  it.each(['abc', '1e999', 'NaN', '1e+', '1.2.3'])('retains line-aware errors for %s', value => {
    expect(() => parse(option(`rshunt=${value}`))).toThrow(/line 2/i);
    expect(() => parse(option(`reltol=${value}`))).toThrow(/line 2/i);
  });

  it('keeps an ordinary RC transient identical to decimal-equivalent options', async () => {
    const rc = `RC native options
V1 in 0 pulse(0 1 0 1u 1u 1m 2m)
R1 in out 1k
C1 out 0 1u
.options reltol=1m5 abstol=1p5
.tran 10u 100u
.end
`;
    const actual = (await simulate(rc)).transient!;
    const decimal = (await simulate(rc.replace('1m5', '0.001').replace('1p5', '1e-12'))).transient!;
    expect(actual.time).toEqual(decimal.time);
    expect(actual.voltage('out')).toEqual(decimal.voltage('out'));
    expect(actual.time.length).toBeGreaterThan(1);
  });
});
