import { describe, expect, it } from 'vitest';
import { simulate } from '../../simulate.js';
import { ControlScriptError } from './errors.js';

const deck = (commands: string) => `compose probe\nR1 1 0 1k\n.control\n${commands}\n.endc\n.end`;

describe('compose bounded sweeps', () => {
  it('uses log as a total point count', async () => {
    const result = await simulate(deck('compose a start=1 stop=1000 log=4\necho $&a'));
    expect(result.control!.output).toEqual(['1 10 100 1000']);
  });
  it('derives linear bounds from center and span', async () => {
    const result = await simulate(deck('compose a center=5 span=8 lin=5\necho $&a'));
    expect(result.control!.output).toEqual(['1 3 5 7 9']);
  });
  it('rejects conflicting spacing modes', async () => {
    await expect(simulate(deck('compose a start=1 stop=10 log=4 lin=4'))).rejects.toBeInstanceOf(ControlScriptError);
  });
  // Captured with ngspice-47 set numdgt=17; print on these exact statements.
  it.each([
    ['center=5.5 span=9 log=4', [1, 2.15443469003188381, 4.64158883361277841, 10]],
    ['center=50.5 span=99 dec=1', [1, 10, 100]],
    ['center=4.5 span=7 oct=1', [1, 2, 3.99999999999999956, 8]],
    ['start=1 stop=100 center=50 span=20 log=3', [1, 10, 100]],
    ['start=1000 stop=1 log=4', [1000, 100.000000000000014, 10.0000000000000018, 1]],
    ['center=5 span=-8 lin=5', [9, 7, 5, 3, 1]],
    ['center=5 span=8 lin=4.5', [1, 3.28571428571428559, 5.57142857142857117, 7.85714285714285676]],
    ['start=2 center=5 span=8 lin=3', [2, 3, 4]],
    ['stop=8 center=5 span=8 lin=3', [6, 7, 8]],
  ] as [string, number[]][])('matches ngspice-47 for %s', async (params, expected) => {
    const result = await simulate(deck(`compose actual ${params}\ncompose gold values ${expected.join(' ')}\nlet err = (actual-gold)/gold\nlet n = length(actual)\necho $&n\necho $&err`));
    const [length, errors] = result.control!.output;
    expect(Number(length)).toBe(expected.length);
    const residuals = errors.split(/\s+/).map(Number);
    expect(residuals).toHaveLength(expected.length);
    expect(Math.max(...residuals.map(Math.abs))).toBeLessThanOrEqual(1e-10);
  });
  it.each([
    'start=1 stop=1000 log=4.9', 'start=1 stop=10 log=1',
    'start=1 stop=10 log=0', 'start=1 stop=10 log=1000001',
    'center=5 span=10 log=4', 'center=5 span=-2 oct=1',
    'start=1 stop=10 log=3 dec=1', 'start=1 stop=10 log=3 oct=1',
    'start=1 stop=10 lin=1000001', 'start=1 stop=10 step=0',
    'start=1 stop=1e309 log=3', 'center=1e309 span=8 lin=5',
    'start=1 stop=10 log=-4', 'center=1 span=8 dec=1',
  ])('rejects invalid or unsafe %s', async params => {
    await expect(simulate(deck(`compose a ${params}`))).rejects.toBeInstanceOf(ControlScriptError);
  });
});
