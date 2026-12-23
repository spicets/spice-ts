import { expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { Circuit } from '../circuit.js';

// Self-authored MIT deck, ngspice-47: noise v(out) Vgate dec 1 100 10k.
// Pre-edit output density gate: 1% relative plus 1e-18 V/sqrt(Hz).
const cases = [
  { bias: -1, area: 1, kf: 0, af: 1, out: [5.646264483374941e-9, 5.646264483374941e-9, 5.646264483374941e-9], input: [3.888557807557401e-9, 3.888557807557401e-9, 3.888557807557401e-9], total: [5.617962227539366e-7, 3.869066166982477e-7] },
  { bias: -1, area: 2, kf: 0, af: 1, out: [6.768496101432338e-9, 6.768496101432338e-9, 6.768496101432338e-9], input: [2.401879766141140e-9, 2.401879766141140e-9, 2.401879766141140e-9], total: [6.734568589030311e-7, 2.389840192751021e-7] },
  { bias: -0.5, area: 1, kf: 0, af: 1, out: [5.914307737702043e-9, 5.914307737702043e-9, 5.914307737702043e-9], input: [3.269913586219661e-9, 3.269913586219661e-9, 3.269913586219661e-9], total: [5.884661898196009e-7, 3.253522938712819e-7] },
  { bias: -0.5, area: 2, kf: 0, af: 1, out: [7.082826682335378e-9, 7.082826682335378e-9, 7.082826682335378e-9], input: [2.077629162768840e-9, 2.077629162768840e-9, 2.077629162768840e-9], total: [7.047323568127263e-7, 2.067214915921341e-7] },
  { bias: -1, area: 1, kf: 1e-14, af: 1, out: [2.843573317973916e-7, 9.008108284788644e-8, 2.898538288619589e-8], input: [1.958356584167668e-7, 6.203845020947333e-8, 1.996210720539729e-8], total: [6.126819861567589e-6, 4.219514207729037e-6] },
  { bias: -0.5, area: 2, kf: 1e-14, af: 1.3, out: [2.257698853470100e-7, 7.171020780468431e-8, 2.365132513771485e-8], input: [6.622583311854569e-8, 2.103499431587123e-8, 6.937722049135602e-9], total: [4.893571048948439e-6, 1.435447509499735e-6] },
  { bias: -1, area: 1, kf: 1e-14, af: 1, reverse: true, out: [2.843573307422733e-7, 9.008108251481916e-8, 2.898538278268488e-8], input: [1.958356576901115e-7, 6.203844998009134e-8, 1.996210713410971e-8], total: [6.126819839016055e-6, 4.219514192197894e-6] },
];

it.each(cases)('matches ngspice channel and load noise at bias $bias area $area KF $kf AF $af', async c => {
  const noise = (await simulate(`
    VDD vdd 0 DC 5
    Vgate gate 0 DC ${c.bias} AC 1
    Rload vdd out 1k
    Z1 ${'reverse' in c && c.reverse ? '0 gate out' : 'out gate 0'} MOD area=${c.area}
    .model MOD NMF (LEVEL=1 VTO=-2 BETA=1m LAMBDA=0.02 KF=${c.kf} AF=${c.af})
    .noise v(out) Vgate dec 1 100 10k
  `)).noise!;
  expect(noise.outputNoiseDensity).toHaveLength(3);
  for (let i = 0; i < 3; i++) {
    expect(Math.abs(noise.outputNoiseDensity[i] - c.out[i])).toBeLessThan(c.out[i] * 0.01 + 1e-18);
    expect(Math.abs(noise.inputNoiseDensity[i] - c.input[i])).toBeLessThan(c.input[i] * 0.01 + 1e-18);
  }
  expect(Math.abs(noise.integratedOutputNoise! - c.total[0])).toBeLessThan(c.total[0] * 0.01 + 1e-18);
  expect(Math.abs(noise.integratedInputNoise! - c.total[1])).toBeLessThan(c.total[1] * 0.01 + 1e-18);
});

it('matches the load resistor alone with the channel in cutoff', async () => {
  const noise = (await simulate(`
    VDD vdd 0 DC 5
    Vgate gate 0 DC -3 AC 1
    Rload vdd out 1k
    Z1 out gate 0 MOD area=1
    .model MOD NMF (LEVEL=1 VTO=-2 BETA=1m LAMBDA=0.02 KF=0 AF=1)
    .noise v(out) Vgate dec 1 100 10k
  `)).noise!;
  for (const actual of noise.outputNoiseDensity) {
    expect(Math.abs(actual - 4.071371525415958e-9)).toBeLessThan(4.071371525415958e-11 + 1e-18);
  }
});

it('accepts a programmatic NMF level rounded to MES for noise', () => {
  const circuit = new Circuit();
  circuit.addVoltageSource('VDD', 'vdd', '0', { type: 'dc', value: 5 });
  circuit.addVoltageSource('Vgate', 'gate', '0', { type: 'dc', value: -1 });
  circuit.addResistor('Rload', 'vdd', 'out', 1000);
  circuit.addModel({ name: 'MOD', type: 'NMF', params: { LEVEL: 1.2 } });
  circuit.addZDevice('Z1', 'out', 'gate', '0', 'MOD');
  circuit.addAnalysis('noise', {
    outputNode: 'out', inputSource: 'Vgate', variation: 'dec',
    points: 1, startFreq: 100, stopFreq: 10000,
  });
  expect(() => circuit.compile()).not.toThrow();
});

it.each(['NMF (LEVEL=2)', 'NHFET (LEVEL=1)'])('rejects unsupported Z-card noise model %s', async model => {
  await expect(simulate(`
    VDD vdd 0 DC 5
    Vgate gate 0 DC -1 AC 1
    Rload vdd out 1k
    Z1 out gate 0 MOD
    .model MOD ${model}
    .noise v(out) Vgate dec 1 100 10k
  `)).rejects.toMatchObject({ name: 'InvalidCircuitError' });
});

it.each(['KF=garbage', 'AF=garbage'])('rejects malformed MES noise parameter %s', async parameter => {
  await expect(simulate(`
    VDD vdd 0 DC 5
    Vgate gate 0 DC -1 AC 1
    Rload vdd out 1k
    Z1 out gate 0 MOD area=1
    .model MOD NMF (LEVEL=1 ${parameter})
    .noise v(out) Vgate dec 1 100 10k
  `)).rejects.toMatchObject({ name: 'ParseError' });
});

it.each(['RD=10', 'RS=10', 'KF=-1', 'AF=0', 'KF=1e999', 'AF=1e999'])(
  'rejects unsupported MES noise parameter %s', async parameter => {
    await expect(simulate(`
      VDD vdd 0 DC 5
      Vgate gate 0 DC -1 AC 1
      Rload vdd out 1k
      Z1 out gate 0 MOD area=1
      .model MOD NMF (LEVEL=1 ${parameter})
      .noise v(out) Vgate dec 1 100 10k
    `)).rejects.toMatchObject({ name: 'InvalidCircuitError' });
  },
);
