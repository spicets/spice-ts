import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { Circuit, simulateProtocolV1 } from '@spice-ts/core';
import { simulateLinearOpWasmV1, validateLinearOpWasmV1 } from './numeric-wasm.js';
import type { SimulationRequestV1, SpiceTsCircuitDocumentV1 } from '@spice-ts/core/protocol';
import { createSpiceEngine } from './index.js';

function fixture(polarity: 'NJF' | 'PJF', variation: 'lin' | 'dec' | 'oct' = 'dec'): SimulationRequestV1 {
  const sign = polarity === 'NJF' ? 1 : -1;
  const document: SpiceTsCircuitDocumentV1 = {
    format: 'spice-ts', schemaVersion: '1.0', models: [{ name: 'JM', type: polarity, params: { LEVEL: 1, VTO: -2, BETA: 0.001, LAMBDA: 0.02, CGS: 1e-12, CGD: 2e-12 } }], subcircuits: [],
    circuit: { nets: ['supply', 'drain', 'gate'], components: [
      { type: 'V', id: 'V1', name: 'V1', ports: [{ name: 'p', net: 'supply' }, { name: 'n', net: '0' }], params: { dc: sign * 5 } },
      { type: 'V', id: 'VG', name: 'VG', ports: [{ name: 'p', net: 'gate' }, { name: 'n', net: '0' }], params: { waveform: 'ac', dc: -sign, magnitude: 0.001, phase: 35 } },
      { type: 'I', id: 'I1', name: 'I1', ports: [{ name: 'p', net: 'drain' }, { name: 'n', net: '0' }], params: { dc: 0 } },
      { type: 'R', id: 'R1', name: 'R1', ports: [{ name: 'p', net: 'supply' }, { name: 'n', net: 'drain' }], params: { resistance: 1000 } },
      { type: 'C', id: 'C1', name: 'C1', ports: [{ name: 'p', net: 'drain' }, { name: 'n', net: '0' }], params: { capacitance: 1e-9 } },
      { type: 'J', id: 'J1', name: 'J1', ports: [{ name: 'drain', net: 'drain' }, { name: 'gate', net: 'gate' }, { name: 'source', net: '0' }], model: 'JM', params: {} },
    ] }, analyses: [{ type: 'ac', variation, points: 5, startFreq: 10, stopFreq: 10000 }],
  };
  return { apiVersion: '1', input: { format: 'spice-ts', document } };
}

describe('native JFET WASM AC', () => {
  it.each(['NJF', 'PJF'] as const)('supports %s AC', async polarity => {
    const input = fixture(polarity);
    const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
    try {
      const result = await engine.simulate(input, { requestId: 'native' });
      expect(result, JSON.stringify(result)).toMatchObject({ ok: true, metadata: { backend: 'spice-ts-wasm' } });
      if (!result.ok) throw new Error(JSON.stringify(result));
      expect(result.data.analyses[0]?.type).toBe('ac');
      expect((await simulateProtocolV1(input)).analyses[0]?.type).toBe('ac');
    } finally { await engine.close(); }
  });

  it.each(['NJF', 'PJF'] as const)('matches core for every %s frequency and phasor', async polarity => {
    const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
    try {
      for (const variation of ['lin', 'dec', 'oct'] as const) {
        const input = fixture(polarity, variation), original = structuredClone(input);
        expect(await engine.validate(input, { requestId: 'parity' })).toMatchObject({ ok: true });
        const result = await engine.simulate(input, { requestId: 'parity' });
        const repeat = await engine.simulate(input, { requestId: 'parity' });
        if (!result.ok || !repeat.ok) throw new Error(JSON.stringify({ result, repeat }));
        expect(result.data).toEqual(repeat.data);
        expect(input).toEqual(original);
        const actual = result.data.analyses[0], core = (await simulateProtocolV1(input)).analyses[0];
        if (actual?.type !== 'ac' || core?.type !== 'ac') throw new Error('expected AC');
        expect(actual.frequencyHz).toEqual(core.frequencyHz);
        let count = 0, maxReal = 0, maxImag = 0, maxMagnitude = 0, maxPhase = 0;
        for (const field of ['voltagePhasors', 'currentPhasors'] as const) {
          expect(Object.keys(actual[field]).sort()).toEqual(Object.keys(core[field]).sort());
          for (const [name, values] of Object.entries(core[field])) {
            expect(actual[field][name]).toHaveLength(values.length);
            values.forEach((value, i) => {
              const got = actual[field][name]![i]!;
              expect([got.magnitude, got.phaseDegrees]).toEqual(expect.arrayContaining([expect.any(Number), expect.any(Number)]));
              expect(Number.isFinite(got.magnitude) && Number.isFinite(got.phaseDegrees)).toBe(true);
              const angle = value.phaseDegrees * Math.PI / 180, observedAngle = got.phaseDegrees * Math.PI / 180;
              const real = value.magnitude * Math.cos(angle), imag = value.magnitude * Math.sin(angle);
              const realError = Math.abs(got.magnitude * Math.cos(observedAngle) - real);
              const imagError = Math.abs(got.magnitude * Math.sin(observedAngle) - imag);
              maxReal = Math.max(maxReal, realError); maxImag = Math.max(maxImag, imagError);
              maxMagnitude = Math.max(maxMagnitude, Math.abs(got.magnitude - value.magnitude));
              const phaseError = Math.abs(((got.phaseDegrees - value.phaseDegrees + 540) % 360) - 180);
              if (value.magnitude > 1e-12) maxPhase = Math.max(maxPhase, phaseError);
              expect(realError, `${field}.${name}[${i}] real`).toBeLessThanOrEqual(1e-8 + 1e-6 * Math.abs(real));
              expect(imagError, `${field}.${name}[${i}] imaginary`).toBeLessThanOrEqual(1e-8 + 1e-6 * Math.abs(imag));
              expect(Math.abs(got.magnitude - value.magnitude)).toBeLessThanOrEqual(2e-8 + 2e-6 * value.magnitude);
              if (value.magnitude > 1e-8) expect(phaseError).toBeLessThan(0.1);
              count++;
            });
          }
        }
        expect(actual.voltagePhasors.drain![0]!.magnitude).toBeGreaterThan(0);
        process.stdout.write(`JFET AC parity ${JSON.stringify({ polarity, variation, frequencies: actual.frequencyHz.length, phasors: count, maxReal, maxImag, maxMagnitude, maxPhase, sample: actual.voltagePhasors.drain![0], core: core.voltagePhasors.drain![0] })}\n`);
      }
    } finally { await engine.close(); }
  });

  it.each([undefined, 1e-12])('rejects capacitor-only nodes before AC solve with gmin %s', async gmin => {
    const input = fixture('NJF');
    if (input.input.format !== 'spice-ts') throw new Error('expected document');
    input.input.document.circuit.nets.push('float');
    input.input.document.circuit.components.push({ type: 'C', id: 'CF', name: 'CF', ports: [{ name: 'p', net: 'float' }, { name: 'n', net: '0' }], params: { capacitance: 1e-9 } });
    if (gmin !== undefined) input.options = { gmin };
    const expected = { code: 'INVALID_CIRCUIT', details: { kind: 'NO_DC_REFERENCE' } };
    await expect(simulateProtocolV1(input)).rejects.toMatchObject({ code: 'INVALID_CIRCUIT', kind: 'NO_DC_REFERENCE' });
    const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
    try {
      expect(await engine.simulate(input, { requestId: 'floating-capacitor' })).toMatchObject({ ok: false, error: expected });
    } finally { await engine.close(); }
  });

  it('uses the WASM solver and native compilation without serialization', async () => {
    const input = fixture('NJF');
    const conversion = vi.spyOn(Circuit.prototype, 'toNetlist').mockImplementation(() => { throw new Error('unexpected serialization'); });
    const instantiate = vi.spyOn(WebAssembly, 'instantiate');
    try {
      expect(validateLinearOpWasmV1(input)).toMatchObject({ status: 'valid' });
      const bytes = readFileSync(new URL('../native/dense-solver.wasm', import.meta.url));
      expect((await simulateLinearOpWasmV1(input, bytes)).analyses[0]?.type).toBe('ac');
      expect(instantiate).toHaveBeenCalled();
      expect(conversion).not.toHaveBeenCalled();
    } finally { conversion.mockRestore(); instantiate.mockRestore(); }
  });

  it('enforces bounds, output selection, and unsupported cases', async () => {
    const cases: [string, (doc: SpiceTsCircuitDocumentV1) => void, string][] = [
      ['multiple JFET', d => { d.circuit.components.push({ ...d.circuit.components.at(-1)!, name: 'J2', id: 'J2' }); }, 'UNSUPPORTED_FEATURE'],
      ['level 2', d => { d.models[0]!.params.LEVEL = 2; }, 'UNSUPPORTED_FEATURE'],
      ['unsupported model', d => { d.models[0]!.type = 'NPN'; }, 'UNSUPPORTED_FEATURE'],
      ['unsupported parameter', d => { d.models[0]!.params.X = 1; }, 'UNSUPPORTED_FEATURE'],
      ['extra model', d => { d.models.push({ ...d.models[0]!, name: 'OTHER' }); }, 'UNSUPPORTED_FEATURE'],
      ['inductor', d => { d.circuit.components.push({ type: 'L', id: 'L1', name: 'L1', ports: [{ name: 'p', net: 'drain' }, { name: 'n', net: '0' }], params: { inductance: 1e-3 } }); }, 'UNSUPPORTED_FEATURE'],
      ['extra AC field', d => { Object.assign(d.analyses[0]!, { extra: 1 }); }, 'INVALID_REQUEST'],
      ['zero points', d => { Object.assign(d.analyses[0]!, { points: 0 }); }, 'INVALID_REQUEST'],
      ['invalid range', d => { Object.assign(d.analyses[0]!, { startFreq: 0 }); }, 'INVALID_REQUEST'],
    ];
    const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
    try {
      for (const method of ['validate', 'simulate'] as const) {
        for (const [label, mutate, code] of cases) {
          const input = fixture('NJF');
          if (input.input.format !== 'spice-ts') throw new Error('expected document');
          mutate(input.input.document);
          expect(await engine[method](input, { requestId: label }), label).toMatchObject({ ok: false, error: { code, phase: 'validation' } });
        }
        for (const limits of [{ maxResultPoints: 2 }, { maxComponents: 2 }, { maxSourceBytes: 1 }]) {
          expect(await engine[method]({ ...fixture('NJF'), options: { limits } }, { requestId: 'limit' })).toMatchObject({ ok: false, error: { code: 'RESOURCE_LIMIT', phase: 'validation' } });
        }
        expect(await engine[method]({ ...fixture('NJF'), outputs: ['v(missing)'] }, { requestId: 'bad-output' })).toMatchObject({ ok: false, error: { code: 'INVALID_REQUEST', phase: 'validation' } });
      }
      const result = await engine.simulate({ ...fixture('NJF'), outputs: ['v(drain)'] }, { requestId: 'selected' });
      if (!result.ok || result.data.analyses[0]?.type !== 'ac') throw new Error(JSON.stringify(result));
      expect(Object.keys(result.data.analyses[0].voltagePhasors)).toEqual(['drain']);
      expect(Object.keys(result.data.analyses[0].currentPhasors)).toEqual([]);
    } finally { await engine.close(); }
  }, 30000);
});
