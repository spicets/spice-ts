import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parse } from './index.js';
import { mapProtocolErrorV1, simulateProtocolV1 } from '../protocol/adapter.js';

const deck = (coupling: string) => `three winding AC
V1 src 0 AC 1
R1 src a 10
L1 a 0 1m
L2 b 0 2m
L3 c 0 3m
R2 b 0 100
R3 c 0 150
${coupling}
.ac lin 3 100 10000
.end`;

describe('multi-winding K cards', () => {
  it('preflights the expanded pair count against protocol component limits', async () => {
    const windings = Array.from({ length: 1000 }, (_, i) => `L${i + 1}`).join(' ');
    const request = { apiVersion: '1' as const, input: { format: 'spice' as const, source: `K1 ${windings} 0.5\n.op` }, options: { limits: { maxComponents: 1 } } };
    const error = await simulateProtocolV1(request).catch(mapProtocolErrorV1);
    expect(error).toMatchObject({ code: 'RESOURCE_LIMIT', details: { limit: 'maxComponents', configured: 1, observed: 499500 } });
  });
  it('counts expansion across multiple K cards', async () => {
    const request = { apiVersion: '1' as const, input: { format: 'spice' as const, source: 'K1 L1 L2 L3 0.5\nK2 L4 L5 L6 0.5\n.op' }, options: { limits: { maxComponents: 5 } } };
    const error = await simulateProtocolV1(request).catch(mapProtocolErrorV1);
    expect(error).toMatchObject({ code: 'RESOURCE_LIMIT', phase: 'parse', details: { limit: 'maxComponents', configured: 5, observed: 6 } });
  });

  it.each(['cancel', 'deadline'] as const)('checks %s during pair expansion', async mode => {
    const windings = Array.from({ length: 10 }, (_, i) => `L${i + 1}`).join(' ');
    const request = { apiVersion: '1' as const, input: { format: 'spice' as const, source: `K1 ${windings} 0.5\n.op` }, options: { limits: { maxWallTimeMs: 5 } } };
    const controller = new AbortController();
    let checkpoints = 0;
    let expired = false;
    const error = await simulateProtocolV1(request, {
      signal: controller.signal,
      now: () => expired ? 6 : 0,
      onSafePoint: point => {
        if (point === 'parse:line' && ++checkpoints === 5) {
          if (mode === 'cancel') controller.abort();
          else expired = true;
        }
      },
    }).catch(mapProtocolErrorV1);
    expect(error).toMatchObject({ code: mode === 'cancel' ? 'CANCELLED' : 'RESOURCE_LIMIT', phase: 'parse', details: { safePoint: 'parse:line' } });
    expect(checkpoints).toBe(5);
  });

  it('rejects unbounded expansion even without protocol limits', () => {
    const windings = Array.from({ length: 1000 }, (_, i) => `L${i + 1}`).join(' ');
    expect(() => parse(`title\nK1 ${windings} 0.5\n.end`)).toThrow(/K-element 'K1' exceeds the 100000 coupling pair limit/);
  });

  it('matches explicit pairwise couplings in public AC simulation', async () => {
    const multi = await simulate(deck('K1 L1 L2 L3 0.5'));
    const pairs = await simulate(deck('K12 L1 L2 0.5\nK13 L1 L3 0.5\nK23 L2 L3 0.5'));
    for (const node of ['a', 'b', 'c']) expect(multi.ac!.voltage(node)).toEqual(pairs.ac!.voltage(node));
  });

  it('matches ngspice-47 complex voltages and source current on the identical deck', async () => {
    // ngspice -b -r, raw binary doubles. Deck is self-authored and MIT-licensed.
    const reference = [
      [[0.004321239814138789, 0.06252825844916152], [0.003610619274801727, 0.04416878318523263], [0.004422087439361034, 0.05409549068172072], [-0.09956787601858613, 0.006252825844916152]],
      [[0.8385504257344922, 0.2821017739711644], [0.5129554672264761, -0.1260463423866333], [0.628239577737903, -0.15437461139569733], [-0.016144957426550782, 0.028210177397116443]],
      [[0.9256062356543469, 0.18523136090580677], [0.31758483185869957, -0.26811051847862744], [0.3889603940507025, -0.32836698247283885], [-0.007439376434565312, 0.018523136090580677]],
    ];
    const ac = (await simulate(deck('K1 L1 L2 L3 0.5'))).ac!;
    expect(ac.frequencies).toEqual([100, 5050, 10000]);
    const vectors = [ac.voltage('a'), ac.voltage('b'), ac.voltage('c'), ac.current('V1')];
    const errors: number[] = [];
    for (let i = 0; i < reference.length; i++) for (let j = 0; j < vectors.length; j++) {
      const { magnitude, phase } = vectors[j][i];
      const [real, imaginary] = reference[i][j];
      errors.push(Math.hypot(magnitude * Math.cos(phase * Math.PI / 180) - real,
        magnitude * Math.sin(phase * Math.PI / 180) - imaginary) / Math.hypot(real, imaginary));
    }
    expect(errors).toHaveLength(12);
    expect(Math.max(...errors)).toBeLessThanOrEqual(1e-6);
  });

  it('expands four windings and folds reference case', async () => {
    const four = (k: string) => deck(`L4 d 0 4m\nR4 d 0 200\n${k}`);
    const multi = await simulate(four('K1 l1 L2 l3 L4 0.5'));
    const pairs = await simulate(four('K12 L1 L2 0.5\nK13 L1 L3 0.5\nK14 L1 L4 0.5\nK23 L2 L3 0.5\nK24 L2 L4 0.5\nK34 L3 L4 0.5'));
    for (const node of ['a', 'b', 'c', 'd']) expect(multi.ac!.voltage(node)).toEqual(pairs.ac!.voltage(node));
  });

  it('preserves two-winding numeric literals', async () => {
    const a = await simulate(deck('K1 L1 L2 500m'));
    const b = await simulate(deck('K1 L1 L2 0.5'));
    expect(a.ac!.voltage('b')).toEqual(b.ac!.voltage('b'));
  });

  it('round-trips the loaded circuit without changing AC results', async () => {
    const input = deck('K1 L1 L2 L3 0.5');
    const original = (await simulate(input)).ac!;
    const roundtrip = (await simulate(parse(input).toNetlist())).ac!;
    for (const node of ['a', 'b', 'c']) expect(roundtrip.voltage(node)).toEqual(original.voltage(node));
    expect(roundtrip.current('V1')).toEqual(original.current('V1'));
  });

  it('reserves later case-insensitive K names when serializing', () => {
    const output = parse(deck('K1 L1 L2 L3 0.5\nk1_1_2 L1 L2 0.1')).toNetlist();
    const names = output.split('\n').filter(line => /^k\S+\s/i.test(line)).map(line => line.split(/\s+/)[0].toUpperCase());
    expect(names).toHaveLength(4);
    expect(new Set(names).size).toBe(4);
    expect(names).toContain('K1_1_2');
  });

  it('parses and compiles multi-winding subcircuit cards', () => {
    const source = 'title\n.subckt x a b c\nK1 L1 L2 L3 0.5\nL1 a 0 1m\nL2 b 0 2m\nL3 c 0 3m\n.ends\nX1 a b c x\n.end';
    expect(() => parse(source).compile()).not.toThrow();
  });

  it('does not collide with another user K element', async () => {
    const multi = await simulate(deck('K1 L1 L2 L3 0.5\nK1_1 L1 L2 0.1'));
    const pairs = await simulate(deck('K12 L1 L2 0.5\nK13 L1 L3 0.5\nK23 L2 L3 0.5\nK1_1 L1 L2 0.1'));
    expect(multi.ac!.voltage('c')).toEqual(pairs.ac!.voltage('c'));
  });

  it.each(['K1 L1 L2 L1 0.5', 'K1 L1 L2', 'K1 L1 L2 0.5 extra', 'K1 L1 L2 0.5 0.6'])('rejects malformed card %s with line context', async card => {
    await expect(simulate(deck(card))).rejects.toThrow(/line 9:.*K-element 'K1'/);
  });

  it('rejects a coefficient with trailing arithmetic with structured source context', () => {
    try {
      parse(deck('K1 L1 L2 L3 0.5+0.2'));
      expect.fail('expected a parse error');
    } catch (error) {
      expect(error).toMatchObject({ code: 'PARSE_ERROR', line: 9, context: 'K1 L1 L2 L3 0.5+0.2' });
      expect(String(error)).toMatch(/K-element 'K1'.*coefficient/);
    }
  });

  it.each(['LMISSING', 'R3'])('identifies the original card for invalid forward reference %s', winding => {
    const card = `K1 L1 L2 ${winding} 0.5`;
    const source = `title\n${card}\nL1 a 0 1m\nL2 b 0 2m\nR3 c 0 1k\n.end`;
    expect(() => parse(source).compile()).toThrow(new RegExp(`line 2:.*K-element 'K1'.*(unknown|non-inductor)[\\s\\S]*${card}`));
  });

  it('accepts forward references and numeric suffixes', () => {
    const source = 'title\nK1 L1 L2 L3 500mHenry\nL1 a 0 1m\nL2 b 0 2m\nL3 c 0 3m\n.end';
    expect(() => parse(source).compile()).not.toThrow();
  });
});
