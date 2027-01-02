import { describe, expect, it } from 'vitest';
import { parseTitleless as parse } from '../parser/index.js';
import { simulate } from '../simulate.js';
import { LossyTransmissionLine, LtraModelState } from './lossy-transmission-line.js';
import { resolveLtraModel } from './ltra-model.js';
import { SpiceError } from '../errors.js';

// Self-authored fixture, MIT.
const deck = (abs = '') => `V1 source 0 PULSE(0 1 1n 100p 100p 100n 200n)
RS source input 50
O1 input 0 output 0 LMOD
RL output 0 50
.model LMOD LTRA(R=2 L=250n G=0 C=100p LEN=1 STEPLIMIT ${abs})
.tran 20p 12n 0 20p
`;

function scheduled(abs: number): number[] {
  const model = resolveLtraModel({ name: 'LMOD', type: 'LTRA', params: {
    R: 2, L: 250e-9, C: 100e-12, LEN: 1, REL: 0.5, ABS: abs,
  } });
  const line = new LossyTransmissionLine('O1', [0, -1, 1, -1], 0, 1, new LtraModelState(model));
  const times: number[] = [];
  for (const [time, voltage] of [[0, 0], [0.5e-9, 0], [1e-9, 0], [1.5e-9, 0.5], [2e-9, 1]]) {
    line.acceptTransientStep({
      time, dt: time === 0 ? 0 : 1e-12, numNodes: 2, sourceScale: 1, useDcSourceValue: false,
      stampG: () => {}, stampB: () => {}, stampC: () => {},
      getVoltage: node => node === 0 ? voltage : 0, getCurrent: () => 0,
    }, { schedule: time => { times.push(time); } });
  }
  return times;
}

describe('LTRA ABS #3279', () => {
  it('accepts ABS in a public transient and preserves the omitted default', async () => {
    const omitted = (await simulate(`LTRA ABS oracle\n${deck()}.end\n`)).transient!;
    const explicit = (await simulate(`LTRA ABS oracle\n${deck('ABS=1')}.end\n`)).transient!;
    expect(explicit).toEqual(omitted);
  });

  it('uses ABS in the outgoing-wave slope predicate, including zero', () => {
    expect(scheduled(0)).toHaveLength(1);
    expect(scheduled(6e8)).toEqual([]);
  });

  it.each(['-1', '1e999'])('rejects invalid ABS=%s', value => {
    expect(() => parse(deck(`ABS=${value}`)).compile()).toThrow(SpiceError);
  });
});
