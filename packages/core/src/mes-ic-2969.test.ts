import { describe, expect, it } from 'vitest';
import { simulate } from './simulate.js';
import { parse } from './parser/index.js';
import { Circuit } from './circuit.js';

// Issue #2969 oracle receipt. Decks below are self-authored and MIT-licensed.
// ngspice-47: ngspice -n -b <deck>, with .control / set numdgt=17 / op /
// print v(d) v(g) i(Vd) i(Vg) / dc Vd 0.5 1.5 0.5 / print same / quit.
// Vg was -1, -0.5, or 0; each run was repeated with and without IC=-2m,+1k.
// Both yielded identical native numbers. PMF is not supported in spice-ts.
// show z1 : icvds icvgs for IC=1,2 IC=3 returned 3 and 2, respectively.
// Comma-empty vectors are deliberately rejected even though ngspice accepts them.
const deck = (ic: string) => `MES IC oracle
Vd d 0 2
Vg g 0 -0.5
Z1 d g 0 zm ${ic}
.model zm NMF (level=1 vto=-2 beta=0.001)
.op
.end`;

describe('MES level-1 IC admission', () => {
  it.each(['AREA=1', 'OFF'])('accepts a model named ic with %s and no IC hint', async (parameter) => {
    const source = deck(parameter).replaceAll('zm', 'ic');
    const result = (await simulate(source)).dc!;
    expect(result.voltage('d')).toBeCloseTo(2, 10);
    expect(result.current('Vd')).toBeCloseTo(-0.0015517241404410347, 9);
  });

  it.each(['IC=1', 'IC=-2m,+1k'])('accepts %s without imposing terminal voltages', async (ic) => {
    const result = (await simulate(deck(ic))).dc!;
    expect(result.voltage('d')).toBeCloseTo(2, 10);
    expect(result.voltage('g')).toBeCloseTo(-0.5, 10);
    expect(result.current('Vd')).toBeCloseTo(-0.0015517241404410347, 9);
  });

  it.each(['IC=', 'IC=,1', 'IC=1,', 'IC=1,,2', 'IC=(1,,2)', 'IC=(1,)', 'IC=1,2,', 'IC=(1,2,)', 'IC=1,2,3', 'IC=NaN', 'IC=1e999'])('reports invalid vector %s with element and line', (ic) => {
    expect(() => parse(deck(ic))).toThrow(expect.objectContaining({ code: 'PARSE_ERROR', line: 4, context: `Z1 d g 0 zm ${ic}` }));
  });

  it.each(['IC=1 2,', 'IC=(1,2))'])('rejects malformed vector %s with element and line', (ic) => {
    expect(() => parse(deck(ic))).toThrow(expect.objectContaining({ code: 'PARSE_ERROR', line: 4, context: `Z1 d g 0 zm ${ic}`, message: expect.stringContaining('Z1') }));
  });

  it.each(['IC=1 , ,2', 'IC=(1 , )', 'IC=1 ,', 'IC=1,  ,2'])('rejects whitespace-separated empty components in %s', (ic) => {
    expect(() => parse(deck(ic))).toThrow(expect.objectContaining({ code: 'PARSE_ERROR', line: 4, context: `Z1 d g 0 zm ${ic}` }));
  });

  it.each<Record<string, number>>([{ ICVGS: 2 }, { ICVDS: Infinity }, { ICVDS: NaN }, { ICVDS: 1, ICVGS: -Infinity }, { ICVDS: 1, ICVGS: NaN }])('rejects invalid builder hints %j on serialization', (params) => {
    const circuit = new Circuit();
    circuit.addZDevice('Z1', 'd', 'g', '0', 'zm', params);
    expect(() => circuit.toNetlist()).toThrow(/ICV/);
  });

  it.each<Record<string, number>>([{ ICVGS: 2 }, { ICVDS: Infinity }, { ICVDS: NaN }, { ICVDS: 1, ICVGS: -Infinity }, { ICVDS: 1, ICVGS: NaN }])('rejects invalid builder hints %j on compilation', (params) => {
    const circuit = parse(deck(''));
    circuit.addZDevice('Z2', 'd', 'g', '0', 'zm', params);
    expect(() => circuit.compile()).toThrow(/ICV/);
  });

  it('rejects a long malformed parameter without losing the element context', () => {
    const ic = '-ic=1'.repeat(10000) + 'X';
    expect(() => parse(deck(ic))).toThrow(expect.objectContaining({ code: 'PARSE_ERROR', line: 4, message: expect.stringContaining('Z1') }));
  });

  it.each(['IC=1 2', 'IC=1,2', 'IC=(1,2)', 'IC=1 , 2', 'IC=(1 , 2)', 'IC=1,2 AREA=1', 'IC=1 , 2 OFF'])('accepts valid spaced vector %s', (ic) => {
    expect(parse(deck(ic)).toNetlist()).toContain('IC=1,2');
  });

  it('round-trips an IC vector through serialization', () => {
    const text = parse(deck('IC=-2m,+1k')).toNetlist();
    expect(text).toContain('IC=-0.002,1000');
    expect(parse(text).toNetlist()).toBe(text);
  });

  it('accepts a native parenthesized IC vector', async () => {
    const result = (await simulate(deck('IC=(1,-0.5)'))).dc!;
    expect(result.current('Vd')).toBeCloseTo(-0.0015517241404410347, 9);
    expect(parse(deck('IC=(1,-0.5)')).toNetlist()).toContain('IC=1,-0.5');
  });

  it('preserves the prior gate value when a repeated IC specifies only drain', () => {
    expect(parse(deck('IC=1,2 IC=3')).toNetlist()).toContain('IC=3,2');
  });

  it('round-trips subcircuit IC hints', async () => {
    const text = `MES IC subcircuit
Vd d 0 2
Vg g 0 -0.5
X1 d g 0 cell
.subckt cell d g s
Z1 d g s zm IC=-2m,+1k
.ends cell
.model zm NMF (level=1 vto=-2 beta=0.001)
.op
.end`;
    const emitted = parse(text).toNetlist();
    expect(emitted).toMatch(/IC=-2m,\+1k/i);
    expect((await simulate(emitted)).dc!.current('Vd')).toBeCloseTo(-0.0015517241404410347, 9);
  });

  it.each([
    [-1, -0.0007692307722407688, 4.019999758783033e-12, [-0.0005413105428205413, -0.0007407407427507405, -0.0007692307717407688], [2.519999698478791e-12, 3.019999738322665e-12, 3.519999752511391e-12]],
    [-0.5, -0.0015517241404410347, 3.01999812429686e-12, [-0.0010919540239985057, -0.001494252875073219, -0.0015517241399410347], [1.519997906581318e-12, 2.0199980702642605e-12, 2.5199981101081344e-12]],
    [0, -0.0025000000020099999, 2.0099999709247405e-12, [-0.0017592592597692573, -0.002407407408417407, -0.0025000000015100001], [5.099981391833937e-13, 1.0099997673979242e-12, 1.5099999310808666e-12]],
  ])('matches native OP and DC for gate %s', async (gate, op, gateOp, currents, gateCurrents) => {
    const close = (actual: number, expected: number) => expect(Math.abs(actual - expected)).toBeLessThanOrEqual(1e-6 * Math.abs(expected) + 1e-10);
    for (const ic of ['', 'IC=-2m,+1k']) {
      const source = deck(ic).replace('Vg g 0 -0.5', `Vg g 0 ${gate}`);
      const result = (await simulate(source)).dc!;
      close(result.voltage('d'), 2);
      close(result.voltage('g'), gate);
      close(result.current('Vd'), op);
      close(result.current('Vg'), gateOp);
      const dc = (await simulate(source.replace('.op', '.dc Vd 0.5 1.5 0.5'))).dcSweep!;
      for (let i = 0; i < 3; i++) {
        close(dc.voltage('d')[i], 0.5 + 0.5 * i);
        close(dc.voltage('g')[i], gate);
        close(dc.current('Vd')[i], currents[i]);
        close(dc.current('Vg')[i], gateCurrents[i]);
      }
    }
  });

  it.each([[2, 'NMF', 'MESA'], [5, 'NHFET', 'HFET']] as const)('rejects IC for other Z families, level %s', async (level, polarity, family) => {
    const text = deck('IC=1,2').replace('NMF (level=1 vto=-2 beta=0.001)', `${polarity} (level=${level})`);
    await expect(simulate(text)).rejects.toMatchObject({ code: 'UNSUPPORTED_MODEL_PARAMETER', deviceName: 'Z1', parameter: 'IC', model: family, line: 4 });
  });

  it('keeps ordinary transient behavior with and without IC', async () => {
    const tran = (ic: string) => deck(ic).replace('.op', '.tran 1n 10n');
    const plain = (await simulate(tran(''))).transient!;
    const hinted = (await simulate(tran('IC=1,2'))).transient!;
    expect(hinted.time).toEqual(plain.time);
    expect(hinted.voltage('d')).toEqual(plain.voltage('d'));
    await expect(simulate(tran('').replace('.tran 1n 10n', '.tran 1n 10n UIC'))).resolves.toBeDefined();
  });

  it('rejects IC with transient UIC using a typed error', async () => {
    await expect(simulate(deck('IC=1,-0.5').replace('.op', '.tran 1n 10n UIC')))
      .rejects.toMatchObject({ code: 'UNSUPPORTED_MODEL_PARAMETER', deviceName: 'Z1', parameter: 'IC' });
  });
});
