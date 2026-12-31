import { describe, expect, it } from 'vitest';
import { parse } from './parser/index.js';
import { InvalidCircuitError } from './errors.js';

function compile(l: string, w: string, model: string): void {
  parse(`HFETA channel conductance
vd d 0 1
vg g 0 0
z1 d g 0 h l=${l} w=${w}
.model h nhfet (level=5 js1s=0 js1d=0 ${model})
.op
.end`).compile();
}

describe('HFETA channel conductance scale', () => {
  it('rejects a nonfinite conductance scale before stamping', () => {
    expect(() => compile('1e-300', '1e100', 'mu=1e100')).toThrow(InvalidCircuitError);
  });
});
