import { describe, expect, it } from 'vitest';
import { parse } from './index.js';
import { CurrentSource } from '../devices/current-source.js';
import { VoltageSource } from '../devices/voltage-source.js';

// Native ngspice-47, HOME/.spiceinit: set ngbehavior=xs. Samples are
// interior to the plateaus. The 1-ohm resistor reverses current-source sign.
const samples = [0.0015, 0.0025, 0.0045, 0.0055];
const expected = new Map<number, number[]>([
  [0, [1, 0, 0, 1]], [90, [0, 0, 1, 0]],
  [-90, [0, 1, 0, 0]], [450, [0, 0, 1, 0]],
]);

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
});
