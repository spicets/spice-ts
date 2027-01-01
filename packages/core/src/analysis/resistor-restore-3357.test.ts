import { describe, expect, it } from 'vitest';
import { parseTitleless } from '../parser/index.js';
import { Resistor } from '../devices/resistor.js';
import { resolveOptions } from '../types.js';
import type { ProtocolExecutionGuard } from '../protocol/execution-guard.js';
import { solveDCSweep } from './dc-sweep.js';
import { solveStep } from './step.js';

const deck = `V1 in 0 1
R1 in 0 rmodel1 L=11u W=2u
.model rmodel1 R RSH=1000 NARROW=1u`;
const fail = () => { throw new Error('forced solve failure'); };
const guard = { checkpoint: fail, recordResultPoint: fail } as unknown as ProtocolExecutionGuard;

describe('geometry-derived resistor sweep restoration', () => {
  it.each(['success', 'failure'] as const)('restores DC sweep after %s', outcome => {
    const compiled = parseTitleless(`${deck}\n.dc R1 1000 2000 1000`).compile();
    const resistor = compiled.devices.find(device => device.name === 'R1') as Resistor;
    expect(resistor.getParameter()).toBe(Infinity);
    const run = () => solveDCSweep(compiled, { type: 'dc', source: 'R1', start: 1000, stop: 2000, step: 1000 },
      resolveOptions(), undefined, outcome === 'failure' ? guard : undefined);
    if (outcome === 'failure') expect(run).toThrow('forced solve failure');
    else expect(Array.from(run().sweepValues)).toEqual([1000, 2000]);
    expect(resistor.getParameter()).toBe(Infinity);
    expect(resistor.conductance).toBe(0);
    expect(() => resistor.setParameter(Infinity)).toThrow();
  });

  it.each(['success', 'failure'] as const)('restores step after %s', outcome => {
    const compiled = parseTitleless(`${deck}\n.op\n.step param R1 list 1000 2000`).compile();
    const resistor = compiled.devices.find(device => device.name === 'R1') as Resistor;
    expect(resistor.getParameter()).toBe(Infinity);
    const run = () => solveStep(compiled, compiled.steps[0]!, undefined, [], undefined,
      outcome === 'failure' ? guard : undefined);
    if (outcome === 'failure') expect(run).toThrow('forced solve failure');
    else expect(run().map(result => result.paramValue)).toEqual([1000, 2000]);
    expect(resistor.getParameter()).toBe(Infinity);
    expect(resistor.conductance).toBe(0);
    expect(() => resistor.setParameter(Infinity)).toThrow();
  });
});
