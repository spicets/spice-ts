import { describe, expect, it } from 'vitest';
import { Circuit } from '../circuit.js';
import { resolveMOS3Model } from './mos3.js';

const coefficients = [
  'LEVEL', 'VTO', 'VT0', 'KP', 'GAMMA', 'PHI', 'RD', 'RS', 'CBD', 'CBS',
  'IS', 'PB', 'CGSO', 'CGDO', 'CGBO', 'RSH', 'CJ', 'MJ', 'CJSW', 'MJSW',
  'JS', 'TOX', 'LD', 'XL', 'WD', 'XW', 'DELVTO', 'DELVT0', 'U0', 'UO',
  'FC', 'NSUB', 'TPG', 'NSS', 'VMAX', 'XJ', 'NFS', 'ETA', 'DELTA',
  'THETA', 'KAPPA', 'TNOM', 'KF', 'AF', 'NLEV',
];

describe.each([3, 9] as const)('MOS%i finite model inputs', level => {
  it.each([['NMOS', 1], ['PMOS', -1]] as const)('rejects every nonfinite supported coefficient for %s', (type, polarity) => {
    for (const key of coefficients) {
      for (const value of [NaN, Infinity, -Infinity]) {
        const error = expect.objectContaining({ code: 'INVALID_CIRCUIT', message: expect.stringContaining(key) });
        expect(() => resolveMOS3Model('mod', { [key]: value }, polarity, level)).toThrow(error);
        if (key === 'LEVEL') continue;
        const circuit = new Circuit();
        circuit.addModel({ name: 'mod', type, params: { LEVEL: level, [key]: value } });
        circuit.addMOSFET('M1', 'd', 'g', '0', 'mod', { W: 10e-6, L: 2e-6 });
        expect(() => circuit.compile()).toThrow(error);
      }
    }
  });
  it.each([['VTO', 'VT0'], ['U0', 'UO'], ['DELVTO', 'DELVT0']])('rejects nonfinite alias %s/%s even when primary is present', (primary, alias) => {
    expect(() => resolveMOS3Model('mod', { [primary]: 1, [alias]: NaN }, 1, level))
      .toThrow(expect.objectContaining({ code: 'INVALID_CIRCUIT', message: expect.stringContaining(alias) }));
  });
});
