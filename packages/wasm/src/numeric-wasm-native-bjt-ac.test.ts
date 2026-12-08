import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { Circuit, simulateProtocolV1 } from '@spice-ts/core';
import type { SimulationRequestV1, SpiceTsCircuitDocumentV1 } from '@spice-ts/core/protocol';
import { createSpiceEngine } from './index.js';
import { simulateLinearOpWasmV1, validateLinearOpWasmV1 } from './numeric-wasm.js';

const spies = vi.hoisted(() => ({ parse: vi.fn() }));
vi.mock('@spice-ts/core', async importOriginal => {
  const core = await importOriginal<typeof import('@spice-ts/core')>();
  return { ...core, parseTitleless: (...args: Parameters<typeof core.parseTitleless>) => { spies.parse(); return core.parseTitleless(...args); } };
});

function document(polarity: 'NPN' | 'PNP' = 'NPN'): SpiceTsCircuitDocumentV1 {
  const sign = polarity === 'NPN' ? 1 : -1;
  return {
    format: 'spice-ts', schemaVersion: '1.0', models: [{ name: 'QM', type: polarity, params: { IS: 1e-14, BF: 120 } }], subcircuits: [],
    circuit: { nets: ['supply', 'bias', 'collector', 'base', 'emitter'], components: [
      { type: 'V', id: 'VCC', name: 'VCC', ports: [{ name: 'p', net: 'supply' }, { name: 'n', net: '0' }], params: { dc: sign * 5 } },
      { type: 'V', id: 'VB', name: 'VB', ports: [{ name: 'p', net: 'bias' }, { name: 'n', net: '0' }], params: { waveform: 'ac', dc: sign * 1.2, magnitude: 0.001 } },
      { type: 'R', id: 'RC', name: 'RC', ports: [{ name: 'p', net: 'supply' }, { name: 'n', net: 'collector' }], params: { resistance: 1000 } },
      { type: 'R', id: 'RB', name: 'RB', ports: [{ name: 'p', net: 'bias' }, { name: 'n', net: 'base' }], params: { resistance: 100000 } },
      { type: 'R', id: 'RE', name: 'RE', ports: [{ name: 'p', net: 'emitter' }, { name: 'n', net: '0' }], params: { resistance: 100 } },
      { type: 'Q', id: 'Q1', name: 'Q1', ports: [{ name: 'collector', net: 'collector' }, { name: 'base', net: 'base' }, { name: 'emitter', net: 'emitter' }], model: 'QM', params: {} },
    ] }, analyses: [{ type: 'ac', variation: 'dec', points: 3, startFreq: 10, stopFreq: 10000 }],
  };
}
const request = (doc: SpiceTsCircuitDocumentV1): SimulationRequestV1 => ({ apiVersion: '1', input: { format: 'spice-ts', document: doc } });
const text = (polarity: 'NPN' | 'PNP', defaults = false) => {
  const sign = polarity === 'NPN' ? 1 : -1;
  return `VCC supply 0 ${sign * 5}\nVB bias 0 DC ${sign * 1.2} AC 0.001\nRC supply collector 1k\nRB bias base 100k\nRE emitter 0 100\nQ1 collector base emitter QM\n.model QM ${polarity}${defaults ? '' : '(IS=1e-14 BF=120)'}\n.ac dec 3 10 10000`;
};

describe('native BJT WASM AC', () => {
  it.each(['NPN', 'PNP'] as const)('matches text and core-native for %s', async polarity => {
    const doc = document(polarity), input = request(doc);
    const original = structuredClone(input);
    const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
    try {
      expect(await engine.validate(input, { requestId: 'native' })).toMatchObject({ ok: true });
      const result = await engine.simulate(input, { requestId: 'native' });
      expect(result, JSON.stringify(result)).toMatchObject({ ok: true, metadata: { backend: 'spice-ts-wasm' } });
      if (!result.ok) throw new Error(JSON.stringify(result));
      const textResult = await engine.simulate({ apiVersion: '1', input: { format: 'spice', source: text(polarity) } }, { requestId: 'text' });
      if (!textResult.ok) throw new Error(JSON.stringify(textResult));
      const actual = result.data.analyses[0], core = (await simulateProtocolV1(input)).analyses[0], referenceText = textResult.data.analyses[0];
      if (actual?.type !== 'ac' || core?.type !== 'ac' || referenceText?.type !== 'ac') throw new Error('expected AC');
      expect(input).toEqual(original);
      expect(actual.frequencyHz.length).toBeGreaterThanOrEqual(7);
      expect(actual.frequencyHz[0]).toBe(10);
      expect(actual.frequencyHz.at(-1)).toBeCloseTo(10000);
      expect(actual.voltagePhasors.collector![0]!.magnitude).toBeGreaterThan(0);
      for (const [label, reference] of [['text', referenceText], ['core', core]] as const) {
        expect(actual.frequencyHz).toEqual(reference.frequencyHz);
        let maxComplex = 0, sumSquares = 0, count = 0, maxMagnitude = 0, maxPhase = 0;
        for (const field of ['voltagePhasors', 'currentPhasors'] as const) {
          expect(Object.keys(actual[field]).sort()).toEqual(Object.keys(reference[field]).sort());
          for (const [name, values] of Object.entries(reference[field])) {
            expect(actual[field][name]).toHaveLength(values.length);
            values.forEach((value, i) => {
              const got = actual[field][name]![i]!;
              expect([got.magnitude, got.phaseDegrees].every(Number.isFinite)).toBe(true);
              const angle = value.phaseDegrees * Math.PI / 180, gotAngle = got.phaseDegrees * Math.PI / 180;
              const error = Math.hypot(got.magnitude * Math.cos(gotAngle) - value.magnitude * Math.cos(angle), got.magnitude * Math.sin(gotAngle) - value.magnitude * Math.sin(angle));
              maxComplex = Math.max(maxComplex, error); sumSquares += error * error; count++;
              maxMagnitude = Math.max(maxMagnitude, Math.abs(got.magnitude - value.magnitude));
              const phaseError = Math.abs(((got.phaseDegrees - value.phaseDegrees + 540) % 360) - 180);
              maxPhase = Math.max(maxPhase, phaseError);
              expect(Math.abs(got.magnitude - value.magnitude) / Math.max(Math.abs(value.magnitude), 1e-30), `${label} ${field}.${name}[${i}] magnitude`).toBeLessThanOrEqual(1e-9);
              if (value.magnitude !== 0) expect(phaseError / Math.max(Math.abs(value.phaseDegrees), 1e-30), `${label} ${field}.${name}[${i}] phase`).toBeLessThanOrEqual(1e-9);
            });
          }
        }
        process.stdout.write(`native BJT AC parity ${JSON.stringify({ polarity, label, points: actual.frequencyHz.length, maxComplex, rmsComplex: Math.sqrt(sumSquares / count), maxMagnitude, maxPhase, actual: actual.voltagePhasors.collector![0], expected: reference.voltagePhasors.collector![0] })}\n`);
      }
    } finally { await engine.close(); }
  });

  it('uses native compilation and the real WASM solver without serialization', async () => {
    const input = request(document());
    const conversion = vi.spyOn(Circuit.prototype, 'toNetlist').mockImplementation(() => { throw new Error('unexpected serialization'); });
    const instantiate = vi.spyOn(WebAssembly, 'instantiate');
    try {
      spies.parse.mockClear();
      expect(validateLinearOpWasmV1(input)).toMatchObject({ status: 'valid' });
      const bytes = readFileSync(new URL('../native/dense-solver.wasm', import.meta.url));
      expect((await simulateLinearOpWasmV1(input, bytes)).analyses[0]?.type).toBe('ac');
      expect(instantiate).toHaveBeenCalled();
      expect(spies.parse).not.toHaveBeenCalled();
      expect(conversion).not.toHaveBeenCalled();
    } finally { conversion.mockRestore(); instantiate.mockRestore(); }
  });

  it('uses IS and BF defaults', async () => {
    const doc = document(); doc.models[0]!.params = {};
    const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
    try {
      const a = await engine.simulate(request(doc), { requestId: 'default' });
      const b = await engine.simulate({ apiVersion: '1', input: { format: 'spice', source: text('NPN', true) } }, { requestId: 'text' });
      if (!a.ok || !b.ok || a.data.analyses[0]?.type !== 'ac' || b.data.analyses[0]?.type !== 'ac') throw new Error(JSON.stringify({ a, b }));
      for (const [i, value] of b.data.analyses[0].voltagePhasors.collector!.entries()) {
        const got = a.data.analyses[0].voltagePhasors.collector![i]!;
        expect(Math.abs(got.magnitude - value.magnitude) / value.magnitude).toBeLessThanOrEqual(1e-9);
        expect(got.phaseDegrees).toBeCloseTo(value.phaseDegrees, 9);
      }
    } finally { await engine.close(); }
  });

  it.each(['lin', 'dec', 'oct'] as const)('accepts %s and rejects malformed frequency controls', async variation => {
    const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
    try {
      const doc = document(); doc.analyses = [{ type: 'ac', variation, points: 7, startFreq: 10, stopFreq: 10000 }];
      for (const execute of [engine.validate.bind(engine), engine.simulate.bind(engine)]) {
        expect(await execute(request(doc), { requestId: 'valid' })).toMatchObject({ ok: true });
        for (const change of [{ points: 0 }, { points: 1.5 }, { startFreq: 0 }, { stopFreq: Infinity }, { startFreq: 10001 }, { variation: 'bad' }]) {
          const bad = structuredClone(doc); Object.assign(bad.analyses[0]!, change);
          expect(await execute(request(bad), { requestId: 'bad' }), JSON.stringify(change)).toMatchObject({ ok: false, error: { code: 'INVALID_REQUEST', phase: 'validation' } });
        }
      }
    } finally { await engine.close(); }
  });

  it('bounds resources and rejects unsupported or malformed BJT AC requests', async () => {
    const cases: [string, (doc: SpiceTsCircuitDocumentV1) => void, string][] = [
      ['missing port', d => { d.circuit.components.at(-1)!.ports.pop(); }, 'INVALID_CIRCUIT'],
      ['duplicate port', d => { d.circuit.components.at(-1)!.ports[1]!.name = 'collector'; }, 'INVALID_CIRCUIT'],
      ['nonfinite IS', d => { d.models[0]!.params.IS = Infinity; }, 'INVALID_CIRCUIT'],
      ['nonfinite BF', d => { d.models[0]!.params.BF = NaN; }, 'INVALID_CIRCUIT'],
      ['nonfinite drive', d => { d.circuit.components[1]!.params.magnitude = Infinity; }, 'INVALID_CIRCUIT'],
      ['unsupported model parameter', d => { d.models[0]!.params.VAF = 80; }, 'UNSUPPORTED_FEATURE'],
      ['multiple Q', d => { d.circuit.components.push({ ...d.circuit.components.at(-1)!, id: 'Q2', name: 'Q2' }); }, 'UNSUPPORTED_FEATURE'],
      ['transient', d => { d.analyses = [{ type: 'tran', timestep: 1e-6, stopTime: 1e-3 }]; }, 'UNSUPPORTED_FEATURE'],
      ['extra AC option', d => { Object.assign(d.analyses[0]!, { extra: 1 }); }, 'UNSUPPORTED_FEATURE'],
    ];
    const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
    try {
      for (const execute of [engine.validate.bind(engine), engine.simulate.bind(engine)]) {
        for (const [label, mutate, code] of cases) {
          const doc = document(); mutate(doc);
          const result = await execute(request(doc), { requestId: label });
          expect(result, label + JSON.stringify(result)).toMatchObject({ ok: false, error: { code: expect.stringMatching(new RegExp(`^(${code}|INVALID_REQUEST)$`)), phase: 'validation' } });
        }
        for (const limits of [{ maxResultPoints: 2 }, { maxComponents: 2 }, { maxSourceBytes: 1 }]) {
          expect(await execute({ ...request(document()), options: { limits } }, { requestId: 'limit' })).toMatchObject({ ok: false, error: { code: 'RESOURCE_LIMIT', phase: 'validation' } });
        }
        expect(await execute({ ...request(document()), outputs: ['v(missing)'] }, { requestId: 'output' })).toMatchObject({ ok: false, error: { code: 'INVALID_REQUEST', phase: 'validation' } });
      }
      const selected = await engine.simulate({ ...request(document()), outputs: ['v(collector)'] }, { requestId: 'output' });
      if (!selected.ok || selected.data.analyses[0]?.type !== 'ac') throw new Error(JSON.stringify(selected));
      expect(Object.keys(selected.data.analyses[0].voltagePhasors)).toEqual(['collector']);
      expect(Object.keys(selected.data.analyses[0].currentPhasors)).toEqual([]);
    } finally { await engine.close(); }
  }, 30000);
});
