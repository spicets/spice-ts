import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

// Self-authored MIT fixtures. References were captured with ngspice-47 on the identical decks.
const fixture = (name: string) => readFileSync(new URL(`./source-power-fixtures/${name}.cir`, import.meta.url), 'utf8');

function parity(actual: ArrayLike<number>, reference: readonly number[]) {
  expect(actual.length).toBe(reference.length);
  const errors = reference.map((value, i) => actual[i] - value);
  const max = Math.max(...errors.map(Math.abs));
  const rms = Math.sqrt(errors.reduce((sum, error) => sum + error * error, 0) / errors.length);
  console.log(`ngspice-47 matched=${errors.length} max=${max} rms=${rms}`);
  expect(max).toBeLessThan(1e-6);
  expect(rms).toBeLessThan(1e-6);
}

function at(time: ArrayLike<number>, values: ArrayLike<number>, target: number): number {
  let i = 1;
  while (i < time.length && time[i] < target) i++;
  expect(i).toBeLessThan(time.length);
  const fraction = (target - time[i - 1]) / (time[i] - time[i - 1]);
  return values[i - 1] + fraction * (values[i] - values[i - 1]);
}

describe('native independent source power', () => {
  it('reads source powers in an operating point', async () => {
    const result = await simulate(`Source power
V1 in 0 2
R1 in 0 1k
I1 0 out 1m m=2
R2 out 0 1k
.control
op
let vp = @V1[P]
let ip = @I1[P]
echo $&vp $&ip
.endc
.end`);
    expect(result.control!.output[0].split(/\s+/).map(Number)).toEqual([-0.004, -0.002]);
  });

  it('saves sweep power and distinguishes native current power from physical power', async () => {
    const result = await simulate(fixture('sweep'));
    const sweep = result.control!.runs[0].result.dcSweep!;
    parity(sweep.deviceVectors.get('@v1[p]')!, [-0.004, -0.001, 0, -0.001, -0.004]);
    parity(sweep.deviceVectors.get('@i1[p]')!, Array(5).fill(-0.002));
    parity(sweep.deviceVectors.get('@i1[current]')!, Array(5).fill(0.002));
    parity(sweep.deviceVectors.get('@r2[p]')!, Array(5).fill(0.004));
    parity(sweep.voltage('out'), Array(5).fill(2));
    const physical = -sweep.voltage('out')[0] * sweep.deviceVectors.get('@i1[current]')![0];
    expect(physical).toBeCloseTo(-0.004, 12);
    expect(physical + sweep.deviceVectors.get('@r2[p]')![0]).toBeCloseTo(0, 12);
    expect(sweep.deviceVectors.get('@i1[p]')![0]).not.toBeCloseTo(physical, 5);
  });

  it('saves the native zero DC-value power for a pulsed current source', async () => {
    const result = await simulate(fixture('transient'));
    const tran = result.control!.runs[0].result.transient!;
    // Match ngspice's 3.34429 us sample, interpolating spice-ts onto that time.
    const sample = (values: ArrayLike<number>) => at(tran.time, values, 3.34429e-6);
    const current = sample(tran.deviceVectors.get('@i1[current]')!);
    const voltage = sample(tran.voltage('out'));
    parity([sample(tran.deviceVectors.get('@i1[p]')!), current,
      sample(tran.deviceVectors.get('@r1[p]')!), voltage], [0, 0.002, 0.004, 2]);
    expect(-voltage * current).toBeCloseTo(-0.004, 12);
  });

  it('saves transient voltage-source power at an aligned steady point', async () => {
    const result = await simulate(fixture('voltage-transient'));
    const tran = result.control!.runs[0].result.transient!;
    const sample = (values: ArrayLike<number>) => at(tran.time, values, 3.34429e-6);
    parity([sample(tran.deviceVectors.get('@v1[p]')!), sample(tran.deviceVectors.get('@v1[i]')!),
      sample(tran.deviceVectors.get('@r1[p]')!), sample(tran.voltage('out'))], [-0.004, -0.002, 0.004, 2]);
  });

  it('samples a swept current source before restoring its DC parameter', async () => {
    const result = await simulate(`Current sweep
I1 0 out 1m m=2
R1 out 0 1k
.control
save all @i1[p]
dc i1 0 2m 1m
.endc
.end`);
    parity(result.control!.runs[0].result.dcSweep!.deviceVectors.get('@i1[p]')!, [0, -0.002, -0.008]);
  });

  it('matches reversed voltage terminals and an absorbing current source', async () => {
    const result = await simulate(fixture('orientation'));
    parity(result.control!.output[0].split(/\s+/).map(Number), [-0.006, 0.002, -0.004, 0.004, 0.004]);
  });

  it('retains saved sweep vectors and reads the latest operating state', async () => {
    const result = await simulate(`Retained source power
I1 0 out 1m m=2
R1 out 0 1k
V1 in 0 2
R2 in 0 1k
.control
save all @i1[p]
dc i1 0 2m 1m
set name=$curplot
op
setplot new
let a = {$name}.@i1[p]
echo $&a
echo $&a
let ip = @i1[p]
let vp = @v1[p]
echo $&ip $&vp
.endc
.end`);
    expect(result.control!.output.map(line => line.split(/\s+/).map(Number))).toEqual([
      [0, -0.002, -0.008], [0, -0.002, -0.008], [-0.002, -0.004],
    ]);
  });

  it('keeps unsupported source quantities typed', async () => {
    await expect(simulate(`Unsupported source output
V1 in 0 1
R1 in 0 1k
.control
op
let x = @v1[imaginary]
.endc
.end`)).rejects.toMatchObject({ name: 'UnsupportedControlCommandError' });
  });
});
