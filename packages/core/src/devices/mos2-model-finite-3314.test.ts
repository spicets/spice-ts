import { describe, expect, it } from 'vitest';
import { parse } from '../parser/index.js';
import { MOS2, resolveMOS2Model } from './mos2.js';

const deck = `MOS2 finite model
Vd d 0 1
Vg g 0 2
M1 d g 0 0 mod L=2u W=10u
.model mod NMOS LEVEL=2
.op
.end`;

const parameters = [
  'VTO', 'VT0', 'KP', 'GAMMA', 'PHI', 'LAMBDA', 'IS', 'JS', 'PB', 'CJ', 'CJSW',
  'MJ', 'MJSW', 'FC', 'CBD', 'CBS', 'CGSO', 'CGDO', 'CGBO', 'LD', 'U0', 'UO',
  'NSUB', 'DELTA', 'UEXP', 'UCRIT', 'VMAX', 'XJ', 'NEFF', 'NFS', 'TNOM', 'TOX',
  'TPG', 'NSS', 'KF', 'AF', 'NLEV', 'RD', 'RS', 'RSH',
];

describe('MOS2 finite model inputs (#3314)', () => {
  it.each([NaN, Infinity, -Infinity])('rejects nonfinite model coefficients %s before construction and compile', value => {
    for (const name of parameters) {
      const params = { LEVEL: 2, [name]: value };
      const error = expect.objectContaining({ name: 'InvalidCircuitError', code: 'INVALID_CIRCUIT', message: expect.stringContaining(name) });
      expect(() => new MOS2('M1', [1, 2, 0, 0], resolveMOS2Model('mod', params, 1), {})).toThrow(error);
      const circuit = parse(deck);
      circuit.addModel({ name: 'mod', type: 'NMOS', params });
      expect(() => circuit.compile()).toThrow(error);
    }
  });

  it.each([['VT0', 'VTO'], ['UO', 'U0']])('rejects invalid %s even when %s is also supplied', (alias, canonical) => {
    expect(() => resolveMOS2Model('mod', { [canonical]: 1, [alias]: NaN }, 1))
      .toThrow(expect.objectContaining({ code: 'INVALID_CIRCUIT', message: expect.stringContaining(alias) }));
  });

  it.each([1, -1])('preserves finite polarity %s and aliases', polarity => {
    const model = resolveMOS2Model('mod', { VT0: polarity * 0.7, UO: 575, CJ: 1e-4, TNOM: 27 }, polarity);
    expect(model.VTO).toBe(polarity * 0.7);
    expect(model.U0).toBe(575);
    expect(() => new MOS2('M1', [1, 2, 0, 0], model, {})).not.toThrow();
  });
});
