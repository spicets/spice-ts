import { describe, expect, it } from 'vitest';
import { simulate } from './simulate.js';
import { InvalidCircuitError } from './errors.js';

// Self-authored MIT deck from #3077. ngspice-47, numdgt=16, two identical runs.
const deck = `MESA SP self authored MIT
V1 in 0 dc -0.5 ac 1 portnum 1 z0 50
V2 out 0 dc 1 ac 0 portnum 2 z0 50
R1 in gate 1000
R2 out 0 1000
C1 gate out 20p
Z1 out gate 0 mod L=1u W=20u
.model mod nmf level=2 rd=0 rs=0 rg=0
.options reltol=1e-10 abstol=1e-16 vntol=1e-12
.sp dec 2 1k 100k 0
.end`;

const reference: Record<string, number[][]> = {
  "S_1_1": [[1.0000008703703096, -1.382525459084746e-05], [1.0000008515723975, -4.371928475820175e-05], [1.0000006635937035, -0.0001382522335193091], [0.9999987838492371, -0.000437182969174169], [0.9999799906509992, -0.001382210017303433]],
  "S_1_2": [[-7.79224287355628e-07, 1.1832417361196052e-05], [-7.631355226403944e-07, 3.741738140080001e-05], [-6.022482390228844e-07, 0.00011832390624419019], [1.006588244498211e-06, 0.0003741653592721359], [1.7091318642997628e-05, 0.0011829717556751428]],
  "S_2_1": [[-0.1985300348291428, 4.18262058466526e-05], [-0.1985299779583992, 0.0001322660491888597], [-0.1985294092522479, 0.00041826111337197214], [-0.1985237223192358, 0.0013226306059946854], [-0.1984668658361611, 0.004181666254801965]],
  "S_2_2": [[0.8830344350326964, -3.580553084109955e-05], [0.88303438635814, -0.0001132270070353384], [0.8830338996136776, -0.0003580544995230711], [0.8830290322790307, -0.001132244491601933], [0.8829803699281035, -0.003579736291865173]],
  "Y_1_1": [[-7.88533874247879e-09, 1.2577726387939924e-07], [-7.74296060439213e-09, 3.977425750935198e-07], [-6.319181478016091e-09, 1.2577706689397722e-06], [7.91838681409586e-09, 3.977363459570981e-06], [1.5027177517446733e-07, 1.2575737146720637e-05]],
  "Y_1_2": [[8.279438428940184e-09, -1.256736759881962e-07], [8.137177553253609e-09, -3.974150014659433e-07], [6.714571024399285e-09, -1.256734791650078e-06], [-7.511271466518128e-09, -3.974087774597264e-06], [-1.497474201336116e-07, -1.256537999590361e-05]],
  "Y_2_1": [[0.002108617387177004, -3.908866688564479e-07], [0.0021086169446986624, -1.236092004591269e-06], [0.00210861251992217, -3.908860566712798e-06], [0.0021085682728502267, -1.236072645874832e-05], [0.0021081258714172597, -3.908248478365136e-05]],
  "Y_2_2": [[0.001242310220300413, 3.9066829287583264e-07], [0.001242310662414339, 1.2354014392511945e-06], [0.0012423150835466621, 3.906676811948491e-06], [0.0012423592941775204, 1.2353820964782478e-05], [0.0012428013312566265, 3.906065227705778e-05]],
  "Z_1_1": [[-189081.564608961, -2936855.520126731], [-17811.70936601549, -932226.1665048996], [-613.4755487977376, -294907.2846053594], [1107.0633069463458, -93261.39903356449], [1279.1243502983514, -29491.9562393775]],
  "Z_1_2": [[298.35627961869056, 0.3512655873036913], [298.3357941757959, 0.11147361728287025], [298.33373710951975, 0.03518137200926788], [298.3335313170621, 0.01086322993135375], [298.3335107344178, 0.0026051119350696964]],
  "Z_2_1": [[323426.46601695917, 4984668.281920958], [32733.44103419614, 1582249.5085986948], [3543.2101812753576, 500540.451132918], [622.9727357115164, 158290.77467244014], [330.9368423902778, 50056.12653557926]],
  "Z_2_2": [[298.5408836958178, -0.5962211997587317], [298.5756532432852, -0.1892807228351074], [298.5791446621693, -0.05996153693132751], [298.57949394905086, -0.01922495368704072], [298.57952887664817, -0.006910327837265149]]
};
const control = (text: string) => text.replace('.sp dec 2 1k 100k 0', '.control\nsp dec 2 1k 100k 0\nop\n.endc');

describe('bounded noiseless MESA SP', () => {
  it.each(['top-level', 'retained control'])('matches ngspice-47 S/Y/Z in %s', async mode => {
    const result = await simulate(mode === 'top-level' ? deck : control(deck));
    const sp = mode === 'top-level' ? result.sParameters! : result.control!.runs[0].result.sParameters!;
    expect(sp.frequencies).toHaveLength(5);
    for (const [name, rows] of Object.entries(reference)) {
      const vector = sp.vector(name);
      expect(vector).toHaveLength(5);
      for (let i = 0; i < rows.length; i++) {
        for (const [actual, expected] of [[vector[i].real, rows[i][0]], [vector[i].imaginary, rows[i][1]]]) {
          expect(Math.abs(actual - expected), `${mode} ${name}[${i}] ${actual} vs ${expected}`)
            .toBeLessThanOrEqual(1e-12 + 1e-6 * Math.abs(expected));
        }
      }
    }
  });

  it.each(['level=1', 'level=3', 'rd=1', 'rs=1', 'rg=1'])('rejects unsupported %s in top-level and control SP', async param => {
    const modified = param === 'level=1'
      ? deck.replace('level=2 rd=0 rs=0 rg=0', 'level=1').replace(' L=1u W=20u', '')
      : deck.replace(param.startsWith('level') ? 'level=2' : `${param.slice(0, 2)}=0`, param);
    for (const text of [modified, control(modified)]) await expect(simulate(text)).rejects.toBeInstanceOf(InvalidCircuitError);
  });

  it.each(['top-level', 'control'])('supports MESA SP noise for %s', async mode => {
    const text = mode === 'control' ? control(deck).replace('sp dec 2 1k 100k 0', 'sp dec 2 1k 100k 1') : deck.replace('.sp dec 2 1k 100k 0', '.sp dec 2 1k 100k 1');
    const result = await simulate(text);
    const sp = mode === 'control' ? result.control!.runs[0].result.sParameters! : result.sParameters!;
    expect(sp.vector('Cy_2_2')[0].real).toBeGreaterThan(0);
  });
});
