import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

// Self-authored test deck, MIT licensed as a project contribution.
// ngspice-47: save this deck and run `ngspice -b deck.cir`.
const deck = (instance: string) => `HFET1 keyword pairs
VD supply 0 1
RD supply d 1000
VG g 0 0.1
Z1 d g 0 h ${instance}
.model h nhfet level=5 vt0=0.15 js1s=1e-12 js1d=1e-12
.options reltol=1e-10 abstol=1e-16 gmin=1e-12
.op
.control
set numdgt=15
run
print v(d) i(vd) i(vg)
.endc
.end
`;

async function op(instance: string): Promise<number[]> {
  const result = (await simulate(deck(instance))).dc!;
  return [result.voltage('d'), result.current('VD'), result.current('VG')];
}

function close(actual: number[], expected: number[], relative: number, absolute: number) {
  actual.forEach((value, index) => {
    expect(Math.abs(value - expected[index])).toBeLessThanOrEqual(absolute + relative * Math.abs(expected[index]));
  });
}

describe('HFET1 instance keyword pairs', () => {
  it('accepts native whitespace geometry pairs', async () => {
    const actual = await op('L 2u W 10u');
    close(actual, await op('L=2u W=10u'), 1e-10, 1e-12);
    close(actual, [9.953654977824560e-1, -4.63450221754402e-6, 1.396899967697045e-9], 1e-6, 1e-14);
  });

  it.each([
    ['L 1u W 10u', 'L=1u W=10u', [9.909405070070135e-1, -9.05949299298647e-6, 6.905059252926646e-10]],
    ['L 1u W 20u', 'L=1u W=20u', [9.821416570587961e-1, -1.78583429412039e-5, 1.347237436036430e-9]],
    ['L 1u W 10u TEMP 100', 'L=1u W=10u TEMP=100', [9.865811086184380e-1, -1.34188913815620e-5, 5.174415673605708e-10]],
    ['L 1u W 10u DTEMP 73', 'L=1u W=10u DTEMP=73', [9.865811086184380e-1, -1.34188913815620e-5, 5.174415673605708e-10]],
    ['L=1u W 10u TEMP=100 DTEMP 20', 'L=1u W=10u TEMP=100 DTEMP=20', [9.865811086184380e-1, -1.34188913815620e-5, 5.174415673605708e-10]],
    ['L 1u L 2u W 10u', 'L=2u W=10u', [9.953654977824560e-1, -4.63450221754402e-6, 1.396899967697045e-9]],
    ['L 2u L 1u W 10u', 'L=1u W=10u', [9.909405070070135e-1, -9.05949299298647e-6, 6.905059252926646e-10]],
    ['L 1u W 10u TEMP 60 TEMP 100', 'L=1u W=10u TEMP=100', [9.865811086184380e-1, -1.34188913815620e-5, 5.174415673605708e-10]],
    ['L 1u W 10u TEMP 100 DTEMP 20', 'L=1u W=10u TEMP=100', [9.865811086184380e-1, -1.34188913815620e-5, 5.174415673605708e-10]],
  ])('matches native and assignment for %s', async (spaced, assigned, expected) => {
    const actual = await op(spaced);
    close(actual, await op(assigned), 1e-10, 1e-12);
    close(actual, expected, 1e-6, 1e-14);
  });

  it.each(['L', 'W', 'TEMP', 'DTEMP', 'L W 10u', 'TEMP bogus', 'TEMP=bogus', 'TEMP=', 'BAD 3'])
  ('reports a structured source error for %s', async instance => {
    await expect(simulate(deck(instance))).rejects.toMatchObject({
      code: 'PARSE_ERROR', line: 5, context: `Z1 d g 0 h ${instance}`,
    });
  });

  it('preserves MES AREA pairs and rejects HFET-only geometry on MES', async () => {
    const mes = (instance: string) => deck(instance).replace(
      '.model h nhfet level=5 vt0=0.15 js1s=1e-12 js1d=1e-12',
      '.model h nmf level=1',
    );
    const spaced = (await simulate(mes('AREA 2'))).dc!.current('VD');
    expect(spaced).toBe((await simulate(mes('AREA=2'))).dc!.current('VD'));
    await expect(simulate(mes('L 1u'))).rejects.toThrow("Unsupported NMF level-1 instance parameter: 'L'");
    await expect(simulate(deck('AREA 2'))).rejects.toThrow();
  });
});
