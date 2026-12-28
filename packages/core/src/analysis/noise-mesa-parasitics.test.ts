// Self-authored MIT deck, ngspice-47, each identical deck run twice with ngspice -b and numdgt=16.
import { expect, it } from 'vitest';
import { simulate } from '../simulate.js';

const refs = [
  { load: 1000, temp: 27, op: 0.31348191415607046, ac: [[-0.730943411848222, 2.602428615215856e-8], [-0.7309434118481838, 2.6024286152158024e-7], [-0.7309434118443723, 2.6024286152103784e-6]], noise: [[2.137414805229813e-9, 2.924186428912829e-9], [2.1374148052297926e-9, 2.9241864289127704e-9], [2.1374148052276986e-9, 2.924186428906806e-9]], total: [6.725218679798674e-7, 9.200737801011316e-7] },
  { load: 1000, temp: 100, op: 0.3112109279753478, ac: [[-0.7170351715169407, 2.5906636897791573e-8], [-0.7170351715169025, 2.590663689779103e-7], [-0.7170351715130914, 2.5906636897736557e-6]], noise: [[2.355915554482156e-9, 3.285634579818507e-9], [2.355915554482133e-9, 3.285634579818437e-9], [2.3559155544798047e-9, 3.2856345798114228e-9]], total: [7.412715237240991e-7, 1.0338007857482123e-6] },
  { load: 2000, temp: 27, op: 0.14646315807257806, ac: [[-0.2263744414964119, 2.4528801893899486e-8], [-0.2263744414963626, 2.452880189389852e-7], [-0.226374441491439, 2.452880189380193e-6]], noise: [[1.0004186358842738e-9, 4.419309129030474e-9], [1.000418635884255e-9, 4.419309129028785e-9], [1.0004186358823858e-9, 4.41930912885981e-9]], total: [3.147743751563813e-7, 1.3905031551490217e-6] },
  { load: 2000, temp: 100, op: 0.14575215580873058, ac: [[-0.2223589810940036, 2.4352166389339467e-8], [-0.2223589810939548, 2.4352166389338513e-7], [-0.2223589810890838, 2.4352166389243298e-6]], noise: [[1.1065127580720298e-9, 4.97624495591765e-9], [1.1065127580720093e-9, 4.976244955915694e-9], [1.1065127580699573e-9, 4.976244955720035e-9]], total: [3.481561113831376e-7, 1.5657389220719737e-6] },
];

function deck(load: number, temp: number, noisy: number, analysis: string) {
  return `MESA noise self authored
VD supply 0 1
RL supply out ${load}${noisy ? '' : ' NOISY=0'}
VG g 0 DC -0.5 AC 1
Z1 out g 0 mod L=1u W=20u
.model mod nmf level=2 rd=20 rs=15 rg=10
.temp ${temp}
.options reltol=1e-10 abstol=1e-16 vntol=1e-12
.op
${analysis}
.end`;
}

it('matches ngspice-47 noise across MESA dispersion', async () => {
  const input = deck(1000, 27, 1, '.noise v(out) VG dec 1 1k 100k')
    .replace('rg=10', 'rg=10 LAMBDA=0 LAMBDAHF=0.2 FLO=10k DELFO=1k');
  const result = (await simulate(input)).noise!;
  const expected = [
    [2.2111941622813873e-9, 2.925820969079715e-9],
    [2.2111931902839885e-9, 2.9258206958042392e-9],
    [1.948431302374391e-9, 2.8443183538836385e-9],
  ];
  expect(result.frequencies).toHaveLength(3);
  for (let i = 0; i < expected.length; i++) {
    for (const [actual, reference] of [[result.outputNoiseDensity[i], expected[i][0]], [result.inputNoiseDensity[i], expected[i][1]]]) {
      expect(Math.abs(actual - reference)).toBeLessThanOrEqual(1e-15 + 1e-4 * Math.abs(reference));
    }
  }
  expect(Math.abs(result.integratedOutputNoise! / 6.446540758721118e-7 - 1)).toBeLessThan(1e-4);
  expect(Math.abs(result.integratedInputNoise! / 9.321341800870076e-7 - 1)).toBeLessThan(1e-4);
});

it('retains noise for a user resistor with a synthetic-looking name', async () => {
  const normal = deck(1000, 27, 1, '.noise v(out) VG dec 1 1k 100k');
  const renamed = normal.replace('RL supply out', 'RZ1.RD supply out');
  const expected = (await simulate(normal)).noise!;
  const actual = (await simulate(renamed)).noise!;
  expect(actual.outputNoiseDensity).toEqual(expected.outputNoiseDensity);
  expect(actual.outputNoiseDensity[0]).toBeGreaterThan(0);
});

it.each([3, 4, 5])('rejects NMF level %i noise', async level => {
  await expect(simulate(deck(1000, 27, 1, '.noise v(out) VG dec 1 1k 100k')
    .replace('nmf level=2', `nmf level=${level}`))).rejects.toThrow();
});

for (const ref of refs) {
  it(`baseline OP and AC ${ref.load} ${ref.temp}`, async () => {
    const result = await simulate(deck(ref.load, ref.temp, 1, '.ac dec 1 1k 100k'));
    expect(Math.abs(result.dc!.voltage('out') - ref.op)).toBeLessThan(1e-8);
    const actual = result.ac!.voltage('out');
    for (let i = 0; i < 3; i++) {
      const radians = actual[i].phase * Math.PI / 180;
      expect(Math.abs(actual[i].magnitude * Math.cos(radians) - ref.ac[i][0])).toBeLessThan(1e-4 * Math.abs(ref.ac[i][0]));
      expect(Math.abs(actual[i].magnitude * Math.sin(radians) - ref.ac[i][1])).toBeLessThan(1e-10);
    }
  });

  it(`noise ${ref.load} ${ref.temp}`, async () => {
    const input = deck(ref.load, ref.temp, 1, '.noise v(out) VG dec 1 1k 100k');
    const result = (await simulate(input)).noise!;
    expect((await simulate(input)).noise).toEqual(result);
    expect(result.frequencies).toHaveLength(3);
    for (let i = 0; i < 3; i++) {
      for (const [actual, expected] of [[result.outputNoiseDensity[i], ref.noise[i][0]], [result.inputNoiseDensity[i], ref.noise[i][1]]]) {
        expect(actual).toBeGreaterThan(0);
        expect(Math.abs(actual - expected)).toBeLessThanOrEqual(1e-15 + 1e-4 * Math.abs(expected));
      }
    }
    expect(Math.abs(result.integratedOutputNoise! / ref.total[0] - 1)).toBeLessThan(1e-4);
    expect(Math.abs(result.integratedInputNoise! / ref.total[1] - 1)).toBeLessThan(1e-4);
    const zero = (await simulate(deck(ref.load, ref.temp, 0, '.noise v(out) VG dec 1 1k 100k'))).noise!;
    expect(zero.outputNoiseDensity).toEqual([0, 0, 0]);
    expect(zero.inputNoiseDensity).toEqual([0, 0, 0]);
    expect(zero.integratedOutputNoise).toBe(0);
    expect(zero.integratedInputNoise).toBe(0);
  });
}
