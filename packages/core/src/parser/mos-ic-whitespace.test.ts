import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parse } from './index.js';

// Self-authored MIT decks. ngspice-47: ngspice -n -b, set numdgt=17.
const cases = [
  ['n', 1, 2, -8.0000000100999974e-4, [-5.250000005099999e-4, -6.937500007599996e-4, -8.0000000100999974e-4]],
  ['n', .5, 1.5, -2.750000005099999e-4, [-2.750000005099999e-4, -3.187500007599999e-4, -3.2000000100999994e-4]],
  ['p', 1, 2, 8.0000000100999974e-4, [5.250000005099999e-4, 6.937500007599996e-4, 8.0000000100999974e-4]],
  ['p', .5, 1.5, 2.750000005099999e-4, [2.750000005099999e-4, 3.187500007599999e-4, 3.2000000100999994e-4]],
] as const;
const forms = [['IC 1', 'IC=1'], ['IC 1 2', 'IC=1,2'], ['IC 1 2 0', 'IC=1,2,0']] as const;
const deck = (pol: 'n' | 'p', vd: number, vg: number, params: string, terminals = 4) => {
  const sign = pol === 'n' ? 1 : -1;
  return `MOS IC
Vd d 0 ${sign * vd}
Vg g 0 ${sign * vg}
M1 d g 0 ${terminals === 4 ? '0 ' : ''}NM ${params}
.model NM ${pol.toUpperCase()}MOS(LEVEL=1 VTO=${sign * .7} KP=100u)
.op
.dc Vd ${sign * .5} ${sign} ${sign * .25}
.end`;
};
const close = (actual: number, expected: number, rel: number) =>
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(1e-12 + rel * Math.abs(expected));

describe('MOS bare IC', () => {
  it('preserves a VDMOS case node named IC before a numeric-prefixed model', () => {
    const circuit = parse(`VDMOS case\nM1 d g 0 tj IC 2N7000\n.model 2N7000 VDMOS\n.end`);
    expect(circuit.toNetlist()).toMatch(/M1 d g 0 tj IC 2N7000/i);
    expect(() => circuit.compile()).not.toThrow();
  });

  it('preserves a numeric-prefixed VDMOS model when both neighboring names are models', async () => {
    const source = `VDMOS collision\nVd d 0 1\nVg g 0 2\nM1 d g 0 NM IC 2N7000\n.model NM NMOS\n.model IC NMOS\n.model 2N7000 VDMOS\n.op\n.end`;
    expect(parse(source).toNetlist()).toMatch(/M1 d g 0 NM IC 2N7000/i);
    const result = await simulate(source);
    expect(Math.abs(result.dc!.current('Vd') - (-2.07117e-10))).toBeLessThan(1e-15);
  });

  it('reports a missing first-position IC value without hiding a model named IC', () => {
    expect(() => parse(`missing IC\nM1 d g 0 0 NM IC\n.model NM NMOS\n.end`)).toThrow(expect.objectContaining({
      code: 'PARSE_ERROR', line: 2, context: expect.stringContaining('M1'), message: expect.stringContaining('M1'),
    }));
    expect(() => parse(`model IC\nM1 d g 0 0 IC\n.model IC NMOS\n.end`).compile()).not.toThrow();
  });

  it('keeps a five-terminal VDMOS model named IC when its case node names a model', () => {
    const circuit = parse(`VDMOS model IC\nM1 d g 0 tj NM IC\n.model NM NMOS\n.model IC VDMOS\n.end`);
    expect(circuit.toNetlist()).toMatch(/M1 d g 0 tj NM IC/i);
    expect(() => circuit.compile()).not.toThrow();
  });

  it.each(['top-level', 'subcircuit'] as const)('reports missing IC even when IC is a model in %s', scope => {
    for (const suffix of ['', ' W=10u']) {
      const mos = `M1 d g 0 0 NM IC${suffix}`;
      const models = '.model NM NMOS\n.model IC NMOS';
      const body = scope === 'top-level' ? `${mos}\n${models}` : `.subckt foo d g\n${mos}\n${models}\n.ends foo\nX1 d g foo`;
      expect(() => parse(`missing IC collision\n${body}\n.end`).compile()).toThrow(/Missing value for MOS instance parameter 'IC'/);
    }
  });

  it.each([2, 3, 4, 5, 6, 8, 9, 49, 260])('reports missing IC when model IC is four-terminal level %i', level => {
    expect(() => parse(`missing IC\nM1 d g 0 0 NM IC\n.model NM NMOS\n.model IC NMOS LEVEL=${level}\n.end`).compile())
      .toThrow(/Missing value for MOS instance parameter 'IC'/);
  });

  it.each([['', 'IC 1'], ['0 ', 'IC 1 2 0']] as const)('supports bare IC inside an instantiated subcircuit with bulk %s', async (bulk, ic) => {
    const source = (params: string) => `subcircuit IC\nVd d 0 1\nVg g 0 2\n.subckt foo d g s\nM1 d g s ${bulk}NM ${params} L=1u W=10u\n.model NM NMOS\n.ends foo\nX1 d g 0 foo\n.op\n.end`;
    const bare = await simulate(source(ic));
    const assigned = await simulate(source(ic.replace('IC ', 'IC=').replaceAll(' ', ',')));
    close(bare.dc!.current('Vd'), assigned.dc!.current('Vd'), 1e-12);
  });

  it.each(['top-level', 'subcircuit'] as const)('uses model IC when the bulk node also names a model in %s', async scope => {
    const mos = 'M1 d g 0 NM IC L=1u W=10u';
    const models = '.model NM NMOS\n.model IC NMOS(LEVEL=1 VTO=0.7 KP=100u)';
    const body = scope === 'top-level' ? `${mos}\n${models}` : `.subckt foo d g\n${mos}\n${models}\n.ends foo\nX1 d g foo`;
    const result = await simulate(`model collision\nVd d 0 1\nVg g 0 2\n${body}\n.op\n.end`);
    close(result.dc!.current('Vd'), -8.0000000100999974e-4, 1e-6);
  });

  it('accepts a bare IC value even when IC is also a model name', async () => {
    const source = deck('n', 1, 2, 'IC 1 L=1u W=10u').replace('.op', '.model IC NMOS\n.op');
    const result = await simulate(source);
    close(result.dc!.current('Vd'), -8.0000000100999974e-4, 1e-6);
  });

  it('preserves a subcircuit model named IC', () => {
    expect(() => parse(`scoped model IC\n.subckt foo d g s\nM1 d g s 0 IC\n.model IC NMOS\n.ends foo\nX1 d g 0 foo\n.end`).compile()).not.toThrow();
  });
  it('matches assigned IC and identical native OP and DC decks', async () => {
    const errors: number[] = [];
    for (const [pol, vd, vg, op, sweep] of cases) {
      for (const pair of forms) {
        const results = await Promise.all(pair.map(form => simulate(deck(pol, vd, vg, `L=1u W=10u ${form} TEMP=27`))));
        for (const result of results) {
          const actual = [result.dc!.current('Vd'), ...result.dcSweep!.current('Vd')];
          const expected = [op, ...sweep];
          actual.forEach((value, i) => { close(value, expected[i], 1e-6); errors.push((value - expected[i]) / Math.abs(expected[i])); });
        }
        close(results[0].dc!.current('Vd'), results[1].dc!.current('Vd'), 1e-12);
        results[0].dcSweep!.current('Vd').forEach((value, i) => close(value, results[1].dcSweep!.current('Vd')[i], 1e-12));
      }
    }
    console.info(`matched=${errors.length} max-relative=${Math.max(...errors.map(Math.abs))} rms-relative=${Math.sqrt(errors.reduce((sum, e) => sum + e * e, 0) / errors.length)}`);
  });

  it.each(['n', 'p'] as const)('handles first-position IC with three and four terminals for %sMOS', async pol => {
    for (const terminals of [3, 4]) {
      for (const [bare, assigned] of forms) {
        const a = await simulate(deck(pol, 1, 2, `${bare} L=1u W=10u TEMP=27`, terminals));
        const b = await simulate(deck(pol, 1, 2, `${assigned} L=1u W=10u TEMP=27`, terminals));
        close(a.dc!.current('Vd'), b.dc!.current('Vd'), 1e-12);
      }
    }
  });

  it('retains following mixed geometry and temperature parameters', async () => {
    const bare = await simulate(deck('n', 1, 2, 'L=2u W 20u IC 1 2 0 TEMP 75 M=2'));
    const assigned = await simulate(deck('n', 1, 2, 'W=20u L=2u IC=1,2,0 TEMP=75 M=2'));
    close(bare.dc!.current('Vd'), assigned.dc!.current('Vd'), 1e-12);
    expect(Math.abs(bare.dc!.current('Vd'))).toBeGreaterThan(1e-3);
  });

  it('retains a model named IC and unsupported-model diagnostics', () => {
    const namedIC = deck('n', 1, 2, 'L=1u W=10u').replace('0 0 NM ', '0 0 IC ').replace('.model NM ', '.model IC ');
    expect(parse(namedIC).toNetlist()).toMatch(/M1 d g 0 0 IC /i);
    const unsupported = deck('n', 1, 2, 'IC 1 L=1u W=10u').replace('LEVEL=1', 'LEVEL=10');
    expect(() => parse(unsupported).compile()).toThrow(expect.objectContaining({
      code: 'UNSUPPORTED_MODEL_LEVEL', deviceName: 'M1', modelName: 'NM', level: 10,
    }));
  });

  it.each(['IC', 'IC W=10u', 'IC bogus', 'IC NaN', 'IC 1e999', 'IC 1 1e999', 'IC 1 2 1e999', 'IC 1 2 3 4', 'IC 1 2 bogus'])('rejects invalid %s with element and source context', value => {
    expect(() => parse(deck('n', 1, 2, `L=1u W=10u ${value}`))).toThrow(expect.objectContaining({
      code: 'PARSE_ERROR', line: 4, context: expect.stringContaining('M1'), message: expect.stringContaining('M1'),
    }));
  });
});
