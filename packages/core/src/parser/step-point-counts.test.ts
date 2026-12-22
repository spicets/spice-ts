import { describe, expect, it } from 'vitest';
import { generateStepValues } from '../analysis/step.js';
import { simulate } from '../simulate.js';
import { parse } from './index.js';
import { ParseError } from '../errors.js';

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
    expect(scientific.steps![0].dc!.voltage('out')).toBeCloseTo(5);
    expect(scientific.steps![10].dc!.voltage('out')).toBeCloseTo(10_000 / 1100);
  });

  it.each(['dec', 'oct'])('accepts uppercase exponents and scaled counts for %s', async mode => {
    const stop = mode === 'dec' ? '10k' : '2k';
    const step = parse(deck(mode, '1E1', stop)).compile().steps[0];
    const literal = parse(deck(mode, '10', stop)).compile().steps[0];
    expect(step.points).toBe(10);
    expect(generateStepValues(step)).toEqual(generateStepValues(literal));
    const actual = await simulate(deck(mode, '1E1', stop), { stepWorkers: false });
    const expected = await simulate(deck(mode, '10', stop), { stepWorkers: false });
    expect(actual.steps!.map(s => [s.paramValue, s.dc!.voltage('out')]))
      .toEqual(expected.steps!.map(s => [s.paramValue, s.dc!.voltage('out')]));
    expect(actual.steps).toHaveLength(11);
    expect(parse(deck(mode, '2k', stop)).compile().steps[0].points).toBe(2000);
  });

  it.each(['dec', 'oct'])('rejects invalid %s counts with their source context', mode => {
    for (const token of ['0', '-1', '1.5', '1e309', 'not-a-number', '9007199254740992', '']) {
      const source = deck(mode, token);
      try {
        parse(source);
        expect.fail(`accepted ${JSON.stringify(token)}`);
      } catch (error) {
        expect(error).toBeInstanceOf(ParseError);
        expect(error).toMatchObject({ line: 6, context: source.split('\n')[5].trim() });
        expect((error as Error).message).toContain('expected a positive integer');
      }
    }
  });

  it('keeps linear, descending, list and temperature sweep configuration', () => {
    const line = parse(deck('', '-1k', '0')).compile().steps[0];
    expect(generateStepValues(line)).toEqual([1000, 0]);
    const list = parse('* title\n.step param RVAL list 1k 2k 5k').compile().steps[0];
    expect(generateStepValues(list)).toEqual([1000, 2000, 5000]);
    const temp = parse('* title\n.step TEMP list -55 25 72').compile().steps[0];
    expect(generateStepValues(temp)).toEqual([-55, 25, 72]);
  });
});
