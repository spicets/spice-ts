import { describe, expect, it } from 'vitest';
import { parse } from '../parser/index.js';
import { resolveMOS6Model } from './mos6.js';

const coefficients = [
  'VTO', 'VT0', 'KV', 'NV', 'KC', 'NC', 'GAMMA', 'GAMMA1', 'SIGMA', 'PHI',
  'LAMBDA', 'LAMBDA0', 'LAMBDA1', 'IS', 'JS', 'PB', 'CJ', 'CJSW', 'MJ', 'MJSW',
  'FC', 'CBD', 'CBS', 'CGSO', 'CGDO', 'CGBO', 'LD', 'TNOM', 'TOX', 'U0', 'UO',
  'NSUB', 'TPG', 'NSS', 'RD', 'RS', 'RSH',
];

describe('MOS6 finite model coefficients (#3319)', () => {
  it.each([1, -1])('rejects every supported nonfinite coefficient at polarity %s', polarity => {
    for (const key of coefficients) {
      for (const value of [NaN, Infinity, -Infinity]) {
        const error = expect.objectContaining({ name: 'InvalidCircuitError', code: 'INVALID_CIRCUIT', message: expect.stringContaining(key) });
        expect(() => resolveMOS6Model('mod', { [key]: value }, polarity), `${key}=${value}`).toThrow(error);
        const type = polarity === 1 ? 'NMOS' : 'PMOS';
        const circuit = parse(`MOS6 finite model\nVD d 0 1\nVG g 0 2\nM1 d g 0 0 mod\n.model mod ${type} LEVEL=6\n.op\n.end`);
        circuit.addModel({ name: 'mod', type, params: { LEVEL: 6, [key]: value } });
        expect(() => circuit.compile(), `${key}=${value}`).toThrow(error);
      }
    }
  });

  it.each([['VTO', 'VT0'], ['LAMBDA0', 'LAMBDA'], ['U0', 'UO']])(
    'rejects invalid %s alias %s even with the primary present', (primary, alias) => {
      expect(() => resolveMOS6Model('mod', { [primary]: 1, [alias]: NaN }, 1))
        .toThrow(expect.objectContaining({ code: 'INVALID_CIRCUIT', message: expect.stringContaining(alias) }));
    },
  );

  it.each([1, -1])('preserves finite polarity %s and alias precedence', polarity => {
    const model = resolveMOS6Model('mod', { VTO: polarity * 0.7, VT0: 2, LAMBDA0: 0.02, LAMBDA: 0.03, U0: 600, UO: 500, TOX: 2e-8, CJ: 1e-4, TNOM: 27 }, polarity);
    expect(model.VTO).toBe(polarity * 0.7);
    expect(model.LAMBDA0).toBe(0.02);
    expect(model.KC).toBeCloseTo(0.5 * 600 * model.oxideCapFactor * 1e-4, 12);
    expect(resolveMOS6Model('mod', { VT0: polarity * 0.7 }, polarity).VTO).toBe(polarity * 0.7);
  });
});
