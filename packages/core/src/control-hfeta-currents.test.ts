import { describe, expect, it } from 'vitest';
import { simulate } from './simulate.js';

// Self-authored MIT deck, repeated twice with ngspice-47. For each deck append
// `.control`, `set numdgt=17`, `run`, `print i(VD) i(VG) i(VS)`, `.endc`
// before `.end` in both simulators. Negate the bias-source current for each
// device terminal. OP uses the same deck with .op and VD=0.5 or 1 instead.
const reference: Record<number, Record<number, number[][]>> = {
  27: {
    60: [[-0.00021083224403456815, -4.8353199838827676e-11, 0.00021083229238776828], [-0.000262473250731284, 1.5949009393367611e-10, 0.0002624730912411875]],
    0: [[-0.00023535083499000772, -4.615116730487675e-11, 0.00023535088114117505], [-0.0002957560039018864, 1.710281295989551e-10, 0.00029575583287375675]],
  },
  80: {
    60: [[-0.00021438636313564816, -5.388714878635204e-11, 0.00021438641702279767], [-0.0002660300089373772, 1.3214607040432363e-10, 0.00026602987679130756]],
    0: [[-0.00023909757538252653, -5.183001755399485e-11, 0.00023909762721254415], [-0.00029943731910480915, 1.416083744709641e-10, 0.0002994371774964347]],
  },
};
const keys = ['id', 'ig', 'is'];
const sources = ['VD', 'VG', 'VS'];
const deck = (temperature: number, resistance: number, analysis: string) => `HFETA terminal currents MIT
VD d 0 1
VG g 0 0.5
VS s 0 0
Z1 d g s MOD l=1u w=10u
.model MOD NHFET (LEVEL=5 VT0=0.3 RD=${resistance} RS=${resistance} JS1S=1e-12 JS1D=1e-12)
.temp ${temperature}
.options reltol=1e-10 abstol=1e-14 vntol=1e-12
.save @z1[id] @z1[ig] @z1[is] i(VD) i(VG) i(VS)
${analysis}
.end`;

function check(actual: number[], sensors: number[], expected: number[]) {
  for (let i = 0; i < 3; i++) {
    expect(Number.isFinite(actual[i])).toBe(true);
    expect(Math.abs(actual[i] + expected[i])).toBeLessThanOrEqual(1e-12 + 1e-4 * Math.abs(expected[i]));
    expect(Math.abs(actual[i] + sensors[i])).toBeLessThanOrEqual(1e-12 + 1e-4 * Math.abs(sensors[i]));
  }
  expect(Math.abs(actual[0] + actual[1] + actual[2])).toBeLessThanOrEqual(1e-10);
}

describe('HFETA saved terminal currents', () => {
  it.each([[27, 60], [80, 60], [27, 0], [80, 0]])('saves OP and DC at %i C with %i ohm series resistance', async (temp, r) => {
    const dc = (await simulate(deck(temp, r, '.dc VD 0.5 1 0.5'))).dcSweep!;
    for (let i = 0; i < 2; i++) {
      check(keys.map(k => dc.deviceVectors.get(`@z1[${k}]`)![i]), sources.map(k => dc.currents.get(k)![i]), reference[temp][r][i]);
      const opDeck = deck(temp, r, '.op').replace('VD d 0 1', `VD d 0 ${0.5 + 0.5 * i}`);
      const op = (await simulate(opDeck)).dc!;
      check(keys.map(k => op.deviceVectors.get(`@z1[${k}]`)![0]), sources.map(k => op.currents.get(k)!), reference[temp][r][i]);
    }
  });

  it('resolves control vector expressions and keeps selected vectors', async () => {
    const script = `.control
save all @Z1[ID] @z1[ig] @z1[is]
dc VD 0.5 1 0.5
let a = @z1[id]
let residual = vecmax(abs(@z1[id] + @z1[ig] + @z1[is]))
echo residual $&residual
op
let d = @Z1[ID]
let g = @z1[ig]
let s = @z1[is]
echo currents $&d $&g $&s
.endc`;
    const result = await simulate(deck(27, 60, script));
    expect(Number(result.control!.output[0].split(' ')[1])).toBeLessThanOrEqual(1e-10);
    const currents = result.control!.output[1].split(' ').slice(1).map(Number);
    expect(currents).toHaveLength(3);
    expect(currents.every(Number.isFinite)).toBe(true);
    expect(Math.abs(currents[0] + currents[1] + currents[2])).toBeLessThan(1e-8);
  });

  it('only returns explicitly selected currents', async () => {
    const input = deck(27, 60, '.op').replace('.save @z1[id] @z1[ig] @z1[is] i(VD) i(VG) i(VS)', '.save @Z1[ID]');
    const vectors = (await simulate(input)).dc!.deviceVectors;
    expect(Number.isFinite(vectors.get('@z1[id]')?.[0])).toBe(true);
    expect(vectors.has('@z1[ig]')).toBe(false);
    expect(vectors.has('@z1[is]')).toBe(false);
  });

  it('retains the unsupported HFET model guard', async () => {
    await expect(simulate(deck(27, 60, '.op').replace('LEVEL=5', 'LEVEL=6'))).rejects.toThrow(/Unsupported NHFET model level: 6/);
  });

  it.each(['.tran 1n 2n', '.ac lin 2 1 2'])('rejects unsupported %s current saves', async analysis => {
    await expect(simulate(deck(27, 60, analysis))).rejects.toMatchObject({ name: 'InvalidCircuitError', message: expect.stringMatching(/Unsupported saved device vector/) });
  });
  it('rejects unsupported selectors in control expressions', async () => {
    await expect(simulate(deck(27, 60, '.control\nop\nlet a = @z1[foo]\n.endc'))).rejects.toMatchObject({ name: 'UnsupportedControlCommandError', message: expect.stringMatching(/not available/i) });
  });
  it('rejects unsupported explicit HFETA selectors', async () => {
    const input = deck(27, 60, '.op').replace('@z1[id]', '@z1[foo]');
    await expect(simulate(input)).rejects.toMatchObject({ name: 'InvalidCircuitError', message: expect.stringMatching(/Unsupported saved device vector/) });
  });
});
