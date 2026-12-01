import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { Circuit } from '@spice-ts/core';
import { simulateProtocolV1 } from '@spice-ts/core';
import type { SimulationRequestV1, SpiceTsCircuitDocumentV1 } from '@spice-ts/core/protocol';
import { createSpiceEngine } from './index.js';
import { simulateLinearOpWasmV1, validateLinearOpWasmV1 } from './numeric-wasm.js';

const spies = vi.hoisted(() => ({ parse: vi.fn() }));
vi.mock('@spice-ts/core', async importOriginal => {
  const core = await importOriginal<typeof import('@spice-ts/core')>();
  return { ...core, parseTitleless: (...args: Parameters<typeof core.parseTitleless>) => { spies.parse(); return core.parseTitleless(...args); } };
});

function fixture(polarity: 'NPN' | 'PNP', grounded: boolean, reverse: boolean, current = false) {
  const sign = polarity === 'NPN' ? 1 : -1;
  const source = current ? 'IB' : 'VB';
  const end = sign * (current ? 2e-6 : 1.2);
  const start = reverse ? end : 0;
  const stop = reverse ? 0 : end;
  const step = (stop - start) / 12;
  const analysis = { type: 'dc' as const, source, start, stop, step };
  const doc: SpiceTsCircuitDocumentV1 = {
    format: 'spice-ts', schemaVersion: '1.0', models: [{ name: 'QM', type: polarity, params: { IS: 1e-14, BF: 120 } }], subcircuits: [],
    circuit: { nets: ['supply', 'bias', 'collector', 'base', 'emitter'], components: [
      { type: 'V', id: 'VCC', name: 'VCC', ports: [{ name: 'p', net: 'supply' }, { name: 'n', net: '0' }], params: { dc: sign * 5 } },
      { type: 'V', id: 'VB', name: 'VB', ports: [{ name: 'p', net: 'bias' }, { name: 'n', net: '0' }], params: { dc: sign * 1.2 } },
      { type: 'I', id: 'IB', name: 'IB', ports: [{ name: 'p', net: 'base' }, { name: 'n', net: '0' }], params: { dc: sign * 1e-7 } },
      { type: 'R', id: 'RC', name: 'RC', ports: [{ name: 'p', net: 'supply' }, { name: 'n', net: 'collector' }], params: { resistance: 1000 } },
      { type: 'R', id: 'RB', name: 'RB', ports: [{ name: 'p', net: 'bias' }, { name: 'n', net: 'base' }], params: { resistance: 100000 } },
      ...(!grounded ? [{ type: 'R', id: 'RE', name: 'RE', ports: [{ name: 'p', net: 'emitter' }, { name: 'n', net: '0' }], params: { resistance: 100 } }] : []),
      { type: 'Q', id: 'Q1', name: 'Q1', ports: [{ name: 'collector', net: 'collector' }, { name: 'base', net: 'base' }, { name: 'emitter', net: grounded ? '0' : 'emitter' }], model: 'QM', params: {} },
    ] }, analyses: [analysis],
  };
  const text = `VCC supply 0 ${sign * 5}\nVB bias 0 ${sign * 1.2}\nIB base 0 ${sign * 1e-7}\nRC supply collector 1k\nRB bias base 100k\n${grounded ? '' : 'RE emitter 0 100\n'}Q1 collector base ${grounded ? '0' : 'emitter'} QM\n.model QM ${polarity}(IS=1e-14 BF=120)\n.dc ${source} ${start} ${stop} ${step}`;
  const input: SimulationRequestV1 = { apiVersion: '1', input: { format: 'spice-ts', document: doc } };
  return { input, doc, text };
}

describe('native BJT WASM DC sweeps', () => {
  it('validates and simulates a single source sweep', async () => {
    const { input } = fixture('NPN', false, false);
    const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
    try {
      expect(await engine.validate(input, { requestId: 'native' })).toMatchObject({ ok: true });
      expect(await engine.simulate(input, { requestId: 'native' })).toMatchObject({ ok: true, metadata: { backend: 'spice-ts-wasm' } });
    } finally { await engine.close(); }
  });

  it('uses native compilation and WASM without parsing or serialization', async () => {
    const { input, text } = fixture('NPN', false, false);
    const conversion = vi.spyOn(Circuit.prototype, 'toNetlist').mockImplementation(() => { throw new Error('unexpected serialization'); });
    const instantiate = vi.spyOn(WebAssembly, 'instantiate');
    const bytes = readFileSync(new URL('../native/dense-solver.wasm', import.meta.url));
    try {
      spies.parse.mockClear();
      expect(validateLinearOpWasmV1(input)).toMatchObject({ status: 'valid' });
      expect((await simulateLinearOpWasmV1(input, bytes)).analyses[0]?.type).toBe('dc');
      expect(spies.parse).not.toHaveBeenCalled();
      expect(conversion).not.toHaveBeenCalled();
      expect(instantiate).toHaveBeenCalled();
      validateLinearOpWasmV1({ apiVersion: '1', input: { format: 'spice', source: text } });
      expect(spies.parse).toHaveBeenCalled();
    } finally { conversion.mockRestore(); instantiate.mockRestore(); }
  });

  it.each([
    ...(['NPN', 'PNP'] as const).flatMap(polarity => [false, true].flatMap(grounded => [false, true].map(reverse => ({ polarity, grounded, reverse, current: false })))),
    { polarity: 'NPN' as const, grounded: false, reverse: true, current: true },
  ])('matches text and core for $polarity grounded=$grounded reverse=$reverse current=$current', async ({ polarity, grounded, reverse, current }) => {
    const { input, text } = fixture(polarity, grounded, reverse, current);
    const original = structuredClone(input);
    const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
    try {
      expect(await engine.validate(input, { requestId: 'native' })).toMatchObject({ ok: true });
      const result = await engine.simulate(input, { requestId: 'native' });
      const again = await engine.simulate(input, { requestId: 'native' });
      expect(result, JSON.stringify(result)).toMatchObject({ ok: true, metadata: { backend: 'spice-ts-wasm' } });
      if (!result.ok || !again.ok) throw new Error(JSON.stringify(result));
      expect(again.data).toEqual(result.data);
      expect(input).toEqual(original);
      const textResult = await engine.simulate({ apiVersion: '1', input: { format: 'spice', source: text } }, { requestId: 'text' });
      if (!textResult.ok) throw new Error(JSON.stringify(textResult));
      const actual = result.data.analyses[0];
      const core = (await simulateProtocolV1(input)).analyses[0];
      const textDc = textResult.data.analyses[0];
      if (actual?.type !== 'dc' || core?.type !== 'dc' || textDc?.type !== 'dc') throw new Error('expected DC');
      let maxAbsoluteError = 0, maxRelativeError = 0;
      for (const reference of [core, textDc]) {
        expect(actual.axis.name).toEqual(reference.axis.name);
        expect(actual.axis.unit).toEqual(reference.axis.unit);
        const compare = (values: number[], expected: number[], label: string) => {
          expect(values).toHaveLength(expected.length);
          expected.forEach((value, i) => {
            const error = Math.abs(values[i]! - value);
            maxAbsoluteError = Math.max(maxAbsoluteError, error);
            if (value !== 0) maxRelativeError = Math.max(maxRelativeError, error / Math.abs(value));
            expect(error, `${label}[${i}]`).toBeLessThanOrEqual(1e-8 + 1e-5 * Math.abs(value));
          });
        };
        compare(actual.axis.values, reference.axis.values, 'axis');
        for (const field of ['voltagesV', 'currentsA'] as const) {
          expect(Object.keys(actual[field]).sort()).toEqual(Object.keys(reference[field]).sort());
          for (const [name, values] of Object.entries(reference[field])) compare(actual[field][name]!, values, `${field}.${name}`);
        }
      }
      process.stdout.write(`native BJT DC parity ${JSON.stringify({ polarity, grounded, reverse, current, points: actual.axis.values.length, maxAbsoluteError, maxRelativeError })}\n`);
    } finally { await engine.close(); }
  });

  it.each([
    ['zero step', { step: 0 }], ['wrong direction', { step: -0.1 }], ['nonfinite step', { step: Infinity }],
    ['missing source', { source: 'Vmissing' }], ['wrong type', { source: 'RC' }],
  ])('rejects %s on validate and simulate', async (_label, change) => {
    const { input, doc } = fixture('NPN', false, false);
    Object.assign(doc.analyses[0]!, change);
    const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
    try {
      for (const execute of [engine.validate.bind(engine), engine.simulate.bind(engine)]) {
        const result = await execute(input, { requestId: 'invalid' });
        expect(result).toMatchObject({ ok: false, error: { code: expect.stringMatching(/^(INVALID_REQUEST|INVALID_CIRCUIT)$/), phase: 'validation' } });
      }
    } finally { await engine.close(); }
  });

  it('rejects ambiguous sources and resource limits', async () => {
    const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
    try {
      const { input, doc } = fixture('NPN', false, false);
      doc.circuit.components.push({ ...doc.circuit.components[1]!, id: 'VB2', name: 'vb' });
      for (const execute of [engine.validate.bind(engine), engine.simulate.bind(engine)]) {
        expect(await execute(input, { requestId: 'duplicate' })).toMatchObject({ ok: false, error: { code: expect.stringMatching(/^(INVALID_REQUEST|INVALID_CIRCUIT)$/) } });
      }
      const valid = fixture('NPN', false, false).input;
      for (const limits of [{ maxResultPoints: 2 }, { maxComponents: 2 }, { maxSourceBytes: 1 }]) {
        for (const execute of [engine.validate.bind(engine), engine.simulate.bind(engine)]) {
          expect(await execute({ ...valid, options: { limits } }, { requestId: 'limit' })).toMatchObject({ ok: false, error: { code: 'RESOURCE_LIMIT', phase: 'validation' } });
        }
      }
    } finally { await engine.close(); }
  });
});
