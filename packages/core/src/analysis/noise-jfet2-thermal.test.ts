import { describe, expect, it } from 'vitest';
import { InvalidCircuitError } from '../errors.js';
import { simulate } from '../simulate.js';

// Self-authored MIT decks; ngspice-47 jfet2noi.c, repeated twice on each deck.
// https://github.com/ngspice/ngspice/blob/ngspice-47/src/spicelib/devices/jfet2/jfet2noi.c
// Thermal PSD is 4*k*CKTtemp*(2/3)*M*abs(gm), with AREA inside gm.
// Device models here use VTO/BETA, KF=0, AF=1, RD=RS=0, default extensions.
// Spectral amplitudes are V/sqrt(Hz); integrated amplitudes are V.
const fixtures = [
  {
    "sign": 1,
    "bias": -1.9,
    "temp": 27,
    "inst": "",
    "out": 1.29603550402749e-09,
    "input": 6.480179370800264e-08,
    "outTotal": 4.098219194841853e-07,
    "inTotal": 2.049110182622632e-05
  },
  {
    "sign": 1,
    "bias": -1.9,
    "temp": 27,
    "inst": "AREA=2 M=3",
    "out": 1.337989200696644e-09,
    "input": 1.114991318998176e-08,
    "outTotal": 4.23088179895247e-07,
    "inTotal": 3.525735839335029e-06
  },
  {
    "sign": 1,
    "bias": -1.9,
    "temp": 80,
    "inst": "",
    "out": 1.405812272618358e-09,
    "input": 7.029063376578319e-08,
    "outTotal": 4.445346460097131e-07,
    "inTotal": 2.222673866737076e-05
  },
  {
    "sign": 1,
    "bias": -1.9,
    "temp": 80,
    "inst": "AREA=2 M=3",
    "out": 1.4513195302701e-09,
    "input": 1.209433288328676e-08,
    "outTotal": 4.589245848835657e-07,
    "inTotal": 3.824372636171356e-06
  },
  {
    "sign": 1,
    "bias": -1,
    "temp": 27,
    "inst": "",
    "out": 1.370230448306343e-09,
    "input": 6.871070445891666e-09,
    "outTotal": 4.332832478088274e-07,
    "inTotal": 2.172714613369614e-06
  },
  {
    "sign": 1,
    "bias": -1,
    "temp": 27,
    "inst": "AREA=2 M=3",
    "out": 1.721692226990857e-09,
    "input": 1.446091545410239e-09,
    "outTotal": 5.444196636849452e-07,
    "inTotal": 4.572714335743273e-07
  },
  {
    "sign": 1,
    "bias": -1,
    "temp": 80,
    "inst": "",
    "out": 1.486291580837569e-09,
    "input": 7.453068979634613e-09,
    "outTotal": 4.699831653370485e-07,
    "inTotal": 2.356749507085347e-06
  },
  {
    "sign": 1,
    "bias": -1,
    "temp": 80,
    "inst": "AREA=2 M=3",
    "out": 1.867522195157816e-09,
    "input": 1.568579610941949e-09,
    "outTotal": 5.905328429047898e-07,
    "inTotal": 4.960036241463576e-07
  },
  {
    "sign": 1,
    "bias": -0.5,
    "temp": 27,
    "inst": "",
    "out": 1.405888774332929e-09,
    "input": 4.774166890169082e-09,
    "outTotal": 4.445588367663797e-07,
    "inTotal": 1.509648642175961e-06
  },
  {
    "sign": 1,
    "bias": -0.5,
    "temp": 27,
    "inst": "AREA=2 M=3",
    "out": 1.686574669349755e-09,
    "input": 1.14596959996135e-09,
    "outTotal": 5.333150721553542e-07,
    "inTotal": 3.623692866956546e-07
  },
  {
    "sign": 1,
    "bias": -0.5,
    "temp": 80,
    "inst": "",
    "out": 1.524969881670305e-09,
    "input": 5.178558798693248e-09,
    "outTotal": 4.822137064297887e-07,
    "inTotal": 1.637522197846494e-06
  },
  {
    "sign": 1,
    "bias": -0.5,
    "temp": 80,
    "inst": "AREA=2 M=3",
    "out": 1.829430133252301e-09,
    "input": 1.24303763541316e-09,
    "outTotal": 5.784876775688735e-07,
    "inTotal": 3.930633598794521e-07
  },
  {
    "sign": -1,
    "bias": -1.9,
    "temp": 27,
    "inst": "",
    "out": 1.29603550402749e-09,
    "input": 6.480179370800264e-08,
    "outTotal": 4.098219194841853e-07,
    "inTotal": 2.049110182622632e-05
  },
  {
    "sign": -1,
    "bias": -1.9,
    "temp": 27,
    "inst": "AREA=2 M=3",
    "out": 1.337989200696644e-09,
    "input": 1.114991318998176e-08,
    "outTotal": 4.23088179895247e-07,
    "inTotal": 3.525735839335029e-06
  },
  {
    "sign": -1,
    "bias": -1.9,
    "temp": 80,
    "inst": "",
    "out": 1.405812272618358e-09,
    "input": 7.029063376578319e-08,
    "outTotal": 4.445346460097131e-07,
    "inTotal": 2.222673866737076e-05
  },
  {
    "sign": -1,
    "bias": -1.9,
    "temp": 80,
    "inst": "AREA=2 M=3",
    "out": 1.4513195302701e-09,
    "input": 1.209433288328676e-08,
    "outTotal": 4.589245848835657e-07,
    "inTotal": 3.824372636171356e-06
  },
  {
    "sign": -1,
    "bias": -1,
    "temp": 27,
    "inst": "",
    "out": 1.370230448306343e-09,
    "input": 6.871070445891666e-09,
    "outTotal": 4.332832478088274e-07,
    "inTotal": 2.172714613369614e-06
  },
  {
    "sign": -1,
    "bias": -1,
    "temp": 27,
    "inst": "AREA=2 M=3",
    "out": 1.721692226990857e-09,
    "input": 1.446091545410239e-09,
    "outTotal": 5.444196636849452e-07,
    "inTotal": 4.572714335743273e-07
  },
  {
    "sign": -1,
    "bias": -1,
    "temp": 80,
    "inst": "",
    "out": 1.486291580837569e-09,
    "input": 7.453068979634613e-09,
    "outTotal": 4.699831653370485e-07,
    "inTotal": 2.356749507085347e-06
  },
  {
    "sign": -1,
    "bias": -1,
    "temp": 80,
    "inst": "AREA=2 M=3",
    "out": 1.867522195157816e-09,
    "input": 1.568579610941949e-09,
    "outTotal": 5.905328429047898e-07,
    "inTotal": 4.960036241463576e-07
  },
  {
    "sign": -1,
    "bias": -0.5,
    "temp": 27,
    "inst": "",
    "out": 1.405888774332929e-09,
    "input": 4.774166890169082e-09,
    "outTotal": 4.445588367663797e-07,
    "inTotal": 1.509648642175961e-06
  },
  {
    "sign": -1,
    "bias": -0.5,
    "temp": 27,
    "inst": "AREA=2 M=3",
    "out": 1.686574669349755e-09,
    "input": 1.14596959996135e-09,
    "outTotal": 5.333150721553542e-07,
    "inTotal": 3.623692866956546e-07
  },
  {
    "sign": -1,
    "bias": -0.5,
    "temp": 80,
    "inst": "",
    "out": 1.524969881670305e-09,
    "input": 5.178558798693248e-09,
    "outTotal": 4.822137064297887e-07,
    "inTotal": 1.637522197846494e-06
  },
  {
    "sign": -1,
    "bias": -0.5,
    "temp": 80,
    "inst": "AREA=2 M=3",
    "out": 1.829430133252301e-09,
    "input": 1.24303763541316e-09,
    "outTotal": 5.784876775688735e-07,
    "inTotal": 3.930633598794521e-07
  }
] as const;

function deck(c: typeof fixtures[number]): string {
  return `JFET2 thermal noise, self-authored MIT
VDD vdd 0 ${3 * c.sign}
VIN gate 0 DC ${c.bias * c.sign} AC 1
Rload vdd out 100
J1 out gate 0 JMOD ${c.inst}
.model JMOD ${c.sign === 1 ? 'NJF' : 'PJF'} (LEVEL=2 VTO=-2 BETA=1m KF=0)
.temp ${c.temp}
`;
}
function near(actual: number, ref: number, floor: number): void {
  expect(Number.isFinite(actual)).toBe(true);
  expect(Math.abs(actual - ref)).toBeLessThanOrEqual(floor + 0.01 * Math.abs(ref));
}

describe('JFET2 thermal noise', () => {
  it.each(fixtures)('matches ngspice-47 $sign $bias $temp $inst', async c => {
    const result = (await simulate(`${deck(c)}.noise v(out) VIN dec 1 10 100k\n.end`)).noise!;
    expect(result.outputNoiseDensity).toHaveLength(5);
    expect(result.inputNoiseDensity).toHaveLength(5);
    for (let i = 0; i < 5; i++) {
      near(result.outputNoiseDensity[i], c.out, 1e-24);
      near(result.inputNoiseDensity[i], c.input, 1e-24);
    }
    near(result.integratedOutputNoise!, c.outTotal, 1e-15);
    near(result.integratedInputNoise!, c.inTotal, 1e-15);
  });
  it.each([
    ['AREA=2', 1.448086944040048e-9, 3.632900193842363e-9, 4.579024024745334e-7, 1.148766469829184e-6],
    ['M=3', 1.521736116546302e-9, 2.547002226058349e-9, 4.811911512403964e-7, 8.053925513383046e-7],
  ])('matches independent ngspice scaling for %s', async (instance, out, input, outTotal, inTotal) => {
    const base = deck(fixtures.find(c => c.sign === 1 && c.bias === -1 && c.temp === 27 && c.inst === '')!);
    const result = (await simulate(`${base.replace('J1 out gate 0 JMOD ', `J1 out gate 0 JMOD ${instance}`)}.noise v(out) VIN dec 1 10 100k\n.end`)).noise!;
    for (let i = 0; i < 5; i++) {
      near(result.outputNoiseDensity[i], out, 1e-24);
      near(result.inputNoiseDensity[i], input, 1e-24);
    }
    near(result.integratedOutputNoise!, outTotal, 1e-15);
    near(result.integratedInputNoise!, inTotal, 1e-15);
  });
  it('matches the no-noise ngspice OP and AC baseline', async () => {
    const base = deck(fixtures.find(c => c.sign === 1 && c.bias === -1 && c.temp === 27 && c.inst === '')!);
    const op = (await simulate(`${base}.op\n.end`)).dc!;
    near(op.voltage('out'), 2.900092266625616, 1e-10);
    const ac = (await simulate(`${base}.ac dec 1 10 100k\n.end`)).ac!;
    expect(ac.voltage('out')).toHaveLength(5);
    for (const point of ac.voltage('out')) near(point.magnitude, 0.199420229947668, 1e-12);
  });
  it.each(['KF=1e-12', 'AF=1.3', 'RD=10', 'RS=10', 'XC=0.1', 'ACGAM=0.1', 'VST=0.1', 'CGS=1p'])(
    'rejects unsupported %s with a structured error', async parameter => {
      const input = deck(fixtures[0]).replace('KF=0)', `KF=0 ${parameter})`);
      await expect(simulate(`${input}.noise v(out) VIN dec 1 10 100k\n.end`)).rejects.toBeInstanceOf(InvalidCircuitError);
    },
  );
  it('has only resistor thermal noise, and none when the source is disabled', async () => {
    const circuit = `MIT resistor control
VIN in 0 DC 0 AC 1
E1 ref 0 in 0 1
Rsource ref out 100 NOISY=0
Rload out 0 100
.noise v(out) VIN dec 1 10 100k
.end`;
    const resistor = (await simulate(circuit)).noise!;
    const disabled = (await simulate(circuit.replace('Rload out 0 100', 'Rload out 0 100 NOISY=0'))).noise!;
    near(resistor.outputNoiseDensity[0], Math.sqrt(4 * 1.380649e-23 * 300.15 / 100) * 50, 1e-24);
    expect(disabled.outputNoiseDensity[0]).toBe(0);
  });
  it('disables channel noise when BETA is zero', async () => {
    const circuit = `MIT channel control
VIN in 0 DC 0 AC 1
E1 ref 0 in 0 1
Vgate gate 0 DC -1
Rload ref out 100 NOISY=0
J1 out gate 0 JMOD
.model JMOD NJF (LEVEL=2 VTO=-2 BETA=1m KF=0)
.noise v(out) VIN dec 1 10 100k
.end`;
    const enabled = (await simulate(circuit)).noise!;
    const disabled = (await simulate(circuit.replace('BETA=1m', 'BETA=0'))).noise!;
    expect(enabled.outputNoiseDensity[0]).toBeGreaterThan(0);
    expect(disabled.outputNoiseDensity[0]).toBe(0);
  });
  it('separates resistor and channel contributions', async () => {
    const base = deck(fixtures.find(c => c.sign === 1 && c.bias === -1 && c.temp === 27 && c.inst === '')!);
    const total = (await simulate(`${base}.noise v(out) VIN dec 1 10 100k\n.end`)).noise!;
    const channel = (await simulate(`${base.replace('out 100', 'out 100 NOISY=0')}.noise v(out) VIN dec 1 10 100k\n.end`)).noise!;
    expect(channel.outputNoiseDensity[0]).toBeGreaterThan(0);
    expect(total.outputNoiseDensity[0]).toBeGreaterThan(channel.outputNoiseDensity[0]);
    const gm = 1.994455408409454e-3;
    const gain = 0.199420229947668;
    const resistance = gain / gm;
    const resistor = Math.sqrt(4 * 1.380649e-23 * 300.15 / 100) * resistance;
    near(Math.hypot(channel.outputNoiseDensity[0], resistor), total.outputNoiseDensity[0], 1e-24);
  });
});
