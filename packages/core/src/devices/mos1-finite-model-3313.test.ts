import { describe, expect, it } from 'vitest';
import { parse } from '../parser/index.js';
import { MOSFET } from './mosfet.js';

const coefficients = [
  'VTO', 'VT0', 'KP', 'KC', 'LAMBDA', 'LAMBDA0', 'GAMMA', 'PHI', 'LD',
  'KF', 'AF', 'NLEV', 'TOX', 'UO', 'U0', 'NSUB', 'NSS', 'TPG', 'TNOM',
  'CGDO', 'CGSO', 'CGBO', 'IS', 'JS', 'PB', 'MJ', 'MJSW', 'FC', 'CBD', 'CBS', 'CJ', 'CJSW',
  'RD', 'RS', 'RSH',
];

describe('MOS1 finite model coefficients', () => {
  it.each(coefficients.flatMap(key => [NaN, Infinity, -Infinity].map(value => [key, value] as const)))(
    'rejects %s = %s directly and through circuit compilation', (key, value) => {
      const error = expect.objectContaining({ code: 'INVALID_CIRCUIT', message: expect.stringContaining(key) });
      expect(() => new MOSFET('M1', [0, 1, -1, -1], { [key]: value })).toThrow(error);
      const circuit = parse('MOS1 finite model\nVD d 0 1\nVG g 0 1\nM1 d g 0 0 mod\n.model mod nmos\n.op\n.end\n');
      circuit.addModel({ name: 'mod', type: 'NMOS', params: { [key]: value } });
      expect(() => circuit.compile()).toThrow(error);
    },
  );

  it.each([['VTO', 'VT0'], ['KP', 'KC'], ['LAMBDA', 'LAMBDA0'], ['UO', 'U0']])(
    'rejects a nonfinite %s alias %s even when the primary is present', (primary, alias) => {
      expect(() => new MOSFET('M1', [0, 1, -1, -1], { [primary]: 1, [alias]: NaN }))
        .toThrow(expect.objectContaining({ code: 'INVALID_CIRCUIT', message: expect.stringContaining(alias) }));
    },
  );
});
