import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parse } from '../parser/index.js';
import { MNAAssembler } from '../mna/assembler.js';
import { Diode } from './diode.js';

const deck = (fields: string, analysis = '.op') => `diode OFF regression
V1 a 0 0.6
D1 a 0 dm ${fields}
.model dm D(IS=1e-14 N=1)
${analysis}
.end`;

describe('diode OFF initialization (#2760)', () => {
  it('accepts OFF through public simulate and solves the forward operating point', async () => {
    const result = await simulate(deck('OFF'));
    expect(result.dc!.current('V1')).toBeCloseTo(-0.000118720, 8);
  });

  it('uses zero local junction voltage in junction and fixed phases only', () => {
    const compiled = parse(deck('OFF')).compile();
    const diode = compiled.devices.find(d => d instanceof Diode)!;
    const stamp = (phase: 'junction' | 'fixed' | 'floating') => {
      const a = new MNAAssembler(compiled.nodeCount, compiled.branchCount);
      a.solution.fill(0.3);
      a.operatingPointPhase = phase;
      diode.stamp(a.getStampContext());
      return Array.from(a.b);
    };
    expect(stamp('junction')).toEqual(stamp('fixed'));
    expect(stamp('junction')).not.toEqual(stamp('floating'));
  });
});
