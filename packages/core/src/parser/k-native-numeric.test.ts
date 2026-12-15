import { describe, expect, it } from 'vitest';
import { parse } from './index.js';
import { parseNumber } from './tokenizer.js';

const deck = (k: string) => `K coefficient regression
V1 in 0 dc 0 ac 1
Rs in primary 10
L1 primary 0 0.01
L2 out 0 0.04
R1 out 0 100
K1 L1 L2 ${k}
.ac lin 5 100 500
.end`;

function coefficient(k: string): number | undefined {
  const circuit = parse(deck(k));
  return (circuit as unknown as { descriptors: { type: string; value?: number }[] }).descriptors
    .find(component => component.type === 'K')?.value;
}

describe('K card native numeric semantics', () => {
  it('does not interpret embedded scale digits as RKM decimals', () => {
    expect(parseNumber('0m9')).toBeCloseTo(0.0009, 12);
    expect(coefficient('0m9')).toBe(0);
  });
});
