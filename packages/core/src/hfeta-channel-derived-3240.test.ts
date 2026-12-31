import { describe, expect, it } from 'vitest';
import { parse } from './parser/index.js';
import { InvalidCircuitError } from './errors.js';

function compile(l: string, w: string, model: string): void {
  parse(`HFETA channel derived state
vd d 0 1
vg g 0 0
z1 d g 0 h l=${l} w=${w}
.model h nhfet (level=5 js1s=0 js1d=0 ${model})
.op
.end`).compile();
}

describe('HFETA channel saturation scale', () => {
  it('rejects unrepresentable saturation current before stamping', () => {
    expect(() => compile('1e-100', '1e100', 'nmax=1e200 vs=1e100')).toThrow(InvalidCircuitError);
  });
});
