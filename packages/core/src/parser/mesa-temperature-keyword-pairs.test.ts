import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parse } from './index.js';

// Self-authored MIT fixture. Native reference: ngspice-47, `ngspice -b deck.cir`.
const deck = (instance: string) => `MESA temperature keyword pairs
VD d 0 1
VG g 0 -0.5
Z1 d g 0 zm L=1u W=20u ${instance}
.model zm nmf level=2
.options reltol=1e-10 abstol=1e-16 gmin=1e-12
.op
.control
set numdgt=15
run
print i(vd)
.endc
.end
`;

async function current(instance: string): Promise<number> {
  return (await simulate(deck(instance))).dc!.current('VD');
}

describe('MESA temperature keyword pairs', () => {
  it('accepts whitespace TS and TD in the public simulation API', async () => {
    expect(() => parse(deck('TS 40 TD 60'))).not.toThrow();
    expect(await current('TS 40 TD 60')).toBe(await current('TS=40 TD=60'));
  });

  // Each pair was run as the identical deck above against ngspice-47.
  it.each([
    ['TS 40 TD 60', 'TS=40 TD=60', -9.68875446458023e-4],
    ['TS 80 TD=60', 'TS=80 TD=60', -9.72408255629384e-4],
    ['TS=40 TD 100', 'TS=40 TD=100', -9.68881079752771e-4],
    ['TS 20 TS=40 TD 60 DTEMP 20', 'TS=40 TD=60 DTEMP=20', -9.68875446458023e-4],
  ])('matches native and assigned form for %s', async (spaced, assigned, native) => {
    const actual = await current(spaced);
    expect(actual).toBe(await current(assigned));
    expect(Math.abs(actual - native)).toBeLessThanOrEqual(0.01 * Math.abs(native) + 1e-10);
  });

  it('responds to independent source and drain temperatures', async () => {
    const base = await current('TS 40 TD 60');
    expect(Math.abs(await current('TS 80 TD 60') - base)).toBeGreaterThan(1e-7);
    expect(Math.abs(await current('TS 40 TD 100') - base)).toBeGreaterThan(1e-10);
  });

  it.each(['TS', 'TD', 'TS TD 60', 'TD TS 40', 'TS bogus', 'TD bogus', 'TS=bogus', 'TD='])
  ('reports malformed or missing %s at the source line', async instance => {
    await expect(simulate(deck(instance))).rejects.toMatchObject({
      code: 'PARSE_ERROR', line: 4, context: `Z1 d g 0 zm L=1u W=20u ${instance}`,
    });
  });

  it.each(['TS 40', 'TD 60'])('rejects %s on unsupported model families', async instance => {
    for (const model of ['nhfet level=5', 'nmf level=1']) {
      await expect(simulate(deck(instance).replace('nmf level=2', model))).rejects.toThrow();
    }
  });

  it('rejects TEMP for MESA and retains HFET TEMP over DTEMP', async () => {
    await expect(simulate(deck('TEMP 40'))).rejects.toMatchObject({ code: 'INVALID_CIRCUIT' });
    const hfet = (instance: string) => deck(instance).replace('nmf level=2', 'nhfet level=5');
    const both = (await simulate(hfet('TEMP 100 DTEMP 20'))).dc!.current('VD');
    expect(both).toBe((await simulate(hfet('TEMP=100'))).dc!.current('VD'));
  });
});
