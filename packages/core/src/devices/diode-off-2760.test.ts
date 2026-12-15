import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parse } from '../parser/index.js';
import { MNAAssembler } from '../mna/assembler.js';
import { Diode } from './diode.js';
import { ParseError } from '../errors.js';
import { parseDiodeInstanceParams } from '../parser/diode-parser.js';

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

  it.each([
    [0.6, -1.18719629558707e-4],
    [-0.6, 8.319744539810298e-13],
  ])('matches ngspice-47 at %s V, with and without OFF', async (bias, expected) => {
    for (const fields of ['', 'OFF']) {
      const source = deck(fields).replace('V1 a 0 0.6', `V1 a 0 ${bias}`);
      const current = (await simulate(source)).dc!.current('V1');
      expect(Math.abs(current - expected)).toBeLessThanOrEqual(Math.max(1e-12, 1e-5 * Math.abs(expected)));
    }
  });

  it('keeps positional AREA and named parameters after OFF', () => {
    expect(parseDiodeInstanceParams(['D1', 'a', '0', 'dm', '2', 'OFF', 'M=3', 'TEMP=30', 'IC=0.1'], 4))
      .toEqual({ AREA: 2, OFF: 1, M: 3, TEMP: 30, IC: 0.1 });
  });

  it('round-trips the OFF hint through the public netlist serializer', () => {
    const serialized = parse(deck('OFF')).toNetlist();
    expect(serialized).toMatch(/D1 a 0 dm OFF(?:\s|$)/i);
    expect(() => parse(serialized)).not.toThrow();
  });

  it.each(['OFF OFF', 'OFF bogus', 'OFF=1'])('rejects malformed %s with line context', fields => {
    try {
      parse(deck(fields));
      throw new Error('expected parse failure');
    } catch (error) {
      expect(error).toBeInstanceOf(ParseError);
      expect(String(error)).toContain('line 3');
      expect(String(error)).toContain('D1 a 0 dm');
    }
  });
});
