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

  it('matches changing source power and conserves physical energy in pulsed RC networks', async () => {
    const result = await simulate(fixture('reactive-transient'));
    const tran = result.control!.runs[0].result.transient!;
    // ngspice-47, identical deck, linearly interpolated from its adaptive time grid.
    const times = [1.1, 1.5, 2, 3, 5.3, 5.7, 6, 7, 8].map(t => t * 1e-6);
    const values = (v: ArrayLike<number>) => times.map(t => at(tran.time, v, t));
    const vp = tran.deviceVectors.get('@v1[p]')!;
    const ip = tran.deviceVectors.get('@i1[p]')!;
    const current = tran.deviceVectors.get('@i1[current]')!;
    const r1 = tran.deviceVectors.get('@r1[p]')!;
    const r2 = tran.deviceVectors.get('@r2[p]')!;
    const out = tran.voltage('out');
    const ci = tran.voltage('ci');
    parity(values(vp), [-0.000954675899334, -0.00268593730313, -0.00162907617129, -0.000599283653867, 0.000912061540827, 0, 0, 0, 0]);
    parity(values(ip), Array(times.length).fill(0));
    parity(values(current), [0.001, 0.002, 0.002, 0.002, 0.001, 0, 0, 0, 0]);
    parity(values(r1), [0.000908240706463, 0.00180374515557, 0.000663538640197, 0.0000897942029706, 0.000856742206461, 0.00175002483821, 0.000960414785023, 0.000129969341524, 0.0000175882649868]);
    parity(values(r2), [0.00000238000107416, 0.000431870549303, 0.00140538629761, 0.00289122689524, 0.00369086528811, 0.00175002483821, 0.000960414785023, 0.000129969341524, 0.0000175882649868]);
    parity(values(out), [0.0485087122045, 0.657031348433, 1.18546191435, 1.70035817307, 1.92114040043, 1.32281890417, 0.979958546648, 0.360494585104, 0.132614125704]);
    parity(values(ci), [0.0485087122045, 0.657031348433, 1.18546191435, 1.70035817307, 1.92114040043, 1.32281890417, 0.979958546648, 0.360494585104, 0.132614125704]);
    // Trapezoidal integral of physical source and resistor powers plus capacitor energy.
    // Native @i1[p] uses the unscaled DC parameter, not the loaded pulse current.
    const integral = (power: (i: number) => number, end: number) => {
      let sum = 0;
      for (let i = 1; i < tran.time.length && tran.time[i - 1] < end; i++) {
        const dt = tran.time[i] - tran.time[i - 1];
        const fraction = Math.min(1, (end - tran.time[i - 1]) / dt);
        const first = power(i - 1);
        sum += dt * fraction * (first + first + fraction * (power(i) - first)) / 2;
      }
      return sum;
    };
    // Reference integrals use ngspice's adaptive points and the same trapezoidal rule.
    for (const [end, refV, refR1, refI, refR2, refStored] of [
      [3e-6, -3.274944516341e-9, 1.829305628121e-9, -4.192910429506e-9, 2.747271541285e-9, 1.445608958357e-9],
      [7e-6, -3.688167139716e-9, 3.623169909736e-9, -1.284747830613e-8, 1.278248107615e-8, 6.497817294478e-11],
      [9e-6, -3.688167139716e-9, 3.686958121012e-9, -1.284747830613e-8, 1.284626928743e-8, 1.189840115531e-12],
    ]) {
      const ev = integral(i => vp[i], end);
      const er1 = integral(i => r1[i], end);
      const ei = integral(i => -ci[i] * current[i], end);
      const er2 = integral(i => r2[i], end);
      const storedV = 0.5e-9 * (at(tran.time, out, end) ** 2 - out[0] ** 2);
      const storedI = 0.5e-9 * (at(tran.time, ci, end) ** 2 - ci[0] ** 2);
      for (const [actual, reference] of [[ev, refV], [er1, refR1], [ei, refI], [er2, refR2], [storedV, refStored], [storedI, refStored]]) {
        expect(Math.abs(actual - reference)).toBeLessThan(1e-13);
      }
      expect(Math.abs(ev + er1 + storedV)).toBeLessThan(1e-13);
      expect(Math.abs(ei + er2 + storedI)).toBeLessThan(1e-13);
    }
    expect(Math.abs(at(tran.time, ci, 3e-6) * at(tran.time, current, 3e-6))).toBeGreaterThan(0.003);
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
