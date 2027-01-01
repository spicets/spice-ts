import { describe, expect, it } from 'vitest';
import { parseTitleless } from '../parser/index.js';
import { simulate } from '../simulate.js';
import { Resistor, resistorConductanceRevision } from './resistor.js';

const deck = `V1 in 0 1
R1 in 0 rmodel1 L=11u W=2u
R2 in 0 1k
.model rmodel1 R RSH=1000 NARROW=1u
.op`;

describe('resistor constructor provenance (#3354)', () => {
  it.each([NaN, Infinity, -Infinity])('rejects direct nonfinite resistance %s before revision', value => {
    const revision = resistorConductanceRevision();
    expect(() => new Resistor('R1', [0, -1], value)).toThrowError(expect.objectContaining({ code: 'INVALID_CIRCUIT' }));
    expect(resistorConductanceRevision()).toBe(revision);
  });

  it.each([-10, 0, 10])('accepts finite direct resistance %s', value => {
    expect(new Resistor('R1', [0, -1], value).getParameter()).toBe(value);
  });

  it('retains the geometry-derived open circuit in ordinary simulation', async () => {
    const resistor = parseTitleless(deck).compile().devices.find(d => d.name === 'R1');
    expect(resistor).toBeInstanceOf(Resistor);
    expect((resistor as Resistor).getParameter()).toBe(Infinity);
    expect((resistor as Resistor).conductance).toBe(0);
    const result = await simulate(deck);
    expect(result.dc!.voltage('in')).toBeCloseTo(1, 12);
    expect(result.dc!.current('V1')).toBeCloseTo(-0.001, 12);
  });
});