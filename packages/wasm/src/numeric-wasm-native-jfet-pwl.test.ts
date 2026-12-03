import { expect, it } from 'vitest';
import type { SimulationRequestV1, SpiceTsCircuitDocumentV1 } from '@spice-ts/core/protocol';
import { createSpiceEngine } from './index.js';

function fixture(polarity: 'NJF' | 'PJF', kind: 'V' | 'I'): SimulationRequestV1 {
  const sign = polarity === 'NJF' ? 1 : -1;
  const scale = kind === 'V' ? 1 : 0.0001;
  const document: SpiceTsCircuitDocumentV1 = {
    format: 'spice-ts', schemaVersion: '1.0', models: [{ name: 'JM', type: polarity, params: { LEVEL: 1, VTO: -2, BETA: 0.0001, LAMBDA: 0.02 } }], subcircuits: [],
    circuit: { nets: ['supply', 'input', 'gate', 'drain', 'source', ...(kind === 'I' ? ['feed'] : [])], components: [
      { type: 'V', id: 'VDD', name: 'VDD', ports: [{ name: 'p', net: 'supply' }, { name: 'n', net: '0' }], params: { dc: sign * 5 } },
      { type: kind, id: 'EX', name: 'EX', ports: [{ name: 'p', net: kind === 'V' ? 'input' : '0' }, { name: 'n', net: kind === 'V' ? '0' : 'feed' }], params: { waveform: 'pwl', points: [{ time: 0, value: -sign * 0.5 * scale }, { time: 0.0005, value: -sign * 0.2 * scale }, { time: 0.001, value: -sign * 0.8 * scale }] } },
      ...(kind === 'I' ? [{ type: 'V', id: 'VSENSE', name: 'VSENSE', ports: [{ name: 'p', net: 'feed' }, { name: 'n', net: 'input' }], params: { dc: 0 } }] : []),
      { type: 'R', id: 'RG', name: 'RG', ports: [{ name: 'p', net: 'input' }, { name: 'n', net: 'gate' }], params: { resistance: 10000 } },
      ...(kind === 'I' ? [{ type: 'R', id: 'RI', name: 'RI', ports: [{ name: 'p', net: 'input' }, { name: 'n', net: '0' }], params: { resistance: 10000 } }] : []),
      { type: 'R', id: 'RL', name: 'RL', ports: [{ name: 'p', net: 'supply' }, { name: 'n', net: 'drain' }], params: { resistance: 1000 } },
      { type: 'R', id: 'RS', name: 'RS', ports: [{ name: 'p', net: 'source' }, { name: 'n', net: '0' }], params: { resistance: 100 } },
      { type: 'C', id: 'C1', name: 'C1', ports: [{ name: 'p', net: 'drain' }, { name: 'n', net: '0' }], params: { capacitance: 1e-8 } },
      { type: 'J', id: 'J1', name: 'J1', ports: [{ name: 'drain', net: 'drain' }, { name: 'gate', net: 'gate' }, { name: 'source', net: 'source' }], model: 'JM', params: {} },
    ] }, analyses: [{ type: 'tran', timestep: 1e-5, stopTime: 0.001 }],
  };
  return { apiVersion: '1', input: { format: 'spice-ts', document } };
}

it.each([['NJF', 'V'], ['NJF', 'I'], ['PJF', 'V'], ['PJF', 'I']] as const)('executes native JFET PWL %s %s', async (polarity, kind) => {
  const input = fixture(polarity, kind);
  const original = structuredClone(input);
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    expect(engine.capabilities.numericWasm?.fallback).toBe('reject');
    const result = await engine.simulate(input, { requestId: 'pwl' });
    expect(result, JSON.stringify(result)).toMatchObject({ ok: true, metadata: { backend: 'spice-ts-wasm' } });
    if (!result.ok) throw new Error(JSON.stringify(result));
    const repeat = await engine.simulate(input, { requestId: 'pwl' });
    if (!repeat.ok) throw new Error(JSON.stringify(repeat));
    expect(repeat.data).toEqual(result.data);
    expect(input).toEqual(original);
    const a = result.data.analyses[0];
    if (a?.type !== 'tran') throw new Error('transient required');
    const sign = polarity === 'NJF' ? 1 : -1;
    // Original decks: ngspice-47 -b deck.cir; .tran 10u 1m; linearize v(drain) i(vdd).
    // Deck: VDD supply 0 +/-5; EX input 0 (V) or 0 feed (I) PWL(0 -/+0.5 500u -/+0.2 1m -/+0.8), scaled 1e-4 for I;
    // VSENSE feed input 0 (I only); RG input gate 10k; RI input 0 10k (I only);
    // RL supply drain 1k; RS source 0 100; C1 drain 0 10n; J1 drain gate source JM;
    // .model JM NJF/PJF(level=1 vto=-2 beta=0.0001 lambda=0.02).
    const drain = kind === 'V' ? [4.744328821351919, 4.724654248749721, 4.704287676269157, 4.683233317866186, 4.661496057150674, 4.698063859395727, 4.73851324678176, 4.776184115774618, 4.811043307283849] : [4.744328803043548, 4.72465423024319, 4.704287657602198, 4.683233299076528, 4.661496038275731, 4.69806384071282, 4.7385132284319, 4.776184097909102, 4.811043290054464];
    const supply = kind === 'V' ? [-0.0002556711786480822, -0.0002753457512502759, -0.0002957123237308538, -0.0003167666821338128, -0.0003385039428494625, -0.0003019361406042566, -0.0002614867532182391, -0.0002238158842253876, -0.0001889566927161098] : [-0.0002556711969564496, -0.0002753457697568055, -0.0002957123423977976, -0.0003167667009234713, -0.0003385039617242752, -0.0003019361592871881, -0.0002614867715680937, -0.0002238159020908859, -0.000188956709945576];
    let maxVoltage = 0, maxCurrent = 0, voltagePair: number[] = [], currentPair: number[] = [];
    for (let k = 0; k < 9; k++) {
      const target = (k + 1) * 0.0001;
      const i = a.timeS.findIndex(t => t >= target);
      expect(i, `missing bracket for ${target}`).toBeGreaterThan(0);
      const fraction = (target - a.timeS[i - 1]!) / (a.timeS[i]! - a.timeS[i - 1]!);
      const interpolate = (values: number[]) => values[i - 1]! + fraction * (values[i]! - values[i - 1]!);
      const v = interpolate(a.voltagesV.drain!), current = interpolate(a.currentsA.VDD!);
      const ev = sign * drain[k]!, ei = sign * supply[k]!;
      if (Math.abs(v - ev) > maxVoltage) { maxVoltage = Math.abs(v - ev); voltagePair = [target, ev, v]; }
      if (Math.abs(current - ei) > maxCurrent) { maxCurrent = Math.abs(current - ei); currentPair = [target, ei, current]; }
      expect(Math.abs(v - ev)).toBeLessThanOrEqual(Math.max(1e-6, Math.abs(ev) * 0.01));
      expect(Math.abs(current - ei)).toBeLessThanOrEqual(Math.max(1e-9, Math.abs(ei) * 0.01));
    }
    let analytic = 0;
    for (const [i, t] of a.timeS.entries()) {
      if (i === 0) continue;
      const ramp = t <= 0.0005 ? -0.5 + 600 * t : -0.2 - 1200 * (t - 0.0005);
      const expected = sign * ramp * (kind === 'V' ? 1 : 0.0001);
      const actual = kind === 'V' ? a.voltagesV.input![i]! : a.currentsA.VSENSE![i]!;
      analytic = Math.max(analytic, Math.abs(actual - expected));
    }
    expect(analytic).toBeLessThanOrEqual(kind === 'V' ? 1e-6 : 1e-9);
    expect(Math.max(...a.voltagesV.drain!) - Math.min(...a.voltagesV.drain!)).toBeGreaterThan(0.01);
    process.stdout.write(`JFET PWL ${JSON.stringify({ polarity, kind, matched: 9, maxVoltage, maxCurrent, voltagePair, currentPair, analytic })}\n`);
  } finally { await engine.close(); }
}, 30000);

it('rejects malformed PWL and preserves JFET topology and waveform boundaries', async () => {
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    for (const change of ['empty', 'decreasing', 'duplicate', 'nonfinite', 'delay', 'repeat', 'level', 'multiple', 'am', 'dc'] as const) {
      const input = fixture('NJF', 'V');
      if (input.input.format !== 'spice-ts') throw new Error('native required');
      const doc = input.input.document, params = doc.circuit.components[1]!.params;
      if (change === 'empty') params.points = [];
      if (change === 'decreasing') params.points = [{ time: 1, value: 0 }, { time: 0, value: 1 }];
      if (change === 'duplicate') params.points = [{ time: 0, value: 0 }, { time: 0, value: 1 }];
      if (change === 'nonfinite') params.points = [{ time: 0, value: Infinity }];
      if (change === 'delay') params.delay = 1e-4;
      if (change === 'repeat') params.repeat = 1e-4;
      if (change === 'level') doc.models[0]!.params.LEVEL = 2;
      if (change === 'multiple') doc.circuit.components.push({ ...doc.circuit.components.at(-1)!, id: 'J2', name: 'J2' });
      if (change === 'am') params.waveform = 'am';
      if (change === 'dc') params.dc = 1;
      for (const method of ['validate', 'simulate'] as const) {
        const result = await engine[method](input, { requestId: change });
        expect(result, `${method} ${change}: ${JSON.stringify(result)}`).toMatchObject({ ok: false, error: { code: expect.any(String), phase: 'validation' } });
        if (['delay', 'repeat', 'level', 'multiple', 'am', 'dc'].includes(change)) expect(result).toMatchObject({ error: { code: 'UNSUPPORTED_FEATURE' } });
      }
    }
  } finally { await engine.close(); }
}, 30000);
