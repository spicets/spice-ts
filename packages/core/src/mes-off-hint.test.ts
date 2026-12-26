import { describe, expect, it, vi } from 'vitest';
import { MES } from './devices/mes.js';
import type { StampContext } from './devices/device.js';
import { parse } from './parser/index.js';
import { simulate } from './simulate.js';

// Self-authored MIT circuit. ngspice-47, ngspice -n -b, numdgt=17.
// The native control commands were op / dc Vd 0.5 1 0.25, print i(vd).
const native = [
  [0.5, -1.0919540239985057e-3],
  [0.75, -1.3577586219496553e-3],
  [1, -1.4942528750732189e-3],
] as const;

function deck(bias: number, instance: string, analysis = '.op', nested = false): string {
  const card = nested
    ? `X1 d g 0 cell\n.subckt cell d g s\nZ1 d g s ZM ${instance}\n.ends cell`
    : `Z1 d g 0 ZM ${instance}`;
  return `MES OFF oracle
Vd d 0 ${bias}
Vg g 0 -0.5
${card}
.model ZM NMF(LEVEL=1 VTO=-2 BETA=1m)
${analysis}
.end`;
}

function close(actual: number, expected: number): void {
  expect(Math.abs(actual - expected), `${actual} vs ${expected}`)
    .toBeLessThanOrEqual(1e-6 * Math.abs(expected) + 1e-12);
}

describe('MES OFF initialization', () => {
  it.each(['', 'OFF', 'off', 'OFF AREA=1', 'AREA=1 off', 'OFF AREA 1'])(
    'matches ngspice OP and DC for %s', async instance => {
      for (const [bias, reference] of native) {
        const source = deck(bias, instance);
        expect(() => parse(source)).not.toThrow();
        close((await simulate(source)).dc!.current('Vd'), reference);
      }
      const sweep = (await simulate(deck(1, instance, '.dc Vd 0.5 1 0.25'))).dcSweep!;
      expect([...sweep.sweepValues]).toEqual(native.map(([bias]) => bias));
      native.forEach(([, reference], index) => close(sweep.current('Vd')[index], reference));
    },
  );
  it.each(['', 'OFF'])('matches the ngspice reference bias sweep with %s', async instance => {
    const reference = [
      [0.5, -1.759259259769257e-3],
      [0.75, -2.18750000076e-3],
      [1, -2.407407408417407e-3],
    ] as const;
    for (const [bias, current] of reference) {
      const source = deck(bias, instance).replace('Vg g 0 -0.5', 'Vg g 0 0');
      close((await simulate(source)).dc!.current('Vd'), current);
    }
    const source = deck(1, instance, '.dc Vd 0.5 1 0.25').replace('Vg g 0 -0.5', 'Vg g 0 0');
    const sweep = (await simulate(source)).dcSweep!;
    reference.forEach(([, current], index) => close(sweep.current('Vd')[index], current));
  });
  it('accepts OFF inside a subcircuit', async () => {
    for (const [bias, reference] of native) {
      close((await simulate(deck(bias, 'off AREA=1', '.op', true))).dc!.current('Vd'), reference);
    }
  });
  it.each([2, 5])('rejects OFF for unimplemented Z family level %s', async level => {
    const model = level === 2 ? 'NMF' : 'NHFET';
    const source = deck(1, 'OFF').replace('NMF(LEVEL=1 VTO=-2 BETA=1m)', `${model}(LEVEL=${level})`);
    await expect(simulate(source)).rejects.toMatchObject({
      code: 'UNSUPPORTED_MODEL_PARAMETER', deviceName: 'Z1', parameter: 'OFF',
      model: level === 2 ? 'MESA' : 'HFET',
      line: 4, context: 'Z1 d g 0 ZM OFF',
    });
  });
  it.each([2, 5])('retains the subcircuit card context for unsupported level %s', async level => {
    const model = level === 2 ? 'NMF' : 'NHFET';
    const source = deck(1, 'OFF', '.op', true)
      .replace('NMF(LEVEL=1 VTO=-2 BETA=1m)', `${model}(LEVEL=${level})`);
    await expect(simulate(source)).rejects.toMatchObject({
      code: 'UNSUPPORTED_MODEL_PARAMETER', parameter: 'OFF',
      model: level === 2 ? 'MESA' : 'HFET',
      line: 6, context: 'Z1 d g s ZM OFF',
    });
  });
  it('preserves the hint when serializing a parsed circuit', () => {
    expect(parse(deck(1, 'OFF')).toNetlist()).toMatch(/Z1 d g 0 ZM OFF/i);
  });
  it('initializes the first sweep point in junction and fixed phases', async () => {
    const phases: Array<StampContext['operatingPointPhase']> = [];
    const stamp = MES.prototype.stamp;
    const spy = vi.spyOn(MES.prototype, 'stamp').mockImplementation(function (this: MES, ctx) {
      phases.push(ctx.operatingPointPhase);
      stamp.call(this, ctx);
    });
    try {
      await simulate(deck(1, 'OFF', '.dc Vd 0.5 1 0.25'));
      expect(phases[0]).toBe('junction');
      expect(phases).toContain('fixed');
      expect(phases).toContain('floating');
      expect(phases.filter(phase => phase === 'junction')).toHaveLength(1);
    } finally {
      spy.mockRestore();
    }
  });
  it('round-trips OFF and AREA without changing the operating point', async () => {
    const source = deck(1, 'OFF AREA=2').replace('Vg g 0 -0.5', 'Vg g 0 0');
    const serialized = parse(source).toNetlist();
    expect(serialized).toMatch(/Z1 d g 0 ZM.*AREA=2.*OFF/i);
    const before = (await simulate(source)).dc!.current('Vd');
    const after = (await simulate(serialized)).dc!.current('Vd');
    close(before, -0.0048148148158348135);
    close(after, before);
  });
  it('retains the original context when rejecting an unknown token', () => {
    expect(() => parse(deck(1, 'OFF BOGUS'))).toThrowError(expect.objectContaining({
      code: 'PARSE_ERROR', line: 4, context: 'Z1 d g 0 ZM OFF BOGUS',
    }));
  });
});
