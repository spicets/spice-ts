import { describe, expect, it } from 'vitest';
import { simulate } from '../../simulate.js';
import { ControlScriptError } from './errors.js';

const deck = (commands: string) => `compose distributions\nR1 1 0 1k\n.control\n${commands}\n.endc\n.end`;

// ngspice-47 on macOS, `setseed 55; set numdgt=17; print` with these decks.
// Both use the BSD libc-seeded CombLCGTaus drand and uncached gauss1 stream.
describe('compose distributions', () => {
  it.each([
    ['unif=4 mean=3 span=4', [3.67904683295637769, 4.09969183988869723, 2.00083931256085812, 3.63190652430057925]],
    ['gauss=4 mean=3 sd=2', [5.24886264197655716, 4.55028084297189039, 2.12076224057102936, 3.36886459574346597]],
    ['unif=4 start=5 stop=1', [3.67904683295637769, 4.09969183988869723, 2.00083931256085812, 3.63190652430057925]],
    ['unif=4', [0.669761708239094422, 0.774922959972174197, 0.250209828140214474, 0.657976631075144813]],
    ['gauss=4', [1.12443132098827858, 0.775140421485945308, -0.43961887971448527, 0.184432297871733014]],
    ['unif=3 mean=7 span=0', [7, 7, 7]],
    ['gauss=3 mean=7 sd=0', [7, 7, 7]],
  ] as [string, number[]][])('matches ngspice-47 for %s', async (params, expected) => {
    const result = await simulate(deck(`setseed 55\ncompose actual ${params}\ncompose gold values ${expected.join(' ')}\nlet err=actual-gold\nlet n=length(actual)\necho $&n\necho $&err`));
    expect(Number(result.control!.output[0])).toBe(expected.length);
    const residuals = result.control!.output[1].split(/\s+/).map(Number);
    expect(residuals).toHaveLength(expected.length);
    expect(Math.max(...residuals.map(Math.abs))).toBeLessThan(1e-12);
  });

  it('replays setseed and rndseed without leaking between decks', async () => {
    const script = `set rndseed=55
compose a unif=4
setseed 55
compose b unif=4
setseed 55
compose c gauss=4
setseed 55
compose d gauss=4
echo $&a
echo $&b
echo $&c
echo $&d`;
    const first = (await simulate(deck(script))).control!.output;
    await simulate(deck('setseed 12\ncompose x gauss=8'));
    const second = (await simulate(deck(script))).control!.output;
    expect(first[0]).toBe(first[1]);
    expect(first[2]).toBe(first[3]);
    expect(second).toEqual(first);
  });

  it('generates exactly bounded uniform values', async () => {
    const result = await simulate(deck('setseed 55\ncompose a unif=100 mean=3 span=4\necho $&a'));
    const values = result.control!.output[0].split(/\s+/).map(Number);
    expect(values).toHaveLength(100);
    expect(values.every(value => value >= 1 && value <= 5)).toBe(true);
  });

  it('uses the vector random stream even for zero width', async () => {
    const result = await simulate(deck(`setseed 55
compose a unif=1 mean=7 span=0
let after=sunif(0)
setseed 55
let first=sunif(0)
let second=sunif(0)
echo $&after $&second`));
    const [after, second] = result.control!.output[0].split(/\s+/).map(Number);
    expect(after).toBe(second);
  });

  it.each([
    'unif=0', 'gauss=0', 'unif=-1', 'gauss=-1',
    'unif=1000001', 'gauss=1000001', 'unif=1e309', 'gauss=1e309',
    'unif=1 mean=1e309', 'gauss=1 sd=1e309',
    'unif=3 start=1', 'unif=3 stop=2', 'unif=3 start=1 stop=2 mean=1',
    'unif=3 start=1 stop=2 span=2', 'unif=3 gauss=3',
    'unif=3 lin=3', 'gauss=3 log=3', 'gauss=3 step=0',
  ])('rejects invalid or unsafe %s', async params => {
    await expect(simulate(deck(`compose a ${params}`))).rejects.toBeInstanceOf(ControlScriptError);
  });
});
