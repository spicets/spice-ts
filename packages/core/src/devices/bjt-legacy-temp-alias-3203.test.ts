import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { simulate } from '../simulate.js';

const oracle = JSON.parse(readFileSync(new URL('./fixtures/bjt-legacy-temp-alias-3203.json', import.meta.url), 'utf8')) as {
  name: string; deck: string; values: Record<string, number[]>;
}[];

describe('BJT legacy resistor temperature aliases (#3203)', () => {
  it('keeps distinct model coefficients isolated across instances', async () => {
    const deck = (first: string) => `BJT alias isolation
V1 v1 0 5
V2 v2 0 5
VB vb 0 0.8
R1 v1 c1 100
R2 v2 c2 100
RB1 vb b1 1k
RB2 vb b2 1k
Q1 c1 b1 0 M1
Q2 c2 b2 0 M2
.model M1 NPN (IS=1e-14 BF=150 VAF=60 IKF=0.01 RB=500 RC=30 RE=10 TRC=${first})
.model M2 NPN (IS=1e-14 BF=150 VAF=60 IKF=0.01 RB=500 RC=30 RE=10 TRC=.001)
.options temp=85
.op
.end
`;
    const a = await simulate(deck('.001'));
    const b = await simulate(deck('.01'));
    expect(a.dc!.voltage('c1')).not.toBeCloseTo(b.dc!.voltage('c1'), 8);
    expect(a.dc!.voltage('c2')).toBeCloseTo(b.dc!.voltage('c2'), 10);
  });
  it.each(oracle)('$name agrees with ngspice-47 on identical input', async fixture => {
    const result = await simulate(fixture.deck);
    for (const [signal, expected] of Object.entries(fixture.values)) {
      const current = signal.startsWith('i('), node = signal.slice(2, -1);
      const actual = result.dcSweep
        ? Array.from(current ? result.dcSweep.current(node) : result.dcSweep.voltage(node))
        : [current ? result.dc!.current(node) : result.dc!.voltage(node)];
      expect(actual).toHaveLength(expected.length);
      expected.forEach((reference, index) => {
        expect(Math.abs(actual[index] - reference)).toBeLessThanOrEqual(1e-8 + 1e-5 * Math.abs(reference));
      });
    }
  });
  it.each(['TRB', 'TRC', 'TRE'])('%s matches its numbered alias through the public OP path', async alias => {
    const deck = (name: string) => `BJT alias equivalence
VC vc 0 5
VB vb 0 0.8
RLOAD vc c 100
RBIAS vb b 1k
Q1 c b 0 QM
.model QM NPN (IS=1e-14 BF=150 RB=500 RC=30 RE=10 ${name}=0.003)
.options temp=85
.op
.end
`;
    const legacy = await simulate(deck(alias));
    const numbered = await simulate(deck(`${alias}1`));
    for (const node of ['c', 'b']) expect(legacy.dc!.voltage(node)).toBeCloseTo(numbered.dc!.voltage(node), 10);
    for (const source of ['vc', 'vb']) expect(legacy.dc!.current(source)).toBeCloseTo(numbered.dc!.current(source), 10);
  });
});
