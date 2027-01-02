import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { BJT } from './bjt.js';


// Self-authored MIT decks. ngspice-47 oracle: run the identical deck with a
// control block executing its op/dc command and wrdata i(vc) i(vb) i(ve) i(vs).
// https://github.com/ngspice/ngspice/blob/ngspice-47/src/spicelib/devices/bjt/bjttemp.c
// https://github.com/ngspice/ngspice/blob/ngspice-47/COPYING (modified BSD).
const oracle = [
  {"name":"NPN--15-1-op","deck":"NPN--15-1-op\n.options temp=-15 reltol=1e-10 abstol=1e-15 vntol=1e-12 gmin=1e-12\nvc c 0 0\nvb b 0 0\nve e 0 0\nvs s 0 0.3\nq1 c b e s qm 2 M=3\n.model qm NPN (IS=1e-15 ISS=1e-10 NS=1.2 TNS1=0.002 TNS2=0.00002 SUBS=1)\n.op\n.end\n","values":{"vc":[4.787224159911002e-08],"vb":[0],"ve":[0],"vs":[-4.787224159911002e-08]}},
  {"name":"NPN--15-1-dc","deck":"NPN--15-1-dc\n.options temp=-15 reltol=1e-10 abstol=1e-15 vntol=1e-12 gmin=1e-12\nvc c 0 0\nvb b 0 0\nve e 0 0\nvs s 0 0.3\nq1 c b e s qm 2 M=3\n.model qm NPN (IS=1e-15 ISS=1e-10 NS=1.2 TNS1=0.002 TNS2=0.00002 SUBS=1)\n.dc vs -0.15 0.3 0.15\n.end\n","values":{"vc":[-8.020483456602144e-13,0,1.3034078110487825e-10,4.787224159910991e-08],"vb":[0,0,0,0],"ve":[0,0,0,0],"vs":[8.020483456602144e-13,0,-1.3034078110487825e-10,-4.787224159910991e-08]}},
  {"name":"NPN--15--1-op","deck":"NPN--15--1-op\n.options temp=-15 reltol=1e-10 abstol=1e-15 vntol=1e-12 gmin=1e-12\nvc c 0 0\nvb b 0 0\nve e 0 0\nvs s 0 -0.3\nq1 c b e s qm 2 M=3\n.model qm NPN (IS=1e-15 ISS=1e-10 NS=1.2 TNS1=0.002 TNS2=0.00002 SUBS=-1)\n.op\n.end\n","values":{"vc":[0],"vb":[-4.787224159911002e-08],"ve":[0],"vs":[4.787224159911002e-08]}},
  {"name":"NPN--15--1-dc","deck":"NPN--15--1-dc\n.options temp=-15 reltol=1e-10 abstol=1e-15 vntol=1e-12 gmin=1e-12\nvc c 0 0\nvb b 0 0\nve e 0 0\nvs s 0 -0.3\nq1 c b e s qm 2 M=3\n.model qm NPN (IS=1e-15 ISS=1e-10 NS=1.2 TNS1=0.002 TNS2=0.00002 SUBS=-1)\n.dc vs 0.15 -0.3 -0.15\n.end\n","values":{"vc":[0,0,0,0],"vb":[8.020483456602144e-13,0,-1.3034078110487825e-10,-4.787224159910991e-08],"ve":[0,0,0,0],"vs":[-8.020483456602144e-13,0,1.3034078110487825e-10,4.787224159910991e-08]}},
  {"name":"NPN-27-1-op","deck":"NPN-27-1-op\n.options temp=27 reltol=1e-10 abstol=1e-15 vntol=1e-12 gmin=1e-12\nvc c 0 0\nvb b 0 0\nve e 0 0\nvs s 0 0.3\nq1 c b e s qm 2 M=3\n.model qm NPN (IS=1e-15 ISS=1e-10 NS=1.2 TNS1=0.002 TNS2=0.00002 SUBS=1)\n.op\n.end\n","values":{"vc":[9.458918106062004e-06],"vb":[0],"ve":[0],"vs":[-9.458918106062004e-06]}},
  {"name":"NPN-27-1-dc","deck":"NPN-27-1-dc\n.options temp=27 reltol=1e-10 abstol=1e-15 vntol=1e-12 gmin=1e-12\nvc c 0 0\nvb b 0 0\nve e 0 0\nvs s 0 0.3\nq1 c b e s qm 2 M=3\n.model qm NPN (IS=1e-15 ISS=1e-10 NS=1.2 TNS1=0.002 TNS2=0.00002 SUBS=1)\n.dc vs -0.15 0.3 0.15\n.end\n","values":{"vc":[-5.933044642320666e-10,0,7.473776030264611e-08,9.458918106061974e-06],"vb":[0,0,0,0],"ve":[0,0,0,0],"vs":[5.933044642320666e-10,0,-7.473776030264611e-08,-9.458918106061974e-06]}},
  {"name":"NPN-27--1-op","deck":"NPN-27--1-op\n.options temp=27 reltol=1e-10 abstol=1e-15 vntol=1e-12 gmin=1e-12\nvc c 0 0\nvb b 0 0\nve e 0 0\nvs s 0 -0.3\nq1 c b e s qm 2 M=3\n.model qm NPN (IS=1e-15 ISS=1e-10 NS=1.2 TNS1=0.002 TNS2=0.00002 SUBS=-1)\n.op\n.end\n","values":{"vc":[0],"vb":[-9.458918106062004e-06],"ve":[0],"vs":[9.458918106062004e-06]}},
  {"name":"NPN-27--1-dc","deck":"NPN-27--1-dc\n.options temp=27 reltol=1e-10 abstol=1e-15 vntol=1e-12 gmin=1e-12\nvc c 0 0\nvb b 0 0\nve e 0 0\nvs s 0 -0.3\nq1 c b e s qm 2 M=3\n.model qm NPN (IS=1e-15 ISS=1e-10 NS=1.2 TNS1=0.002 TNS2=0.00002 SUBS=-1)\n.dc vs 0.15 -0.3 -0.15\n.end\n","values":{"vc":[0,0,0,0],"vb":[5.933044642320666e-10,0,-7.473776030264611e-08,-9.458918106061974e-06],"ve":[0,0,0,0],"vs":[-5.933044642320666e-10,0,7.473776030264611e-08,9.458918106061974e-06]}},
  {"name":"NPN-85-1-op","deck":"NPN-85-1-op\n.options temp=85 reltol=1e-10 abstol=1e-15 vntol=1e-12 gmin=1e-12\nvc c 0 0\nvb b 0 0\nve e 0 0\nvs s 0 0.3\nq1 c b e s qm 2 M=3\n.model qm NPN (IS=1e-15 ISS=1e-10 NS=1.2 TNS1=0.002 TNS2=0.00002 SUBS=1)\n.op\n.end\n","values":{"vc":[0.0009981030743810716],"vb":[0],"ve":[0],"vs":[-0.0009981030743810716]}},
  {"name":"NPN-85-1-dc","deck":"NPN-85-1-dc\n.options temp=85 reltol=1e-10 abstol=1e-15 vntol=1e-12 gmin=1e-12\nvc c 0 0\nvb b 0 0\nve e 0 0\nvs s 0 0.3\nq1 c b e s qm 2 M=3\n.model qm NPN (IS=1e-15 ISS=1e-10 NS=1.2 TNS1=0.002 TNS2=0.00002 SUBS=1)\n.dc vs -0.15 0.3 0.15\n.end\n","values":{"vc":[-1.0275462525827798e-06,0,3.15297460302197e-05,0.000998103074381071],"vb":[0,0,0,0],"ve":[0,0,0,0],"vs":[1.0275462525827798e-06,0,-3.15297460302197e-05,-0.000998103074381071]}},
  {"name":"NPN-85--1-op","deck":"NPN-85--1-op\n.options temp=85 reltol=1e-10 abstol=1e-15 vntol=1e-12 gmin=1e-12\nvc c 0 0\nvb b 0 0\nve e 0 0\nvs s 0 -0.3\nq1 c b e s qm 2 M=3\n.model qm NPN (IS=1e-15 ISS=1e-10 NS=1.2 TNS1=0.002 TNS2=0.00002 SUBS=-1)\n.op\n.end\n","values":{"vc":[0],"vb":[-0.0009981030743810716],"ve":[0],"vs":[0.0009981030743810716]}},
  {"name":"NPN-85--1-dc","deck":"NPN-85--1-dc\n.options temp=85 reltol=1e-10 abstol=1e-15 vntol=1e-12 gmin=1e-12\nvc c 0 0\nvb b 0 0\nve e 0 0\nvs s 0 -0.3\nq1 c b e s qm 2 M=3\n.model qm NPN (IS=1e-15 ISS=1e-10 NS=1.2 TNS1=0.002 TNS2=0.00002 SUBS=-1)\n.dc vs 0.15 -0.3 -0.15\n.end\n","values":{"vc":[0,0,0,0],"vb":[1.0275462525827798e-06,0,-3.15297460302197e-05,-0.000998103074381071],"ve":[0,0,0,0],"vs":[-1.0275462525827798e-06,0,3.15297460302197e-05,0.000998103074381071]}},
  {"name":"PNP--15-1-op","deck":"PNP--15-1-op\n.options temp=-15 reltol=1e-10 abstol=1e-15 vntol=1e-12 gmin=1e-12\nvc c 0 0\nvb b 0 0\nve e 0 0\nvs s 0 -0.3\nq1 c b e s qm 2 M=3\n.model qm PNP (IS=1e-15 ISS=1e-10 NS=1.2 TNS1=0.002 TNS2=0.00002 SUBS=1)\n.op\n.end\n","values":{"vc":[-4.787224159911002e-08],"vb":[0],"ve":[0],"vs":[4.787224159911002e-08]}},
  {"name":"PNP--15-1-dc","deck":"PNP--15-1-dc\n.options temp=-15 reltol=1e-10 abstol=1e-15 vntol=1e-12 gmin=1e-12\nvc c 0 0\nvb b 0 0\nve e 0 0\nvs s 0 -0.3\nq1 c b e s qm 2 M=3\n.model qm PNP (IS=1e-15 ISS=1e-10 NS=1.2 TNS1=0.002 TNS2=0.00002 SUBS=1)\n.dc vs 0.15 -0.3 -0.15\n.end\n","values":{"vc":[8.020483456602144e-13,0,-1.3034078110487825e-10,-4.787224159910991e-08],"vb":[0,0,0,0],"ve":[0,0,0,0],"vs":[-8.020483456602144e-13,0,1.3034078110487825e-10,4.787224159910991e-08]}},
  {"name":"PNP--15--1-op","deck":"PNP--15--1-op\n.options temp=-15 reltol=1e-10 abstol=1e-15 vntol=1e-12 gmin=1e-12\nvc c 0 0\nvb b 0 0\nve e 0 0\nvs s 0 0.3\nq1 c b e s qm 2 M=3\n.model qm PNP (IS=1e-15 ISS=1e-10 NS=1.2 TNS1=0.002 TNS2=0.00002 SUBS=-1)\n.op\n.end\n","values":{"vc":[0],"vb":[4.787224159911002e-08],"ve":[0],"vs":[-4.787224159911002e-08]}},
  {"name":"PNP--15--1-dc","deck":"PNP--15--1-dc\n.options temp=-15 reltol=1e-10 abstol=1e-15 vntol=1e-12 gmin=1e-12\nvc c 0 0\nvb b 0 0\nve e 0 0\nvs s 0 0.3\nq1 c b e s qm 2 M=3\n.model qm PNP (IS=1e-15 ISS=1e-10 NS=1.2 TNS1=0.002 TNS2=0.00002 SUBS=-1)\n.dc vs -0.15 0.3 0.15\n.end\n","values":{"vc":[0,0,0,0],"vb":[-8.020483456602144e-13,0,1.3034078110487825e-10,4.787224159910991e-08],"ve":[0,0,0,0],"vs":[8.020483456602144e-13,0,-1.3034078110487825e-10,-4.787224159910991e-08]}},
  {"name":"PNP-27-1-op","deck":"PNP-27-1-op\n.options temp=27 reltol=1e-10 abstol=1e-15 vntol=1e-12 gmin=1e-12\nvc c 0 0\nvb b 0 0\nve e 0 0\nvs s 0 -0.3\nq1 c b e s qm 2 M=3\n.model qm PNP (IS=1e-15 ISS=1e-10 NS=1.2 TNS1=0.002 TNS2=0.00002 SUBS=1)\n.op\n.end\n","values":{"vc":[-9.458918106062004e-06],"vb":[0],"ve":[0],"vs":[9.458918106062004e-06]}},
  {"name":"PNP-27-1-dc","deck":"PNP-27-1-dc\n.options temp=27 reltol=1e-10 abstol=1e-15 vntol=1e-12 gmin=1e-12\nvc c 0 0\nvb b 0 0\nve e 0 0\nvs s 0 -0.3\nq1 c b e s qm 2 M=3\n.model qm PNP (IS=1e-15 ISS=1e-10 NS=1.2 TNS1=0.002 TNS2=0.00002 SUBS=1)\n.dc vs 0.15 -0.3 -0.15\n.end\n","values":{"vc":[5.933044642320666e-10,0,-7.473776030264611e-08,-9.458918106061974e-06],"vb":[0,0,0,0],"ve":[0,0,0,0],"vs":[-5.933044642320666e-10,0,7.473776030264611e-08,9.458918106061974e-06]}},
  {"name":"PNP-27--1-op","deck":"PNP-27--1-op\n.options temp=27 reltol=1e-10 abstol=1e-15 vntol=1e-12 gmin=1e-12\nvc c 0 0\nvb b 0 0\nve e 0 0\nvs s 0 0.3\nq1 c b e s qm 2 M=3\n.model qm PNP (IS=1e-15 ISS=1e-10 NS=1.2 TNS1=0.002 TNS2=0.00002 SUBS=-1)\n.op\n.end\n","values":{"vc":[0],"vb":[9.458918106062004e-06],"ve":[0],"vs":[-9.458918106062004e-06]}},
  {"name":"PNP-27--1-dc","deck":"PNP-27--1-dc\n.options temp=27 reltol=1e-10 abstol=1e-15 vntol=1e-12 gmin=1e-12\nvc c 0 0\nvb b 0 0\nve e 0 0\nvs s 0 0.3\nq1 c b e s qm 2 M=3\n.model qm PNP (IS=1e-15 ISS=1e-10 NS=1.2 TNS1=0.002 TNS2=0.00002 SUBS=-1)\n.dc vs -0.15 0.3 0.15\n.end\n","values":{"vc":[0,0,0,0],"vb":[-5.933044642320666e-10,0,7.473776030264611e-08,9.458918106061974e-06],"ve":[0,0,0,0],"vs":[5.933044642320666e-10,0,-7.473776030264611e-08,-9.458918106061974e-06]}},
  {"name":"PNP-85-1-op","deck":"PNP-85-1-op\n.options temp=85 reltol=1e-10 abstol=1e-15 vntol=1e-12 gmin=1e-12\nvc c 0 0\nvb b 0 0\nve e 0 0\nvs s 0 -0.3\nq1 c b e s qm 2 M=3\n.model qm PNP (IS=1e-15 ISS=1e-10 NS=1.2 TNS1=0.002 TNS2=0.00002 SUBS=1)\n.op\n.end\n","values":{"vc":[-0.0009981030743810716],"vb":[0],"ve":[0],"vs":[0.0009981030743810716]}},
  {"name":"PNP-85-1-dc","deck":"PNP-85-1-dc\n.options temp=85 reltol=1e-10 abstol=1e-15 vntol=1e-12 gmin=1e-12\nvc c 0 0\nvb b 0 0\nve e 0 0\nvs s 0 -0.3\nq1 c b e s qm 2 M=3\n.model qm PNP (IS=1e-15 ISS=1e-10 NS=1.2 TNS1=0.002 TNS2=0.00002 SUBS=1)\n.dc vs 0.15 -0.3 -0.15\n.end\n","values":{"vc":[1.0275462525827798e-06,0,-3.15297460302197e-05,-0.000998103074381071],"vb":[0,0,0,0],"ve":[0,0,0,0],"vs":[-1.0275462525827798e-06,0,3.15297460302197e-05,0.000998103074381071]}},
  {"name":"PNP-85--1-op","deck":"PNP-85--1-op\n.options temp=85 reltol=1e-10 abstol=1e-15 vntol=1e-12 gmin=1e-12\nvc c 0 0\nvb b 0 0\nve e 0 0\nvs s 0 0.3\nq1 c b e s qm 2 M=3\n.model qm PNP (IS=1e-15 ISS=1e-10 NS=1.2 TNS1=0.002 TNS2=0.00002 SUBS=-1)\n.op\n.end\n","values":{"vc":[0],"vb":[0.0009981030743810716],"ve":[0],"vs":[-0.0009981030743810716]}},
  {"name":"PNP-85--1-dc","deck":"PNP-85--1-dc\n.options temp=85 reltol=1e-10 abstol=1e-15 vntol=1e-12 gmin=1e-12\nvc c 0 0\nvb b 0 0\nve e 0 0\nvs s 0 0.3\nq1 c b e s qm 2 M=3\n.model qm PNP (IS=1e-15 ISS=1e-10 NS=1.2 TNS1=0.002 TNS2=0.00002 SUBS=-1)\n.dc vs -0.15 0.3 0.15\n.end\n","values":{"vc":[0,0,0,0],"vb":[-1.0275462525827798e-06,0,3.15297460302197e-05,0.000998103074381071],"ve":[0,0,0,0],"vs":[1.0275462525827798e-06,0,-3.15297460302197e-05,-0.000998103074381071]}}
];

describe('BJT substrate emission temperature coefficients #3174', () => {
  it('recomputes the quadratic substrate emission from nominal per instance', () => {
    const model = { NS: 1.3, TNS1: 0.002, TNS2: 0.00003 };
    const device = new BJT('Q1', [0, 1, -1], model);
    const other = new BJT('Q2', [0, 1, -1], model);
    device.setTemperature(85);
    expect(device.params.NS).toBeCloseTo(1.3 * (1 + 0.002 * 58 + 0.00003 * 58 ** 2), 14);
    expect(other.params.NS).toBe(1.3);
    const warm = { ...device.params };
    device.setTemperature(-15);
    device.setTemperature(85);
    expect(device.params).toEqual(warm);
    device.setTemperature(27);
    expect(device.params.NS).toBe(1.3);
  });

  it('rejects invalid effective substrate emission without changing state', () => {
    const device = new BJT('Q1', [0, 1, -1], { TNS1: -0.02 });
    const before = { ...device.params };
    expect(() => device.setTemperature(85)).toThrowError(expect.objectContaining({ code: 'INVALID_CIRCUIT' }));
    expect(device.getTemperature()).toBe(27);
    expect(device.params).toEqual(before);
  });
  it('matches ngspice-47 OP and DC terminal currents for identical decks', async () => {
    const absolute: number[] = [];
    const relative: number[] = [];
    const losses: string[] = [];
    for (const { name, deck, values } of oracle) {
      try {
        const result = await simulate(deck);
        for (const [source, expected] of Object.entries(values)) {
          const actual = result.dcSweep ? Array.from(result.dcSweep.current(source)) : [result.dc!.current(source)];
          expect(actual).toHaveLength(expected.length);
          expected.forEach((reference, i) => {
            const error = Math.abs(actual[i] - reference);
            const rel = error / Math.max(Math.abs(reference), 1e-30);
            absolute.push(error);
            relative.push(rel);
            if (!Number.isFinite(error) || error > 1e-12 + 2e-5 * Math.abs(reference)) {
              losses.push(`${name} ${source}[${i}]: actual=${actual[i]} reference=${reference} abs=${error} rel=${rel}`);
            }
          });
        }
      } catch (error) { losses.push(`${name}: ${String(error)}`); }
    }
    const rms = (values: number[]) => Math.sqrt(values.reduce((sum, value) => sum + value * value, 0) / values.length);
    console.info('BJT #3174 ngspice comparison', { points: absolute.length, maxAbsolute: Math.max(...absolute), rmsAbsolute: rms(absolute), maxRelative: Math.max(...relative), rmsRelative: rms(relative), losses });
    expect(losses).toEqual([]);
  });

  it.each(['TNS1', 'TNS2'])('rejects non-finite effective %s', coefficient => {
    const device = new BJT('Q1', [0, 1, -1], { [coefficient]: Number.MAX_VALUE });
    expect(() => device.setTemperature(85)).toThrowError(expect.objectContaining({ code: 'INVALID_CIRCUIT' }));
  });

  it.each(['TNS1', 'TNS2'])('applies %s independently while defaulting the other to zero', coefficient => {
    const device = new BJT('Q1', [0, 1, -1], { NS: 1.3, [coefficient]: 0.00001 });
    device.setTemperature(85);
    const factor = coefficient === 'TNS1' ? 58 : 58 ** 2;
    expect(device.params.NS).toBeCloseTo(1.3 * (1 + 0.00001 * factor), 14);
  });

  it('changes forward substrate current without changing multiplier scaling', async () => {
    const deck = oracle.find(entry => entry.name === 'NPN-85-1-op')!.deck;
    const without = deck.replace('TNS1=0.002 TNS2=0.00002 ', '');
    const current = async (input: string) => (await simulate(input)).dc!.current('vs');
    const scaled = await current(deck) - await current(without);
    const unit = await current(deck.replace('2 M=3', '2 M=1')) - await current(without.replace('2 M=3', '2 M=1'));
    expect(Math.abs(scaled)).toBeGreaterThan(1e-10);
    expect(Math.abs(scaled - 3 * unit)).toBeLessThan(1e-12);
  });

});