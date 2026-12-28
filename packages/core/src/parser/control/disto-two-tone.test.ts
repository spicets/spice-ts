import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { simulate } from '../../simulate.js';

// Self-authored MIT decks. Reference: locally installed ngspice-47; exact build
// commit unknown. Upstream tag: https://github.com/ngspice/ngspice/tree/a80f6e3e95d51534905b1f23410a951802666656
// `ngspice -b <fixture>`, set numdgt=16. Matched diode complex voltage/current:
// 18 points, max relative error 5.748144e-8, RMS 4.759653e-8; linear 18
// points, max/RMS absolute error 0. Currents are the printed voltages / 1000.
// spice-ts print is ignored; the raw writer verifies the retained vectors.
// Absolute floors: 1e-18 V and 1e-21 A; above them complex relative error <1%.
const products = ['f1+f2', 'f1-f2', '2f1-f2'] as const;
const diodeReference = [
  [[-2.089550683767371e-4, 6.4654533945574296e-9], [-2.089550678612765e-4, 1.3823403603438297e-8], [-2.089550636362923e-4, 3.7091284709590406e-8]],
  [[-2.089550685024887e-4, 3.402870208698991e-10], [-2.089550682589377e-4, 7.698237246637462e-9], [-2.089550648938076e-4, 3.096611852165651e-8]],
  [[6.056777934386886e-6, -1.921254305658933e-10], [6.056777851908669e-6, -9.474500181741766e-10], [6.056776889854153e-6, -3.335995853936e-9]],
];
const fixture = (name: string) => readFileSync(new URL(`./fixtures/disto-two-tone/${name}.cir`, import.meta.url), 'utf8');
const circuit = (name: string) => fixture(name).split('.control')[0];
const deck = (name: string, commands: string) => `${circuit(name)}.control\n${commands}\n.endc\n.end`;
const complex = (text: string) => text.trim().split(',').map(Number);
function rows(raw: string): number[][][] {
  const lines = raw.split('Values:\n')[1].trim().split('\n');
  return Array.from({ length: 3 }, (_, i) => [
    complex(lines[4 * i].replace(/^\d+\s+/, '')),
    complex(lines[4 * i + 2]), complex(lines[4 * i + 3]),
  ]);
}

describe('two-tone control distortion', () => {
  it('rejects an oversized two-tone sweep with a structured resource limit', async () => {
    for (const command of ['disto dec 100000 1k 10k 0.9', 'disto dec 1000000000 1k 10k 0.9']) {
      await expect(simulate(deck('linear', command))).rejects.toMatchObject({
        apiError: { code: 'RESOURCE_LIMIT', phase: 'solve', details: { limit: 'maxResultPoints', configured: 100000, observed: 100001 } },
      });
    }
    await expect(simulate(`${circuit('linear')}.disto dec 1000000000 1k 10k 0.9\n.end`)).rejects.toMatchObject({
      apiError: { code: 'RESOURCE_LIMIT', details: { limit: 'maxResultPoints' } },
    });
  });


  it.each(['diode', 'linear'])('retains three %s product plots with matching dot-card and ngspice vectors', async name => {
    const dot = (await simulate(`${circuit(name)}.disto dec 2 1k 10k 0.9\n.end`)).distortion!;
    const control = await simulate(deck(name, `disto dec 2 1k 10k 0.9
echo $curplot
write third.raw frequency v(out) i(v1)
setplot previous
echo $curplot
write second.raw frequency v(out) i(v1)
setplot previous
echo $curplot
write first.raw frequency v(out) i(v1)`));
    expect(control.control!.output).toEqual(['disto3', 'disto2', 'disto1']);
    expect(control.control!.runs).toHaveLength(1);
    expect(control.control!.runs[0].plot).toBe('disto1');
    const distortion = control.control!.runs[0].result.distortion!;
    expect(distortion.products).toEqual(products);
    for (let p = 0; p < products.length; p++) {
      const product = products[p];
      const file = control.control!.files![2 - p];
      expect(file.contents).toContain(`Plotname: disto${p + 1}`);
      const points = rows(file.contents);
      expect(points).toHaveLength(3);
      expect(distortion.voltage('out', product)).toEqual(dot.voltage('out', product));
      expect(distortion.current('v1', product)).toEqual(dot.current('v1', product));
      points.forEach(([frequency, voltage, current], i) => {
        expect(frequency[0]).toBeCloseTo(dot.frequencies[i], 9);
        expect(frequency[1]).toBe(0);
        for (const [actual, result, floor, factor] of [
          [voltage, dot.voltage('out', product)[i], 1e-18, 1],
          [current, dot.current('v1', product)[i], 1e-21, 0.001],
        ] as const) {
          expect(actual).toEqual([result.real, result.imaginary]);
          const ref = name === 'diode' ? diodeReference[p][i] : [0, 0];
          const reference = [ref[0] * factor, ref[1] * factor];
          const error = Math.hypot(actual[0] - reference[0], actual[1] - reference[1]);
          const magnitude = Math.hypot(...reference as [number, number]);
          if (magnitude > floor) expect(error / magnitude).toBeLessThan(0.01);
          else expect(error).toBeLessThanOrEqual(floor);
        }
      });
    }
  });

  it('keeps old plots selectable after a rerun', async () => {
    const result = await simulate(deck('diode', `disto dec 2 1k 10k 0.9
setplot disto1
write before.raw frequency v(out) i(v1)
disto dec 2 1k 10k 0.9
echo $curplot
setplot disto1
echo $curplot
write after.raw frequency v(out) i(v1)`));
    expect(result.control!.output).toEqual(['disto6', 'disto1']);
    expect(result.control!.runs.map(run => run.plot)).toEqual(['disto1', 'disto4']);
    expect(result.control!.files![0].contents).toEqual(result.control!.files![1].contents);
  });

  it('rejects invalid ratios and missing excitations with structured errors', async () => {
    for (const command of ['disto dec 2 1k 10k 0', 'disto dec 2 1k 10k 1', 'disto dec 2 1k 10k -0.2']) {
      await expect(simulate(deck('diode', command))).rejects.toMatchObject({ code: expect.any(String) });
    }
    for (const source of [
      'V1 in 0 DC 0.6 DISTOF1 0.01',
      'V1 in 0 DC 0.6 DISTOF2 0.01',
    ]) {
      const text = deck('diode', 'disto dec 2 1k 10k 0.9').replace('V1 in 0 DC 0.6 DISTOF1 0.01 DISTOF2 0.01', source);
      await expect(simulate(text)).rejects.toMatchObject({ code: expect.any(String) });
    }
  });

  it.each(['DISTOF1', 'DISTOF2'])('accepts an extra %s source in control distortion', async tone => {
    const source = `V1 in 0 DC 0.6 DISTOF1 0.01 DISTOF2 0.01\nI2 out 0 ${tone} 0.01`;
    const text = deck('diode', 'disto dec 2 1k 10k 0.9').replace('V1 in 0 DC 0.6 DISTOF1 0.01 DISTOF2 0.01', source);
    const result = await simulate(text);
    const distortion = result.control!.runs[0].result.distortion!;
    expect(distortion.products).toEqual(products);
    for (const product of products) {
      const values = distortion.voltage('out', product);
      expect(values).toHaveLength(3);
      expect(values.every(value => Number.isFinite(value.real) && Number.isFinite(value.imaginary))).toBe(true);
      expect(values.some(value => Math.hypot(value.real, value.imaginary) > 0)).toBe(true);
    }
  });
});
