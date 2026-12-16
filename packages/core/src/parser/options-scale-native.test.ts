import { describe, expect, it } from 'vitest';
import { MOSFET } from '../devices/mosfet.js';
import { parse } from './index.js';
import { simulate } from '../simulate.js';

// Self-authored MIT deck. ngspice-47 (numdgt=15) is the reference.
const acDeck = `Scale native MIT
.options scale=1u5
Vd d 0 0
Vg g 0 0 ac 1
M1 d g 0 0 nn W=10 L=1
.model nn nmos level=1 cgso=2e-10 cgdo=3e-10
.ac lin 3 1000 3000
.end`;

describe('native .options scale literals', () => {
  it.each([['1e-6u', 1e-6], ['1e2k', 100]])('uses native exponent parsing for %s', (literal, expected) => {
    expect(parse(`test\n.options scale=${literal}\n.end`).simulationOptions.scale).toBe(expected);
  });

  it.each([['1d3', 1], ['1d-3', 1]])('ignores a D exponent tail for %s', (literal, expected) => {
    expect(parse(`test\n.options scale=${literal}\n.end`).simulationOptions.scale).toBe(expected);
  });

  it.each([['1e-6', 1e-6], ['1ufoo', 1e-6], ['1meg5', 1e6]])('matches native value for %s', (literal, expected) => {
    expect(parse(`test\n.options scale=${literal}\n.end`).simulationOptions.scale).toBe(expected);
  });

  it('preserves parameter and brace expansion', () => {
    expect(parse('test\n.param s=1u\n.options scale={s}\n.end').simulationOptions.scale).toBe(1e-6);
    expect(parse('test\n.options scale={2e-6/2}\n.end').simulationOptions.scale).toBe(1e-6);
  });

  it('keeps invalid scale errors with line and context', () => {
    expect(() => parse('test\n.options scale=abc\n.end')).toThrow(/line 2[\s\S]*\.options scale=abc/i);
  });

  it('matches ngspice gate-source current on the identical MOS1 AC circuit', async () => {
    const result = (await simulate(acDeck)).ac!;
    const old = (await simulate(acDeck.replace('scale=1u5', 'scale=1.5e-6'))).ac!;
    const expected = [-3.14159265358979e-11, -6.28318530717958e-11, -9.42477796076938e-11];
    const phasors = result.current('Vg');
    const errors = phasors.map((p, i) => {
      const angle = p.phase * Math.PI / 180;
      const re = p.magnitude * Math.cos(angle);
      const im = p.magnitude * Math.sin(angle);
      console.info(`AC ${result.frequencies[i]}Hz actual=(${re},${im}) expected=(0,${expected[i]})`);
      return Math.hypot(re, im - expected[i]!) / Math.abs(expected[i]!);
    });
    const max = Math.max(...errors);
    const rms = Math.sqrt(errors.reduce((sum, error) => sum + error * error, 0) / errors.length);
    console.info(`AC relative max=${max} rms=${rms} old magnitudes=${old.current('Vg').map(p => p.magnitude).join(',')}`);
    expect(max).toBeLessThanOrEqual(1e-9);
    expect(old.current('Vg')[0]!.magnitude / phasors[0]!.magnitude).toBeCloseTo(1.5, 12);
  });

  it('uses the ngspice value of an embedded suffix for MOS geometry', () => {
    const circuit = parse(`native scale regression
.options scale=1u5
M1 d g 0 0 nn W=10 L=1
.model nn nmos level=1
.end`);
    expect(circuit.simulationOptions.scale).toBe(1e-6);
    const mos = circuit.compile().devices.find(device => device instanceof MOSFET);
    expect(mos).toBeDefined();
    expect(mos!.params.W / 1e-5).toBeCloseTo(1, 12);
    expect(mos!.params.L / 1e-6).toBeCloseTo(1, 12);
  });
});
