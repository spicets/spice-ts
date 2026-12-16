// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import { parse } from './index.js';

const deck = (kind: 'txl' | 'cpl', length: string) => `Native transmission line
V1 in 0 1
${kind === 'txl' ? 'Y1 in 0 out 0 tl' : 'P1 in 0 out 0 tl'} ${length}
R1 out 0 50
.model tl ${kind} R=1 L=1u G=0 C=1n length=1
.op
.end`;

describe('TXL and CPL native numeric literals', () => {
  it.each([['txl', 'len=1m5'], ['cpl', 'len=1m5'], ['cpl', 'length=1m5']] as const)(
    'compiles %s instance with %s as 0.001', (kind, literal) => {
      const device = parse(deck(kind, literal)).compile().devices.find(d => d.name.toUpperCase() === `${kind === 'txl' ? 'Y' : 'P'}1`);
      expect(device).toMatchObject(kind === 'txl' ? { dcResistance: 0.001 } : { length: 0.001 });
    },
  );
  it('reads CPL model numeric matrices and length as native numbers', () => {
    const model = parse(deck('cpl', 'len=1m').replace('R=1 L=1u G=0 C=1n length=1', 'R=1k5 L=1e2u C=1n5 length=1m5'))
      .compile().models.get('tl');
    expect(model?.params).toMatchObject({ 'R[0]': 1000, 'L[0]': 0.0001, 'C[0]': 1e-9, LENGTH: 0.001 });
  });
});
