import { describe, expect, it } from 'vitest';
import { parse } from './parser/index.js';
import { InvalidCircuitError } from './errors.js';

function compile(l: string, w: string, model: string): void {
  parse(`HFETA derived leakage
vd d 0 1
vg g 0 0
z1 d g 0 h l=${l} w=${w}
.model h nhfet (level=5 ${model})
.op
.end`).compile();
}

describe('HFETA derived leakage state', () => {
  it('rejects unrepresentable active leakage before stamping', () => {
    expect(() => compile('1e100', '1e100', 'js1s=1e120')).toThrow(InvalidCircuitError);
  });
});
