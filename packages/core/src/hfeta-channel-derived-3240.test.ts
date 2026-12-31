import { describe, expect, it } from 'vitest';
import { parse } from './parser/index.js';
import { InvalidCircuitError } from './errors.js';
import { hfet1SaturationScale, resolveHFET1Instance, resolveHFET1Model } from './devices/hfet1-model.js';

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
  it('accepts a representable product despite an overflowing intermediate', () => {
    expect(() => compile('1', '1e-100', 'nmax=1e300 vs=1e100')).not.toThrow();
    const model = resolveHFET1Model({ name: 'h', type: 'NHFET', params: { LEVEL: 5, NMAX: 1e300, VS: 1e100 } });
    const scale = hfet1SaturationScale(model, resolveHFET1Instance({ L: 1, W: 1e-100 }));
    expect(scale / 1.602176634e281).toBeCloseTo(1, 14);
  });

  it('rejects unrepresentable saturation current before stamping', () => {
    expect(() => compile('1e-100', '1e100', 'nmax=1e200 vs=1e100')).toThrow(InvalidCircuitError);
  });
});
