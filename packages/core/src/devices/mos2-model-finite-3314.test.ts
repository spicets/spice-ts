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

const parameters = ['KP', 'VTO', 'VT0', 'U0', 'UO', 'CJ', 'CGSO', 'TNOM', 'TOX', 'RD', 'RS', 'RSH'];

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
});
