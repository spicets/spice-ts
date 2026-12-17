import { describe, expect, it } from 'vitest';
import { parse } from './index.js';
import { simulate } from '../simulate.js';

// Self-authored ngspice-47 oracle deck, MIT license.
const deck = `model level native literal oracle
VDD supply 0 5
RD supply drain 1k
VG gate 0 2
M1 drain gate 0 0 mod W=10u L=10u
.model mod NMOS (LEVEL=0k002 VTO=1 KP=50u NSUB=1e16)
.op
.control
set numdgt=17
op
print v(drain)
.endc
.end`;

describe('native model LEVEL literals (#2868)', () => {
  it('selects MOS1 for 0k002 through the public parser', () => {
    expect(parse(deck).compile().models.get('mod')!.params.LEVEL).toBe(1);
  });

  it('matches the ngspice-47 operating point for 0k002', async () => {
    expect(Math.abs((await simulate(deck)).dc!.voltage('drain') - 4.97499999501499968)).toBeLessThanOrEqual(1e-12);
  });

  // Native model listings and V(drain), ngspice-47 -b on these same deck bytes.
  const cases: Array<[string, number, number]> = [
    ['0k002', 1, 4.97499999501499968],
    ['0k003', 1, 4.97499999501499968],
    ['0', 1, 4.97499999501499968],
    ['1', 1, 4.97499999501499968],
    ['2', 2, 4.98602806696885903],
    ['3', 3, 4.98275607261628739],
    ['1.49', 1, 4.97499999501499968],
    ['1.5', 2, 4.98602806696885903],
    ['100', 1, 4.97499999501499968],
    ['-3', 1, 4.97499999501499968],
  ];
  it.each(cases.flatMap(([value, level, voltage]) =>
    ['=', ' '].map(separator => [value, separator, level, voltage] as const),
  ))('selects LEVEL %s with separator %s and matches the native OP', async (value, separator, level, voltage) => {
    const input = deck.replace('LEVEL=0k002', `LEVEL${separator}${value}`);
    expect(parse(input).compile().models.get('mod')!.params.LEVEL).toBe(level);
    const actual = (await simulate(input)).dc!.voltage('drain');
    expect(Math.abs(actual - voltage)).toBeLessThanOrEqual(1e-12);
    expect(Math.abs((actual - voltage) / voltage)).toBeLessThanOrEqual(1e-8);
  });

  it('retains resolved numparams, flags, VERSION and the EKV extension', () => {
    const models = parse(`model expressions
.param lev=2
.model m NMOS (LEVEL={lev})
.model flag NMOS (LEVEL=4 XPART)
.model ver NMOS (LEVEL=8 VERSION=3.3.0)
.model ekv NMOS (LEVEL=260)
.end`).compile().models;
    expect(models.get('m')!.params.LEVEL).toBe(2);
    expect(models.get('flag')!.params).toMatchObject({ LEVEL: 4, XPART: 1 });
    expect(models.get('ver')!.version).toBe('3.3.0');
    expect(models.get('ekv')!.params.LEVEL).toBe(260);
  });
});
