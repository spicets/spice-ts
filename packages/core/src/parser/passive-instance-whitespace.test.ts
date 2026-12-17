import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

// Self-authored MIT test circuits.
const deck = (kind: 'C' | 'L', param: string) => `Passive whitespace
V1 in 0 AC 1
R1 in out ${kind === 'C' ? '1k' : '10'}
${kind}1 out 0 ${kind === 'C' ? '1u' : '1m'} ${param}
.ac lin 1 1k 1k
.end`;

describe('passive whitespace instance parameters', () => {
  it.each(['C', 'L'] as const)('solves %s with whitespace M like equals M', async kind => {
    const whitespace = (await simulate(deck(kind, 'M 2'))).ac!.voltage('out')[0];
    const equals = (await simulate(deck(kind, 'M=2'))).ac!.voltage('out')[0];
    expect(whitespace).toEqual(equals);
  });
});
