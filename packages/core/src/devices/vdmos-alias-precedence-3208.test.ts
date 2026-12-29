import { describe, expect, it } from 'vitest';
import { parse } from '../parser/index.js';
import { simulate } from '../simulate.js';
import { resolveVdmosModel } from './vdmos-model.js';

const deck = (parameters: string) => `VDMOS alias precedence
Vd d 0 5
Vg g 0 4
M1 d g 0 power
.model power vdmos (kp=1 ${parameters})
.op
.end
`;

describe('VDMOS model final assignment (#3208)', () => {
  it.each([
    ['vto', 'vth0', 'vth0', 1, 2, 3],
    ['vth0', 'vto', 'vth0', 1, 2, 3],
    ['tcvth', 'vtotc', 'tcvth', 0.001, 0.002, 0.003],
    ['vtotc', 'tcvth', 'tcvth', 0.001, 0.002, 0.003],
    ['mu', 'bex', 'mu', -1, -2, -3],
    ['bex', 'mu', 'mu', -1, -2, -3],
  ] as const)('resolves %s then %s then %s from text order', (first, second, field, a, b, c) => {
    for (const parameters of [
      `${first}=${a} ${second}=${b} ${first}=${c}`,
      `${first.toUpperCase()} ${a}\n+ ${second} ${b} ${first} ${c}`,
    ]) {
      const model = parse(deck(parameters)).compile().models.get('POWER')!;
      expect(resolveVdmosModel(model).model[field]).toBe(c);
    }
  });

  it('uses the final threshold in public operating point simulation', async () => {
    const result = await simulate(deck('VTO=1 VTH0=2 VTO=3'));
    expect(Math.abs(result.dc!.current('Vd') - (-0.500004539890933))).toBeLessThan(1e-8 + 1e-5 * 0.500004539890933);
  });
});
