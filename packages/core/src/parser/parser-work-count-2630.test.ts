import { expect, it, vi } from 'vitest';
import { parse } from './index.js';
import { preprocessDeckSync } from './preprocessor.js';

it('substitutes root parameters when every recorded frame is an empty child', () => {
  const deck = '.subckt\tcell p q\n.param rv=1k\nR1 p q rv\n.ends cell';
  expect(preprocessDeckSync(deck, undefined, 1).text).toContain('R1 p q 1.000000000000000e+3');
});

it('avoids auto-bracing token scans when no parameter names exist', () => {
  const cards = Array.from({ length: 1000 }, (_, i) => `R${i + 1} n${i} n${i + 1} 1k`);
  const deck = ['work count', ...cards, 'C1 n1000 0 1n', '.op', '.end'].join('\n');
  const original = RegExp.prototype.test;
  let scans = 0;
  const spy = vi.spyOn(RegExp.prototype, 'test').mockImplementation(function (this: RegExp, value: string) {
    if (this.source === '\\s' && new Error().stack?.includes('braceTokens')) scans++;
    return original.call(this, value);
  });
  try {
    const circuit = parse(deck);
    expect(circuit).toBeDefined();
    // Real auto-bracing character tests, not elapsed time or a mock parser.
    expect(scans).toBe(0);
    parse('parameter control\n.param value=1k\nR1 a 0 value\n.op\n.end');
    expect(scans).toBeGreaterThan(10);
  } finally {
    spy.mockRestore();
  }
}, 30_000);
