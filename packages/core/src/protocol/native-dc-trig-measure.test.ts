import { describe, expect, it } from 'vitest';
import Ajv2020 from 'ajv/dist/2020.js';
import { simulateProtocolV1 } from './adapter.js';
import { executeProtocolV1 } from './envelopes.js';
import { protocolSchemasV1 } from './wire/schemas.js';
import { parseTitleless } from '../parser/index.js';
import { simulate } from '../simulate.js';
import type { SimulationRequestV1 } from './types.js';

const component = (type: string, name: string, nets: string[], params: Record<string, number>) => ({ type, name, id: name, ports: nets.map((net, i) => ({ name: String(i), net })), params });
function request(start: number, stop: number, step: number, measurements: unknown[]): SimulationRequestV1 {
  return { apiVersion: '1', input: { format: 'spice-ts', document: { format: 'spice-ts', schemaVersion: '1.0', models: [], subcircuits: [], circuit: { nets: ['in', 'out'], components: [component('V', 'V1', ['in', '0'], { dc: 0 }), component('R', 'R1', ['in', 'out'], { resistance: 1000 }), component('R', 'R2', ['out', '0'], { resistance: 1000 })] }, analyses: [{ type: 'dc', source: 'V1', start, stop, step, measurements } as never] } } };
}
const ajv = new Ajv2020({ strict: true });
for (const schema of Object.values(protocolSchemasV1)) ajv.addSchema(schema);

describe('native DC TRIG/TARG measurements', () => {
  it('matches text and analytic sweep span for a rising divider', async () => {
    const measurement = { name: 'span', kind: 'trig', trig: { vector: 'v(out)', value: 1, rise: 1 }, targ: { vector: 'v(out)', value: 3, rise: 1 } };
    const input = request(0, 10, 0.25, [measurement]);
    const native = await simulateProtocolV1(input);
    const text = await simulate(parseTitleless('V1 in 0 0\nR1 in out 1k\nR2 out 0 1k\n.dc V1 0 10 0.25\n.meas dc span trig v(out) val=1 rise=1 targ v(out) val=3 rise=1'));
    const value = (native.analyses[0] as { measurements: { value: number }[] }).measurements[0]!.value;
    expect(text.measurements?.[0]?.status).toBe('ok');
    expect(Math.abs(value - text.measurements![0]!.value!)).toBeLessThanOrEqual(1e-12);
    expect(value).toBeCloseTo(4, 12);
    console.log('ascending DC span native/text:', value, text.measurements![0]!.value);
    expect(ajv.validate('https://spice-ts.dev/schemas/v1/simulation-request.schema.json', input)).toBe(true);
    expect(ajv.validate('https://spice-ts.dev/schemas/v1/simulation-result.schema.json', native)).toBe(true);
  });
  it.each([
    { label: 'fall', trig: { vector: 'v(out)', value: 4, fall: 1 }, targ: { vector: 'v(out)', value: 2, fall: 1 }, clause: 'trig v(out) val=4 fall=1 targ v(out) val=2 fall=1' },
    // The equal-resistor divider makes v(in,out) equal v(out). Text DC currently
    // cannot resolve differential vectors, so compare with its equivalent vector.
    { label: 'cross-last-differential', trig: { vector: 'v(in,out)', value: 4, cross: 'last' }, targ: { vector: 'v(in,out)', value: 2, cross: 'last' }, clause: 'trig v(out) val=4 cross=last targ v(out) val=2 cross=last' },
  ])('matches descending text sweep for $label', async ({ trig, targ, clause }) => {
    const input = request(10, 0, -0.25, [{ name: 'span', kind: 'trig', trig, targ }]);
    const native = await simulateProtocolV1(input);
    const text = await simulate(parseTitleless(`V1 in 0 0\nR1 in out 1k\nR2 out 0 1k\n.dc V1 10 0 -0.25\n.meas dc span ${clause}`));
    const value = (native.analyses[0] as { measurements: { value: number }[] }).measurements[0]!.value;

    expect(text.measurements?.[0]?.status).toBe('ok');
    expect(Math.abs(value - text.measurements![0]!.value!)).toBeLessThanOrEqual(1e-12);
    expect(value).toBeCloseTo(-4, 12);
    expect(ajv.validate('https://spice-ts.dev/schemas/v1/simulation-request.schema.json', input)).toBe(true);
    expect(ajv.validate('https://spice-ts.dev/schemas/v1/simulation-result.schema.json', native)).toBe(true);
    console.log('descending DC span native/text:', value, text.measurements![0]!.value);
  });
  it('reports a missing crossing without failing the analysis', async () => {
    const input = request(0, 10, 0.25, [{ name: 'missing', kind: 'trig', trig: { vector: 'v(out)', value: 1, rise: 1 }, targ: { vector: 'v(out)', value: 20, rise: 1 } }]);
    const result = await simulateProtocolV1(input);
    expect(result.analyses[0]).toMatchObject({ type: 'dc', measurements: [{ name: 'missing', diagnostic: { code: 'MEASUREMENT_FAILED' } }] });
    expect(ajv.validate('https://spice-ts.dev/schemas/v1/simulation-result.schema.json', result)).toBe(true);
  });
  it.each([
    [{ rise: 0 }, '/trig/rise'],
    [{ fall: 'first' }, '/trig/fall'],
    [{ cross: 1, rise: 1 }, '/trig'],
    [{ 'bad/key': 1 }, '/trig/bad~1key'],
  ])('rejects invalid crossing selector %j with its JSON pointer', async (selector, suffix) => {
    const input = request(0, 10, 0.25, [{ name: 'span', kind: 'trig', trig: { vector: 'v(out)', value: 1, ...selector }, targ: { vector: 'v(out)', value: 3 } }]);
    expect(await executeProtocolV1(input)).toMatchObject({ ok: false, error: { code: 'INVALID_REQUEST', details: { path: `/input/document/analyses/0/measurements/0${suffix}` } } });
    expect(ajv.validate('https://spice-ts.dev/schemas/v1/simulation-request.schema.json', input)).toBe(false);
  });
  it('rejects TRIG/TARG on nested sweeps', async () => {
    const input = request(0, 10, 0.25, [{ name: 'span', kind: 'trig', trig: { vector: 'v(out)', value: 1 }, targ: { vector: 'v(out)', value: 3 } }]);
    if (input.input.format !== 'spice-ts') throw new Error('native');
    const analysis = input.input.document.analyses[0];
    if (analysis.type !== 'dc') throw new Error('dc');
    input.input.document.circuit.components.push(component('V', 'V2', ['aux', '0'], { dc: 0 }));
    analysis.secondary = { source: 'V2', start: 0, stop: 1, step: 1 };
    expect(ajv.validate('https://spice-ts.dev/schemas/v1/simulation-request.schema.json', input)).toBe(false);
    expect(await executeProtocolV1(input)).toMatchObject({ ok: false, error: { code: 'INVALID_REQUEST', details: { path: '/input/document/analyses/0/measurements' } } });
  });
});
