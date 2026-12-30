import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parse } from './index.js';

describe('top-level saved device vectors', () => {
  it('saves resistor current in a DC sweep without a control block', async () => {
    const deck = `DC divider
V1 in 0 0
R1 in out 1k
R2 out 0 1k
.save @r1[i]
.save @r2[p]
.dc V1 0 2 1
.end`;
    const result = await simulate(deck);
    expect([...result.dcSweep!.deviceVectors.get('@r1[i]')!]).toEqual([0, 0.0005, 0.001]);
    expect([...result.dcSweep!.deviceVectors.get('@r2[p]')!]).toEqual([0, 0.00025, 0.001]);
    const control = await simulate(deck.replace('.end', '.control\nrun\n.endc\n.end'));
    for (const [name, values] of result.dcSweep!.deviceVectors) {
      expect([...values]).toEqual([...control.control!.runs[0].result.dcSweep!.deviceVectors.get(name)!]);
    }
    expect(result.dcSweep!.deviceVectors.size).toBe(2);
  });

  it.each([
    ['DC', 'V1 in 0 0\nR1 in n 1k\nL1 n 0 1m\nI1 n 0 1u\n.dc V1 0 2 1'],
    ['transient', 'V1 in 0 PWL(0 0 1m 1 2m 0)\nR1 in n 1k\nL1 n 0 100m\nI1 n 0 1u\n.tran 100u 2m'],
  ])('matches control saves for %s and keeps ordinary vectors', async (kind, body) => {
    const selections = '.save all @R1[I] @l1[i] @I1[CURRENT]';
    const deck = `RL ${kind}\n${body}\n${selections}\n.end`;
    const bare = await simulate(parse(deck));
    const control = await simulate(deck.replace('.end', '.control\nrun\n.endc\n.end'));
    const a = kind === 'DC' ? bare.dcSweep! : bare.transient!;
    const b = kind === 'DC' ? control.control!.runs[0].result.dcSweep! : control.control!.runs[0].result.transient!;
    const length = kind === 'DC' ? bare.dcSweep!.sweepValues.length : bare.transient!.time.length;
    for (const name of ['@r1[i]', '@l1[i]', '@i1[current]']) {
      const actual = a.deviceVectors.get(name)!;
      expect(actual).toHaveLength(length);
      expect([...actual].every(Number.isFinite)).toBe(true);
      expect([...actual]).toEqual([...b.deviceVectors.get(name)!]);
    }
    if (kind === 'DC') {
      bare.dcSweep!.sweepValues.forEach((v, i) => {
        expect(a.deviceVectors.get('@i1[current]')![i]).toBeCloseTo(1e-6, 14);
        expect(a.deviceVectors.get('@l1[i]')![i]).toBeCloseTo(v / 1000 - 1e-6, 14);
      });
    }
    expect(a.voltage('in')).toHaveLength(length);
    expect(a.current('V1')).toHaveLength(length);
    const noSave = await simulate(deck.replace(selections, ''));
    expect((kind === 'DC' ? noSave.dcSweep! : noSave.transient!).deviceVectors.size).toBe(0);
  });

  it('ignores legacy unsupported device selections without inventing vectors', async () => {
    const deck = `legacy save\nV1 in 0 0\nR1 in 0 1k\n.save @m1[igb] @r1[foo] @missing[i] @v1[i] @r1[i]\n.dc V1 0 1 1\n.end`;
    const result = await simulate(deck);
    expect([...result.dcSweep!.deviceVectors.keys()]).toEqual(['@v1[i]', '@r1[i]']);
  });

  it.each(['@r1', '@r1[', '@r1[]', '@r1[i](garbage)'])(
    'reports invalid selection %s with its source line', async selection => {
      const deck = `bad save\nV1 in 0 0\nR1 in 0 1k\n.save ${selection}\n.dc V1 0 1 1\n.end`;
      await expect(simulate(deck)).rejects.toMatchObject({ code: 'PARSE_ERROR', line: 4, context: `.save ${selection}` });
    },
  );
});
