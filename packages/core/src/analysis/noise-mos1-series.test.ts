// Self-authored MIT deck, ngspice-47: ngspice -b deck.cir.
// mos1noi.c: https://github.com/ngspice/ngspice/blob/ngspice-47/src/spicelib/devices/mos1/mos1noi.c
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { simulate } from '../simulate.js';

const references = JSON.parse(readFileSync(new URL('./noise-mos1-series-reference.json', import.meta.url), 'utf8')) as Array<{
  p: number; m: number; rd: number; rs: number; kf: number; values: number[][];
}>;

for (const { p, m, rd, rs, kf, values } of references) {
  it(`matches ngspice MOS1 polarity=${p} M=${m} RD=${rd} RS=${rs} KF=${kf}`, async () => {
    const params = `${rd ? ' RD=100' : ''}${rs ? ' RS=100' : ''}`;
    const deck = `MOS1 series noise MIT fixture
Vdd vdd 0 ${p * 5}
Vin gate 0 DC ${p * 2} AC 1
Gload out vdd out vdd 0.0005
M1 out gate 0 0 MOD W=10u L=1u M=${m}
.model MOD ${p === 1 ? 'NMOS' : 'PMOS'} (LEVEL=1 VTO=${p * 0.7} KP=200u LAMBDA=.02 KF=${kf}${params})
.temp 27
.noise v(out) Vin dec 1 1k 100k
.end`;
    const noise = (await simulate(deck)).noise!;
    expect(noise.frequencies).toEqual([1000, 10000, 100000]);
    const repeat = (await simulate(deck)).noise!;
    expect(repeat.outputNoiseDensity).toEqual(noise.outputNoiseDensity);
    expect(repeat.inputNoiseDensity).toEqual(noise.inputNoiseDensity);
    for (let i = 0; i < values.length; i++) {
      for (const [actual, reference] of [[noise.outputNoiseDensity[i], values[i][1]], [noise.inputNoiseDensity[i], values[i][3]]]) {
        expect(Number.isFinite(actual)).toBe(true);
        expect(Math.abs(actual - reference)).toBeLessThanOrEqual(Math.max(1e-12, 0.01 * reference));
      }
    }
  });
}

it('counts each expanded series resistor exactly once against independent thermal transfers', async () => {
  const base = `MOS1 series thermal source MIT fixture
Vdd vdd 0 5
Vin gate 0 DC 2 AC 1
Gload out vdd out vdd 0.0005
Rdr out drain 50
Rsr 0 source 50
M1 drain gate source 0 MOD W=10u L=1u M=2
.model MOD NMOS (LEVEL=1 VTO=0.7 KP=200u LAMBDA=.02 KF=0)
.temp 27
.noise v(out) Vin dec 1 1k 100k
.end`;
  const expanded = base.replace('Rdr out drain 50\nRsr 0 source 50\n', '')
    .replace('M1 drain gate source 0', 'M1 out gate 0 0')
    .replace('KF=0)', 'KF=0 RD=100 RS=100)');
  const external = (await simulate(base)).noise!;
  const internal = (await simulate(expanded)).noise!;
  expect(internal.outputNoiseDensity[0]).toBeCloseTo(external.outputNoiseDensity[0], 16);
  expect(internal.inputNoiseDensity[0]).toBeCloseTo(external.inputNoiseDensity[0], 16);
  const quiet = base.replace('Rdr out drain 50', 'Rdr out drain 50 noisy=0')
    .replace('Rsr 0 source 50', 'Rsr 0 source 50 noisy=0');
  const quietNoise = (await simulate(quiet)).noise!.outputNoiseDensity[0];
  let thermalPower = 0;
  for (const nodes of ['out drain', '0 source']) {
    const acDeck = quiet.replace('AC 1', 'AC 0')
      .replace('.noise v(out) Vin dec 1 1k 100k', `Itest ${nodes} AC 1\n.ac lin 1 1k 1k`);
    const transfer = (await simulate(acDeck)).ac!.voltage('out')[0].magnitude;
    thermalPower += 4 * 1.380649e-23 * 300.15 / 50 * transfer * transfer;
  }
  const measuredPower = external.outputNoiseDensity[0] ** 2 - quietNoise ** 2;
  expect(Math.abs(measuredPower / thermalPower - 1)).toBeLessThan(1e-8);
});

it.each(['RD=0', 'RS=0', 'RD=-1', 'RS=-1'])('keeps unsupported series form %s rejected', async parameter => {
  const deck = `MOS1 invalid series MIT fixture
Vdd vdd 0 5
Vin gate 0 DC 2 AC 1
Gload out vdd out vdd 0.0005
M1 out gate 0 0 MOD W=10u L=1u
.model MOD NMOS (LEVEL=1 VTO=0.7 KP=200u ${parameter})
.temp 27
.noise v(out) Vin dec 1 1k 100k
.end`;
  await expect(simulate(deck)).rejects.toThrow(/does not support MOSFET model parameter/);
});

it.each([
  ['different circuit temperature', 'RD=100', 50],
  ['sheet resistance', 'RD=100 RSH=10', 27],
  ['explicit body model', 'RD=100 GAMMA=.5', 27],
])('rejects unvalidated series form: %s', async (_label, parameter, temperature) => {
  const deck = `MOS1 bounded series MIT fixture
Vdd vdd 0 5
Vin gate 0 DC 2 AC 1
Gload out vdd out vdd 0.0005
M1 out gate 0 0 MOD W=10u L=1u
.model MOD NMOS (LEVEL=1 VTO=0.7 KP=200u ${parameter})
.temp ${temperature}
.noise v(out) Vin dec 1 1k 100k
.end`;
  await expect(simulate(deck)).rejects.toThrow(/only supports MOSFET RD\/RS/);
});
