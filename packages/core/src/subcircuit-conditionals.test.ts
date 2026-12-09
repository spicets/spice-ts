import { describe, expect, it } from 'vitest';
import { parseAsync, simulate } from './index.js';

// Self-authored MIT probe. Identical deck compared with ngspice-47.
const PROBE = `Self-authored MIT conditional subcircuit probe
V1 in 0 1
X1 in a div choose=1
X2 in b div choose=0
.subckt div in out params: choose=0
.if (choose > 0)
Rtop in out 1k
.else
Rtop in out 3k
.endif
Rbot out 0 1k
.ends
.control
op
print v(a) v(b)
.endc
.end`;

describe('subcircuit conditionals', () => {
  it('selects independently for each instance', async () => {
    const result = await simulate(PROBE);
    expect(result.dc!.voltage('a')).toBeCloseTo(0.5, 10);
    expect(result.dc!.voltage('b')).toBeCloseTo(0.25, 10);
  });

  it('handles elseif, nesting, defaults, overrides and caller parameters', async () => {
    const deck = `MIT scoped conditional test
V1 in 0 1
.subckt outer in out params: parent=2
Xinner in out inner
.ends
.subckt inner in out params: choice=parent
.if (choice < 1)
Rtop in out 7k
.elseif (choice == 2)
.if (parent == 2)
Rtop in out 1k
.else
Rtop in out 9k
.endif
.else
Rtop in out 3k
.endif
Rbot out 0 1k
.ends
X1 in a outer
X2 in b outer parent=3
.op
.end`;
    const result = await simulate(deck);
    expect(result.dc!.voltage('a')).toBeCloseTo(0.5, 10);
    expect(result.dc!.voltage('b')).toBeCloseTo(0.25, 10);
  });

  it('ignores inactive invalid elements', async () => {
    const deck = PROBE.replace('Rtop in out 3k', 'Rtop in out 3k\nZbad');
    const result = await simulate(deck.replace('choose=0\n.subckt', 'choose=1\n.subckt'));
    expect(result.dc!.voltage('a')).toBeCloseTo(0.5, 10);
    expect(result.dc!.voltage('b')).toBeCloseTo(0.5, 10);
  });

  it('ignores inactive invalid behavioral resistors but rejects active ones', async () => {
    const deck = PROBE.replace('Rbot out 0 1k', '.if (choose == 0)\nRbad out 0 {v(out)} bogus=1\n.endif\nRbot out 0 1k');
    const inactive = deck.replace('choose=0\n.subckt', 'choose=1\n.subckt');
    const result = await simulate(inactive);
    expect(result.dc!.voltage('a')).toBeCloseTo(0.5, 10);
    expect(result.dc!.voltage('b')).toBeCloseTo(0.5, 10);
    await expect(simulate(deck)).rejects.toThrow(/Unsupported parameter 'bogus=1'/);
  });

  it('rewrites a selected behavioral resistor for each instance', async () => {
    const deck = PROBE.replace('Rbot out 0 1k', '.if (choose == 1)\nRbehavior out 0 {1000+v(out)*0}\n.else\nRbot out 0 1k\n.endif');
    const result = await simulate(deck);
    expect(result.dc!.voltage('a')).toBeCloseTo(0.5, 10);
    expect(result.dc!.voltage('b')).toBeCloseTo(0.25, 10);
  });

  it('skips an invalid elseif after a selected branch (ngspice-47)', async () => {
    const deck = PROBE.replace('.else\nRtop in out 3k', '.elseif (1/0)\nRtop in out 3k')
      .replace('choose=0\n.subckt', 'choose=1\n.subckt');
    const result = await simulate(deck);
    expect(result.dc!.voltage('a')).toBeCloseTo(0.5, 10);
    expect(result.dc!.voltage('b')).toBeCloseTo(0.5, 10);
  });

  it('skips conditions inside inactive enclosing branches', async () => {
    const deck = PROBE.replace('Rtop in out 3k', '.if (1/0)\nRtop in out 3k\n.endif')
      .replace('choose=0\n.subckt', 'choose=1\n.subckt');
    const result = await simulate(deck);
    expect(result.dc!.voltage('a')).toBeCloseTo(0.5, 10);
    expect(result.dc!.voltage('b')).toBeCloseTo(0.5, 10);
  });

  it.each([
    ['.else', 3, /without a matching/],
    ['.if (p)\n.else\n.elseif (p)\n.endif', 5, /after '.else'/],
    ['.if (p)\nR1 a 0 1', 3, /missing .endif/],
  ])('reports malformed blocks at their source line', async (body, line, message) => {
    try {
      await parseAsync(`test\n.subckt s a p=1\n${body}\n.ends\n.end`);
      expect.fail('expected a parse error');
    } catch (error) {
      expect((error as { line: number }).line).toBe(line);
      expect((error as Error).message).toMatch(message);
    }
  });

  it.each(['v(a)', 'gauss(1,1,1)', 'missing', 'time'])('rejects unsupported condition %s', async expression => {
    await expect(simulate(PROBE.replace('choose > 0', expression))).rejects.toThrow();
  });

  it.each(['.include missing', '.lib missing', '.param x=1', '.func f(x) x'])('rejects conditional %s explicitly', async card => {
    await expect(parseAsync(PROBE.replace('Rtop in out 1k', card))).rejects.toThrow(/unsupported/i);
  });
});
