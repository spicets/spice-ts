// Self-authored fixtures, MIT. ngspice-47 reference: mos1noi.c NLEV<3 uses 2/3 |gm|;
// mos1load.c uses vbs or vbd according to mode in the body-dependent threshold.
// https://github.com/ngspice/ngspice/blob/ngspice-47/src/spicelib/devices/mos1/mos1noi.c#L113-L115
// https://github.com/ngspice/ngspice/blob/ngspice-47/src/spicelib/devices/mos1/mos1load.c#L478-L485
import { describe, expect, it } from 'vitest';
import { InvalidCircuitError } from '../errors.js';
import { simulate } from '../simulate.js';

const cases = [
  { bias: 0.5, op: 2.177564731083895, gm: 2.427078891694319e-3, gain: -4.60505693639722, output: 9.826258011117555e-9, input: 2.133797289986422e-9 },
  { bias: 1, op: 2.656383698528739, gm: 2.221768294186237e-3, gain: -4.25419213016303, output: 9.487741056940528e-9, input: 2.230209818139299e-9 },
] as const;

function deck(polarity: number, bias: number, reverse: boolean, analysis: string): string {
  return `MOS1 body fixture
Vdd vdd 0 ${polarity * 5}
Vin gate 0 DC ${polarity * 2} AC 1
Vbody body 0 ${-polarity * bias}
Gload out vdd out vdd 0.0005
M1 ${reverse ? '0 gate out' : 'out gate 0'} body MOD W=10u L=1u
.model MOD ${polarity === 1 ? 'NMOS' : 'PMOS'} (LEVEL=1 VTO=${polarity * 0.7} KP=200u LAMBDA=.02 GAMMA=.5 PHI=.6 KF=0 NLEV=2)
.temp 27
${analysis}
.end`;
}

describe('MOS1 reverse-body thermal noise', () => {
  for (const polarity of [1, -1]) for (const reference of cases) for (const reverse of [false, true]) {
    const label = `${polarity === 1 ? 'NMOS' : 'PMOS'} bias ${reference.bias} reversed ${reverse}`;
    it(`preserves ngspice DC and AC transfer for ${label}`, async () => {
      const dc = await simulate(deck(polarity, reference.bias, reverse, '.op'));
      expect(Math.abs(dc.dc!.voltage('out') - polarity * reference.op)).toBeLessThan(1e-4);
      const ac = await simulate(deck(polarity, reference.bias, reverse, '.ac lin 1 1k 1k'));
      expect(Math.abs(ac.ac!.voltage('out')[0].magnitude - Math.abs(reference.gain))).toBeLessThan(1e-3);
    });
    it(`matches ngspice-47 spectra for ${label}`, async () => {
      const result = await simulate(deck(polarity, reference.bias, reverse, '.noise v(out) Vin dec 2 10 10000'));
      expect(result.noise!.frequencies).toHaveLength(7);
      result.noise!.frequencies.forEach((value, i) => {
        expect(Math.abs(value - 10 * 10 ** (i / 2)) / value).toBeLessThan(1e-12);
      });
      // Uniform absolute floor of 1e-20 V/sqrt(Hz) for relative error.
      for (const [actual, expected] of [[result.noise!.outputNoiseDensity, reference.output], [result.noise!.inputNoiseDensity, reference.input]] as const) {
        for (const value of actual) expect(Math.abs(value - expected) / Math.max(expected, 1e-20)).toBeLessThan(0.01);
      }
      // Independent current-source transfer: no resistor or flicker noise in this deck.
      const transferDeck = deck(polarity, reference.bias, reverse, '.ac lin 1 1k 1k')
        .replace('AC 1', 'AC 0').replace('Gload out', 'Itest 0 out AC 1\nGload out');
      const transfer = (await simulate(transferDeck)).ac!.voltage('out')[0].magnitude;
      const expectedOutput = Math.sqrt(4 * 1.380649e-23 * 300.15 * (2 / 3) * reference.gm) * transfer;
      expect(Math.abs(result.noise!.outputNoiseDensity[0] - expectedOutput) / expectedOutput).toBeLessThan(0.01);
    });
  }
  it.each(['RD=10', 'RS=10', 'LEVEL=7', 'KF=1e-25', 'NLEV=1'])('rejects unsupported body form %s', async parameter => {
    const model = parameter.startsWith('LEVEL=') ? parameter : `LEVEL=1 ${parameter}`;
    const input = deck(1, 0.5, false, '.noise v(out) Vin dec 2 10 10000')
      .replace('LEVEL=1', model)
      .replace(parameter.startsWith('KF=') ? 'KF=0' : 'NLEV=2', parameter.startsWith('KF=') ? '' : parameter.startsWith('NLEV=') ? '' : 'NLEV=2');
    await expect(simulate(input)).rejects.toBeInstanceOf(InvalidCircuitError);
  });
  it('rejects forward-biased body junctions', async () => {
    await expect(simulate(deck(1, -0.5, false, '.noise v(out) Vin dec 2 10 10000')))
      .rejects.toThrow(new InvalidCircuitError(".noise requires reverse-biased MOSFET bulk junctions for 'M1'"));
  });
});
