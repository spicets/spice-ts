import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

const deck = (field: string, uic: boolean, seed: boolean) => `diode IC
R1 x 0 1k
D1 x 0 dm ${field} AREA=2 M=3 TEMP=30
.model dm D(IS=1e-14 CJO=1n TT=1n)
${seed ? '.ic v(x)=0.1' : ''}
.tran 1n 20n${uic ? ' uic' : ''}
.end
`;

describe('diode IC public simulation', () => {
  it.each([-0.2, 0, 0.2].flatMap(ic => [false, true].flatMap(uic =>
    [false, true].map(seed => ({ ic, uic, seed })))))
  ('uses the same initial state as ngspice-47 without IC: $ic UIC=$uic seed=$seed', async ({ ic, uic, seed }) => {
    const result = (await simulate(deck(`IC=${ic}`, uic, seed))).transient!;
    const control = (await simulate(deck('', uic, seed))).transient!;
    expect(result.time).toEqual(control.time);
    expect(result.voltage('x')).toEqual(control.voltage('x'));
    if (uic && seed) expect(result.voltage('x')[0]).toBeCloseTo(0.1, 6);
  });

  it.each(['IC=', 'IC=1e999', 'IC=NaN', 'IC=0 IC=1'])
  ('reports a structured element and line for invalid %s', async field => {
    await expect(simulate(deck(field, true, false))).rejects.toMatchObject({
      code: 'PARSE_ERROR', line: 3, context: `D1 x 0 dm ${field} AREA=2 M=3 TEMP=30`,
    });
  });
});
