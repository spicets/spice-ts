import { describe, expect, it } from 'vitest';
import { simulateProtocolV1 } from '@spice-ts/core';
import type { AcResultV1, SimulationRequestV1, SpiceTsCircuitDocumentV1 } from '@spice-ts/core/protocol';
import { createSpiceEngine } from './index.js';

const document = (): SpiceTsCircuitDocumentV1 => ({
  format: 'spice-ts', schemaVersion: '1.0', models: [{ name: 'DM', type: 'D', params: { IS: 1e-14, N: 1 } }], subcircuits: [],
  circuit: { nets: ['in', 'out'], components: [
    { type: 'V', name: 'V1', id: 'V1', ports: [{ name: 'p', net: 'in' }, { name: 'n', net: '0' }], params: { waveform: 'ac', dc: 2, magnitude: 1, phase: 30 } },
    { type: 'R', name: 'R1', id: 'R1', ports: [{ name: 'p', net: 'in' }, { name: 'n', net: 'out' }], params: { resistance: 1000 } },
    { type: 'D', name: 'D1', id: 'D1', ports: [{ name: 'anode', net: 'out' }, { name: 'cathode', net: '0' }], params: {}, model: 'DM' },
  ] }, analyses: [{ type: 'ac', variation: 'dec', points: 5, startFreq: 10, stopFreq: 1e8 }],
});
const request = (d: SpiceTsCircuitDocumentV1): SimulationRequestV1 => ({ apiVersion: '1', input: { format: 'spice-ts', document: d }, outputs: ['V(out)', 'I(V1)'] });
const cartesian = (value: { magnitude: number; phaseDegrees: number }) => [value.magnitude * Math.cos(value.phaseDegrees * Math.PI / 180), value.magnitude * Math.sin(value.phaseDegrees * Math.PI / 180)];

function compare(actual: AcResultV1, expected: AcResultV1) {
  expect(actual.frequencyHz).toEqual(expected.frequencyHz);
  let max = 0, sumSquares = 0, count = 0;
  for (const [field, name] of [['voltagePhasors', 'out'], ['currentPhasors', 'V1']] as const) {
    const a = actual[field][name]!, b = expected[field][name]!;
    expect(a).toHaveLength(b.length);
    const scale = Math.max(...b.map(v => v.magnitude), 1e-30);
    for (let i = 0; i < b.length; i++) {
      const [ar, ai] = cartesian(a[i]!), [br, bi] = cartesian(b[i]!);
      expect([ar, ai, br, bi].every(Number.isFinite)).toBe(true);
      const error = Math.hypot(ar! - br!, ai! - bi!) / scale;
      max = Math.max(max, error); sumSquares += error * error; count++;
    }
  }
  expect(max).toBeLessThanOrEqual(0.01);
  return { max, rms: Math.sqrt(sumSquares / count), count };
}

const fixtures = [
  { name: 'forward', bias: 2, model: '', current: false },
  { name: 'reverse', bias: -2, model: '', current: false },
  { name: 'forward CJO TT', bias: 2, model: ' CJO=20p TT=2n', current: false },
  { name: 'reverse CJO TT current excitation', bias: -2, model: ' CJO=20p TT=2n', current: true },
];

describe('native diode WASM AC', () => {
  it('rejects an unrepresentable frequency grid rather than returning empty traces', async () => {
    const d = document();
    d.analyses = [{ type: 'ac', variation: 'dec', points: 5, startFreq: 1e-300, stopFreq: 1e300 }];
    const wasm = await createSpiceEngine({ backend: 'spice-ts-wasm' });
    try {
      for (const result of [await wasm.validate(request(d), { requestId: 'grid-validation' }), await wasm.simulate(request(d), { requestId: 'grid-simulation' })]) {
        expect(result).toMatchObject({ ok: false, error: { code: 'INVALID_REQUEST', phase: 'validation' } });
      }
    } finally { await wasm.close(); }
  });

  it.each(fixtures)('matches core and text complex outputs: $name', async fixture => {
    const d = document();
    d.circuit.components[0]!.params.dc = fixture.bias;
    if (fixture.model) Object.assign(d.models[0]!.params, { CJO: 20e-12, TT: 2e-9 });
    if (fixture.current) {
      d.circuit.components[0]!.params = { dc: fixture.bias };
      d.circuit.components.push({ type: 'I', name: 'I1', id: 'I1', ports: [{ name: 'p', net: '0' }, { name: 'n', net: 'out' }], params: { waveform: 'ac', magnitude: 0.001, phase: 30 } });
    }
    const source = `V1 in 0 DC ${fixture.bias}${fixture.current ? '' : ' AC 1 30'}\nR1 in out 1k\nD1 out 0 DM\n${fixture.current ? 'I1 0 out AC 0.001 30\n' : ''}.model DM D(IS=1e-14 N=1${fixture.model})\n.ac dec 5 10 100meg`;
    const input = request(d);
    const wasm = await createSpiceEngine({ backend: 'spice-ts-wasm' });
    try {
      expect(await wasm.validate(input, { requestId: fixture.name })).toMatchObject({ ok: true });
      const result = await wasm.simulate(input, { requestId: fixture.name });
      const text = await wasm.simulate({ apiVersion: '1', input: { format: 'spice', source }, outputs: ['V(out)', 'I(V1)'] }, { requestId: 'text' });
      expect(result, JSON.stringify(result)).toMatchObject({ ok: true, metadata: { backend: 'spice-ts-wasm' } });
      if (!result.ok || !text.ok) throw new Error(JSON.stringify({ result, text }));
      const a = result.data.analyses[0], b = text.data.analyses[0], c = (await simulateProtocolV1(input)).analyses[0];
      if (a?.type !== 'ac' || b?.type !== 'ac' || c?.type !== 'ac') throw new Error('expected AC');
      console.log('diode AC parity', JSON.stringify({ fixture: fixture.name, core: compare(a, c), text: compare(a, b) }));
      if (fixture.model) expect(Math.abs(a.voltagePhasors.out!.at(-1)!.phaseDegrees - a.voltagePhasors.out![0]!.phaseDegrees)).toBeGreaterThan(1);
    } finally { await wasm.close(); }
  });

  it('matches the independent zero-bias small-signal gain and source current', async () => {
    const d = document();
    d.circuit.components[0]!.params = { waveform: 'ac', dc: 0, magnitude: 1, phase: 0 };
    d.models[0]!.params.IS = 1e-5;
    const wasm = await createSpiceEngine({ backend: 'spice-ts-wasm' });
    try {
      const result = await wasm.simulate(request(d), { requestId: 'analytic' });
      if (!result.ok) throw new Error(JSON.stringify(result.error));
      const a = result.data.analyses[0];
      if (a?.type !== 'ac') throw new Error('expected AC');
      const vt = 1.380649e-23 * (273.15 + 27) / 1.602176634e-19;
      const g = 1e-5 / vt;
      const gain = 1 / (1 + 1000 * g);
      const current = (gain - 1) / 1000;
      const [vRe, vIm] = cartesian(a.voltagePhasors.out![0]!);
      const [iRe, iIm] = cartesian(a.currentPhasors.V1![0]!);
      console.log('diode AC analytic', JSON.stringify({ expected: { gain, current }, actual: { vRe, vIm, iRe, iIm } }));
      expect(vRe).toBeCloseTo(gain, 5); expect(vIm).toBeCloseTo(0, 10);
      expect(iRe).toBeCloseTo(current, 8); expect(iIm).toBeCloseTo(0, 10);
    } finally { await wasm.close(); }
  });

  it('retains validation errors and resource limits', async () => {
    const wasm = await createSpiceEngine({ backend: 'spice-ts-wasm' });
    try {
      const invalidModel = document(); invalidModel.models[0]!.type = 'NPN';
      const invalidParameter = document(); invalidParameter.models[0]!.params.IKF = 1;
      const invalidPorts = document(); invalidPorts.circuit.components[2]!.ports.pop();
      const invalidRange = document(); invalidRange.analyses = [{ type: 'ac', variation: 'dec', points: 5, startFreq: 100, stopFreq: 10 }];
      const transient = document(); transient.analyses = [{ type: 'tran', timestep: 1e-6, stopTime: 1e-3 }];
      const inputs: [SimulationRequestV1, string][] = [[request(invalidModel), 'UNSUPPORTED_FEATURE'], [request(invalidParameter), 'UNSUPPORTED_FEATURE'], [request(invalidPorts), 'INVALID_CIRCUIT'], [request(invalidRange), 'INVALID_REQUEST'], [request(transient), 'UNSUPPORTED_FEATURE'], [{ ...request(document()), options: { limits: { maxResultPoints: 2 } } }, 'RESOURCE_LIMIT']];
      for (const execute of [wasm.validate.bind(wasm), wasm.simulate.bind(wasm)]) {
        for (const [input, code] of inputs) expect(await execute(input, { requestId: 'error' })).toMatchObject({ ok: false, error: { code } });
      }
    } finally { await wasm.close(); }
  });
});
