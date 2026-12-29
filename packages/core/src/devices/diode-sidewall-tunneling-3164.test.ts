import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { Diode } from './diode.js';

// Self-authored MIT decks, twice repeated with ngspice-47. Source: BSD-3-Clause
// https://github.com/ngspice/ngspice/tree/ngspice-47/src/spicelib/devices/dio
const rows: Array<[number, number, number, number, number, number, number[]]> = [[-20,0,1,1,0,1e-06,[5.00002078506307e-13,4.0000207836706403e-13,3.0000207766397285e-13,2.0000207511225869e-13,1.000020497294179e-13,2.7758114265160195e-29,-1.00201450761664e-13,-2.1992551667773325e-13,-2.2511109490281446e-12]],[-20,1,1,1,0,1e-06,[9.168671118930281e-07,6.736641078504846e-07,4.6492296984598435e-07,2.8576044940229393e-07,1.3198525464323629e-07,2.775811426689235e-29,-1.132829505417832e-07,-2.1051373394251663e-07,-2.939688379505646e-07]],[-20,2,3,4,0,1e-06,[5.501200171370639e-06,4.041982647115378e-06,2.7895363190883725e-06,1.7145616964262147e-06,7.919110278717163e-07,2.7786039404730034e-29,-6.796972044594039e-07,-1.2630815232081999e-06,-1.7638232343690825e-06]],[-20,2,3,4,2e-06,1e-06,[2.7505998856753435e-05,2.0209911635477132e-05,1.3947680395342134e-05,8.572807682031467e-06,3.959554739260194e-06,2.778603942823992e-29,-3.3984856126273825e-06,-6.315405859616199e-06,-8.819021318519859e-06]],[-20,2,3,4,2e-06,0,[2.2004799185407737e-05,1.6167929388386694e-05,1.1158144376278694e-05,6.858246185630154e-06,3.1676438114130744e-06,2.778603942823992e-29,-2.718788510585388e-06,-5.0523247755141995e-06,-7.055221797482164e-06]],[27,0,1,1,0,1e-06,[5.099981391833937e-13,4.0999702269343e-13,3.099913851083045e-13,2.0997092474052766e-13,1.0976739792422095e-13,3.885780586188048e-29,-5.676250415107766e-13,-2.300256802781713e-11,-1.0898753751253585e-09]],[27,1,1,1,0,1e-06,[9.047937805232908e-07,6.744739085181446e-07,4.720033565365576e-07,2.9401469927225367e-07,1.3754768648730338e-07,3.8857805861777604e-29,-1.2091645680175698e-07,-2.2723412866606298e-07,-3.217434553068892e-07]],[27,2,3,4,0,1e-06,[5.428760243128579e-06,4.046841511087061e-06,2.8320186991676565e-06,1.764087255459071e-06,8.25285677528208e-07,1.6098233856686295e-28,-7.25501046560791e-07,-1.363540587404545e-06,-1.936996684092088e-06]],[27,2,3,4,2e-06,1e-06,[2.714379873573222e-05,2.0234205475609756e-05,1.4160091816251798e-05,8.820434998690967e-06,4.126427518805939e-06,1.6098233856686295e-28,-3.6274823868019626e-06,-6.816607613757389e-06,-9.632682602454422e-06]],[27,2,3,4,2e-06,0,[2.171503911258131e-05,1.6187364484479083e-05,1.1328073536980762e-05,7.056348062882993e-06,3.3011420584865064e-06,1.6098233856686295e-28,-2.9019870517416697e-06,-5.453340857169178e-06,-7.708761122863838e-06]],[90,0,1,1,0,1e-06,[3.07994633726155e-11,3.069346993462351e-11,3.0563206772416996e-11,3.035337332156054e-11,2.916081952093582e-11,2.6947957142140937e-26,-7.100325749869742e-10,-1.8048681654773577e-08,-4.4150488831065497e-07]],[90,1,1,1,0,1e-06,[8.687893308175836e-07,6.562038508934783e-07,4.650980776164757e-07,2.933016238991721e-07,1.3886255916961195e-07,2.694795714214174e-26,-1.2551564033096048e-07,-2.5504948100333055e-07,-7.793646253530116e-07]],[90,2,3,4,0,1e-06,[5.212915281685738e-06,3.93740284501615e-06,2.790768544939489e-06,1.7599896636349623e-06,8.333492199347976e-07,3.230701743739264e-25,-7.57352937435685e-07,-1.638586775948625e-06,-7.325213781982001e-06]],[90,2,3,4,2e-06,1e-06,[2.6063120034186805e-05,1.968555870783851e-05,1.395238889077237e-05,8.798500156255377e-06,4.1653507803369825e-06,3.2307017437397344e-25,-3.7526875235790498e-06,-7.3266059603139925e-06,-1.5433847470998565e-05]],[90,2,3,4,2e-06,0,[2.085056884606154e-05,1.574851974213292e-05,1.116198380431415e-05,7.038872533100273e-06,3.3323503902364364e-06,3.2307017437397344e-25,-3.0038538770432085e-06,-5.904601164222651e-06,-1.3406689048744425e-05]]];

describe('ngspice-47 diode sidewall tunneling (#3164)', () => {
  for (const [temp, pj, m, area, jt, sw, expected] of rows) {
    it(`matches sweep at ${temp} C, PJ=${pj}, M=${m}, AREA=${area}, JTUN=${jt}, JTUNSW=${sw}`, async () => {
      const deck = `Self-authored sidewall tunneling sweep MIT
V1 p 0 0
D1 p 0 dm AREA=${area} PJ=${pj} M=${m}
.model dm D (IS=1e-14 JTUN=${jt} JTUNSW=${sw} NTUN=30 XTITUN=2 KEG=0.8)
.options temp=${temp}
.dc V1 -0.5 0.3 0.1
.print dc v(p) i(v1)
.end
`;
      const actual = (await simulate(deck)).dcSweep!.current('V1');
      expect(actual.length).toBe(expected.length);
      expected.forEach((v, i) => {
        expect(Number.isFinite(actual[i])).toBe(true);
        expect(Math.abs(actual[i] - v), `point ${i}`).toBeLessThanOrEqual(1e-12 + 1e-6 * Math.abs(v));
      });
      const op = await simulate(`Self-authored sidewall tunneling OP MIT
V1 p 0 -0.5
D1 p 0 dm AREA=${area} PJ=${pj} M=${m}
.model dm D (IS=1e-14 JTUN=${jt} JTUNSW=${sw} NTUN=30 XTITUN=2 KEG=0.8)
.options temp=${temp}
.op
.print op v(p) i(v1)
.end
`);
      expect(Math.abs(op.dc!.current('V1') - expected[0])).toBeLessThanOrEqual(1e-12 + 1e-6 * Math.abs(expected[0]));
    });
  }
  it('matches analytic conductance and KCL', async () => {
    const voltage = -0.5;
    const diode = new Diode('D1', [0, -1], { IS: 1e-14, JTUNSW: 1e-6, NTUN: 30 }, false, { PJ: 2, M: 3 });
    const expected = 6e-6 * Math.exp(-voltage / (30 * 1.38064852e-23 / 1.6021766208e-19 * 300.15))
      / (30 * 1.38064852e-23 / 1.6021766208e-19 * 300.15);
    const conductance = diode.noiseOperatingPoint(new Float64Array([voltage])).junctionConductance;
    expect(Math.abs(conductance - expected)).toBeLessThan(1e-12 + 1e-6 * expected);
    const result = await simulate(`sidewall KCL
V1 p 0 -0.5
D1 p 0 dm PJ=2 M=3
.model dm D (IS=1e-14 JTUNSW=1e-6 NTUN=30)
.op
.end
`);
    expect(Math.abs(diode.noiseOperatingPoint(new Float64Array([voltage])).current + result.dc!.current('V1'))).toBeLessThan(1e-12);
  });
  it('validates parameters and preserves bounded analysis gates', async () => {
    for (const JTUNSW of [-1, Infinity, NaN]) expect(() => new Diode('D1', [0, -1], { JTUNSW })).toThrow();
    for (const params of [{ LEVEL: 2 }, { CJO: 1e-12 }, { CJSW: 1e-12 }, { TT: 1e-9 }, { RSW: 1 }]) {
      expect(() => new Diode('D1', [0, -1], { JTUNSW: 1e-6, ...params })).toThrow();
    }
    expect(() => new Diode('D1', [0, -1], { JTUNSW: 1e-6 }, false, { THERMAL: 1 })).toThrow();
    const diode = new Diode('D1', [0, -1], { JTUNSW: 1e-6 });
    expect(diode.supportsNoise).toBe(false);
    const deck = (analysis: string) => `unsupported sidewall tunneling analysis
V1 p 0 -0.5 AC 1
D1 p 0 dm PJ=1
.model dm D (JTUNSW=1e-6)
${analysis}
.end
`;
    await expect(simulate(deck('.ac lin 1 1k 1k'))).rejects.toThrow();
    await expect(simulate(deck('.tran 1n 10n'))).rejects.toThrow();
    await expect(simulate(deck('.noise v(p) V1 lin 1 1k 1k'))).rejects.toThrow();
  });
  it('leaves explicit zero sidewall tunneling identical to bottom only', async () => {
    const run = async (side: string) => (await simulate(`zero sidewall tunneling
V1 p 0 -0.5
D1 p 0 dm PJ=2
.model dm D (JTUN=1e-6 ${side})
.op
.end
`)).dc!.current('V1');
    expect(await run('JTUNSW=0')).toBe(await run(''));
  });
});
