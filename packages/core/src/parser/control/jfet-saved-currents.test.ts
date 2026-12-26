import { describe, expect, it } from 'vitest';
import { simulate } from '../../simulate.js';

// Self-authored MIT test deck. Positive sweep crosses reverse drain/source bias.
const deck = `JFET saved terminal currents
VD d 0 0
VG g 0 0.3
J1 d g 0 JM 2 M=3
.model JM NJF (VTO=-2 BETA=0.001 IS=1e-10)
.options reltol=1e-10 abstol=1e-14 vntol=1e-12
.save @j1[id] @j1[ig] @j1[is]
.dc VD -1 1 0.5
.end`;

describe('JFET saved currents', () => {
  it.each([
    ['NJF', 0.1, [
      [-1.60177442354471e-1, 1.491374704122739e-1, 1.103997194219751e-2],
      [-5.34537452340752e-3, 6.540258121001227e-5, 5.279971942197511e-3],
      [-2.80578024906466e-8, 5.611560498129326e-8, -2.80578024906466e-8],
      [4.800000586343875e-3, 2.747145861519337e-8, -4.80002805780249e-3],
      [9.120000600383107e-3, 2.745741938414836e-8, -9.12002805780249e-3],
    ]],
    ['PJF', -0.1, [
      [9.120000600383107e-3, 2.745741938414836e-8, -9.12002805780249e-3],
      [4.800000586343875e-3, 2.747145861519337e-8, -4.80002805780249e-3],
      [-2.80578024906466e-8, 5.611560498129326e-8, -2.80578024906466e-8],
      [-5.34537452340752e-3, 6.540258121001227e-5, 5.279971942197511e-3],
      [-1.60177442354471e-1, 1.491374704122739e-1, 1.103997194219751e-2],
    ]],
  ] as const)('matches ngspice-47 %s for every DC point', async (type, vg, reference) => {
    // MIT-authored identical deck, ngspice-47: run; set numdgt=15; print all three vectors.
    const circuit = `JFET saved terminal currents ${type}
VD d 0 0
VG g 0 ${vg}
J1 d g 0 JM 2 M=3
.model JM ${type} (VTO=-2 BETA=0.001 IS=1e-10)
.options reltol=1e-10 abstol=1e-14 vntol=1e-12
.save @j1[id] @j1[ig] @j1[is]
.dc VD -0.4 0.4 0.2
.control
set numdgt=15
run
print @j1[id] @j1[ig] @j1[is]
.endc
.end`;
    const result = await simulate(circuit);
    const vectors = ['id', 'ig', 'is'].map(key => result.control!.runs[0].result.dcSweep!.deviceVectors.get(`@j1[${key}]`)!);
    for (const [i, expected] of reference.entries()) {
      for (const [j, value] of expected.entries()) {
        expect(Math.abs(vectors[j][i] - value)).toBeLessThanOrEqual(1e-12 + 1e-6 * Math.abs(value));
      }
      expect(Math.abs(vectors[0][i] + vectors[1][i] + vectors[2][i])).toBeLessThanOrEqual(1e-12);
    }
  });

  it('retains DC plot currents after another run and reads OP currents', async () => {
    const result = await simulate(`JFET retained plots
VD d 0 0.2
VG g 0 0.1
J1 d g 0 JM 2 M=3
.model JM NJF (VTO=-2 BETA=0.001 IS=1e-10)
.control
save all @j1[id] @j1[ig] @j1[is]
dc vd -0.4 0.4 0.2
let old = @j1[id]
dc vd 0.6 1 0.2
setplot dc1
let residual = vecmax(abs(old - @j1[id]))
echo residual $&residual
op
let opid = @j1[id]
let opig = @j1[ig]
let opis = @j1[is]
echo currents $&opid $&opig $&opis
.endc
.end`);
    expect(result.control!.output[0]).toBe('residual 0');
    const values = result.control!.output[1].split(' ').slice(1).map(Number);
    expect(values).toHaveLength(3);
    expect(Math.abs(values[0] + values[1] + values[2])).toBeLessThan(1e-8);
    expect(values[1]).toBeGreaterThan(0);
    expect(result.control!.runs[0].result.dcSweep!.deviceVectors.get('@j1[id]')).toHaveLength(5);
  });

  it('saves OP values through the public result', async () => {
    const result = await simulate(`JFET operating point
VD d 0 0.2
VG g 0 0.1
J1 d g 0 JM 2 M=3
.model JM NJF (VTO=-2 BETA=0.001 IS=1e-10)
.save @j1[id] @j1[ig] @j1[is]
.op
.end`);
    const vectors = ['id', 'ig', 'is'].map(key => result.dc!.deviceVectors.get(`@j1[${key}]`)![0]);
    const expected = [4.800000586343875e-3, 2.747145861519337e-8, -4.80002805780249e-3];
    for (const [i, value] of expected.entries()) {
      expect(Math.abs(vectors[i] - value)).toBeLessThanOrEqual(1e-12 + 1e-6 * Math.abs(value));
    }
    expect(Math.abs(vectors[0] + vectors[1] + vectors[2])).toBeLessThanOrEqual(1e-12);
  });

  it.each(['.model JM NJF (level=2)\n.dc VD 0 1 0.5', '.model JM NJF\n.tran 1n 2n'])
  ('rejects unsupported JFET saved forms %s', async directives => {
    await expect(simulate(`unsupported JFET saved current
VD d 0 0.2
VG g 0 0
J1 d g 0 JM
.save @j1[id]
${directives}
.end`)).rejects.toThrow(/Unsupported saved device vector/i);
  });

  it('saves all terminal currents in a public DC sweep', async () => {
    const result = await simulate(deck);
    for (const key of ['id', 'ig', 'is']) {
      expect(result.dcSweep!.deviceVectors.get(`@j1[${key}]`)).toHaveLength(5);
    }
    // ngspice-47, identical deck, first point (-1 V).
    const expected = [-4.03908878897011e12, 4.039088788970072e12, 3.369140625e-2];
    for (const [i, key] of ['id', 'ig', 'is'].entries()) {
      const actual = result.dcSweep!.deviceVectors.get(`@j1[${key}]`)![0];
      expect(Math.abs(actual - expected[i])).toBeLessThanOrEqual(1e-12 + 1e-6 * Math.abs(expected[i]));
    }
  });
});
