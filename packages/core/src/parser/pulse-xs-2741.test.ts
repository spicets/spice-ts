import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { parse } from './index.js';
import { CurrentSource } from '../devices/current-source.js';
import { VoltageSource } from '../devices/voltage-source.js';
import { simulate } from '../simulate.js';
import { parseNgbehavior } from './ngbehavior.js';

// Native ngspice-47, HOME/.spiceinit: set ngbehavior=xs. Samples are
// interior to the plateaus. The 1-ohm resistor reverses current-source sign.
const samples = [0.0015, 0.0025, 0.0045, 0.0055];
const expected = new Map<number, number[]>([
  [0, [1, 0, 0, 1]], [90, [0, 0, 1, 0]],
  [-90, [0, 1, 0, 0]], [450, [0, 0, 1, 0]],
]);
// ngspice-47: HOME=<scratch> with .spiceinit "set ngbehavior=xs" and
// "set filetype=ascii"; ngspice -b -r result.raw deck.cir. Linear
// interpolation at samples below. SHA-256 binds every oracle to deck bytes.
const hashes: Record<string, string[]> = {
  V: [
    'b2e727760493bc05a2e8d478ee88982e6009004fdaa8be0357981566daf64900', '5ef69e7cc4da203c0add0d7663ee064aadd5fad2f319e1d120a793be7e7e3d52',
    '1dd169cf6a6dc7eaa29aaf691ba88260c90dc4881e350607f9224c59247ddc64', '88e81e95cccff44e665d071f8e8dd307c77f08376547cf3bc1c0a51d14f4ac6e',
    '42d1f2407b699b42f869a5b168621f6aa70c6e6a5272b0f8baa3c44bba92f3ea', 'b480da5134cb44ddb13cc03d43bd5c905036f5eddd3576768983e5a903eb9290',
    'a64236a09ae7659712971c3a81ac1910f6a79bc1b156a3622ac531c39c8f7caa', 'c26fd4eaad9d68719174c5970a8978380f0c32efc0e1a001413c36e23562268b',
  ],
  I: [
    '385f6cde7bc321e1f9116a8e9b0cbb19615cedce5e1ebf7060e3a0c89ab5eb27', '911c4cf31dbccbad42b1bf3b59659775049a05f2f1ffcc1d98436ab1be49a711',
    '82656537ec3db8729af86986794f4483b4cff01d513a40db09f28497aaf722c9', 'a1d096759534709f31917e0f746e49ad1bcec027a39de4c3a80b04684469080e',
    '27c3b58bdf9fa3766fda0a82d716447b815caea5c5294648d585c7873f00a2e9', '3ed7d47f4a5c8571dd3f4affee0f1caf867f1e8d23f8f5f63690692aa5f8fd42',
    '21311a08ecd308452d6d5dbe90e9f667d52b99170fd48668e016ffd7ad869f6b', 'bbd659fb88e5f86180a86ae0724934d662e66ca283278be473101741dfd923f4',
  ],
};

describe('ngspice-47 XS PULSE phase (#2741)', () => {
  it.each(['V', 'I'])('matches native %s source interior samples with the option after the source', kind => {
    for (const [phase, values] of expected) {
      const deck = `phase probe\n${kind}1 out 0 PULSE(0 1 1m 0.1m 0.1m 1m 4m ${phase})\nR1 out 0 1\n.options ngbehavior=xs\n.tran 0.1m 10m\n.end`;
      const source = parse(deck).compile().devices.find(d => d.name === `${kind}1`) as VoltageSource | CurrentSource;
      source.setTransientTimestep(0.0001, 0.01);
      const actual = samples.map(t => source instanceof VoltageSource ? source.getVoltageAtTime(t) : source.getCurrentAtTime(t));
      expect(actual).toEqual(values);
    }
  });

  it.each(['V', 'I'])('matches native %s transient results for identical decks and both polarities', async kind => {
    let deckIndex = 0;
    for (const [phase, values] of expected) for (const amplitude of [1, -1]) {
      // These bytes are also the native ngspice input. XS is configured
      // separately, via .spiceinit for ngspice and circuit options here.
      const deck = `phase probe\n${kind}1 out 0 PULSE(0 ${amplitude} 1m 0.1m 0.1m 1m 4m ${phase})\nR1 out 0 1\n.tran 0.1m 10m\n.end\n`;
      expect(createHash('sha256').update(deck).digest('hex')).toBe(hashes[kind][deckIndex++]);
      const circuit = parse(deck);
      circuit.setSimulationOptions({ ngbehavior: parseNgbehavior('xs', 0, 'xs') });
      const result = (await simulate(circuit)).transient!;
      const voltage = result.voltage('out');
      for (let j = 0; j < samples.length; j++) {
        const time = samples[j];
        const i = result.time.findIndex(t => t >= time);
        expect(i).toBeGreaterThan(0);
        const fraction = (time - result.time[i - 1]) / (result.time[i] - result.time[i - 1]);
        const actual = voltage[i - 1] + fraction * (voltage[i] - voltage[i - 1]);
        const native = values[j] * amplitude * (kind === 'I' ? -1 : 1);
        expect(Math.abs(actual - native)).toBeLessThanOrEqual(Math.max(1e-8, 1e-6 * Math.abs(native)));
      }
    }
  });

  it.each(['V', 'I'])('schedules the shifted first corner for %s and keeps native NP separate', kind => {
    const source = (mode: string) => {
      const deck = `phase\n${kind}1 out 0 PULSE(0 1 1m 0.1m 0.1m 1m 4m 90)\nR1 out 0 1\n${mode}\n.end`;
      return parse(deck).compile().devices.find(d => d.name === `${kind}1`) as VoltageSource | CurrentSource;
    };
    const xs = source('.options ngbehavior=xs');
    const native = source('');
    xs.setTransientTimestep(0.0001, 0.01);
    native.setTransientTimestep(0.0001, 0.01);
    expect(xs.getBreakpoints(0.01)[0]).toBeCloseTo(0.004, 12);
    expect(native.getBreakpoints(0.01)[0]).toBeCloseTo(0.001, 12);
  });

  it('does not leak compatibility between sequential or concurrent circuits', async () => {
    const deck = 'phase probe\nV1 out 0 PULSE(0 1 1m 0.1m 0.1m 1m 4m 90)\nR1 out 0 1\n.tran 0.1m 10m\n.end\n';
    const run = async (xs: boolean) => {
      const circuit = parse(deck);
      if (xs) circuit.setSimulationOptions({ ngbehavior: parseNgbehavior('xs', 0, 'xs') });
      const result = (await simulate(circuit)).transient!;
      const index = result.time.findIndex(t => t >= 0.0015 && t <= 0.0019);
      expect(index).toBeGreaterThan(0);
      return result.voltage('out')[index];
    };
    expect(await run(true)).toBe(0);
    expect(await run(false)).toBe(1);
    expect(await Promise.all([run(true), run(false), run(true), run(false)])).toEqual([0, 1, 0, 1]);
  });

  it.each(['V', 'I'])('preserves explicit DC and AC terms with %s XS PULSE', kind => {
    const deck = `phase\n${kind}1 out 0 DC 3 AC 2 45 PULSE(0 1 1m 0.1m 0.1m 1m 4m 90)\nR1 out 0 1\n.options ngbehavior=xs\n.end`;
    const source = parse(deck).compile().devices.find(d => d.name === `${kind}1`) as VoltageSource | CurrentSource;
    expect(source.waveform).toMatchObject({ type: 'pulse', dc: 3, ac: { magnitude: 2, phase: 45 }, phase: 90 });
    expect(source.getACExcitation()).toMatchObject({ magnitude: 2, phase: 45 });
  });
});
