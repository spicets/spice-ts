import { describe, expect, it } from 'vitest';
import type { SimulationRequestV1 } from '@spice-ts/core/protocol';
import { executeTool } from './server.js';
import { runMonteCarlo } from './monte-carlo.js';

const ports = (a: string, b: string) => [{ name: 'p', net: a }, { name: 'n', net: b }];
const components = [
  { type: 'V', id: 'VDD', name: 'VDD', ports: ports('in', '0'), params: { waveform: 'dc', dc: 10 } },
  { type: 'R', id: 'R1', name: 'R1', ports: ports('in', 'out'), params: { resistance: 1000 } },
  { type: 'R', id: 'R2', name: 'R2', ports: ports('out', '0'), params: { resistance: 1000 } },
];
const request = { apiVersion: '1', input: { format: 'spice-ts', document: { format: 'spice-ts', schemaVersion: '1.0', circuit: { components, nets: ['in', 'out'] }, analyses: [{ type: 'op' }], models: [], subcircuits: [] } } };
const measurements = [{ kind: 'at', signal: 'v(out)', analysis: 0, at: 0 }, { kind: 'at', signal: 'i(VDD)', analysis: 0, at: 0 }];
const args = { request, runs: 4, seed: 12345, tolerances: [{ element: 'vdd', sigma: 0.1, distribution: 'uniform' }], measurements };
type Stats = { count: number; unit: string; mean: number; std: number; min: number; max: number; p5: number; p95: number };

// Independent seed replay for the text reference requests, not an ngspice random oracle.
function draws(seed: number, distribution: 'uniform' | 'gaussian', count: number): number[] {
  let state = seed;
  const random = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (((t ^ (t >>> 14)) >>> 0) + 0.5) / 4294967296;
  };
  return Array.from({ length: count }, () => distribution === 'uniform' ? Math.sqrt(3) * (2 * random() - 1) : Math.sqrt(-2 * Math.log(random())) * Math.cos(2 * Math.PI * random()));
}
function stats(values: number[], unit: string): Stats {
  const sorted = [...values].sort((a, b) => a - b);
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const percentile = (p: number) => { const x = p * (sorted.length - 1); const i = Math.floor(x); return sorted[i] + (sorted[Math.ceil(x)] - sorted[i]) * (x - i); };
  return { count: values.length, unit, mean, std: Math.sqrt(values.reduce((s, v) => s + (v - mean) ** 2, 0) / (values.length - 1)), min: sorted[0], max: sorted[sorted.length - 1], p5: percentile(0.05), p95: percentile(0.95) };
}
async function reference(source: string, measures: typeof measurements) {
  const result = await executeTool('spice_measure', { request: { apiVersion: '1', input: { format: 'spice', source } }, measurements: measures });
  expect(result.isError, JSON.stringify(result.structuredContent)).not.toBe(true);
  return (result.structuredContent as { measurements: { value: number; unit: string }[] }).measurements;
}
function compare(actual: Stats[], expected: Stats[]) {
  let worst = 0;
  for (let i = 0; i < actual.length; i++) {
    expect(actual[i].unit).toBe(expected[i].unit);
    for (const key of ['count', 'mean', 'std', 'min', 'max', 'p5', 'p95'] as const) {
      const error = Math.abs(actual[i][key] - expected[i][key]);
      worst = Math.max(worst, error);
      expect(error, `${i} ${key}`).toBeLessThanOrEqual(Math.max(1e-12, Math.abs(expected[i][key]) * 1e-9));
    }
  }
  console.log('reference evidence', JSON.stringify({ expected, actual, worstAbsoluteError: worst }));
}

describe('native DC source Monte Carlo', () => {
  it('matches independently perturbed text divider OP statistics and repeats without mutation', async () => {
    const before = JSON.stringify(args);
    const result = await executeTool('spice_monte_carlo', args);
    expect(result.isError, JSON.stringify(result.structuredContent)).not.toBe(true);
    expect(await executeTool('spice_monte_carlo', args)).toEqual(result);
    expect(JSON.stringify(args)).toBe(before);
    const values: { value: number; unit: string }[][] = [];
    for (const draw of draws(12345, 'uniform', 4)) values.push(await reference(`* divider\nVDD in 0 ${10 * (1 + 0.1 * draw)}\nR1 in out 1000\nR2 out 0 1000\n.op\n.end`, measurements));
    compare((result.structuredContent as { statistics: Stats[] }).statistics, measurements.map((_, i) => stats(values.map(v => v[i].value), values[0][i].unit)));
  }, 120000);

  it('matches a negative current-biased resistor OP using Gaussian draws', async () => {
    const parts = [{ type: 'I', id: 'Ibias', name: 'Ibias', ports: ports('out', '0'), params: { dc: -0.002 } }, components[2]];
    const req = { ...request, input: { ...request.input, document: { ...request.input.document, circuit: { components: parts, nets: ['out'] } } } };
    const measure = [measurements[0]];
    const options = { ...args, request: req, seed: 314159, tolerances: [{ element: 'ibias', sigma: 0.1, distribution: 'gaussian' }], measurements: measure };
    const result = await executeTool('spice_monte_carlo', options);
    expect(result.isError, JSON.stringify(result.structuredContent)).not.toBe(true);
    expect(await executeTool('spice_monte_carlo', options)).toEqual(result);
    const values: { value: number; unit: string }[][] = [];
    for (const draw of draws(314159, 'gaussian', 4)) values.push(await reference(`* bias\nIbias out 0 ${-0.002 * (1 + 0.1 * draw)}\nR2 out 0 1000\n.op\n.end`, measure));
    compare((result.structuredContent as { statistics: Stats[] }).statistics, [stats(values.map(v => v[0].value), values[0][0].unit)]);
  }, 120000);

  it('supports mixed passive and source targets, zero sigma, and deterministic sample values', async () => {
    const parts = [...components, { type: 'I', id: 'Ibias', name: 'Ibias', ports: ports('out', '0'), params: { dc: -0.001 } }];
    const req = { ...request, input: { ...request.input, document: { ...request.input.document, circuit: { components: parts, nets: ['in', 'out'] } } } };
    const options = { ...args, request: req, tolerances: [
      { element: 'R1', sigma: 0.03, distribution: 'gaussian' }, { element: 'VDD', sigma: 0.02, distribution: 'uniform' }, { element: 'Ibias', sigma: 0.01, distribution: 'gaussian' },
    ] };
    const before = JSON.stringify(options);
    const result = await executeTool('spice_monte_carlo', options);
    expect(result.isError, JSON.stringify(result.structuredContent)).not.toBe(true);
    expect(await executeTool('spice_monte_carlo', options)).toEqual(result);
    expect(JSON.stringify(options)).toBe(before);
    const zero = await executeTool('spice_monte_carlo', { ...options, tolerances: options.tolerances.map(t => ({ ...t, sigma: 0 })) });
    expect(zero.isError, JSON.stringify(zero.structuredContent)).not.toBe(true);
    const nominal = await reference('* mixed\nVDD in 0 10\nR1 in out 1000\nR2 out 0 1000\nIbias out 0 -0.001\n.op\n.end', measurements);
    for (const [i, stat] of ((zero.structuredContent as { statistics: Stats[] }).statistics).entries()) {
      expect(Math.abs(stat.mean - nominal[i].value)).toBeLessThanOrEqual(1e-12);
      expect(stat.std).toBe(0);
    }
  }, 120000);

  it('replays voltage and negative current draws for both distributions', async () => {
    for (const distribution of ['uniform', 'gaussian'] as const) for (const [type, name, dc] of [['V', 'VDD', 10], ['I', 'Ibias', -0.002]] as const) {
      const part = { type, id: name, name, ports: ports('out', '0'), params: { dc } };
      const req = { ...request, input: { ...request.input, document: { ...request.input.document, circuit: { components: [part], nets: ['out'] } } } } as unknown as SimulationRequestV1;
      const seen: number[] = [];
      const options = { ...args, seed: 12345, tolerances: [{ element: name, sigma: 0.1, distribution }] };
      const run = () => runMonteCarlo(options, req, async changed => {
        if (changed.input.format !== 'spice-ts') throw Error('unexpected format');
        seen.push(Number(changed.input.document.circuit.components[0].params.dc));
        return { content: [], structuredContent: { measurements: measurements.map(() => ({ value: 1, unit: 'V' })) } };
      }, () => {});
      await run(); await run();
      const expected = draws(12345, distribution, 4).map(draw => dc * (1 + 0.1 * draw));
      expect(seen).toEqual([...expected, ...expected]);
      expect(seen.every(value => Math.sign(value) === Math.sign(dc))).toBe(true);
    }
  });

  it('rejects malformed targets before execution and keeps input unchanged', async () => {
    const invalidParts = [
      { ...components[0], params: { dc: 0 } }, { ...components[0], params: { dc: NaN } }, { ...components[0], params: { dc: Infinity } },
      { ...components[0], params: { dc: '{supply}' } }, { ...components[0], params: { waveform: 'ac', dc: 10, magnitude: 1 } },
      { ...components[0], params: { waveform: 'pulse', dc: 10 } }, { ...components[0], params: { dc: 10, distortionF1: { magnitude: 1 } } },
      { ...components[0], type: 'I' },
    ];
    const cases: { parts: unknown[]; targets: string[] }[] = invalidParts.map(p => ({ parts: [p, ...components.slice(1)], targets: ['VDD'] }));
    cases.push({ parts: components, targets: ['Vmissing'] }, { parts: [components[0], { ...components[0], name: 'vdd' }], targets: ['VDD'] }, { parts: components, targets: ['VDD', 'vdd'] });
    for (const item of cases) {
      const req = { ...request, input: { ...request.input, document: { ...request.input.document, circuit: { components: item.parts, nets: ['in', 'out'] } } } } as unknown as SimulationRequestV1;
      const before = JSON.stringify(req);
      let executed = false;
      await expect(runMonteCarlo({ ...args, tolerances: item.targets.map(element => ({ element, sigma: 0.1, distribution: 'uniform' })) }, req, async () => { executed = true; throw Error('unexpected execution'); }, () => {})).rejects.toMatchObject({ code: 'INVALID_REQUEST', phase: 'validation' });
      expect(executed).toBe(false);
      expect(JSON.stringify(req)).toBe(before);
    }
    for (const req of [{ apiVersion: '1', input: { format: 'spice', source: '* test\nVDD in 0 10\n.end' } }, { apiVersion: '1', input: { format: 'unknown' } }]) {
      await expect(runMonteCarlo(args, req as unknown as SimulationRequestV1, async () => { throw Error('unexpected execution'); }, () => {})).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
    }
  });

  it('rejects sign-crossing, underflow and overflow samples without clamping', async () => {
    for (const [dc, seed, sigma, distribution] of [
      [10, 35, 0.49, 'gaussian'], [-10, 35, 0.49, 'gaussian'],
      [Number.MIN_VALUE, 35, 0.2, 'gaussian'], [Number.MAX_VALUE, 1, 0.49, 'uniform'],
    ] as const) {
      const req = { ...request, input: { ...request.input, document: { ...request.input.document, circuit: {
        ...request.input.document.circuit, components: [{ ...components[0], params: { dc } }, ...components.slice(1)],
      } } } } as unknown as SimulationRequestV1;
      let executed = false;
      await expect(runMonteCarlo({ ...args, seed, runs: 1, tolerances: [{ element: 'VDD', sigma, distribution }] }, req,
        async () => { executed = true; throw Error('unexpected execution'); }, () => {})).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
      expect(executed).toBe(false);
    }
  });
});
