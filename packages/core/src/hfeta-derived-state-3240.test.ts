import { describe, expect, it } from 'vitest';
import { parse } from './parser/index.js';
import { InvalidCircuitError } from './errors.js';
import { hfet1LeakageScale, resolveHFET1Instance } from './devices/hfet1-model.js';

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

  it('rejects unrepresentable active secondary leakage', () => {
    expect(() => compile('1e152', '1e152', 'js1s=1 js1d=0')).toThrow(InvalidCircuitError);
  });

  it('accepts inactive leakage even when secondary leakage would overflow', () => {
    expect(() => compile('1e152', '1e152', 'js1s=0 js1d=0')).not.toThrow();
  });

  it('accepts a representable leakage product despite intermediate overflow', () => {
    expect(() => compile('1e-100', '1e100', 'js1s=1e300 js1d=0')).not.toThrow();
    const scale = hfet1LeakageScale(1e300, resolveHFET1Instance({ L: 1e-100, W: 1e100 }));
    expect(scale / 5e299).toBeCloseTo(1, 14);
  });
});
