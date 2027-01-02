// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import { parseTitleless as parse } from './parser/index.js';
import { InvalidCircuitError } from './errors.js';
import { expandUrc } from './devices/urc.js';

const deck = (model: string) => `U1 in out 0 UM L=1e200 N=3\n.model UM URC(K=2 RPERL=1e-200 CPERL=0 ${model})`;

describe('URC derived numeric range', () => {
  it.each([
    ['IS', 'ISPERL=1e200'],
    ['RS', 'ISPERL=1e-200 RSPERL=1e200'],
  ])('rejects overflowing derived diode %s at public compilation', (_name, model) => {
    expect(() => parse(deck(model)).compile()).toThrow(InvalidCircuitError);
  });

  it('accepts a neighboring finite diode ladder', () => {
    expect(() => parse(deck('ISPERL=1e-200 RSPERL=1e-200')).compile()).not.toThrow();
  });

  it('accepts representable sections when the IS product overflows before division', () => {
    expect(() => parse(deck('ISPERL=2e108')).compile()).not.toThrow();
  });

  it('rejects a finite model IS whose scaled section IS overflows', () => {
    expect(() => parse(deck('ISPERL=9e108')).compile()).toThrow(InvalidCircuitError);
  });

  it('accepts a representable geometric resistor ladder despite an intermediate overflow', () => {
    const input = 'U1 in out 0 UM L=1e200 N=3\n.model UM URC(K=3 RPERL=1e108 CPERL=0)';
    expect(() => parse(input).compile()).not.toThrow();
  });

  it('accepts a representable geometric capacitor ladder despite an intermediate overflow', () => {
    const input = 'U1 in out 0 UM L=1e200 N=3\n.model UM URC(K=3 RPERL=1e-200 CPERL=1e108)';
    expect(() => parse(input).compile()).not.toThrow();
  });

  it('accepts finite resistors when twice the geometric power overflows', () => {
    const input = 'U1 in out 0 UM L=1 N=2\n.model UM URC(K=1e154 RPERL=1 CPERL=0 ISPERL=1e-200)';
    expect(() => parse(input).compile()).not.toThrow();
    const { devices } = expandUrc('U1', ['in', 'out', '0'], { L: 1, LUMPS: 2 },
      { name: 'UM', type: 'URC', params: { K: 1e154, RPERL: 1, CPERL: 0, ISPERL: 1e-200 } });
    const resistors = devices.filter(d => d.type === 'R').map(d => d.value!);
    expect(resistors).toHaveLength(4);
    expect(resistors[0] / 5e-155).toBeCloseTo(1, 14);
    expect(resistors[2]).toBeCloseTo(0.5, 14);
  });

  it('accepts zero series resistance even when length times lumps overflows', () => {
    const input = 'U1 in out 0 UM L=1e308 N=3\n.model UM URC(K=2 RPERL=1e-308 CPERL=0 ISPERL=1e-308)';
    expect(() => parse(input).compile()).not.toThrow();
  });
});
