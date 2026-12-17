import { describe, expect, it } from 'vitest';
import { simulate } from './simulate.js';
import { mapProtocolErrorV1, simulateProtocolV1 } from './protocol/adapter.js';

// Self-authored MIT fixture. The input resistor avoids an ideal-source DC loop.
function deck(coupling: string): string {
  return [
    'Subcircuit multiwinding AC',
    '.subckt xf p s t',
    'L1 p 0 1m',
    'L2 s 0 2m',
    'L3 t 0 3m',
    coupling,
    '.ends',
    'V1 in 0 DC 0 AC 1',
    'Rin in p 10',
    'X1 p s t xf',
    'R2 s 0 100',
    'R3 t 0 120',
    '.ac lin 3 100 10000',
    '.end',
  ].join('\n');
}

describe('multiwinding K cards in subcircuits', () => {
  it('matches explicit pairwise cards in public AC simulation', async () => {
    const multi = await simulate(deck('K1 L1 L2 L3 0.5'));
    const pairs = await simulate(deck('K1 L1 L2 0.5\nK2 L1 L3 0.5\nK3 L2 L3 0.5'));
    expect(multi.ac!.frequencies).toEqual(pairs.ac!.frequencies);
    expect(multi.ac!.voltage('s')).toEqual(pairs.ac!.voltage('s'));
    expect(multi.ac!.voltage('t')).toEqual(pairs.ac!.voltage('t'));
    expect(multi.ac!.current('V1')).toEqual(pairs.ac!.current('V1'));
  });

  it('matches identical ngspice-47 deck complex voltages and current', async () => {
    // ngspice -b -r <raw> on deck('K1 L1 L2 L3 0.5'), SHA256
    // 3feee333fce692bdecdf8e319d6f3fd050afe15486065886ab25c37d9b3e8de6.
    // Binary raw values, no output rounding. Columns: p, s, t, i(V1), real/imag.
    const oracle = [
      [0.0043696556980002965, 0.06252013359271293, 0.0036793892572668818, 0.04415901186955077, 0.004591206491391465, 0.054075778061893474, -0.09956303443019998, 0.006252013359271293],
      [0.8329708603041033, 0.2856330451388806, 0.49641911142907996, -0.12832399573268857, 0.5806857168259154, -0.1945645300238213, -0.016702913969589672, 0.028563304513888062],
      [0.9253452987259034, 0.18908713797460366, 0.30697240086434535, -0.2571489514320459, 0.31667877447897763, -0.3274363469570994, -0.007465470127409654, 0.01890871379746037],
    ];
    const ac = (await simulate(deck('K1 L1 L2 L3 0.5'))).ac!;
    expect(ac.frequencies).toEqual([100, 5050, 10000]);
    const vectors = [ac.voltage('p'), ac.voltage('s'), ac.voltage('t'), ac.current('V1')];
    const errors: number[] = [];
    for (let i = 0; i < oracle.length; i++) for (let j = 0; j < vectors.length; j++) {
      const actual = vectors[j][i];
      const re = actual.magnitude * Math.cos(actual.phase * Math.PI / 180);
      const im = actual.magnitude * Math.sin(actual.phase * Math.PI / 180);
      errors.push(Math.hypot(re - oracle[i][2 * j], im - oracle[i][2 * j + 1]) /
        Math.hypot(oracle[i][2 * j], oracle[i][2 * j + 1]));
    }
    expect(Math.max(...errors)).toBeLessThanOrEqual(1e-6);
  });

  it('matches ngspice-47 for four windings', async () => {
    // Identical-byte deck SHA256 8234d3812413bd39b29be53dd81c938483c63decb2bb7eb00acce99f1dcb3fc5.
    const source = [
      'Subcircuit four winding AC', '.subckt xf p s t u',
      'L1 p 0 1m', 'L2 s 0 2m', 'L3 t 0 3m', 'L4 u 0 4m',
      'K1 L1 L2 L3 L4 0.3', '.ends', 'V1 in 0 DC 0 AC 1',
      'Rin in p 10', 'X1 p s t u xf', 'R2 s 0 100', 'R3 t 0 120',
      'R4 u 0 150', '.ac lin 3 100 10000', '.end',
    ].join('\n');
    const oracle = [
      [0.004182980849977147, 0.06254698769663372, 0.0022582430687065383, 0.02649475552789442, 0.002837055893295214, 0.032442449890549514, 0.0033033786069145642, 0.03745859125832453, -0.09958170191500229, 0.0062546987696633725],
      [0.870544787927268, 0.29303251713076994, 0.2623673245330428, -0.10877269567399916, 0.2948794245990733, -0.15421546957442941, 0.33009061768021736, -0.18451346477549035, -0.0129455212072732, 0.029303251713076996],
      [0.9554296361889847, 0.1743579084168218, 0.1351398495816324, -0.14952517412559227, 0.1291636672942997, -0.17956124350474542, 0.13734979300776956, -0.20443783113509226, -0.004457036381101537, 0.017435790841682182],
    ];
    const ac = (await simulate(source)).ac!;
    expect(ac.frequencies).toEqual([100, 5050, 10000]);
    const vectors = [ac.voltage('p'), ac.voltage('s'), ac.voltage('t'), ac.voltage('u'), ac.current('V1')];
    for (let i = 0; i < oracle.length; i++) for (let j = 0; j < vectors.length; j++) {
      const actual = vectors[j][i];
      const re = actual.magnitude * Math.cos(actual.phase * Math.PI / 180);
      const im = actual.magnitude * Math.sin(actual.phase * Math.PI / 180);
      const error = Math.hypot(re - oracle[i][2 * j], im - oracle[i][2 * j + 1]) /
        Math.hypot(oracle[i][2 * j], oracle[i][2 * j + 1]);
      expect(error).toBeLessThanOrEqual(1e-6);
    }
  });

  it('handles four windings, nested repeated instances, per-instance parameters and name collisions', async () => {
    const make = (cards: string) => [
      'nested multiwinding',
      '.subckt xf p s t u kc=0.2',
      'L1 p 0 1m', 'L2 s 0 2m', 'L3 t 0 3m', 'L4 u 0 4m',
      cards,
      'K1_1_2 L1 L2 0.05',
      '.ends',
      '.subckt outer p s t u', 'Xinner p s t u xf kc=0.3', '.ends',
      'V1 in 0 AC 1', 'Rin in p 10',
      'XA p s t u xf kc=0.2', 'Rb p q 1', 'XB q v w z outer',
      ...['s', 't', 'u', 'v', 'w', 'z'].map(n => `R${n} ${n} 0 100`),
      '.ac lin 3 100 10000', '.end',
    ].join('\n');
    const multi = await simulate(make('K1 L1 L2 L3 L4 {kc}'));
    const explicit = await simulate(make([
      'K12 L1 L2 {kc}', 'K13 L1 L3 {kc}', 'K14 L1 L4 {kc}',
      'K23 L2 L3 {kc}', 'K24 L2 L4 {kc}', 'K34 L3 L4 {kc}',
    ].join('\n')));
    for (const n of ['p', 's', 't', 'u', 'v', 'w', 'z']) expect(multi.ac!.voltage(n)).toEqual(explicit.ac!.voltage(n));
    expect(multi.ac!.current('V1')).toEqual(explicit.ac!.current('V1'));
    expect(multi.ac!.voltage('s')).not.toEqual(multi.ac!.voltage('v'));
  });

  it.each(['K1 L1 L2', 'K1 L1 L2 L1 0.5', 'K1 L1 L2 Lmissing 0.5', 'K1 L1 L2 R2 0.5', 'K1 L1 L2 0.5 extra'])
  ('reports malformed references with line context: %s', async card => {
    await expect(simulate(deck(card))).rejects.toMatchObject({ code: 'PARSE_ERROR', line: 6, context: card });
  });

  it('bounds total nested expansion over instances through the public protocol', async () => {
    const names = Array.from({ length: 318 }, (_, i) => `L${i}`);
    const source = ['.subckt xf p', `K1 ${names.join(' ')} 0.5`, ...names.map(n => `${n} p 0 1m`),
      '.ends', '.subckt outer p', 'X1 p xf', 'X2 p xf', '.ends', 'Xouter p outer', '.op'].join('\n');
    const request = { apiVersion: '1' as const, input: { format: 'spice' as const, source } };
    const error = await simulateProtocolV1(request).catch(mapProtocolErrorV1);
    expect(error).toMatchObject({ code: 'PARSE_ERROR' });
    expect(JSON.stringify(error)).toContain('100000 coupling pair limit');
  });

  it.each(['cancel', 'deadline'] as const)('checks %s during generated pairs', async mode => {
    const names = Array.from({ length: 12 }, (_, i) => `L${i}`);
    const source = ['.subckt xf p', `K1 ${names.join(' ')} 0.5`, ...names.map(n => `${n} p 0 1m`),
      '.ends', 'X1 p xf', '.op'].join('\n');
    const request = { apiVersion: '1' as const, input: { format: 'spice' as const, source }, options: { limits: { maxWallTimeMs: 5 } } };
    const controller = new AbortController();
    let count = 0, expired = false;
    const error = await simulateProtocolV1(request, { signal: controller.signal, now: () => expired ? 6 : 0,
      onSafePoint(point) { if (point === 'compile:device' && ++count === 25) {
        if (mode === 'cancel') controller.abort(); else expired = true;
      } },
    }).catch(mapProtocolErrorV1);
    expect(error).toMatchObject({ code: mode === 'cancel' ? 'CANCELLED' : 'RESOURCE_LIMIT', phase: 'compile', details: { safePoint: 'compile:device' } });
    expect(count).toBe(25);
  });
});
