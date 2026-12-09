import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

// Self-authored MIT deck. ngspice-47: ngspice -b resistance2586.cir.
const body = `.options temp=47
V1 in 0 2
R1 in 0 1k
R2 in 0 1k m=2
R3 in 0 1k tc1=0.01 temp=37
R4 in 0 1k tc1=0.01 dtemp=5
R5 in 0 1k tc2=0.001 temp=37
R6 in 0 1k scale=2
R7 in 0 RMOD l=10u w=2u
.model RMOD R rsh=100`;
const resistances = [1000, 1000, 1000, 1000, 1000, 1000, 500];
const currents = [0.002, 0.004, 0.0018181818181818182, 0.0016, 0.0018181818181818182, 0.001, 0.004];

describe('resistor nominal resistance vectors', () => {
  it('saves the nominal resistance at each DC point', async () => {
    const result = await simulate(`Self-authored MIT resistor
V1 in 0 0
R1 in 0 1k m=2 tc1=0.01 temp=37
.control
save all @R1[RESISTANCE] @r1[i]
dc v1 0 2 1
.endc
.end`);
    const sweep = result.control!.runs[0].result.dcSweep!;
    expect([...sweep.deviceVectors.get('@r1[resistance]')!]).toEqual([1000, 1000, 1000]);
    expect(sweep.deviceVectors.get('@r1[i]')![2]).toBeCloseTo(2 / 550, 12);
  });

  it('matches ngspice nominal and current OP values for each independent option', async () => {
    const expressions = resistances.flatMap((_, i) => [`@r${i + 1}[resistance]`, `@r${i + 1}[i]`]);
    const script = expressions.map((expression, i) => `let x${i} = ${expression}\necho $&x${i}`).join('\n');
    const result = await simulate(`Self authored MIT resistor oracle\n${body}\n.control\nop\n${script}\n.endc\n.end`);
    const actual = result.control!.output.map(Number);
    const reference = resistances.flatMap((value, i) => [value, currents[i]]);
    expect(actual).toHaveLength(reference.length);
    for (const [label, offset] of [['ohm', 0], ['ampere', 1]] as const) {
      const errors = actual.filter((_, i) => i % 2 === offset).map((value, i) => value - reference[2 * i + offset]);
      const max = Math.max(...errors.map(Math.abs));
      const rms = Math.sqrt(errors.reduce((sum, error) => sum + error * error, 0) / errors.length);
      console.log(`ngspice OP ${label} matched=${errors.length} max=${max} rms=${rms}`);
    }
    actual.forEach((value, i) => expect(Math.abs(value - reference[i])).toBeLessThanOrEqual(0.01 * Math.max(1e-12, Math.abs(reference[i]))));
  });

  it('saves full length transient vectors and preserves them after alter', async () => {
    const result = await simulate(`Self authored MIT resistor oracle\n${body}
.control
save all @R1[RESISTANCE] @r7[resistance]
tran 100u 1m
set name=$curplot
alter R1=2k
op
setplot new
let after = @r1[resistance]
echo $&after
let old = {$name}.@r1[resistance]
echo $&old
.endc
.end`);
    const tran = result.control!.runs[0].result.transient!;
    for (const [name, reference] of [['@r1[resistance]', 1000], ['@r7[resistance]', 500]] as const) {
      const values = tran.deviceVectors.get(name)!;
      expect(values).toHaveLength(tran.time.length);
      expect([...values].every(value => Number.isFinite(value) && value === reference)).toBe(true);
    }
    expect(Number(result.control!.output[0])).toBe(2000);
    expect(result.control!.output[1].split(/\s+/).map(Number)).toEqual(Array(tran.time.length).fill(1000));
  });

  it.each(['.dc V1 0 2 1', '.tran 100u 1m'])('supports top-level .save for %s', async analysis => {
    const result = await simulate(`Top-level save\nV1 in 0 0\nR1 in 0 1k\n.save @R1[RESISTANCE]\n${analysis}\n.end`);
    const run = result.dcSweep ?? result.transient!;
    const values = run.deviceVectors.get('@r1[resistance]')!;
    const length = result.dcSweep ? result.dcSweep.sweepValues.length : result.transient!.time.length;
    expect(values).toHaveLength(length);
    expect([...values].every(value => value === 1000)).toBe(true);
  });

  it('reads the supported zero-ohm branch', async () => {
    const result = await simulate(`Self authored MIT zero ohm
V1 in 0 2
R0 in out 0
R2 out 0 1k
.control
op
let r = @r0[resistance]
echo $&r
.endc
.end`);
    expect(Number(result.control!.output[0])).toBe(1e-12);
  });

  it.each([[1e-15, 1e-12], [-1e-15, -1e-12], [1e-12, 1e-12]])('matches ngspice small nominal resistance %s', async (nominal, expected) => {
    const result = await simulate(`Small resistance\nV1 in 0 2\nR0 in out ${nominal}\nR2 out 0 1k\n.control\nop\nlet r = @r0[resistance]\necho $&r\n.endc\n.end`);
    expect(Number(result.control!.output[0])).toBe(expected);
  });

  it('does not save unrequested vectors or invent the resist alias', async () => {
    const result = await simulate(`No saves\nV1 in 0 0\nR1 in 0 1k\n.dc V1 0 1 1\n.end`);
    expect(result.dcSweep!.deviceVectors.size).toBe(0);
    await expect(simulate(`Unsupported\nV1 in 0 0\nR1 in 0 1k\n.control\nsave @r1[resist]\ntran 1u 10u\n.endc\n.end`)).rejects.toThrow(/unsupported saved device vector/i);
  });
});
