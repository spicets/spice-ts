import { describe, expect, it } from 'vitest';
import { evaluateSffm } from './voltage-source.js';
import type { SffmSource } from '../types.js';
import { simulateProtocolV1 } from '../protocol/adapter.js';

const source: SffmSource = {
  type: 'sffm', offset: 0, amplitude: 1, carrierFrequency: 1000,
  modulationIndex: 2, signalFrequency: 100, delay: 0.0002,
};

const phases = [1e308, -1e308, 360 * 1e100, -360 * 1e100];

describe('finite SFFM phases', () => {
  it.each(['carrierPhase', 'signalPhase'] as const)('reduces %s before conversion', field => {
    for (const phase of phases) {
      for (const time of [0.0003, 0.00075, 0.0014]) {
        const actual = evaluateSffm({ ...source, [field]: phase }, time, 0.002);
        const expected = evaluateSffm({ ...source, [field]: phase % 360 }, time, 0.002);
        expect(Number.isFinite(actual), `${field}=${phase} at ${time}`).toBe(true);
        expect(Math.abs(actual - expected)).toBeLessThanOrEqual(1e-12);
      }
    }
  });

  it.each(['V', 'I'] as const)('%s transient with an RC load matches reduced phases', async kind => {
    async function run(phase: number) {
      const sourceLine = kind === 'V'
        ? `V1 in 0 SFFM(0 1 1000 2 100 0.0002 ${phase} ${phase})\nR1 in out 1000\nC1 out 0 1e-7`
        : `I1 0 out SFFM(0 1 1000 2 100 0.0002 ${phase} ${phase})\nR1 out 0 1\nC1 out 0 1e-4`;
      const result = await simulateProtocolV1({ apiVersion: '1', input: { format: 'spice', source: `${sourceLine}\n.tran 1e-5 0.002` } });
      const tran = result.analyses[0];
      if (tran?.type !== 'tran') throw new Error('transient required');
      return tran;
    }
    const actual = await run(1e308);
    const expected = await run(1e308 % 360);
    expect(actual.timeS.length).toBeGreaterThan(1);
    expect(actual.timeS).toEqual(expected.timeS);
    expect(actual.voltagesV.out?.length).toBe(actual.timeS.length);
    expect(expected.voltagesV.out?.length).toBe(expected.timeS.length);
    for (let i = 0; i < actual.timeS.length; i++) {
      const value = actual.voltagesV.out![i]!;
      expect(Number.isFinite(value)).toBe(true);
      expect(Math.abs(value - expected.voltagesV.out![i]!)).toBeLessThanOrEqual(1e-12);
    }
  });
});
