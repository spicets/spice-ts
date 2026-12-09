import Ajv2020 from 'ajv/dist/2020.js';
import { expect, it } from 'vitest';
import { parseTitleless } from '../parser/index.js';
import { simulate } from '../simulate.js';
import { executeProtocolV1 } from './envelopes.js';
import { simulateProtocolV1 } from './adapter.js';
import { protocolSchemasV1 } from './wire/schemas.js';
import type { SimulationRequestV1, SpiceTsCircuitDocumentV1 } from './types.js';

// Self-authored MIT fixtures. The first is also the existing ngspice-47 oracle deck.
const source = (bias: number, resistance: number) => `V1 in 0 DC ${bias} DISTOF1 0.01\nD1 in out DM\nR1 out 0 ${resistance === 1000 ? '1k' : resistance}\n.model DM D IS=1e-14 TT=0.1n CJO=2p\n.disto dec 1 1k 1k`;
const text = (s: string): SimulationRequestV1 => ({ apiVersion: '1', input: { format: 'spice', source: s } });
function native(bias: number, resistance: number): SimulationRequestV1 {
  const document: SpiceTsCircuitDocumentV1 = {
    format: 'spice-ts', schemaVersion: '1.0', models: [{ name: 'DM', type: 'D', params: { IS: 1e-14, TT: 0.1e-9, CJO: 2e-12 } }], subcircuits: [],
    circuit: { nets: ['in', 'out'], components: [
      { type: 'V', id: 'V1', name: 'V1', ports: [{ name: 'p', net: 'in' }, { name: 'n', net: '0' }], params: { dc: bias, distortionF1: { magnitude: 0.01 } } },
      { type: 'D', id: 'D1', name: 'D1', model: 'DM', ports: [{ name: 'anode', net: 'in' }, { name: 'cathode', net: 'out' }], params: {} },
      { type: 'R', id: 'R1', name: 'R1', ports: [{ name: 'p', net: 'out' }, { name: 'n', net: '0' }], params: { resistance } },
    ] }, analyses: [{ type: 'disto', variation: 'dec', points: 1, startFreq: 1000, stopFreq: 1000 }],
  };
  return { apiVersion: '1', input: { format: 'spice-ts', document } };
}

it.each([[5, 1000], [0.6, 100]])('matches direct distortion for text and native diode deck %s/%s', async (bias, resistance) => {
  const s = source(bias, resistance);
  const helper = (await simulate(parseTitleless(s))).distortion!;
  const a = await executeProtocolV1(text(s), { now: () => 0 });
  const b = await executeProtocolV1(native(bias, resistance), { now: () => 0 });
  expect(a.ok, JSON.stringify(a)).toBe(true);
  expect(b.ok, JSON.stringify(b)).toBe(true);
  if (!a.ok || !b.ok) return;
  expect(JSON.parse(JSON.stringify(a))).toEqual(a);
  const result = a.data.analyses[0]!;
  const nativeResult = b.data.analyses[0]!;
  expect(result.type).toBe('disto');
  expect(nativeResult.type).toBe('disto');
  if (result.type !== 'disto' || nativeResult.type !== 'disto') return;
  expect(result.frequencyHz).toEqual(helper.frequencies);

  for (const order of [2, 3] as const) for (const kind of ['voltagesV', 'currentsA'] as const) {
    const names = kind === 'voltagesV' ? helper.voltageNames(order) : helper.currentNames(order);
    for (const name of names) {
      const expected = kind === 'voltagesV' ? helper.voltage(name, order) : helper.current(name, order);
      result.harmonics[order][kind][name]!.forEach((value, i) => {
        expect(Math.hypot(value.real - expected[i]!.real, value.imaginary - expected[i]!.imaginary)).toBeLessThanOrEqual(1e-15 + 1e-12 * Math.hypot(expected[i]!.real, expected[i]!.imaginary));
        const nativeValue = nativeResult.harmonics[order][kind][name]![i]!;

        expect(Math.hypot(nativeValue.real - expected[i]!.real, nativeValue.imaginary - expected[i]!.imaginary)).toBeLessThanOrEqual(1e-15 + 1e-12 * Math.hypot(expected[i]!.real, expected[i]!.imaginary));
      });
    }
  }

  const ajv = new Ajv2020({ allErrors: true, strict: true });
  for (const schema of Object.values(protocolSchemasV1)) ajv.addSchema(schema);
  expect(ajv.validate('https://spice-ts.dev/schemas/v1/simulation-result.schema.json', a.data), JSON.stringify(ajv.errors)).toBe(true);
  expect(await simulateProtocolV1(text(s))).toEqual(a.data);
});

it('matches the existing ngspice-47 oracle using the same deck body (title omitted)', async () => {
  const result = await executeProtocolV1(text(source(5, 1000)));
  expect(result.ok).toBe(true);
  if (!result.ok || result.data.analyses[0]!.type !== 'disto') return;
  const harmonic = result.data.analyses[0].harmonics;
  for (const [actual, expected] of [[harmonic[2].voltagesV.out![0]!, { real: 3.4226751262641196e-8, imaginary: -5.963111353742677e-14 }], [harmonic[3].voltagesV.out![0]!, { real: -2.60913158871938e-11, imaginary: 7.749962119917151e-17 }]] as const) {

    expect(Math.hypot(actual.real - expected.real, actual.imaginary - expected.imaginary) / Math.max(Math.hypot(expected.real, expected.imaginary), 1e-15)).toBeLessThan(0.005);
  }
});

it('enforces point, byte, cancellation and unsupported boundaries', async () => {
  for (const limits of [{ maxResultPoints: 0 }, { maxSerializedResultBytes: 1 }]) {
    const result = await executeProtocolV1({ ...text(source(5, 1000)), options: { limits } });
    expect(result.ok ? null : result.error.code).toBe('RESOURCE_LIMIT');
  }
  const controller = new AbortController(); controller.abort();
  const cancelled = await executeProtocolV1(text(source(5, 1000)), { signal: controller.signal });
  expect(cancelled.ok ? null : cancelled.error.code).toBe('CANCELLED');
  for (const deck of [source(5, 1000).replace('.disto dec 1 1k 1k', '.disto dec 1 1k 1k 0.9'), 'V1 in 0 DC 1 DISTOF1 0.01\nQ1 in in 0 QM\n.model QM NPN\n.disto dec 1 1k 1k']) {
    const result = await executeProtocolV1(text(deck));
    expect(result.ok ? null : result.error.code).toBe('UNSUPPORTED_FEATURE');
  }
});
