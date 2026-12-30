import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BJT } from './bjt.js';
import { simulate } from '../simulate.js';

const oracle = JSON.parse(readFileSync(new URL('../../../../benchmarks/bjt-beta-temperature/oracle.json', import.meta.url), 'utf8')) as {
  name: string; deck: string; values: Record<string, number[]>;
}[];

describe('BJT beta temperature coefficients #3135', () => {
  it('uses the given forward beta polynomial independently of XTB', () => {
    const device = new BJT('Q1', [0, 1, -1], { BF: 100, BR: 4, XTB: 2, TBF1: 0.01 });
    device.setTemperature(47);
    expect(device.params.BF).toBeCloseTo(120, 10);
    expect(device.params.BR).toBeCloseTo(4 * ((47 + 273.15) / (27 + 273.15)) ** 2, 10);
  });

  it('keeps XTB when absent and follows ngspice given-zero semantics', () => {
    const absent = new BJT('Q1', [0, 1, -1], { BF: 100, XTB: 2 });
    const zero = new BJT('Q2', [0, 1, -1], { BF: 100, XTB: 2, TBF1: 0 });
    absent.setTemperature(80);
    zero.setTemperature(80);
    expect(absent.params.BF).toBeGreaterThan(100);
    expect(zero.params.BF).toBe(100);
    zero.setTemperature(27);
    expect(zero.params.BF).toBe(100);
  });

  it.each(oracle)('matches ngspice-47: $name', async ({ deck, values }) => {
    const result = await simulate(deck);
    for (const [signal, expected] of Object.entries(values)) {
      const node = signal.slice(2, -1);
      const current = signal.startsWith('i(');
      const actual = result.dcSweep ? Array.from(current ? result.dcSweep.current(node) : result.dcSweep.voltage(node))
        : [current ? result.dc!.current(node) : result.dc!.voltage(node)];
      expect(actual).toHaveLength(expected.length);
      const peak = Math.max(current ? 1e-10 : 1e-4, ...expected.map(Math.abs));
      for (let i = 0; i < expected.length; i++) expect(Math.abs(actual[i] - expected[i]) / peak).toBeLessThanOrEqual(0.01);
    }
  });

  it.each(['npn', 'pnp'])('each coefficient changes the corresponding %s gain in both engines', async polarity => {
    for (const [mode, labels] of [['forward', ['tbf1', 'tbf2']], ['reverse', ['tbr1', 'tbr2']]] as const) {
      const find = (label: string) => {
        const record = oracle.find(x => x.name === `${polarity}-${mode}-${label}-80-circuit-op`);
        if (!record) throw new Error('Missing oracle');
        return record;
      };
      const baseline = find('zero');
      const baseActual = (await simulate(baseline.deck)).dc!;
      const baseNativeGain = Math.abs(baseline.values['i(vc)'][0] / baseline.values['i(vb)'][0]);
      const baseActualGain = Math.abs(baseActual.current('vc') / baseActual.current('vb'));
      for (const label of labels) {
        const record = find(label);
        const actual = (await simulate(record.deck)).dc!;
        const nativeGain = Math.abs(record.values['i(vc)'][0] / record.values['i(vb)'][0]);
        const actualGain = Math.abs(actual.current('vc') / actual.current('vb'));
        expect(Math.abs(nativeGain / baseNativeGain - 1)).toBeGreaterThan(0.01);
        expect(Math.abs(actualGain / baseActualGain - 1)).toBeGreaterThan(0.01);
      }
    }
  });
});
