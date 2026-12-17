import { describe, expect, it } from 'vitest';
import { generateStepValues } from '../analysis/step.js';
import { simulate } from '../simulate.js';
import { parse } from './index.js';

function deck(mode: string, count: string, stop = '10k'): string {
  return `* logarithmic sweep
V1 in 0 DC 10
R1 in out 1k
RVAL out 0 1k
.op
.step ${mode} param RVAL 1k ${stop} ${count}`;
}

describe('.step logarithmic point counts', () => {
  it('parses scientific decade counts like literal integers', () => {
    const scientific = parse(deck('dec', '1e1')).compile().steps[0];
    const literal = parse(deck('dec', '10')).compile().steps[0];
    expect(scientific.points).toBe(10);
    expect(generateStepValues(scientific)).toEqual(generateStepValues(literal));
  });

  it('executes the same decade sweep for scientific and literal counts', async () => {
    const scientific = await simulate(deck('dec', '1e1'), { stepWorkers: false });
    const literal = await simulate(deck('dec', '10'), { stepWorkers: false });
    const samples = (steps: NonNullable<typeof scientific.steps>) =>
      steps.map(step => [step.paramValue, step.dc!.voltage('out')]);
    expect(samples(scientific.steps!)).toEqual(samples(literal.steps!));
    expect(scientific.steps).toHaveLength(11);
  });
});
