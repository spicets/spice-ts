import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parse } from '../parser/index.js';
import { solveStep } from '../analysis/step.js';
import { solveDCSweep } from '../analysis/dc-sweep.js';
import { resolveOptions } from '../types.js';
import { Diode } from './diode.js';

const deck = (level = 1, tcv = 0.001) => `Diode TLEV native first
V1 in 0 -10
R1 in out 1k
D1 out 0 DM
.model DM D (LEVEL=1 IS=1e-14 BV=5 IBV=1m TNOM=27 TCV=${tcv} TLEV=${level})
`;
const op = (temp: number, level = 1, tcv = 0.001) => simulate(`${deck(level, tcv)}\n.temp ${temp}\n.op\n.end`);

describe('native diode TLEV=1', () => {
  it.each([[-20, -5.26890], [27, -5.04142], [80, -4.78555]])(
    'matches ngspice-47 breakdown at %s C', async (temp, voltage) => {
      const result = await op(temp);
      expect(result.dc!.voltage('out')).toBeCloseTo(voltage, 3);
    },
  );

  it('distinguishes the native selectors away from TNOM but not at TNOM or zero TCV', async () => {
    for (const temp of [-20, 27, 80]) {
      const a = (await op(temp, 0)).dc!.voltage('out');
      const b = (await op(temp, 1)).dc!.voltage('out');
      if (temp === 27) expect(b).toBeCloseTo(a, 12);
      else expect(Math.abs(a - b)).toBeGreaterThan(0.1);
      expect((await op(temp, 0, 0)).dc!.voltage('out'))
        .toBeCloseTo((await op(temp, 1, 0)).dc!.voltage('out'), 12);
    }
  });

  it.each([2, 3, -1])('rejects unsupported TLEV=%s', async level => {
    await expect(op(27, level)).rejects.toMatchObject({ code: 'UNSUPPORTED_MODEL_PARAMETER' });
  });

  it('rejects TLEV on the separate LEVEL=2 PSpice path', async () => {
    await expect(simulate(`${deck().replace('LEVEL=1', 'LEVEL=2').replace('TCV=', 'TBV1=')}\n.op\n.end`))
      .rejects.toThrow(/TLEV/);
  });

  it('restores diode temperature after repeated step and DC temperature sweeps', () => {
    const compiled = parse(`${deck()}\n.step temp list -20 27 80\n.op\n.end`).compile();
    const diode = compiled.devices.find(device => device.name === 'D1') as Diode;
    const initial = { ...diode.params };
    for (let i = 0; i < 2; i++) {
      solveStep(compiled, compiled.steps[0], undefined, []);
      expect(diode.getTemperature()).toBe(27);
      expect(diode.params).toEqual(initial);
      const sweep = solveDCSweep(compiled, { type: 'dc', source: 'temp', start: -20, stop: 80, step: 50 }, resolveOptions());
      expect([...sweep.voltage('out')]).toHaveLength(3);
      expect(diode.getTemperature()).toBe(27);
      expect(diode.params).toEqual(initial);
    }
  });

  it('isolates instances with different temperature selectors', async () => {
    const combined = `${deck()}\nV2 in2 0 -10\nR2 in2 out2 1k\nD2 out2 0 DM0\n.model DM0 D LEVEL=1 IS=1e-14 BV=5 IBV=1m TNOM=27 TCV=0.001 TLEV=0\n.temp 80\n.op\n.end`;
    const result = await simulate(combined);
    for (const [node, selector] of [['out', 1], ['out2', 0]] as const) {
      const expected = (await op(80, selector)).dc!.voltage('out');
      expect(Math.abs(result.dc!.voltage(node) - expected) / Math.max(Math.abs(expected), 1e-4)).toBeLessThan(0.01);
    }
  });
});
