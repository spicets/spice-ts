import { describe, expect, it } from 'vitest';
import { simulate } from '../../simulate.js';
import { ControlScriptError } from './errors.js';

// Expected values are from ngspice-47, `set numdgt=17; print` on these same
// self-authored compose statements. Residuals are exposed by the public echo
// output, avoiding its six-significant-digit formatting of the raw vector.
const cases: [string, string, number[]][] = [
  ['decades', 'start=1 stop=1000 dec=2', [1, 3.16227766016837908, 9.99999999999999822, 31.6227766016837926, 99.9999999999999716, 316.227766016838018, 1000]],
  ['octaves', 'start=1 stop=8 oct=1', [1, 2, 3.99999999999999956, 8]],
  ['nonintegral', 'start=2 stop=25 dec=2', [2, 7.07106781186547551, 25]],
  ['single', 'start=1 stop=1 dec=2', [1]],
];

const deck = (commands: string) => `compose probe\nR1 1 0 1k\n.control\n${commands}\n.endc\n.end`;

describe('logarithmic control compose', () => {
  it.each(cases)('matches ngspice-47 for %s', async (_name, params, expected) => {
    const result = await simulate(deck(`compose actual ${params}
compose gold values ${expected.join(' ')}
let err = (actual-gold)/gold
let n = length(actual)
echo $&n
echo $&err`));
    const [length, errors] = result.control!.output;
    expect(Number(length)).toBe(expected.length);
    const residuals = errors.split(/\s+/).map(Number);
    expect(residuals).toHaveLength(expected.length);
    expect(Math.max(...residuals.map(Math.abs))).toBeLessThanOrEqual(1e-10);
  });

  it.each([
    'stop=10 dec=1', 'start=1 dec=1', 'start=0 stop=10 dec=1',
    'start=-1 stop=10 oct=1', 'start=1 stop=10 dec=0',
    'start=1 stop=10 dec=-1', 'start=1 stop=10 dec=0.5',
    'start=1 stop=10 dec=1000001', 'start=1 stop=1.1 oct=1',
    'start=1 stop=10 dec=1 oct=1', 'start=1 stop=10 dec=banana',
    'start=10 stop=1 dec=2', 'start=1 stop=-10 oct=1',
  ])('rejects unsafe or invalid logarithmic parameters %s', async params => {
    await expect(simulate(deck(`compose a ${params}`))).rejects.toBeInstanceOf(ControlScriptError);
  });

  it('preserves values and linear compose', async () => {
    const result = await simulate(deck(`compose a values 1 2 3
compose b start=1 stop=3 lin=3
echo $&a
echo $&b`));
    expect(result.control!.output).toEqual(['1 2 3', '1 2 3']);
  });
});
