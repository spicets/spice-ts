import { describe, expect, it } from 'vitest';
import { parse } from './parser/index.js';
import { InvalidCircuitError } from './errors.js';
import { hfet1ConductanceScale } from './devices/hfet1-model.js';

function compile(l: string, w: string, model: string, type = 'nhfet', temperature = ''): void {
  parse(`HFETA channel conductance
vd d 0 1
vg g 0 0
z1 d g 0 h l=${l} w=${w} ${temperature}
.model h ${type} (level=5 js1s=0 js1d=0 ${model})
.op
.end`).compile();
}

describe('HFETA channel conductance scale', () => {
  it('rejects a nonfinite conductance scale before stamping', () => {
    expect(() => compile('1e-300', '1e100', 'mu=1e100')).toThrowError(
      expect.objectContaining({ name: 'InvalidCircuitError', message: expect.stringContaining('channel conductance scale') }),
    );
    expect(() => compile('1e-300', '1e100', 'mu=1e100')).toThrow(InvalidCircuitError);
  });

  it('accepts a representable scale despite an overflowing intermediate', () => {
    expect(() => compile('1e100', '1e200', 'mu=1e200')).not.toThrow();
    expect(hfet1ConductanceScale({ L: 1e100, W: 1e200 }, 1e200) / 1.602176634e281).toBeCloseTo(1, 14);
  });

  it('recovers a representable scale after an underflowing intermediate', () => {
    expect(() => compile('1e-100', '1e-310', 'mu=1e100')).not.toThrow();
    expect(hfet1ConductanceScale({ L: 1e-100, W: 1e-310 }, 1e100) / 1.602176634e-129).toBeCloseTo(1, 13);
  });

  it('recovers precision after a nonzero subnormal intermediate', () => {
    expect(() => compile('1e-10', '1e-304', 'mu=1e100')).not.toThrow();
    expect(hfet1ConductanceScale({ L: 1e-10, W: 1e-304 }, 1e100) / 1.602176634e-213).toBeCloseTo(1, 14);
  });

  it('recovers precision when the mobility product is subnormal', () => {
    expect(() => compile('1e-200', '1e-200', 'mu=1e-100')).not.toThrow();
    expect(hfet1ConductanceScale({ L: 1e-200, W: 1e-200 }, 1e-100) / 1.602176634e-119).toBeCloseTo(1, 14);
  });

  it('accepts ordinary NHFET with TEMP and DTEMP and inactive leakage', () => {
    expect(() => compile('1u', '10u', '', 'nhfet', 'temp=60 dtemp=10')).not.toThrow();
    expect(() => compile('1u', '10u', '', 'nhfet', 'dtemp=10')).not.toThrow();
  });

  it('preserves the existing PHFET unsupported-model rejection', () => {
    expect(() => compile('1u', '10u', '', 'phfet', 'temp=60 dtemp=10')).toThrow(/unsupported type 'PHFET'/i);
  });
});
