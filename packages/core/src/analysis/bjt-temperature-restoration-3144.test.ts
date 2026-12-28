import { describe, expect, it } from 'vitest';
import { BJT } from '../devices/bjt.js';
import { parse } from '../parser/index.js';
import { simulate } from '../simulate.js';
import { resolveOptions } from '../types.js';
import { solveDCSweep } from './dc-sweep.js';
import { solveStep } from './step.js';

const deck = `BJT temperature sweep restoration
VC c 0 2
VB b 0 0.8
Q1 c b 0 QM DTEMP=10
.model QM NPN TNOM=27 IKF=.001 TIKF1=-.06
.options temp=27
`;

describe('BJT temperature sweep restoration', () => {
  it('restores circuit temperature after .step TEMP', async () => {
    const input = `${deck}.step temp list 27 30\n.op\n.end`;
    const compiled = parse(input).compile();
    const bjt = compiled.devices.find(device => device instanceof BJT)!;
    const original = { ...bjt.params };
    solveStep(compiled, compiled.steps[0], undefined, []);
    expect(bjt.getTemperature()).toBe(37);
    expect(bjt.params).toEqual(original);
    const result = await simulate(input, { stepWorkers: false });
    expect(result.steps!.map(step => step.paramValue)).toEqual([27, 30]);
    for (const [index, temp] of [27, 30].entries()) {
      const reference = await simulate(`${deck}.options temp=${temp}\n.op\n.end`);
      expect(result.steps![index].dc!.current('VC')).toBeCloseTo(reference.dc!.current('VC'), 12);
    }
  });

  it('restores circuit temperature after .dc TEMP', async () => {
    const input = `${deck}.dc TEMP 27 30 3\n.end`;
    const compiled = parse(input).compile();
    const bjt = compiled.devices.find(device => device instanceof BJT)!;
    const original = { ...bjt.params };
    const sweep = solveDCSweep(compiled, compiled.analyses[0] as Parameters<typeof solveDCSweep>[1], resolveOptions());
    expect([...sweep.sweepValues]).toEqual([27, 30]);
    expect(bjt.getTemperature()).toBe(37);
    expect(bjt.params).toEqual(original);
    for (const [index, temp] of [27, 30].entries()) {
      const reference = await simulate(`${deck}.options temp=${temp}\n.op\n.end`);
      expect(sweep.current('VC')[index]).toBeCloseTo(reference.dc!.current('VC'), 12);
    }
  });
});
