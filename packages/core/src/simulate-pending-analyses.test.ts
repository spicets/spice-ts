import { describe, expect, it } from 'vitest';
import { parse } from './parser/index.js';
import { simulate } from './simulate.js';

describe('pending simulation analyses', () => {
  it('uses the directives present at invocation when the circuit is mutated', async () => {
    const circuit = parse(`sp test
V1 in 0 ac 1 portnum 1 z0 50
R1 in out 100
V2 out 0 portnum 2 z0 50
.sp lin 3 1e6 3e6
.end`);
    const pending = simulate(circuit);
    circuit.addAnalysis('noise', {
      outputNode: 'out', inputSource: 'V1', variation: 'lin',
      points: 3, startFreq: 1000, stopFreq: 3000,
    });
    const result = await pending;
    expect(result.sParameters).toBeDefined();
    expect(result.noise).toBeUndefined();
    expect(result.analyses).toBeUndefined();
  });
});
