import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

// Self-authored MIT deck, identical ngspice-47 output linearly interpolated on the 100 us grid.
const reference = [0, 5.772626502019514e-5, 0.000193579433869313, 0.0003720084343277479,
  0.0005685156422550796, 0.0007674667524522979, 0.0009591590971738967,
  0.001138199820035413, 0.001301666062405812, 0.001448675458644146,
  0.001579436907525532, 0.000682195919193447, 0.0002182327688790814,
  2.324468834371183e-5, 1.398485523100505e-5, 0.0001089360166216745,
  0.0002681681518199574, 0.0004566382615212541, 0.0006558565250241302,
  0.0008527068162112821, 0.001039406418187434];

function interpolate(time: ArrayLike<number>, values: ArrayLike<number>, at: number): number {
  let i = 1;
  while (i < time.length - 1 && time[i] < at) i++;
  const f = (at - time[i - 1]) / (time[i] - time[i - 1]);
  return values[i - 1] + f * (values[i] - values[i - 1]);
}

describe('resistor saved power', () => {
  it('exposes operating point power through control let', async () => {
    const result = await simulate(`Resistor power\nV1 in 0 2\nR1 in 0 1k\n.control\nop\nlet watts = @r1[p]\necho $&watts\n.endc\n.end`);
    expect(Number(result.control!.output[0])).toBeCloseTo(0.004, 12);
  });

  it.each([['in 0', 1], ['0 in', -1]])('saves DC power for orientation %s', async (nodes, sign) => {
    const result = await simulate(`Resistor power sweep
V1 in 0 0
R1 ${nodes} 1k m=2 tc1=0.01 temp=47
.temp 37
.save all @r1[p] @r1[i]
.dc v1 -2 2 1
.control
run
.endc
.end`);
    const sweep = result.control!.runs[0].result.dcSweep!;
    const power = sweep.deviceVectors.get('@r1[p]')!;
    const current = sweep.deviceVectors.get('@r1[i]')!;
    expect(power).toHaveLength(5);
    power.forEach((value, i) => {
      const v = i - 2;
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeCloseTo(sign * v * current[i], 14);
      expect(value).toBeCloseTo(v * v / 600, 12);
    });
  });

  it('uses circuit temperature when no instance temperature is set', async () => {
    const result = await simulate(`Circuit temperature
V1 in 0 2
R1 in 0 1k tc1=0.01
.temp 37
.control
op
let watts = @r1[p]
echo $&watts
.endc
.end`);
    expect(Number(result.control!.output[0])).toBeCloseTo(4 / 1100, 7);
  });

  it('saves charging and discharging power at matched ngspice timepoints', async () => {
    const result = await simulate(`Self authored MIT resistor RC
V1 in 0 PWL(0 0 1m 2 2m 0)
R1 in out 1k m=2 tc1=0.01 temp=47
C1 out 0 1u
.temp 37
.save all @r1[p] @r1[i]
.tran 100u 2m
.control
run
set numdgt=15
print @r1[p]
.endc
.end`);
    const tran = result.control!.runs[0].result.transient!;
    const power = tran.deviceVectors.get('@r1[p]')!;
    const current = tran.deviceVectors.get('@r1[i]')!;
    power.forEach((value, i) => {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeCloseTo((tran.voltage('in')[i] - tran.voltage('out')[i]) * current[i], 14);
    });
    const errors = reference.map((value, i) => interpolate(tran.time, power, i * 0.0001) - value);
    const max = Math.max(...errors.map(Math.abs));
    const rms = Math.sqrt(errors.reduce((sum, error) => sum + error * error, 0) / errors.length);
    console.log(`ngspice power matched=${errors.length} max=${max} rms=${rms} W`);
    expect(max / Math.max(...reference)).toBeLessThan(0.01);
  });

  it('retains the saved sweep across later analyses and repeated plot reads', async () => {
    const result = await simulate(`Retained power
V1 in 0 0
R1 in 0 1k
.save all @r1[p]
.control
dc V1 -2 2 1
set name=$curplot
alter R1 2k
op
setplot new
let x = {$name}.@r1[p]
let y = {$name}.@r1[p]
echo $&x
echo $&y
.endc
.end`);
    const expected = [0.004, 0.001, 0, 0.001, 0.004];
    expect(result.control!.output.map(line => line.split(/\s+/).map(Number))).toEqual([expected, expected]);
  });

  it('handles a zero-ohm branch without multiplying infinity by zero', async () => {
    const result = await simulate(`Zero branch
V1 in 0 1
R1 in out 0
R2 out 0 1k
.control
op
let watts = @r1[p]
let amps = @r1[i]
echo $&watts $&amps
.endc
.end`);
    const [watts, amps] = result.control!.output[0].split(/\s+/).map(Number);
    expect(watts).toBe(0);
    expect(amps).toBeCloseTo(0.001, 12);
  });

  it('does not save power automatically with savecurrents', async () => {
    const result = await simulate('currents only\nV1 n 0 1\nR1 n 0 1k\n.option savecurrents\n.dc V1 0 1 1\n.end');
    expect(result.dcSweep!.deviceVectors.has('@r1[p]')).toBe(false);
  });
});
