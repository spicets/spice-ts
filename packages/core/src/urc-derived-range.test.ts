// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import { parseTitleless as parse } from './parser/index.js';
import { InvalidCircuitError } from './errors.js';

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
});
