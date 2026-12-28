import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { simulate } from '../../simulate.js';

interface Plot { analysis: 'op' | 'dc'; variables: string[]; points: number[][] }
interface Case { deck: string; sha256: string; plots: Plot[] }
const base = new URL('../../../../../benchmarks/bsim4-gate-sidewall-tat/', import.meta.url);
const reference = JSON.parse(readFileSync(new URL('ngspice-47.json', base), 'utf8')) as { cases: Case[] };

describe('BSIM4 gate-sidewall TAT ngspice-47 parity', () => {
  it('records source and licence provenance', () => {
    const receipt = readFileSync(new URL('README.md', base), 'utf8');
    expect(receipt).toContain('a80f6e3e95d51534905b1f23410a951802666656');
    expect(receipt).toContain('ECL-2.0');
  });
  for (const temperature of [27, 100]) for (const [variant, signal] of [['source', 'i(vns)'], ['drain', 'i(vnd)']] as const) {
    it(`native ${variant} gate leakage changes ${signal} at ${temperature} C`, () => {
      const on = reference.cases.find(item => item.deck === `${variant}-${temperature}.cir`)!.plots.find(plot => plot.analysis === 'dc')!;
      const off = reference.cases.find(item => item.deck === `zero-${temperature}.cir`)!.plots.find(plot => plot.analysis === 'dc')!;
      const column = on.variables.indexOf(signal);
      expect(column).toBeGreaterThanOrEqual(0);
      expect(Math.max(...on.points.map((point, i) => Math.abs(point[column] - off.points[i][column])))).toBeGreaterThan(1e-10);
    });
  }
  for (const item of reference.cases) it(item.deck, async () => {
    const deck = readFileSync(new URL(item.deck, base), 'utf8');
    expect(createHash('sha256').update(deck).digest('hex')).toBe(item.sha256);
    const result = await simulate(deck);
    for (const plot of item.plots) for (const [column, signal] of plot.variables.entries()) {
      if (signal === 'v(v-sweep)') continue;
      const name = signal.slice(2, -1);
      const actual = plot.analysis === 'op'
        ? [signal.startsWith('i(') ? result.dc!.current(name) : result.dc!.voltage(name)]
        : signal.startsWith('i(') ? result.dcSweep!.current(name) : result.dcSweep!.voltage(name);
      expect(actual).toHaveLength(plot.points.length);
      const floor = signal.startsWith('i(') ? 1e-10 : 1e-4;
      const peak = Math.max(floor, ...plot.points.map(point => Math.abs(point[column])));
      const differences = plot.points.map((point, index) => (actual[index] - point[column]) / peak);
      const max = Math.max(...differences.map(Math.abs));
      const rms = Math.sqrt(differences.reduce((sum, value) => sum + value * value, 0) / differences.length);
      console.info(`${item.deck} ${plot.analysis} ${signal} max=${max} rms=${rms}`);
      expect(max, `${item.deck} ${plot.analysis} ${signal}`).toBeLessThanOrEqual(0.01);
    }
  });
});
