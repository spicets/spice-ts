import { describe, expect, it } from 'vitest';
import { simulate } from '../../simulate.js';

// Self-authored MIT deck. Headers and values match ngspice-47 ASCII raw output.
const deck = (commands: string) => `scalar metadata probe
V1 in 0 1
R1 in 0 1k
.control
set filetype=ascii
setplot new
let a = vector(3) + 1
let b = vector(3) + 2
${commands}
.endc
.end`;

describe('scalar settype metadata', () => {
  it.each(['temperature', 'temp-sweep', 'impedance', 'decibel', 'phase'])('writes %s without changing samples', async type => {
    const result = await simulate(deck(`settype ${type.toUpperCase()} A B\nwrite probe.raw a b`));
    const raw = result.control!.files![0].contents;
    const variables = raw.split('Variables:\n')[1].split('Values:')[0].trim().split('\n').map(line => line.trim().split(/\s+/).slice(1));
    const values = raw.split('Values:\n')[1].trim().split('\n').map(line => Number(line.trim().split(/\s+/).at(-1)));
    expect(variables).toEqual([['a', type], ['b', type]]);
    expect(values).toEqual([1, 2, 2, 3, 3, 4]);
  });

  it.each(['temperature', 'temp-sweep', 'impedance', 'decibel', 'phase'])('retypes complex samples as %s', async type => {
    const result = await simulate(deck(`let z = (1,2)\nsettype voltage z\nsettype ${type} z\nwrite probe.raw z`));
    const raw = result.control!.files![0].contents;
    expect(raw).toContain('Flags: complex');
    expect(raw).toContain(`\tz\t${type}`);
    expect(raw).toContain('\t1,2');
  });
});
