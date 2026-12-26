import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

// Self-authored MIT decks. ngspice-47, identical circuits, 100 us linearized grid.
const cases = [
  { name: 'dc_m2', source: 'V1 in 0 1', nodes: 'n 0', attrs: 'm=2', uic: '', reference: [0, ...Array<number>(20).fill(5e-5)] },
  { name: 'pwl_m1', source: 'V1 in 0 PWL(0 0 1m 1 2m 0)', nodes: 'n 0', attrs: 'm=1', uic: '', reference: [0, 3.7057330831342426e-6, 1.1344492459748915e-5, 2.0487997772264579e-5, 3.0177052504987512e-5, 4.0064263081121274e-5, 5.0023315556212351e-5, 6.0008462627966492e-5, 7.0003070361311979e-5, 8.0001114420143846e-5, 9.0000399866343317e-5, 9.2700048467390437e-5, 8.7296314247181566e-5, 7.9038689510108946e-5, 6.9643959077818015e-5, 5.9873407672113164e-5, 4.9953113952634479e-5, 3.9983329405380983e-5, 2.9993825705696575e-5, 1.9997804695358855e-5, 9.9992004498534477e-6] },
  { name: 'pwl_rev_m2', source: 'V1 in 0 PWL(0 0 1m 1 2m 0)', nodes: '0 n', attrs: 'm=2', uic: '', reference: [0, -2.8337098099021705e-6, -7.5410773934198812e-6, -1.2504824863676215e-5, -1.750059390769327e-5, -2.2500069759140441e-5, -2.7500008586872683e-5, -3.2500001008595853e-5, -3.7500000124151283e-5, -4.2500000014582576e-5, -4.7500000001727171e-5, -4.6869493143657137e-5, -4.2417280441587661e-5, -3.7490883967032001e-5, -3.2498804018998338e-5, -2.7499868198011993e-5, -2.2499982708193983e-5, -1.7499998094372345e-5, -1.249999974999052e-5, -7.499999972447922e-6, -2.4999999965763752e-6] },
  { name: 'uic_ic', source: 'V1 in 0 0', nodes: 'n 0', attrs: 'm=1 ic=1m', uic: 'uic', reference: [9.999960159521275e-5, 3.663921133947794e-5, 1.3373490729003049e-5, 4.953144714445569e-6, 1.7611181206917562e-6, 6.522659706265766e-7, 2.3191678955611575e-7, 8.589510724300585e-8, 3.0540482575290943e-8, 1.1311289842700364e-8, 4.0217919440712295e-9, 1.4895525718782366e-9, 5.296186922233736e-10, 1.9615507119384293e-10, 6.974402531336647e-11, 2.5831120486432067e-11, 9.184398395175876e-12, 3.401629035250327e-12, 1.209468101422345e-12, 4.4795114867494126e-13, 1.592715195288695e-13] },
];

describe('inductor saved flux', () => {
  it.each(cases)('$name matches native and preserves other vectors', async ({ name, source, nodes, attrs, uic, reference }) => {
    const deck = `Self-authored RL flux oracle MIT\n${source}\nR1 in n 1k\nL1 ${nodes} 100m ${attrs}\n.save @l1[flux] @l1[i] v(n)\n.tran 100u 2m ${uic}\n.control\nrun\n.endc\n.end`;
    const run = async (input: string) => (await simulate(input)).control!.runs[0].result.transient!;
    const tran = await run(deck);
    const repeated = await run(deck);
    const baseline = await run(deck.replace('@l1[flux] ', ''));
    const flux = tran.deviceVectors.get('@l1[flux]')!;
    expect([...flux]).toEqual([...repeated.deviceVectors.get('@l1[flux]')!]);
    expect([...tran.time]).toEqual([...baseline.time]);
    expect([...tran.voltage('n')]).toEqual([...baseline.voltage('n')]);
    expect([...tran.current('L1')]).toEqual([...baseline.current('L1')]);
    expect([...tran.deviceVectors.get('@l1[i]')!]).toEqual([...baseline.deviceVectors.get('@l1[i]')!]);
    expect([...flux].every(Number.isFinite)).toBe(true);
    if (name === 'dc_m2') {
      expect(flux[0]).toBe(0);
      expect(flux[1]).toBeCloseTo(50e-6, 12);
    }
    const peak = Math.max(...reference.map(Math.abs));
    const errors: number[] = [];
    for (let i = uic ? 1 : 0; i < reference.length; i++) {
      const t = i * 1e-4;
      let j = 1;
      while (j < tran.time.length - 1 && tran.time[j] < t) j++;
      const fraction = (t - tran.time[j - 1]) / (tran.time[j] - tran.time[j - 1]);
      const actual = flux[j - 1] + fraction * (flux[j] - flux[j - 1]);
      const error = Math.abs(actual - reference[i]);
      if (Math.abs(reference[i]) < 1e-12) expect(error).toBeLessThanOrEqual(1e-12);
      errors.push(error / peak);
    }
    const max = Math.max(...errors);
    const rms = Math.sqrt(errors.reduce((sum, error) => sum + error * error, 0) / errors.length);
    console.log(`${name} normalized max=${max} rms=${rms}`);
    expect(max).toBeLessThanOrEqual(0.01);
  });

  it('rejects coupled inductors', async () => {
    await expect(simulate(`coupled\nV1 in 0 1\nR0 in p 1k\nL1 p 0 100m\nL2 n 0 100m\nR1 n 0 1k\nK1 L1 L2 0.5\n.save @l1[flux]\n.tran 100u 2m\n.control\nrun\n.endc\n.end`))
      .rejects.toThrow(/Unsupported saved device vector/);
  });
});
