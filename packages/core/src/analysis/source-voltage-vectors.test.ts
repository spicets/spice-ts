import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

// Self-authored MIT deck, run twice with ngspice-47. ISRC_VOLTS uses the
// reversed ISRC node field order: https://github.com/ngspice/ngspice/blob/ngspice-47/src/spicelib/devices/isrc/isrcask.c
const circuit = `Self-authored MIT source voltage parity
I1 p n 1m
R1 p n 2k
Vref n 0 0.3
I2 0 a -2m
R2 a 0 1k
I3 b 0 0
R3 b 0 3k
I4 c 0 1m m=3
R4 c 0 2k
I5 d 0 -0.5m
R5 d 0 4k`;

const nativeDeck = `${circuit}
.control
op
let a1 = @i1[v]
let a2 = @i2[v]
let a3 = @i3[v]
let a4 = @i4[v]
let a5 = @i5[v]
echo $&a1 $&a2 $&a3 $&a4 $&a5
dc i1 -1m 2m 1m
let last = @i1[v]
echo $&last
echo $&last
.endc
.end`;

function parity(actual: number[], reference: number[]) {
  expect(actual).toHaveLength(reference.length);
  const errors = actual.map((value, i) => value - reference[i]);
  for (let i = 0; i < errors.length; i++) {
    expect(Number.isFinite(actual[i])).toBe(true);
    expect(Math.abs(errors[i])).toBeLessThanOrEqual(1e-9 + 1e-9 * Math.abs(reference[i]));
  }
  const max = Math.max(...errors.map(Math.abs));
  const rms = Math.sqrt(errors.reduce((sum, error) => sum + error * error, 0) / errors.length);
  console.log(`ngspice-47 matched=${errors.length} max=${max} rms=${rms}`);
}

describe('native independent current-source voltage', () => {
  it('matches retained OP and final DC scalars from the identical native deck', async () => {
    const result = await simulate(nativeDeck);
    const values = result.control!.output.flatMap(line => line.trim().split(/\s+/).map(Number));
    parity(values, [2, -2, 0, 6, -2, 4, 4]);
    expect(result.control!.runs[1].result.dcSweep!.sweepValues).toHaveLength(4);
  });

  it('saves mixed-case OP selection without adding automatic output', async () => {
    const saved = await simulate(`${circuit}\n.save @I1[V]\n.op\n.end`);
    parity(Array.from(saved.dc!.deviceVectors.get('@i1[v]')!), [2]);
    expect([...saved.dc!.deviceVectors.keys()]).toEqual(['@i1[v]']);
    expect(saved.dc!.voltage('p')).toBeCloseTo(-1.7, 9);
    expect(saved.dc!.voltage('n')).toBeCloseTo(0.3, 9);
    const unsaved = await simulate(`${circuit}\n.op\n.end`);
    expect(unsaved.dc!.deviceVectors.size).toBe(0);
  });

  it('leaves existing current, power and repeated mixed-case reads unchanged', async () => {
    const result = await simulate(`${circuit}
.control
op
let x = @I1[V]
let y = @i1[v]
let i = @i1[current]
let pwr = @i1[p]
echo $&x $&y $&i $&pwr
.endc
.end`);
    const values = result.control!.output[0].split(/\s+/).map(Number);
    expect(values).toEqual([2, 2, 0.001, -0.002]);
  });

  it('does not admit the non-native voltage alias', async () => {
    const saved = await simulate(`${circuit}\n.save @i1[voltage]\n.op\n.end`);
    expect(saved.dc!.deviceVectors.has('@i1[voltage]')).toBe(false);
    await expect(simulate(`${circuit}\n.control\nop\nlet x = @i1[voltage]\n.endc\n.end`))
      .rejects.toMatchObject({ name: 'UnsupportedControlCommandError' });
  });
});
