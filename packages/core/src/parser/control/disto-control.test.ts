import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { simulate } from '../../simulate.js';
import { UnsupportedControlCommandError } from './errors.js';

const fixture = readFileSync(new URL('./fixtures/disto/single-tone.cir', import.meta.url), 'utf8');
const circuit = fixture.slice(0, fixture.indexOf('.control'));
const deck = (commands: string) => `${circuit}.control\n${commands}\n.endc\n.end`;

// ngspice-47, identical fixture, set numdgt=16; print v(out) and i(v1).
const oracle = {
  2: [
    [-1.044775341808696e-4, 3.4028702075156103e-9],
    [-1.044775334869850e-4, 1.0760820394744677e-8],
    [-1.044775265481395e-4, 3.4028700581678261e-8],
  ],
  3: [
    [2.0189259713978981e-6, -1.746594821183955e-10],
    [2.0189258969095683e-6, -5.523217698936452e-10],
    [2.0189251520263601e-6, -1.746594523913167e-9],
  ],
};

describe('control disto', () => {
  it('creates ngspice harmonic plots, preserves vectors, and matches dot-card and ngspice', async () => {
    const result = await simulate(deck(`disto dec 2 1k 10k
echo $curplot
let third = v(out) + i(v1)
print v(out) i(v1)
write third.raw frequency third
setplot previous
echo $curplot
let second = v(out) + i(v1)
write second.raw frequency second`));
    expect(result.control!.output).toEqual(['disto2', 'disto1']);
    expect(result.control!.files!.map(file => file.path)).toEqual(['third.raw', 'second.raw']);
    for (const file of result.control!.files!) {
      expect(file.contents).toContain('Flags: complex');
      expect(file.contents).toContain('0\t1000,0');
      expect(file.contents).toContain('1\t3162.2776601683795,0');
    }
    expect(result.control!.files![0].contents).toContain('\t2\tthird\t');
    expect(result.warnings ?? []).toEqual([]);
    const distortion = result.control!.runs[0].result.distortion!;
    const dot = (await simulate(`${circuit}.disto dec 2 1k 10k\n.end`)).distortion!;
    expect(distortion.products).toEqual([2, 3]);
    expect(distortion.frequencies).toEqual(dot.frequencies);
    expect(distortion.frequencies).toHaveLength(3);
    for (const product of [2, 3] as const) {
      expect(distortion.voltageNames(product).map(n => n.toLowerCase())).toEqual(['in', 'out']);
      expect(distortion.currentNames(product).map(n => n.toLowerCase())).toEqual(['v1']);
      expect(distortion.voltage('out', product)).toEqual(dot.voltage('out', product));
      expect(distortion.current('v1', product)).toEqual(dot.current('v1', product));
      distortion.voltage('out', product).forEach((actual, index) => {
        const [real, imaginary] = oracle[product][index];
        expect(Math.hypot(actual.real - real, actual.imaginary - imaginary) / Math.hypot(real, imaginary)).toBeLessThan(0.005);
        const current = distortion.current('v1', product)[index];
        expect(Math.hypot(current.real - real / 1000, current.imaginary - imaginary / 1000) / Math.hypot(real / 1000, imaginary / 1000)).toBeLessThan(0.005);
      });
    }
    expect(() => distortion.voltageNames('f1+f2')).toThrow('unavailable');
    expect(() => distortion.currentNames('f1+f2')).toThrow('unavailable');
    const names = distortion.voltageNames(2) as string[];
    names.pop();
    expect(distortion.voltageNames(2)).toHaveLength(2);
  });

  it('numbers repeated plots and following AC and OP', async () => {
    const result = await simulate(deck(`disto dec 2 1k 10k
echo $curplot
disto dec 2 1k 10k
echo $curplot
ac dec 2 1k 10k
echo $curplot
op
echo $curplot`));
    expect(result.control!.output).toEqual(['disto2', 'disto4', 'ac4', 'op4']);
    expect(result.control!.runs.map(run => run.analysis)).toEqual(['disto', 'disto', 'ac', 'op']);
  });

  it('rejects two-tone and invalid syntax', async () => {
    await expect(simulate(deck('disto dec 2 1k 10k 0.9'))).rejects.toBeInstanceOf(UnsupportedControlCommandError);
    await expect(simulate(deck('disto lin 2 1k 10k'))).rejects.toThrow();
    await expect(simulate(deck('disto dec 2 1k'))).rejects.toThrow();
    await expect(simulate(deck('disto dec 2 1k 10k').replace('D1 out 0 diode', 'Q1 out in 0 transistor\n.model transistor NPN'))).rejects.toThrow();
  });
});
