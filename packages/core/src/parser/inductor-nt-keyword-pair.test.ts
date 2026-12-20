import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parse } from './index.js';
import { parsePassiveElement } from './passive-parser.js';

// Self-authored MIT deck. See inductor-nt-keyword-pair-evidence.md.
const deck = (parameters: string, geometry = 'csect=1u') => `Inductor NT pair
V1 in 0 AC 1
R1 in x 1
L1 x 0 LM ${parameters}
.model LM L(length=1m ${geometry} mu=1)
.ac lin 3 1k 3k
.end`;

describe('inductor NT keyword pair', () => {
  it('parses and simulates NT 2 like NT=2', async () => {
    expect(parse(deck('NT 2')).toNetlist()).toBe(parse(deck('NT=2')).toNetlist());
    expect((await simulate(deck('NT 2'))).ac!.current('V1'))
      .toEqual((await simulate(deck('NT=2'))).ac!.current('V1'));
  });

  it.each(['csect=1u', 'dia=1u'])('preserves parameters and AC waveform for %s at turns 1, 2 and 3', async geometry => {
    const inductances: number[] = [];
    for (const turns of [1, 2, 3]) {
      const bare = `nT ${turns}`;
      const assigned = `NT=${turns}`;
      expect(parse(deck(bare, geometry)).toNetlist()).toBe(parse(deck(assigned, geometry)).toNetlist());
      const a = (await simulate(deck(bare, geometry))).ac!.current('V1');
      const b = (await simulate(deck(assigned, geometry))).ac!.current('V1');
      expect(a).toEqual(b);
      // For the 1 ohm series resistor, Im(I)/-Re(I) = omega L.
      inductances.push(-Math.tan(b[0].phase * Math.PI / 180) / (2 * Math.PI * 1000));
    }
    // Tiny DIA reactances lose precision when converted through phase in degrees.
    expect(inductances[1] / inductances[0]).toBeCloseTo(4, 2);
    expect(inductances[2] / inductances[0]).toBeCloseTo(9, 2);
  });

  it('keeps mixed surrounding parameters and last NT assignment', async () => {
    for (const [input, final] of [['NT 1 NT 2', 2], ['NT=1 NT=2', 2], ['NT 2 NT=1', 1], ['NT=2 NT 1', 1]] as const) {
      const params = `M 2 IC 0.1 TEMP 27 ${input} TC1 0.01`;
      const reference = `M=2 IC=0.1 TEMP=27 NT=${final} TC1=0.01`;
      expect(parse(deck(params)).toNetlist()).toBe(parse(deck(reference)).toNetlist());
      expect((await simulate(deck(params))).ac!.current('V1')).toEqual((await simulate(deck(reference))).ac!.current('V1'));
    }
  });

  it('preserves model-name disambiguation for NT', () => {
    const source = (suffix: string) => `model ambiguity\nL1 a 0 1u ${suffix}\n.model NT L (tc1=0.1)\n.op\n.end`;
    expect(parse(source('NT M 2')).toNetlist()).toMatch(/^L1 .* NT .*M=2/im);
    expect(parse(source('NT 2')).toNetlist()).toMatch(/^L1 .* NT(?: |$)/im);
    expect(parsePassiveElement(['L1', 'a', '0', '1u', 'NT', '2'], 3, 'L', 2).params.NT).toBe(2);
  });

  it.each(['NT', 'NT bogus', 'NT M=2', 'NT 2 UNKNOWN=3', 'NT 2 UNKNOWN 3'])('reports original line for malformed %s', suffix => {
    const line = `L1 x 0 LM ${suffix}`;
    expect(() => parse(deck(suffix))).toThrow(expect.objectContaining({ code: 'PARSE_ERROR', line: 4, context: line }));
  });
});
