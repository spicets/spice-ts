import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parse } from './index.js';

const deck = (parameters: string, geometry = 'csect=1u') => `Inductor NT pair
V1 in 0 AC 1
R1 in x 1
L1 x 0 LM ${parameters}
.model LM L(length=1m ${geometry} mu=1)
.ac lin 3 1k 3k
.end`;

describe('inductor NT keyword pair', () => {
  it('parses and simulates NT 2 like NT=2', async () => {
    expect(parse(deck('NT 2')).toNetlist()).toBe(parse(deck('NT=2')).toNetlist());
    expect((await simulate(deck('NT 2'))).ac!.current('V1'))
      .toEqual((await simulate(deck('NT=2'))).ac!.current('V1'));
  });
});
