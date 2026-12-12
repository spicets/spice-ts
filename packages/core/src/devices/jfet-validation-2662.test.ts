import { describe, expect, it } from 'vitest';
import { InvalidCircuitError } from '../errors.js';
import { simulate } from '../simulate.js';
import { resolveNJFETParams } from './jfet.js';

const invalid: [string, number, number][] = [
  ['BETA', -1, 1], ['RD', -1, 1], ['RS', -1, 1],
  ['CGS', -1, 1], ['CGD', -1, 1], ['PB', 0, 1], ['PB', -1, 1],
  ['IS', 0, 1], ['IS', -1, 1], ['FC', 0, 1], ['FC', 1, 1],
  ['DELTA', -1, 2], ['N', 0, 1], ['N', -1, 1],
  ['N', NaN, 1], ['N', Infinity, 2],
];

function checkError(error: unknown, parameter: string, level: number): void {
  expect(error).toBeInstanceOf(InvalidCircuitError);
  expect(error).toMatchObject({ code: 'INVALID_CIRCUIT' });
  expect((error as Error).message).toContain(`level-${level}`);
  expect((error as Error).message).toContain(parameter);
}

function deck(type: string, parameter: string, analysis: string, level = 1): string {
  const sign = type === 'NJF' ? 1 : -1;
  return `JFET validation
VDD vdd 0 ${sign * 10}
VIN gate 0 DC ${-sign} AC 1
Rload vdd out 2k
J1 out gate 0 JMOD
.model JMOD ${type} (LEVEL=${level} VTO=-2 BETA=1m ${parameter})
${analysis}
.end`;
}

describe('JFET model validation', () => {
  it.each(invalid)('rejects invalid %s=%s at level %s', (parameter, value, level) => {
    try {
      resolveNJFETParams({ LEVEL: level, [parameter]: value });
      expect.fail('expected invalid model parameter to throw');
    } catch (error) {
      checkError(error, parameter, level);
    }
  });

  it.each(['NJF', 'PJF'].flatMap(type =>
    ['RD', 'RS'].flatMap(parameter =>
      ['.op', '.noise v(out) VIN dec 1 10 100k'].map(analysis => [type, parameter, analysis]))))(
    'rejects %s %s through %s', async (type, parameter, analysis) => {
      await expect(simulate(deck(type, `${parameter}=-1`, analysis))).rejects.toSatisfy((error: unknown) => {
        checkError(error, parameter, 1);
        return true;
      });
    },
  );

  it.each([1, 2])('preserves valid level-%s zero-resistance operating point', async level => {
    const result = await simulate(deck('NJF', 'RD=0 RS=0', '.op', level));
    expect(result.dc!.current('VDD')).toBe(level === 1 ? -0.0010000000090099994 : -0.0009999820064602238);
    expect(resolveNJFETParams({ LEVEL: level, RD: 0, RS: 0 })).toMatchObject({ RD: 0, RS: 0 });
  });
});
