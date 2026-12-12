import { describe, expect, it } from 'vitest';
import { parse } from './parser/index.js';
import { Diode } from './devices/diode.js';
import { simulate } from './simulate.js';

function diode(deck: string, name = 'D1'): Diode {
  const device = parse(deck).compile().devices.find(d => d.name.toUpperCase() === name.toUpperCase());
  expect(device).toBeInstanceOf(Diode);
  return device as Diode;
}

function deck(model: string): string {
  return `provenance
V1 in 0 0.5
D1 in 0 ${model} PJ=0
.model good D (IS=1e-14)
.model bad D (IS=1e-14 RSW=5)
.op
.end`;
}

describe('compiled diode series provenance', () => {
  it('uses the selected model, not an unused model card', () => {
    expect(diode(deck('good')).seriesResistanceParams).toEqual({});
    expect(diode(deck('bad')).seriesResistanceParams).toEqual({ RSW: 5 });
  });

  it.each([
    ['', {}],
    ['RS=0 RSW=0', { RS: 0, RSW: 0 }],
    ['RS=7', { RS: 7 }],
    ['RSW=5', { RSW: 5 }],
    ['RS=7 RSW=5', { RS: 7, RSW: 5 }],
  ])('retains explicit and absent values for %s', (params, expected) => {
    const text = deck('good').replace('IS=1e-14)', `IS=1e-14 ${params})`);
    expect(diode(text).seriesResistanceParams).toEqual(expected);
  });

  it('retains original RS across prime-node and sidewall expansion', () => {
    const text = deck('good').replace('IS=1e-14)', 'IS=1e-14 RS=7 RSW=5 CJO=1p)')
      .replace('PJ=0', 'PJ=2');
    const compiled = parse(text).compile();
    const diodes = compiled.devices.filter((d): d is Diode => d instanceof Diode);
    expect(diodes).toHaveLength(2);
    for (const d of diodes) expect(d.seriesResistanceParams).toEqual({ RS: 7, RSW: 5 });
    expect(compiled.devices.map(d => d.name.toUpperCase())).toContain('D1.RS');
  });

  it('keeps shadowed subcircuit models associated with their own instances', () => {
    const text = `scope
.model dm D (RSW=9)
.subckt A a b
D1 a b dm PJ=0
.model dm D (RS=2 RSW=5)
.ends
.subckt B a b
D1 a b dm PJ=0
.model dm D (RS=0 RSW=0)
.ends
X1 a 0 A
X2 b 0 B
V1 a 0 0.1
V2 b 0 0.1
D0 c 0 dm PJ=0
V3 c 0 0.1
.end`;
    expect(diode(text, 'x1.d1').seriesResistanceParams).toEqual({ RS: 2, RSW: 5 });
    expect(diode(text, 'x2.d1').seriesResistanceParams).toEqual({ RS: 0, RSW: 0 });
    expect(diode(text, 'd0').seriesResistanceParams).toEqual({ RSW: 9 });
  });

  it('captures supported model alterations at each compilation without mutating earlier snapshots', () => {
    const circuit = parse(deck('good'));
    const first = circuit.compile().devices.find((d): d is Diode => d instanceof Diode)!;
    expect(circuit.alterModel('good', 'RSW', 5)).toBeUndefined();
    expect(circuit.alterModel('good', 'RS', 3)).toBeUndefined();
    const second = circuit.compile().devices.find((d): d is Diode => d instanceof Diode)!;
    expect(first.seriesResistanceParams).toEqual({});
    expect(second.seriesResistanceParams).toEqual({ RS: 3, RSW: 5 });
  });

  it('preserves public Circuit instance RS overrides when expanded', () => {
    const circuit = parse('instance override\n.model dm D (RS=8 RSW=5 CJO=1p)\n.end');
    // The parser rejects RS on diode cards, but Circuit.addDiode accepts an object
    // carrying it and compilation has long resolved it as an override.
    const params = { AREA: 1, RS: 3, PJ: 0 };
    circuit.addDiode('D1', 'a', '0', 'dm', params);
    const compiled = circuit.compile();
    const d = compiled.devices.find((device): device is Diode => device instanceof Diode)!;
    expect(d.seriesResistanceParams).toEqual({ RS: 3, RSW: 5 });
    expect(compiled.devices.map(device => device.name.toUpperCase())).toContain('D1.RS');
  });

  it('provides a readonly snapshot without adding serialized fields', () => {
    const d = diode(deck('bad'));
    expect(Object.isFrozen(d.seriesResistanceParams)).toBe(true);
    expect(() => Object.assign(d.seriesResistanceParams, { RSW: 0 })).toThrow();
    expect(JSON.stringify(d)).not.toContain('seriesResistanceParams');
    if (false) {
      // @ts-expect-error metadata and its properties are readonly
      d.seriesResistanceParams.RSW = 0;
      // @ts-expect-error getter has no setter
      d.seriesResistanceParams = {};
    }
  });

  it('keeps OP, DC and topology unchanged for zero and unused RSW controls', async () => {
    const base = deck('good').replace('.op', '.op\n.dc V1 0.1 0.5 0.1');
    const zero = base.replace('IS=1e-14)', 'IS=1e-14 RSW=0)');
    const a = await simulate(base);
    const b = await simulate(zero);
    expect(b.dc!.voltage('in')).toBe(a.dc!.voltage('in'));
    expect(b.dc!.current('V1')).toBe(a.dc!.current('V1'));
    expect(b.dcSweep!.current('V1')).toEqual(a.dcSweep!.current('V1'));
    expect(parse(zero).compile().nodeNames).toEqual(parse(base).compile().nodeNames);
    expect(parse(zero).compile().devices.map(d => d.name)).toEqual(parse(base).compile().devices.map(d => d.name));
  });
});
