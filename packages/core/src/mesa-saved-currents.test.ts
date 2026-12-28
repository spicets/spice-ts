import { describe, expect, it } from 'vitest';
import { simulate } from './simulate.js';

// Self-authored MIT deck. ngspice-47 calls the currents cd/cg/cs; the
// requested id/ig/is names are spice-ts terminal-current aliases.
const circuit = `MESA terminal currents
VD vd 0 0
VG vg 0 -0.5
VS vs 0 0
VD1 vd d1 0
VG1 vg g1 0
VS1 vs s1 0
VD2 vd d2 0
VG2 vg g2 0
VS2 vs s2 0
Z1 d1 g1 s1 mod l=1u w=20u
Z2 d2 g2 s2 mod l=0.7u w=12u
.model mod nmf level=2
.options reltol=1e-10 abstol=1e-14 vntol=1e-12
.save @z1[id] @z1[ig] @z1[is] @z2[id] @z2[ig] @z2[is]
.dc VD 0.2 1 0.2
.end`;

// ngspice-47, run twice with `ngspice -b deck.cir`: replace .save with
// @z{1,2}[cd/cg/cs] and i(vd1/vg1/vs1/vd2/vg2/vs2), then append
// `.control`, `set numdgt=15`, `run`, `print` those vectors, `quit`, `.endc`.
// OP uses the same deck with .op and VD=0.2 or 1.0 instead of the sweep.
// Native source: https://github.com/ngspice/ngspice/tree/ngspice-47/src/spicelib/devices/mesa
// (mesaask.c, mesaload.c). Sensors have matching signs and values.
const reference = [
  [[5.821192614397086e-4,-2.81109931736549e-9,-5.82116450340391e-4], [7.831772667210580e-4,-4.05410789342364e-9,-7.83173212613165e-4], [8.637278720858787e-4,-5.98086982860828e-9,-8.63721891216050e-4], [9.190765185269108e-4,-8.92377952594513e-9,-9.19067594747385e-4], [9.678272783278322e-4,-1.33663628030713e-8,-9.67813911965029e-4]],
  [[4.517847992820541e-4,-1.18135771329350e-9,-4.51783617924341e-4], [5.667854109259865e-4,-1.70353731523793e-9,-5.66783707388671e-4], [6.134796510714615e-4,-2.51289332801548e-9,-6.13477138178134e-4], [6.485871433512211e-4,-3.74903140089696e-9,-6.48583394319820e-4], [6.810632761025436e-4,-5.61503237728993e-9,-6.81057661070166e-4]],
];

describe('MESA saved terminal currents', () => {
  it.each([0, 4])('matches native OP at sweep point %i and isolates repeated runs', async index => {
    const voltage = 0.2 + index * 0.2;
    const op = circuit.replace('VD vd 0 0', `VD vd 0 ${voltage}`).replace('.dc VD 0.2 1 0.2', '.op');
    const result = await simulate(op);
    for (const [device, points] of reference.entries()) {
      for (const [j, key] of ['id', 'ig', 'is'].entries()) {
        const actual = result.dc!.deviceVectors.get(`@z${device + 1}[${key}]`)![0];
        const expected = points[index][j];
        expect(Math.abs(actual - expected)).toBeLessThanOrEqual(1e-10 + 1e-4 * Math.abs(expected));
      }
    }
  });

  it('uses the physical terminal current when AG adds a channel correction', async () => {
    const op = circuit.replace('VD vd 0 0', 'VD vd 0 1').replace('nmf level=2', 'nmf level=2 ag=1').replace('.dc VD 0.2 1 0.2', '.op');
    const expected = [9.678159363548289e-4, -1.33663628030713e-8, -9.67802569992026e-4];
    const first = await simulate(op);
    await simulate(op.replace('VD vd 0 1', 'VD vd 0 0.2'));
    const second = await simulate(op);
    for (const [j, key] of ['id', 'ig', 'is'].entries()) {
      const a = first.dc!.deviceVectors.get(`@z1[${key}]`)![0];
      const b = second.dc!.deviceVectors.get(`@z1[${key}]`)![0];
      expect(Math.abs(a - expected[j])).toBeLessThanOrEqual(1e-10 + 1e-4 * Math.abs(expected[j]));
      expect(b).toBe(a);
    }
  });

  it('handles case-insensitive selected subcircuit currents without saving other vectors', async () => {
    const result = await simulate(`MESA subcircuit
VD d 0 1
VG g 0 -0.5
X1 d g cell
.subckt cell d g
Z1 d g 0 mod l=1u w=20u
.model mod nmf level=2
.ends
.save @X1.Z1[ID]
.op
.end`);
    expect(Number.isFinite(result.dc!.deviceVectors.get('@x1.z1[id]')?.[0])).toBe(true);
    expect(result.dc!.deviceVectors.has('@x1.z1[ig]')).toBe(false);
    expect(result.dc!.deviceVectors.has('@x1.z1[is]')).toBe(false);
  });

  it('rejects level-3 saved currents', async () => {
    await expect(simulate(circuit.replace('nmf level=2', 'nmf level=3'))).rejects.toThrow(/MESA level 3/);
  });

  it.each(['.tran 1n 2n', '.ac lin 2 1 2'])('rejects unsupported %s current saves', async analysis => {
    await expect(simulate(circuit.replace('.dc VD 0.2 1 0.2', analysis))).rejects.toThrow(/Unsupported saved device vector/);
  });

  it('saves two geometries at every sweep bias and matches native currents and sensors', async () => {
    const result = await simulate(circuit);
    const dc = result.dcSweep!;
    for (const [device, points] of reference.entries()) {
      for (const [i, expected] of points.entries()) {
        let sum = 0;
        for (const [j, key] of ['id', 'ig', 'is'].entries()) {
          const actual = dc.deviceVectors.get(`@z${device + 1}[${key}]`)![i];
          const sensor = dc.current(`v${['d', 'g', 's'][j]}${device + 1}`)[i];
          expect(Math.abs(actual - expected[j]), `${device}/${i}/${key}: ${actual} vs ${expected[j]}`).toBeLessThanOrEqual(1e-10 + 1e-4 * Math.abs(expected[j]));
          expect(Math.abs(actual - sensor)).toBeLessThanOrEqual(1e-10 + 1e-4 * Math.abs(sensor));
          sum += actual;
        }
        expect(Math.abs(sum)).toBeLessThanOrEqual(1e-10);
      }
    }
  });
});
