import { describe, expect, it } from 'vitest';
import { simulate } from '../../simulate.js';
import { parse } from '../../parser/index.js';
import { UnsupportedModelParameterError } from '../../errors.js';

// Self-authored decks and vectors, distributed under the repository licence.
// Generated with ngspice-47, BSIM4 4.8.3, using the identical circuit below:
// .control; set wr_singlescale; set numdgt=17; run; setplot ac1;
// wrdata <file> v(d) i(vg) i(vdd); quit; .endc
// Columns are frequency, followed by real/imaginary pairs for each vector.
const native: Record<string, number[][]> = {
  'n-zero': [[10000000,-2.0024911780166,0.0043907366607337,-3.2590218667579e-09,-7.9240041453504e-06,-0.0020024911780166,4.3907366607337e-06],[100000000,-2.0020097335944,0.043902033589706,-3.258626023818e-07,-7.9236467934934e-05,-0.0020020097335944,4.3902033589706e-05],[1000000000,-1.9544488170576,0.4337519561046,-3.2195215038418e-05,-0.00078883447294041,-0.0019544488170576,0.0004337519561046]],
  'n-drain': [[10000000,-1.8550814053043,0.0042766778959699,-3.5922555710383e-09,-8.0135692467282e-06,-0.0018550814053043,4.2766778959699e-06],[100000000,-1.8545795984045,0.042760830664141,-3.5917559356115e-07,-8.0131477469858e-05,-0.0018545795984045,4.2760830664141e-05],[1000000000,-1.8050941650865,0.4217424250981,-3.5424846410096e-05,-0.00079715817633307,-0.0018050941650865,0.0004217424250981]],
  'n-source': [[10000000,-1.8126344183793,0.0044617574017901,-4.0750199228121e-09,-7.2279317326211e-06,-0.0018126344183793,4.4617574017901e-06],[100000000,-1.8120985641933,0.044611358718504,-4.0745443383779e-07,-7.2275111748197e-05,-0.0018120985641933,4.4611358718504e-05],[1000000000,-1.7592195543308,0.4399795534493,-4.0276047363683e-05,-0.00071859936958875,-0.0017592195543308,0.0004399795534493]],
  'n-both': [[10000000,-1.7425668372745,0.0045053782528731,-4.5183256974981e-09,-7.3463000258339e-06,-0.0017425668372745,4.5053782528731e-06],[100000000,-1.7419815522435,0.04504640618108,-4.5176943713075e-07,-7.345788440552e-05,-0.0017419815522435,4.504640618108e-05],[1000000000,-1.684362909452,0.4432016149975,-4.4555330821386e-05,-0.00072954061987955,-0.001684362909452,0.0004432016149975]],
  'p-zero': [[10000000,-1.0229404745836,0.0035817876424926,-2.5801777106091e-09,-7.1540987542612e-06,-0.0010229404745836,3.5817876424926e-06],[100000000,-1.0225281599866,0.035813081507616,-2.5798323037899e-07,-7.1538017391841e-05,-0.0010225281599866,3.5813081507616e-05],[1000000000,-0.98184681855761,0.35339987249869,-2.5457524704582e-05,-0.00071244965148465,-0.00098184681855761,0.00035339987249869]],
  'p-drain': [[10000000,-1.0170407076578,0.0036848336852918,-2.9208772891025e-09,-7.2236887088832e-06,-0.0010170407076578,3.6848336852918e-06],[100000000,-1.0165744329802,0.036842376094174,-2.920404794376e-07,-7.223319104382e-05,-0.0010165744329802,3.6842376094174e-05],[1000000000,-0.97069664832501,0.36255884013074,-2.8739150055217e-05,-0.00071869529096719,-0.00097069664832501,0.00036255884013074]],
  'p-source': [[10000000,-0.95012051341699,0.0035793539583243,-3.4031619783528e-09,-6.8273453697149e-06,-0.00095012051341699,3.5793539583243e-06],[100000000,-0.94967555196438,0.03578828085673,-3.4027758147219e-07,-6.8270053739314e-05,-0.00094967555196438,3.578828085673e-05],[1000000000,-0.90578635535929,0.35269497470361,-3.3646758004948e-05,-0.00067934484113027,-0.00090578635535929,0.00035269497470361]],
  'p-both': [[10000000,-0.94530900181751,0.003676678138236,-3.7429342823722e-09,-6.8937827675232e-06,-0.00094530900181751,3.676678138236e-06],[100000000,-0.94481061013871,0.036760319938733,-3.7424133159645e-07,-6.8933674353543e-05,-0.00094481061013871,3.6760319938733e-05],[1000000000,-0.89578867007357,0.36124669505381,-3.6911576354102e-05,-0.0006852489680013,-0.00089578867007357,0.00036124669505381]],
};
type Mode = 'zero' | 'drain' | 'source' | 'both';
function deck(polarity: 'n' | 'p', mode: Mode, external = false): string {
  const sign = polarity === 'n' ? 1 : -1;
  const [nrd, nrs] = ({ zero: [2, 1], drain: [2, 0], source: [0, 1], both: [2, 1] })[mode];
  const rsh = mode === 'zero' ? 0 : 50;
  const d = external && rsh && nrd ? 'di' : 'd';
  const s = external && rsh && nrs ? 'si' : '0';
  const resistors = external ? `${d === 'di' ? 'Rdi d di 100\n' : ''}${s === 'si' ? 'Rsi si 0 50\n' : ''}` : '';
  return `BSIM4 self-authored common source
Vdd vdd 0 ${sign * 1.8}
Vg g 0 DC ${sign * 0.9} AC 1
Rd vdd d 1k
${resistors}M1 ${d} g ${s} 0 DUT L=1u W=10u NRD=${nrd} NRS=${nrs}
.model DUT ${polarity === 'n' ? 'NMOS' : 'PMOS'} level=54 version=4.8.3 RSH=${external ? 0 : rsh}
.op
.ac dec 1 10meg 1gig
.end
`;
}

function checkComplex(real: number, imag: number, er: number, ei: number, label = '') {
  for (const [component, actual, expected] of [['real', real, er], ['imag', imag, ei]] as const) {
    const abs = Math.abs(actual - expected), rel = abs / Math.max(Math.abs(expected), 1e-30);
    expect(abs <= 1e-12 || rel <= 1e-6, `${label} ${component}: actual=${actual}, expected=${expected}, abs=${abs}, rel=${rel}`).toBe(true);
  }
}

describe('BSIM4 RSH AC parity bounds', () => {
  it('rejects a masked real-component error against ngspice', () => {
    expect(() => checkComplex(-3.2590218667579e-09 + 5e-12, -7.9240041453504e-06, -3.2590218667579e-09, -7.9240041453504e-06)).toThrow();
  });
  it('rejects an error exceeding both external comparison thresholds', () => {
    expect(() => checkComplex(7.9240041453504e-06 + 8.4e-12, 0, 7.9240041453504e-06, 0)).toThrow();
  });
});

describe('BSIM4 RSH AC', () => {
  for (const polarity of ['n', 'p'] as const) for (const mode of ['zero', 'drain', 'source', 'both'] as const) {
    it(`${polarity}-${mode}: matches ngspice-47 gain and currents and explicit resistors`, async () => {
      const result = await simulate(deck(polarity, mode));
      const external = await simulate(deck(polarity, mode, true));
      const rows = native[`${polarity}-${mode}`];
      const vectors = [result.ac!.voltage('d'), result.ac!.current('Vg'), result.ac!.current('Vdd')];
      const other = [external.ac!.voltage('d'), external.ac!.current('Vg'), external.ac!.current('Vdd')];
      expect(result.ac!.frequencies).toHaveLength(rows.length);
      for (const vector of [...vectors, ...other]) expect(vector).toHaveLength(rows.length);
      const errors = Array.from({ length: 3 }, () => ({ maxAbs: 0, maxAbsFrequency: 0, maxRel: 0, maxRelFrequency: 0 }));
      for (let j = 0; j < vectors.length; j++) for (let i = 0; i < rows.length; i++) {
        const index = i;
        expect(result.ac!.frequencies[index] / rows[i][0]).toBeCloseTo(1, 12);
        const complex = (v: { magnitude: number; phase: number }) => [v.magnitude * Math.cos(v.phase * Math.PI / 180), v.magnitude * Math.sin(v.phase * Math.PI / 180)];
        const [real, imag] = complex(vectors[j][index]);
        const [er, ei] = [rows[i][1 + 2 * j], rows[i][2 + 2 * j]];
        const abs = Math.hypot(real - er, imag - ei), rel = abs / Math.max(Math.hypot(er, ei), 1e-30);
        if (abs > errors[j].maxAbs) { errors[j].maxAbs = abs; errors[j].maxAbsFrequency = rows[i][0]; }
        if (rel > errors[j].maxRel) { errors[j].maxRel = rel; errors[j].maxRelFrequency = rows[i][0]; }
        // Existing BSIM4 AC bound, body-resistance.test.ts: 1e-12 absolute OR 1e-6 relative.
        checkComplex(real, imag, er, ei, `${polarity}-${mode} native vector ${j} at ${rows[i][0]} Hz`);
        const [xr, xi] = complex(other[j][index]);
        checkComplex(real, imag, xr, xi, `${polarity}-${mode} external vector ${j} at ${rows[i][0]} Hz`);
      }
      for (const name of ['d', 'g', 'vdd']) expect(result.dc!.voltage(name)).toBeCloseTo(external.dc!.voltage(name), 10);
      for (const name of ['Vg', 'Vdd']) expect(result.dc!.current(name)).toBeCloseTo(external.dc!.current(name), 10);
      console.info(`${polarity}-${mode}: ${JSON.stringify(errors)}`);
    });
  }
  it('continues rejecting RSH transient with a typed error', () => {
    expect(() => parse(deck('n', 'both').replace('.ac dec 1 10meg 1gig', '.tran 1n 10n')).compile()).toThrow(UnsupportedModelParameterError);
  });
});
