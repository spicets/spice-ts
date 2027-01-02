import { describe, expect, it } from 'vitest';
import { parse } from '../parser/index.js';
import { InvalidCircuitError } from '../errors.js';
import { resolveBsim3Model } from './bsim3v3-params.js';
import { BSIM3v3 } from './bsim3v3.js';

const invalid: [string, number][] = [
  ['VTH0', NaN], ['U0', Infinity], ['TOX', NaN], ['VTHO', -Infinity],
  ['LVTHO', NaN], ['WVTH0', Infinity], ['PVTH0', -Infinity], ['NCH', Infinity],
];

function checkError(fn: () => unknown, key: string) {
  expect(fn).toThrow(InvalidCircuitError);
  expect(fn).toThrowError(expect.objectContaining({ code: 'INVALID_CIRCUIT', message: expect.stringContaining(key) }));
}

describe('BSIM3 nonfinite model inputs (#3311)', () => {
  it.each(invalid)('rejects %s=%s in the resolver and device', (key, value) => {
    const card = { [key]: value };
    checkError(() => resolveBsim3Model(card, 1), key);
    checkError(() => new BSIM3v3('M1', [0, 1, -1, -1], card, { L: 1e-6, W: 10e-6 }, 1), key);
  });

  it('rejects an invalid alias even when a finite canonical value follows it', () => {
    checkError(() => resolveBsim3Model({ vtho: NaN, VTH0: 0.5 }, 1, undefined, '3.2.2'), 'vtho');
  });

  it.each([1, -1])('rejects nonfinite model inputs during public compilation, polarity %s', polarity => {
    const circuit = parse(`BSIM3\nVD d 0 1\nVG g 0 1\nM1 d g 0 0 MOD W=10u L=1u\n.model MOD ${polarity === 1 ? 'NMOS' : 'PMOS'} level=49\n.op\n.end`);
    circuit.addModel({ name: 'MOD', type: polarity === 1 ? 'NMOS' : 'PMOS', params: { LEVEL: 49, U0: Infinity } });
    checkError(() => circuit.compile(), 'U0');
  });
});
