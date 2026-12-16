import { describe, expect, it } from 'vitest';
import { simulate } from './simulate.js';
import { InvalidCircuitError } from './errors.js';
import { UnsupportedControlCommandError } from './parser/control/errors.js';

// Self-authored MIT fixture. ngspice-47, identical decks, numdgt=16.
const references = {
  'NPN-1': [[8.315528090080824e-5, 8.204756635663119e-7, -8.397575856437456e-5], [5.744061292470903e-4, 5.670346170422296e-6, -5.800764774175126e-4]],
  'NPN-2': [[1.663105618016165e-4, 1.640951327132624e-6, -1.679515171287491e-4], [1.148812258494181e-3, 1.134069234084459e-5, -1.160152954835025e-3]],
  'PNP-1': [[-8.315528090080824e-5, -8.204750135663118e-7, 8.397575656437455e-5], [-5.744061292470903e-4, -5.670345470422296e-6, 5.800764754175126e-4]],
  'PNP-2': [[-1.663105618016165e-4, -1.640950027132624e-6, 1.679515131287491e-4], [-1.148812258494181e-3, -1.134069094084459e-5, 1.160152950835025e-3]],
} as const;

function deck(polarity: 'NPN' | 'PNP', multiplier: 1 | 2): string {
  const sign = polarity === 'NPN' ? '' : '-';
  return `BJT current oracle
VCC c 0 ${sign}2
VB b 0 ${sign}0.65
VE e 0 0
Q1 c b e QM m=${multiplier}
.model QM ${polarity} (IS=1e-15 BF=100 VAF=100)
.options reltol=1e-10 abstol=1e-15 vntol=1e-12
.control
save all @q1[ic] @q1[ib] @q1[ie]
dc VB ${sign}0.65 ${sign}0.7 ${sign}0.05
.endc
.end`;
}

const names = ['ic', 'ib', 'ie'] as const;
describe('saved BJT currents', () => {
  it.each([['NPN', 1], ['NPN', 2], ['PNP', 1], ['PNP', 2]] as const)(
    '%s m=%i matches ngspice at two biases and obeys terminal KCL', async (polarity, multiplier) => {
      const result = await simulate(deck(polarity, multiplier));
      const vectors = result.dcSweep!.deviceVectors;
      const expected = references[`${polarity}-${multiplier}`];
      const actual = names.map(name => vectors.get(`@q1[${name}]`)!);
      for (const vector of actual) expect(vector).toHaveLength(2);
      for (let point = 0; point < 2; point++) {
        let sum = 0;
        for (let terminal = 0; terminal < 3; terminal++) {
          const value = actual[terminal][point];
          const reference = expected[point][terminal];
          expect(Number.isFinite(value)).toBe(true);
          expect(Math.abs(value - reference)).toBeLessThanOrEqual(Math.abs(reference) > 1e-12 ? 0.01 * Math.abs(reference) : 1e-12);
          expect(Math.sign(value)).toBe(Math.sign(reference));
          sum += value;
        }
        expect(Math.abs(sum)).toBeLessThanOrEqual(1e-10);
        // Independent source branch currents measure the currents entering C and B.
        expect(Math.abs(actual[0][point] + result.dcSweep!.current('vcc')[point])).toBeLessThanOrEqual(1e-10);
        expect(Math.abs(actual[1][point] + result.dcSweep!.current('vb')[point])).toBeLessThanOrEqual(1e-10);
        expect(Math.abs(actual[2][point] + result.dcSweep!.current('ve')[point])).toBeLessThanOrEqual(1e-10);
        expect(Math.abs(result.dcSweep!.current('vcc')[point] + result.dcSweep!.current('vb')[point] + result.dcSweep!.current('ve')[point])).toBeLessThanOrEqual(1e-10);
      }
    },
  );

  it('expands savecurrents, preserves unsupported-device errors, and scales with multiplicity', async () => {
    const run = async (m: 1 | 2) => simulate(deck('NPN', m).replace('.options reltol', '.option savecurrents\n.options reltol'));
    const one = (await run(1)).dcSweep!.deviceVectors;
    const two = (await run(2)).dcSweep!.deviceVectors;
    for (const name of names) {
      expect(one.has(`@q1[${name}]`)).toBe(true);
      for (let i = 0; i < 2; i++) expect(two.get(`@q1[${name}]`)![i] / one.get(`@q1[${name}]`)![i]).toBeCloseTo(2, 5);
    }
    await expect(simulate(deck('NPN', 1).replace('Q1 c b', 'C1 c 0 1n\nQ1 c b').replace('.options reltol', '.option savecurrents\n.options reltol'))).rejects.toThrow(InvalidCircuitError);
  });

  it.each(['NPN', 'PNP'] as const)('reads mixed-case %s BJT currents after control op', async polarity => {
    const sweep = polarity === 'NPN' ? 'dc VB 0.65 0.7 0.05' : 'dc VB -0.65 -0.7 -0.05';
    const result = await simulate(deck(polarity, 1).replace(sweep, () => 'op\nlet a = @Q1[IC]\nlet b = @q1[IB]\nlet c = @Q1[ie]\necho terminal_values $&a $&b $&c'));
    const values = result.control!.output.find(line => line.startsWith('terminal_values '))!.split(' ').slice(1).map(Number);

    expect(values).toHaveLength(3);
    for (let i = 0; i < 3; i++) expect(Math.abs(values[i] - references[`${polarity}-1`][0][i])).toBeLessThan(0.01 * Math.abs(references[`${polarity}-1`][0][i]));
  });

  it.each(['ic', 'ib', 'ie'])('rejects explicitly saved transient BJT %s', async parameter => {
    const transient = deck('NPN', 1)
      .replace('VB b 0 0.65', 'VB b 0 PULSE(0.5 0.7 1n 0.1n 0.1n 3n 6n)')
      .replace('IS=1e-15 BF=100 VAF=100', 'IS=1e-15 BF=100 VAF=100 CJE=1p CJC=1p')
      .replace('save all @q1[ic] @q1[ib] @q1[ie]', `save all @q1[${parameter}]`)
      .replace('dc VB 0.65 0.7 0.05', 'tran 0.1n 5n');
    await expect(simulate(transient)).rejects.toThrow(/transient.*@q1\[i[ceb]\]/i);
  });

  it('rejects transient BJT currents expanded by savecurrents', async () => {
    const transient = deck('NPN', 1)
      .replace('.options reltol', '.option savecurrents\n.options reltol')
      .replace('save all @q1[ic] @q1[ib] @q1[ie]\n', '')
      .replace('dc VB 0.65 0.7 0.05', 'tran 0.1n 5n');
    await expect(simulate(transient)).rejects.toThrow(/transient.*@q1\[i[ceb]\]/i);
  });

  it.each([
    [1, -2.65, [-8.315528090080824e-5, -8.204756635663119e-7, -8.196366070071555e-2]],
    [-1, 0, [-8.315528090080824e-5, 8.204681598161667e-2, 8.397575656437455e-5]],
  ] as const)('matches ngspice PNP SUBS=%i substrate current readouts', async (subs, vs, expected) => {
    const netlist = deck('PNP', 1)
      .replace('Q1 c b e QM m=1', `VS s 0 ${vs}\nQ1 c b e s QM m=1`)
      .replace('VAF=100)', `VAF=100 ISS=1e-12 SUBS=${subs})`)
      .replace('dc VB -0.65 -0.7 -0.05', () => 'op\nlet a = @q1[ic]\nlet b = @q1[ib]\nlet c = @q1[ie]\necho substrate_values $&a $&b $&c');
    const result = await simulate(netlist);
    const values = result.control!.output.find(line => line.startsWith('substrate_values '))!.trim().split(/\s+/).slice(1).map(Number);
    expect(values).toHaveLength(3);
    for (let i = 0; i < 3; i++) expect(Math.abs(values[i] - expected[i])).toBeLessThan(0.01 * Math.abs(expected[i]));
  });

  it('keeps a run OP current when a later DC sweep changes the device state', async () => {
    const result = await simulate(deck('NPN', 1)
      .replace('dc VB 0.65 0.7 0.05', () => 'run\nlet a = op1.@q1[ic]\necho op_value $&a')
      .replace('.control', '.op\n.dc VB 0.65 0.7 0.05\n.control'));
    const value = Number(result.control!.output.find(line => line.startsWith('op_value '))!.trim().split(/\s+/)[1]);
    expect(Math.abs(value - references['NPN-1'][0][0])).toBeLessThan(0.01 * references['NPN-1'][0][0]);
  });

  it('keeps saved OP currents attached to their original plot', async () => {
    const result = await simulate(deck('NPN', 1).replace('dc VB 0.65 0.7 0.05', () =>
      'op\nalter VB = 0.7\nop\nlet a = op1.@q1[ic]\nlet b = @q1[ic]\necho op_values $&a $&b'));
    const values = result.control!.output.find(line => line.startsWith('op_values '))!.trim().split(/\s+/).slice(1).map(Number);
    expect(values).toHaveLength(2);
    expect(Math.abs(values[0] - references['NPN-1'][0][0])).toBeLessThan(0.01 * references['NPN-1'][0][0]);
    expect(Math.abs(values[1] - references['NPN-1'][1][0])).toBeLessThan(0.01 * references['NPN-1'][1][0]);
  });

  it('rejects nested saved BJT currents during transient analysis', async () => {
    const transient = deck('NPN', 1)
      .replace('Q1 c b e QM m=1', '.subckt stage c b e\nQ1 c b e QM m=1\n.ends stage\nX1 c b e stage')
      .replaceAll('@q1[', '@q.x1.q1[')
      .replace('dc VB 0.65 0.7 0.05', 'tran 0.1n 5n');
    await expect(simulate(transient)).rejects.toThrow(/transient.*@q\.x1\.q1\[ic\]/i);
  });

  it.each(['x1.q1', 'q.x1.q1'])('captures saved nested OP currents for %s on each historical plot', async instance => {
    const nested = deck('NPN', 1)
      .replace('Q1 c b e QM m=1', '.subckt stage c b e\nQ1 c b e QM m=1\n.ends stage\nX1 c b e stage')
      .replaceAll('@q1[', `@${instance}[`)
      .replace('dc VB 0.65 0.7 0.05', () =>
        `op\nalter VB = 0.7\nop\nlet a = op1.@${instance}[ic]\nlet b = @${instance}[ic]\necho op_values $&a $&b`);
    const result = await simulate(nested);
    const values = result.control!.output.find(line => line.startsWith('op_values '))!.trim().split(/\s+/).slice(1).map(Number);
    expect(values).toHaveLength(2);
    expect(Math.abs(values[0] - references['NPN-1'][0][0])).toBeLessThan(0.01 * references['NPN-1'][0][0]);
    expect(Math.abs(values[1] - references['NPN-1'][1][0])).toBeLessThan(0.01 * references['NPN-1'][1][0]);
  });

  it('supports compiled subcircuit names', async () => {
    const nested = deck('NPN', 1).replace('Q1 c b e QM m=1', '.subckt stage c b e\nQ1 c b e QM m=1\n.ends stage\nX1 c b e stage').replaceAll('@q1[', '@q.x1.q1[');
    const vectors = (await simulate(nested)).dcSweep!.deviceVectors;
    for (let terminal = 0; terminal < names.length; terminal++) {
      const values = vectors.get(`@q.x1.q1[${names[terminal]}]`)!;
      expect(values).toHaveLength(2);
      for (let point = 0; point < 2; point++) {
        const reference = references['NPN-1'][point][terminal];
        expect(Math.abs(values[point] - reference)).toBeLessThan(0.01 * Math.abs(reference));
      }
    }
  });

  it('rejects unknown BJT output parameters with a structured control error', async () => {
    const bad = deck('NPN', 1).replace('dc VB 0.65 0.7 0.05', 'op\nlet bad = @q1[not_a_parameter]');
    await expect(simulate(bad)).rejects.toBeInstanceOf(UnsupportedControlCommandError);
  });
});
