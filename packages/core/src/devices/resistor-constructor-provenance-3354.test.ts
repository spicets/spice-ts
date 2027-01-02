import { describe, expect, it } from 'vitest';
import { parseTitleless } from '../parser/index.js';
import { simulate } from '../simulate.js';
import { Circuit } from '../circuit.js';
import { resolveResistor } from './resistor-model.js';
import { Resistor, resistorConductanceRevision } from './resistor.js';

const deck = `* geometry control
V1 in 0 1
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

  it.each([NaN, Infinity, -Infinity])('rejects explicit descriptor value %s', value => {
    const circuit = new Circuit();
    circuit.addModel({ name: 'rmodel1', type: 'R', params: { RSH: 1000, NARROW: 1e-6 } });
    circuit.addResistor('R1', 'in', '0', value, { L: 11e-6, W: 2e-6 }, 'rmodel1');
    expect(() => circuit.compile()).toThrowError(expect.objectContaining({ code: 'INVALID_CIRCUIT' }));
  });

  it('does not reclassify explicit nonfinite netlist resistance as geometry', () => {
    expect(() => parseTitleless(`R1 in 0 1e999 rmodel1 L=11u W=2u\n.model rmodel1 R RSH=1000 NARROW=1u`).compile())
      .toThrow();
  });

  it('does not trust forged or changed resolved values', () => {
    const resolved = resolveResistor('R1', 1, undefined);
    resolved.resistance = Infinity;
    expect(() => new Resistor('R1', [0, -1], resolved)).toThrowError(
      expect.objectContaining({ code: 'INVALID_CIRCUIT' }),
    );
  });

  it('preserves the originating MOS model error for an invalid generated resistor', () => {
    const circuit = new Circuit();
    circuit.addModel({ name: 'mod', type: 'NMOS', params: { LEVEL: 3, RSH: Infinity } });
    circuit.addMOSFET('M1', 'd', 'g', '0', 'mod', { W: 10e-6, L: 2e-6 });
    expect(() => circuit.compile()).toThrowError(expect.objectContaining({
      code: 'INVALID_CIRCUIT', message: expect.stringContaining('RSH'),
    }));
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