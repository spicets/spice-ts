import Ajv2020 from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import { parseTitleless } from '../parser/index.js';
import { simulate } from '../simulate.js';
import { simulateProtocolV1 } from './adapter.js';
import { executeProtocolV1 } from './envelopes.js';
import { protocolSchemasV1 } from './wire/schemas.js';
import type { SimulationRequestV1, SpiceTsCircuitDocumentV1 } from './types.js';

// Self-authored MIT circuit. First case also uses the existing ngspice-47 oracle
// in parser/distof-native-literals.test.ts (same electrical deck).
const source = (bias: number, resistor: number) => `V1 in 0 DC ${bias} DISTOF1 0.001\nD1 in out DM\nR1 out 0 ${resistor}\n.model DM D IS=1e-14 TT=0.1n CJO=2p\n.disto dec 1 1k 1k`;
function native(bias: number, resistance: number): SpiceTsCircuitDocumentV1 {
  return { format: 'spice-ts', schemaVersion: '1.0', models: [{ name: 'DM', type: 'D', params: { IS: 1e-14, TT: 0.1e-9, CJO: 2e-12 } }], subcircuits: [],
    circuit: { nets: ['in', 'out'], components: [
      { type: 'V', id: 'v', name: 'V1', ports: [{ name: 'p', net: 'in' }, { name: 'n', net: '0' }], params: { dc: bias, distortionF1: { magnitude: 0.001 } } },
      { type: 'D', id: 'd', name: 'D1', model: 'DM', ports: [{ name: 'anode', net: 'in' }, { name: 'cathode', net: 'out' }], params: {} },
      { type: 'R', id: 'r', name: 'R1', ports: [{ name: 'p', net: 'out' }, { name: 'n', net: '0' }], params: { resistance } },
    ] }, analyses: [{ type: 'disto', variation: 'dec', points: 1, startFreq: 1000, stopFreq: 1000 }] };
}
const textRequest = (deck: string): SimulationRequestV1 => ({ apiVersion: '1', input: { format: 'spice', source: deck } });
const nativeRequest = (doc: SpiceTsCircuitDocumentV1): SimulationRequestV1 => ({ apiVersion: '1', input: { format: 'spice-ts', document: doc } });

function near(actual: number, expected: number) {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(1e-15 + 1e-12 * Math.abs(expected));
}

describe('generic distortion envelopes', () => {
  it.each([[0.4, 1000], [0.6, 2200]])('matches helper and equivalent native circuit at bias %s', async (bias, resistance) => {
    const deck = source(bias, resistance);
    const helper = (await simulate(parseTitleless(deck))).distortion!;
    const text = await executeProtocolV1(textRequest(deck), { now: () => 1 });
    const request = nativeRequest(native(bias, resistance));
    const json = await executeProtocolV1(request, { now: () => 1 });
    const again = await executeProtocolV1(request, { now: () => 1 });
    expect(json).toEqual(again);
    expect(text.ok && json.ok).toBe(true);
    if (!text.ok || !json.ok) throw new Error('expected successful envelopes');
    expect(json.data.analyses[0].type).toBe('disto');
    expect(text.metadata.counts).toMatchObject({ requestedAnalyses: 1, completedAnalyses: 1, resultPoints: 1 });
    const result = text.data.analyses[0];
    if (result.type !== 'disto') throw new Error('expected disto');
    const nativeResult = json.data.analyses[0];
    if (nativeResult.type !== 'disto') throw new Error('expected native disto');
    expect(result.frequencyHz).toEqual(helper.frequencies);
    for (const [order, key] of [[2, 'second'], [3, 'third']] as const) {
      for (const [names, actual, getter] of [
        [helper.voltageNames(order), result.harmonics[key].voltagesV, (name: string) => helper.voltage(name, order)],
        [helper.currentNames(order), result.harmonics[key].currentsA, (name: string) => helper.current(name, order)],
      ] as const) for (const name of names) {
        expect(actual[name]).toHaveLength(helper.frequencies.length);
        getter(name).forEach((value, i) => { near(actual[name][i].real, value.real); near(actual[name][i].imaginary, value.imaginary); });
      }
      for (const kind of ['voltagesV', 'currentsA'] as const) for (const [name, values] of Object.entries(result.harmonics[key][kind])) {
        values.forEach((value, i) => { near(nativeResult.harmonics[key][kind][name][i].real, value.real); near(nativeResult.harmonics[key][kind][name][i].imaginary, value.imaginary); });
      }
    }
    const ajv = new Ajv2020({ allErrors: true, strict: true });
    for (const schema of Object.values(protocolSchemasV1)) ajv.addSchema(schema);
    const roundtrip = JSON.parse(JSON.stringify(json.data));
    expect(roundtrip).toEqual(json.data);
    expect(ajv.validate('https://spice-ts.dev/schemas/v1/simulation-result.schema.json', roundtrip), ajv.errorsText()).toBe(true);
    expect(await simulateProtocolV1(request)).toEqual(json.data);
  });

  it('selects voltage and current vectors in both harmonics', async () => {
    const request = textRequest(source(0.4, 1000));
    const full = await simulateProtocolV1(request);
    const selected = await simulateProtocolV1({ ...request, outputs: ['v(out)', 'i(V1)'] });
    const original = full.analyses[0];
    const result = selected.analyses[0];
    if (original.type !== 'disto' || result.type !== 'disto') throw new Error('expected disto');
    for (const order of ['second', 'third'] as const) {
      expect(original.harmonics[order].voltagesV.out).toBeDefined();
      expect(original.harmonics[order].currentsA.V1).toBeDefined();
      expect(result.harmonics[order].voltagesV).toEqual({ out: original.harmonics[order].voltagesV.out });
      expect(result.harmonics[order].currentsA).toEqual({ V1: original.harmonics[order].currentsA.V1 });
    }
  });

  it('matches the existing ngspice-47 oracle within its established tolerance', async () => {
    const terminal = await executeProtocolV1(textRequest(source(0.4, 1000)));
    if (!terminal.ok || terminal.data.analyses[0].type !== 'disto') throw new Error('expected disto');
    const result = terminal.data.analyses[0];
    const expected = [{ real: 1.9292146122178393e-8, imaginary: 5.492995762352499e-12 }, { real: 1.2331848054971748e-10, imaginary: -8.18359675928874e-15 }];
    for (const [i, harmonic] of [result.harmonics.second, result.harmonics.third].entries()) for (const part of ['real', 'imaginary'] as const) {
      expect(Math.abs(harmonic.voltagesV.out[0][part] - expected[i][part])).toBeLessThanOrEqual(Math.abs(expected[i][part]) > 1e-12 ? Math.abs(expected[i][part]) * 1e-6 : 1e-12);
    }
  });

  it.each(['disto', 'op'])('does not publish an oversized %s result', async (analysis) => {
    const deck = analysis === 'op' ? source(0.4, 1000).replace('.disto dec 1 1k 1k', '.op') : source(0.4, 1000);
    const callbacks: unknown[] = [];
    const terminal = await executeProtocolV1({ ...textRequest(deck), options: { limits: { maxSerializedResultBytes: 1 } } }, { onAnalysisComplete: value => callbacks.push(value) });
    expect(terminal).toMatchObject({ ok: false, error: { code: 'RESOURCE_LIMIT' }, partial: { analyses: [] }, metadata: { counts: { completedAnalyses: 0 } } });
    expect(callbacks).toEqual([]);
  });

  it('counts included analysis directives in execution metadata', async () => {
    const request: SimulationRequestV1 = { apiVersion: '1', input: { format: 'spice', source: source(0.4, 1000).replace('.disto dec 1 1k 1k', '.include analysis'), virtualFiles: { analysis: '.disto dec 1 1k 1k' } } };
    const terminal = await executeProtocolV1(request);
    expect(terminal).toMatchObject({ ok: true, metadata: { counts: { requestedAnalyses: 1, completedAnalyses: 1 } } });
    const limited = await executeProtocolV1({ ...request, options: { limits: { maxSerializedResultBytes: 1 } } });
    expect(limited).toMatchObject({ ok: false, metadata: { counts: { requestedAnalyses: 1, completedAnalyses: 0 } } });
  });

  it('enforces point, byte, and pre-cancellation limits', async () => {
    const request = textRequest(source(0.4, 1000).replace('.disto dec 1 1k 1k', '.disto dec 2 1k 10k'));
    for (const limits of [{ maxResultPoints: 1 }, { maxSerializedResultBytes: 1 }]) {
      const terminal = await executeProtocolV1({ ...request, options: { limits } });
      expect(terminal).toMatchObject({ ok: false, error: { code: 'RESOURCE_LIMIT' } });
    }
    const controller = new AbortController(); controller.abort();
    expect(await executeProtocolV1(request, { signal: controller.signal })).toMatchObject({ ok: false, error: { code: 'CANCELLED' } });
  });

  it('rejects BJT and two-tone inputs without approximation', async () => {
    const bjt = 'V1 in 0 DC 0.7 DISTOF1 0.001\nQ1 in in 0 QM\n.model QM NPN\n.disto dec 1 1k 1k';
    const twoTone = source(0.4, 1000).replace('DISTOF1 0.001', 'DISTOF1 0.001 DISTOF2 0.001').replace('.disto dec 1 1k 1k', '.disto dec 1 1k 1k 0.9');
    for (const deck of [bjt, twoTone]) expect(await executeProtocolV1(textRequest(deck))).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED_FEATURE' } });
  });
});
