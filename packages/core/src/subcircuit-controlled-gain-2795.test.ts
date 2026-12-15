import { describe, expect, it } from 'vitest';
import { simulate } from './index.js';

// Self-authored MIT decks. Expected OP voltages are captured from ngspice-47.
function deck(kind: string, gain: string): string {
  const source = kind === 'E' || kind === 'G'
    ? `${kind}1 (b 0) (a 0) ${gain}`
    : `${kind}1 (b 0) Vsense ${gain}`;
  return `controlled gain
Vinput in 0 1
Xone in out1 outer
Xtwo in out2 outer
.subckt outer a b
Xinner a b amp
.ends outer
.subckt amp a b
Vsense a sense 0
Rsense sense 0 1
${source}
Rload b 0 1
.ends amp
.op
.end
`;
}

function near(actual: number, expected: number): void {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(Math.abs(expected) > 1e-12 ? Math.abs(expected) * 1e-9 : 1e-12);
}

describe('native controlled-source gains inside subcircuits (#2795)', () => {
  for (const [kind, sign] of [['E', 1], ['G', -1], ['H', 1], ['F', -1]] as const) {
    for (const [gain, value] of [['1k5', 1000], ['-1k5', -1000], ['1e-2k5', 10]] as const) {
      it(`${kind} ${gain}, nested repeated instances`, async () => {
        const result = await simulate(deck(kind, gain));
        near(result.dc!.voltage('out1'), sign * value);
        near(result.dc!.voltage('out2'), sign * value);
      });
    }
  }
  for (const kind of ['E', 'G', 'H', 'F']) {
    it(`${kind} ordinary top-level and nested gains agree`, async () => {
      const top = kind === 'E' || kind === 'G'
        ? `${kind}top top 0 in 0 2`
        : `${kind}top top 0 Vtop 2`;
      const input = deck(kind, '2').replace('Xone in out1 outer', `Vtop in topsense 0\nRtopSense topsense 0 1\n${top}\nRtop top 0 1\nXone in out1 outer`);
      const result = await simulate(input);
      near(result.dc!.voltage('top'), result.dc!.voltage('out1'));
    });
  }
  for (const [kind, sign] of [['E', 1], ['G', -1], ['H', 1], ['F', -1]] as const) {
    it(`${kind} preserves per-instance braced parameters`, async () => {
      const source = kind === 'E' || kind === 'G'
        ? `${kind}1 b 0 a 0 {k}` : `${kind}1 b 0 Vsense {k}`;
      const result = await simulate(`parameters
Vinput in 0 1
Xone in out1 amp k=2
Xtwo in out2 amp k=-3
.subckt amp a b k=1
Vsense a sense 0
Rsense sense 0 1
${source}
Rload b 0 1
.ends amp
.op
.end
`);
      near(result.dc!.voltage('out1'), sign * 2);
      near(result.dc!.voltage('out2'), sign * -3);
    });
  }
});
