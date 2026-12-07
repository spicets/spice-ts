import { describe, expect, it } from 'vitest';
import { parse } from './index.js';
import { simulate } from '../simulate.js';

// Self-authored decks, MIT license. Oracle: Homebrew ngspice-47, ngspice -b <deck>.
const constant = (tail: string) => `Behavioral current M
R1 out 0 1k
B1 0 out I=1m ${tail}
.op
.end`;
const feedback = `Behavioral M feedback MIT
V1 in 0 DC 3 AC 1
R1 in out 1k
B1 out 0 I=1m*v(out) M=2
.op
.ac lin 1 1k 1k
.print ac v(out)
.end`;
const rc = `Behavioral M RC MIT
R1 out 0 1k
C1 out 0 1u
B1 0 out I=1m*(1+sin(2*pi*100*time)) M=2
.tran 50u 5m
.print tran v(out)
.end`;
// Every fifth native .print sample and the final point, ngspice's default six-digit output.
const reference = [
  [0,2], [8e-6,2.00004], [0.000164,2.015971], [0.000414,2.09362],
  [0.000664,2.221057], [0.000914,2.383619], [0.001164,2.568327],
  [0.001414,2.763644], [0.001664,2.959317], [0.001914,3.14629],
  [0.002164,3.316657], [0.002414,3.463653], [0.002664,3.581655],
  [0.002914,3.666201], [0.003164,3.713992], [0.003414,3.722908],
  [0.003664,3.691992], [0.003914,3.621432], [0.004164,3.512519],
  [0.004414,3.367586], [0.004664,3.189933], [0.004914,2.983722], [0.005,2.90705],
];

describe('behavioral current multiplicity', () => {
  it.each([['', 1], ['M=1', 1], ['M=2', 2], ['m=0', 0], ['m=-2', -2]])(
    'matches ngspice operating point for %s', async (tail, expected) => {
      const { dc } = await simulate(constant(tail));
      expect(dc!.voltage('out')).toBeCloseTo(expected, 9);
    },
  );
  it.each([['', 0.001], ['M=2', 0.002], ['M=0', 0], ['M=-2', -0.002]])(
    'saves the multiplied behavioral current for %s', async (tail, expected) => {
      const result = await simulate(`Saved behavioral current M
R1 out 0 1k
V1 in 0 1
B1 0 out I=1m ${tail}
.dc V1 1 2 1
.control
save @b1[i] all
run
let err = vecmax(abs(@b1[i] - (${expected})))
echo err $&err
.endc
.end`);
      expect(result.control!.output).toContain('err 0');
    },
  );
  it('substitutes parameters and preserves M through serialization', async () => {
    const deck = constant('m={factor}').replace('R1', '.param factor=2\nR1');
    const { dc } = await simulate(deck);
    expect(dc!.voltage('out')).toBeCloseTo(2, 9);
    const serialized = parse(constant('M=2')).toNetlist();
    expect((await simulate(serialized)).dc!.voltage('out')).toBeCloseTo(2, 9);
  });
  it('combines multiplicity and instance temperature like ngspice', async () => {
    const { dc } = await simulate(constant('M=2 tc1=0.01 temp=37'));
    expect(dc!.voltage('out')).toBeCloseTo(2.2, 9);
  });
  it.each(['M=bad', 'M=1e999', 'M=', 'M=2 unknown=3'])('rejects %s with line context', async tail => {
    const card = `B1 0 out I=1m ${tail}`;
    await expect(simulate(constant(tail))).rejects.toMatchObject({ name: 'ParseError', line: 3, context: card });
  });
  it('scales feedback DC and AC derivatives against analytic and native values', async () => {
    const result = await simulate(feedback);
    const dc = result.dc!.voltage('out');
    const ac = result.ac!.voltage('out')[0].magnitude;
    console.info('feedback dc/ac', dc, ac, 'ngspice', 1, 0.3333333);
    expect(Math.abs(dc - 1)).toBeLessThan(2e-6);
    expect(Math.abs(ac - 1 / 3)).toBeLessThan(1.34e-6);
    expect(Math.abs(ac - 0.3333333)).toBeLessThan(1.34e-6);
  });
  it('tracks ngspice transient within the shared 1% peak-normalized tolerance', async () => {
    const result = (await simulate(rc)).transient!;
    const values = result.voltage('out');
    const peak = Math.max(...reference.map(([, v]) => Math.abs(v)));
    let j = 0, max = 0, squares = 0;
    for (const [t, expected] of reference) {
      while (j + 1 < result.time.length - 1 && result.time[j + 1] < t) j++;
      const fraction = (t - result.time[j]) / (result.time[j + 1] - result.time[j]);
      const actual = values[j] + fraction * (values[j + 1] - values[j]);
      const error = Math.abs(actual - expected) / peak;
      expect(Number.isFinite(error)).toBe(true);
      max = Math.max(max, error);
      squares += error * error;
    }
    console.info('transient matched/max/rms', reference.length, max, Math.sqrt(squares / reference.length), 'native points', 108, 'actual points', result.time.length);
    expect(max).toBeLessThanOrEqual(0.01);
  });
});
