import { describe, expect, it } from 'vitest';
import { InvalidCircuitError } from '../errors.js';
import { Circuit } from '../circuit.js';
import { simulate } from '../simulate.js';
import { JFET, NJF_LEVEL1_PARAMETERS, NJF_LEVEL2_PARAMETERS } from './jfet.js';

describe('JFET finite state', () => {
  for (const level of [1, 2]) {
    for (const polarity of [1, -1] as const) {
      const supported = level === 1 ? NJF_LEVEL1_PARAMETERS : NJF_LEVEL2_PARAMETERS;
      for (const parameter of supported) {
        if (parameter === 'LEVEL') continue;
        it.each([NaN, Infinity, -Infinity])(`rejects level ${level} polarity ${polarity} nonfinite ${parameter}=%s`, value => {
          expect(() => new JFET('Jbad', [0, 1, 2], { LEVEL: level, [parameter]: value }, polarity))
            .toThrow(InvalidCircuitError);
        });
      }
      it('rejects a finite AREA and M whose product overflows, including zero capacitance', () => {
        expect(() => new JFET('Jbad', [0, 1, 2], { LEVEL: level, CGS: 0, CGD: 0 }, polarity,
          { AREA: 1e200, M: 1e200 })).toThrow(InvalidCircuitError);
      });
      it('rejects overflowing intrinsic scaling', () => {
        expect(() => new JFET('Jbad', [0, 1, 2], { LEVEL: level, BETA: 1e200 }, polarity,
          { AREA: 1e200 })).toThrow(InvalidCircuitError);
      });
      it('rejects overflow on public circuit compilation', async () => {
        const type = polarity === 1 ? 'NJF' : 'PJF';
        const deck = `overflow\nV1 d 0 1\nJbad d 0 0 JM AREA=1e200 M=1e200\n.model JM ${type} LEVEL=${level}\n.op\n.end`;
        await expect(simulate(deck)).rejects.toThrow(/Jbad.*AREA\*M/i);
      });
    }
  }
  it.each(['NJF', 'PJF'] as const)('rejects nonfinite numeric model values in %s circuit compilation', type => {
    const circuit = new Circuit();
    circuit.addModel({ name: 'JM', type, params: { BETA: NaN } });
    circuit.addJFET('Jbad', 'd', 'g', '0', 'JM');
    expect(() => circuit.compile()).toThrow(/BETA/);
  });
  it('reports the instance when overflowing AREA*M has a series resistor', () => {
    const circuit = new Circuit();
    circuit.addModel({ name: 'JM', type: 'NJF', params: { RD: 10 } });
    circuit.addJFET('Jbad', 'd', 'g', '0', 'JM', { AREA: 1e200, M: 1e200 });
    expect(() => circuit.compile()).toThrow(/Jbad.*AREA\*M/i);
  });
  it('rejects a finite temperature law whose beta overflows', () => {
    expect(() => new JFET('Jbad', [0, 1, 2], { BETATCE: 1e6 }, 1, { TEMP: 100 }))
      .toThrow(InvalidCircuitError);
  });
});
