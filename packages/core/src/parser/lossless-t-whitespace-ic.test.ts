import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parseTitleless } from './index.js';

describe('lossless transmission-line whitespace IC', () => {
  it('parses and simulates a whitespace IC vector', async () => {
    const deck = `Whitespace IC
V1 in 0 1
T1 in 0 out 0 Z0=50 TD=1n IC 0.2 0.003 0.4 0.005
R1 out 0 50
.op
.end`;
    expect(parseTitleless('T1 in 0 out 0 Z0=50 TD=1n IC 0.2 0.003 0.4 0.005').compile().devices[0])
      .toMatchObject({ initialConditions: [0.2, 0.003, 0.4, 0.005] });
    const result = await simulate(deck);
    expect(result.dc!.voltage('in')).toBeCloseTo(1, 10);
    expect(result.dc!.voltage('out')).toBeCloseTo(1, 10);
    expect(result.dc!.current('V1')).toBeCloseTo(-0.02, 10);
  });
});
