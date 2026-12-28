import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BJT } from './bjt.js';
import { parse } from '../parser/index.js';
import { simulate } from '../simulate.js';
import { resolveOptions } from '../types.js';
import { solveDCSweep } from '../analysis/dc-sweep.js';
import { solveStep } from '../analysis/step.js';

const oracle = JSON.parse(readFileSync(new URL('../../../../benchmarks/bjt-early-temperature/oracle.json', import.meta.url), 'utf8')) as {
  name: string; deck: string; values: Record<string, number[]>;
}[];

function record(name: string) {
  const found = oracle.find(entry => entry.name === name);
  if (!found) throw new Error(`Missing native fixture: ${name}`);
  return found;
}

describe('BJT Early voltage temperature coefficients #3150', () => {
  it.each(oracle)('matches ngspice-47: $name', async ({ deck, values }) => {
    const result = await simulate(deck);
    for (const [signal, expected] of Object.entries(values)) {
      const name = signal.slice(2, -1);
      const current = signal.startsWith('i(');
      const actual = result.dcSweep ? Array.from(current ? result.dcSweep.current(name) : result.dcSweep.voltage(name))
        : [current ? result.dc!.current(name) : result.dc!.voltage(name)];
      expect(actual).toHaveLength(expected.length);
      const peak = Math.max(current ? 1e-10 : 1e-4, ...expected.map(Math.abs));
      const errors = expected.map((value, i) => Math.abs(actual[i] - value) / peak);
      expect(Math.max(...errors)).toBeLessThanOrEqual(0.01);
      expect(Math.sqrt(errors.reduce((sum, error) => sum + error * error, 0) / errors.length)).toBeLessThanOrEqual(0.01);
    }
  });

  it.each(['NPN', 'PNP'])('each coefficient changes native and simulated %s output', async polarity => {
    for (const [mode, labels] of [['forward', ['tvaf1', 'tvaf2']], ['reverse', ['tvar1', 'tvar2']]] as const) {
      const baseline = record(`${polarity}-${mode}-100-zero-op-normal`);
      const base = (await simulate(baseline.deck)).dc!.current('vc');
      for (const label of labels) {
        const varied = record(`${polarity}-${mode}-100-${label}-op-normal`);
        const actual = (await simulate(varied.deck)).dc!.current('vc');
        const nativeBase = baseline.values['i(vc)'][0];
        expect(Math.abs((varied.values['i(vc)'][0] - nativeBase) / nativeBase)).toBeGreaterThan(0.01);
        expect(Math.abs((actual - base) / base)).toBeGreaterThan(0.01);
      }
    }
  });

  it('restores nominal values and does not impose a positivity rule on the polynomial', () => {
    const device = new BJT('Q1', [0, 1, -1], { VAF: 5, VAR: 7, TVAF1: -0.02, TVAR1: -0.02 });
    device.setTemperature(100);
    expect(device.params.VAF).toBeCloseTo(-2.3, 12);
    expect(device.params.VAR).toBeCloseTo(-3.22, 12);
    device.setTemperature(27);
    expect(device.params.VAF).toBe(5);
    expect(device.params.VAR).toBe(7);
    const disabledCases: Record<string, number>[] = [{}, { VAF: 0, VAR: 0 }];
    for (const params of disabledCases) {
      const disabled = new BJT('Q2', [0, 1, -1], { ...params, TVAF1: -0.02, TVAR1: -0.02 });
      disabled.setTemperature(100);
      expect(disabled.params.VAF).toBe(Infinity);
      expect(disabled.params.VAR).toBe(Infinity);
    }
  });

  it.each([['VAF', 'TVAF1'], ['VAR', 'TVAR1']])('rejects a zero temperature-adjusted %s', async (early, coefficient) => {
    const deck = `Zero Early voltage\nVC c 0 2\nVB b 0 .7\nQ1 c b 0 QM\n.model QM NPN TNOM=27 ${early}=1 ${coefficient}=-.01\n.options temp=127\n.op\n.end`;
    await expect(simulate(deck)).rejects.toThrow(/temperature-adjusted.*Early voltage/);
    const device = new BJT('Q1', [0, 1, -1], { [early]: 1, [coefficient]: -0.01 });
    const before = { ...device.params };
    expect(() => device.setTemperature(127)).toThrow(/temperature-adjusted.*Early voltage/);
    expect(device.getTemperature()).toBe(27);
    expect(device.params).toEqual(before);
  });

  it('keeps instance temperatures isolated for a shared model', async () => {
    const input = `Early instances\nVC1 c1 0 2\nVB1 b1 0 .7\nVC2 c2 0 2\nVB2 b2 0 .7\nQ1 c1 b1 0 QM DTEMP=10\nQ2 c2 b2 0 QM DTEMP=50\n.model QM NPN VAF=5 VAR=5 TVAF1=.005 TVAR2=.00005\n.options temp=27\n.op\n.end`;
    const both = (await simulate(input)).dc!;
    for (const [i, offset] of [[1, 10], [2, 50]]) {
      const single = `Early single\nVC c 0 2\nVB b 0 .7\nQ1 c b 0 QM DTEMP=${offset}\n.model QM NPN VAF=5 VAR=5 TVAF1=.005 TVAR2=.00005\n.options temp=27\n.op\n.end`;
      expect(both.current(`VC${i}`)).toBeCloseTo((await simulate(single)).dc!.current('VC'), 12);
    }
    expect(Math.abs(both.current('VC1') - both.current('VC2'))).toBeGreaterThan(1e-6);
  });

  it.each(['step', 'dc'])('restores and repeats %s temperature sweeps', async kind => {
    const base = `Early sweep\nVC c 0 2\nVB b 0 .7\nQ1 c b 0 QM DTEMP=10\n.model QM NPN VAF=5 VAR=5 TVAF1=.005 TVAR2=.00005\n.options temp=27\n`;
    const input = `${base}${kind === 'step' ? '.step temp list 27 60 100\n.op' : '.dc TEMP 27 99 36'}\n.end`;
    const compiled = parse(input).compile();
    const device = compiled.devices.find(item => item instanceof BJT)!;
    const original = { ...device.params };
    for (let run = 0; run < 2; run++) {
      if (kind === 'step') solveStep(compiled, compiled.steps[0], undefined, []);
      else solveDCSweep(compiled, compiled.analyses[0] as Parameters<typeof solveDCSweep>[1], resolveOptions());
      expect(device.getTemperature()).toBe(37);
      expect(device.params).toEqual(original);
    }
    const result = await simulate(input, { stepWorkers: false });
    const temperatures = kind === 'step' ? [27, 60, 100] : [27, 63, 99];
    for (const [i, temperature] of temperatures.entries()) {
      const reference = (await simulate(`${base}.options temp=${temperature}\n.op\n.end`)).dc!.current('VC');
      const actual = kind === 'step' ? result.steps![i].dc!.current('VC') : result.dcSweep!.current('VC')[i];
      expect(actual).toBeCloseTo(reference, 12);
    }
  });
});
