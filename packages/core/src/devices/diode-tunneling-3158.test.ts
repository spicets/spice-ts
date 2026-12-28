import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { Diode } from './diode.js';

// Self-authored MIT decks, repeated twice on ngspice-47. Source: ngspice-47
// src/spicelib/devices/dio/{dio.c,dioload.c,diotemp.c,diosetup.c}.
const rows = [
  [-20, '1e-6', 30, 1, 1, [9.168671118930281e-07, 6.736641078504846e-07, 4.6492296984598435e-07, 2.8576044940229393e-07, 1.3198525464323629e-07, 2.775811426689235e-29, -1.1328295054178321e-07, -2.1051373394251663e-07, -2.939688379505646e-07]],
  [-20, '2e-6', 15, 2, 3, [2.767958395384907e-05, 1.837140888043469e-05, 1.1514273728056553e-05, 6.462767692591183e-06, 2.7414303254780124e-06, 2.7770807466481514e-29, -2.0195535954630454e-06, -3.507316033056354e-06, -4.603330587793753e-06]],
  [27, '1e-6', 30, 1, 1, [9.047937805232907e-07, 6.744739085181446e-07, 4.720033565365576e-07, 2.9401469927225367e-07, 1.3754768648730338e-07, 3.8857805861777604e-29, -1.2091645680175698e-07, -2.27234128666063e-07, -3.2174345530688926e-07]],
  [27, '2e-6', 15, 2, 3, [3.153884940124367e-05, 2.1646338426999396e-05, 1.4001515988407546e-05, 8.093682242086898e-06, 3.5281740302203357e-06, 9.436895712983257e-29, -2.7265364189266712e-06, -4.833705291888165e-06, -6.468399050736414e-06]],
  [90, '1e-6', 30, 1, 1, [8.687893308175836e-07, 6.562038508934783e-07, 4.650980776164757e-07, 2.933016238991721e-07, 1.3886255916961195e-07, 2.694795714214174e-26, -1.2551564033096048e-07, -2.5504948100333055e-07, -7.793646253530116e-07]],
  [90, '2e-6', 15, 2, 3, [3.481134059563111e-05, 2.4619129906862468e-05, 1.638251636074444e-05, 9.726275700929505e-06, 4.3471735265668314e-06, 1.6154896497473908e-25, -3.5171924506125042e-06, -6.460124053551548e-06, -1.1295056257875416e-05]],
] as const;

describe('ngspice-47 bottom tunneling (#3158)', () => {
  it('matches native reverse operating point', async () => {
    const result = await simulate(`Self-authored diode tunneling probe
V1 p 0 -0.5
D1 p 0 dm
.model dm D (IS=1e-14 JTUN=1e-6 NTUN=30)
.op
.print op v(p) i(v1)
.end
`);
    expect(Math.abs(result.dc!.current('V1') - 9.047938e-7)).toBeLessThan(1e-12 + 1e-6 * 9.047938e-7);
  });

  for (const [temp, jt, nt, area, m, expected] of rows) {
    it(`matches sweep at ${temp} C, JTUN=${jt}, NTUN=${nt}, AREA=${area}, M=${m}`, async () => {
      const result = await simulate(`Self-authored tunneling sweep
V1 p 0 0
D1 p 0 dm AREA=${area} M=${m}
.model dm D (IS=1e-14 JTUN=${jt} NTUN=${nt} XTITUN=2 KEG=0.8)
.options temp=${temp}
.dc V1 -0.5 0.3 0.1
.print dc v(p) i(v1)
.end
`);
      const actual = result.dcSweep!.current('V1');
      expect(actual.length).toBe(expected.length);
      expected.forEach((value, i) => {
        expect(Number.isFinite(actual[i])).toBe(true);
        expect(Math.abs(actual[i] - value), `point ${i}`).toBeLessThanOrEqual(1e-12 + 1e-6 * Math.abs(value));
      });
      const op = await simulate(`Self-authored tunneling OP
V1 p 0 -0.5
D1 p 0 dm AREA=${area} M=${m}
.model dm D (IS=1e-14 JTUN=${jt} NTUN=${nt} XTITUN=2 KEG=0.8)
.options temp=${temp}
.op
.print op v(p) i(v1)
.end
`);
      expect(Math.abs(op.dc!.current('V1') - expected[0])).toBeLessThanOrEqual(1e-12 + 1e-6 * Math.abs(expected[0]));
    });
  }
  it('rejects invalid tunneling coefficients', () => {
    expect(() => new Diode('D1', [0, -1], { JTUN: -1 })).toThrow();
    expect(() => new Diode('D1', [0, -1], { NTUN: 0 })).toThrow();
    expect(() => new Diode('D1', [0, -1], { KEG: Infinity })).toThrow();
  });
  it('matches its current derivative and KCL', async () => {
    const model = 'IS=1e-14 JTUN=1e-6 NTUN=30';
    const current = async (v: number) => (await simulate(`derivative probe
V1 p 0 ${v}
D1 p 0 dm
.model dm D (${model})
.op
.end
`)).dc!.current('V1');
    const voltage = -0.5;
    const h = 1e-5;
    const derivative = -(await current(voltage + h) - await current(voltage - h)) / (2 * h);
    const diode = new Diode('D1', [0, -1], { IS: 1e-14, JTUN: 1e-6, NTUN: 30 });
    const conductance = diode.outputConductance(new Float64Array([voltage]))!;
    expect(Math.abs(derivative - conductance)).toBeLessThan(1e-12 + 1e-6 * Math.abs(conductance));
    const diodeCurrent = diode.noiseOperatingPoint(new Float64Array([voltage])).current;
    expect(Math.abs(diodeCurrent + await current(voltage))).toBeLessThan(1e-12);
  });
  it('keeps JTUN=0 identical to an ordinary diode', async () => {
    const run = async (extra: string) => (await simulate(`zero tunneling
V1 p 0 -0.5
D1 p 0 dm
.model dm D (IS=1e-14 ${extra})
.op
.end
`)).dc!.current('V1');
    expect(await run('JTUN=0 NTUN=15')).toBe(await run(''));
  });
  it('rejects unsupported tunneling analyses and model combinations', async () => {
    const deck = (analysis: string) => `unsupported tunneling analysis
V1 p 0 -0.5 AC 1
D1 p 0 dm
.model dm D (JTUN=1e-6)
${analysis}
.end
`;
    await expect(simulate(deck('.ac lin 1 1k 1k'))).rejects.toThrow();
    await expect(simulate(deck('.tran 1n 10n'))).rejects.toThrow();
    expect(() => new Diode('D1', [0, -1], { JTUN: 1e-6, LEVEL: 2 })).toThrow();
    expect(() => new Diode('D1', [0, -1], { JTUN: 1e-6, CJO: 1e-12 })).toThrow();
  });
});
