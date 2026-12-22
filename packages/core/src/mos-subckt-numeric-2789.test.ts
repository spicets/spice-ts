import { describe, expect, it } from 'vitest';
import { parse } from './parser/index.js';
import { simulate } from './simulate.js';

// Self-authored MIT test circuits, shared verbatim with ngspice-47.
function deck(m: string, type: 'NMOS' | 'PMOS' = 'NMOS', nested = false, dimensions = 'W=10u L=1u'): string {
  const p = type === 'PMOS';
  return `MOS subcircuit numeric
Vd d 0 ${p ? '-1' : '1'}
Vg g 0 ${p ? '-2' : '2'}
X1 d g ${nested ? 'outer' : 'cell'}
${nested ? '.subckt outer d g\nX2 d g cell\n.ends outer' : ''}
.subckt cell d g
M1 d g 0 0 nm ${dimensions} M=${m}
.model nm ${type}(LEVEL=1 VTO=${p ? '-0.7' : '0.7'} KP=100u)
.ends cell
.op
.end`;
}

const current = async (text: string) => (await simulate(text)).dc!.current('Vd');
const near = (actual: number, expected: number) => {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(Math.max(1e-12, Math.abs(expected) * 1e-5));
};

describe('MOS numeric literals inside subcircuits (#2789)', () => {
  it.each(['NMOS', 'PMOS'] as const)('%s single and nested native M match ngspice', async type => {
    const expected = type === 'NMOS' ? -0.8 : 0.8;
    for (const nested of [false, true]) {
      const embedded = await current(deck('1k5', type, nested));
      near(embedded, expected);
      near(embedded, await current(deck('1k', type, nested)));
      expect(Math.abs(embedded - await current(deck('1500', type, nested)))).toBeGreaterThan(0.3);
    }
  });

  it('uses native W and L inside a subcircuit as at top level', async () => {
    const sub = deck('1', 'NMOS', false, 'W=10u5 L=1u5');
    const top = `MOS numeric\nVd d 0 1\nVg g 0 2\nM1 d g 0 0 nm W=10u5 L=1u5 M=1\n.model nm NMOS(LEVEL=1 VTO=0.7 KP=100u)\n.op\n.end`;
    near(await current(sub), await current(top));
    near(await current(sub), -0.0008);
  });

  it('keeps numparam expression values', async () => {
    const expression = deck('{mult}', 'NMOS').replace('.subckt cell d g', '.subckt cell d g params: mult=1500');
    near(await current(expression), -1.2);
    expect(() => parse(expression).compile()).not.toThrow();
  });

  it.each(['d g 0', 'd g 0 0'])('retains the %s terminal form and THERMAL', nodes => {
    const text = `MOS terminals\n.subckt cell d g\nM1 ${nodes} nm W=10u L=1u M=1k5 THERMAL\n.model nm NMOS(LEVEL=1)\n.ends\nX1 d g cell\n.end`;
    expect(() => parse(text).compile()).not.toThrow();
  });

  it('retains the five-terminal SOI model selection', () => {
    const text = `MOS SOI\n.subckt cell d g\nM1 d g 0 0 0 nm M=1k5 THERMAL\n.model nm NMOS(LEVEL=10)\n.ends\nX1 d g cell\n.end`;
    expect(() => parse(text).compile()).toThrow(expect.objectContaining({
      code: 'UNSUPPORTED_MODEL_LEVEL', deviceName: 'X1.M1', modelName: 'X1:nm', level: 10,
    }));
  });
});
