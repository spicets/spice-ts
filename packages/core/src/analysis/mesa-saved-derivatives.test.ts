import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { InvalidCircuitError } from '../errors.js';

// Self-authored MIT circuit. Identical deck bytes run twice with ngspice-47:
// ngspice -b -r output.raw deck.cir (binary doubles, no printed rounding).
// OP and sweep use the same options; expected vectors are native output.
const deck = `MESA derivatives
Vd d 0 1
Vg g 0 -0.5
Z1 d g 0 mod l=1u w=20u
.model mod nmf level=2
.options reltol=1e-10 abstol=1e-14 vntol=1e-12
.save @Z1[GM] @z1[gds]
.op
.end`;

describe('MESA saved derivatives', () => {
  it('saves native nominal OP derivatives', async () => {
    const result = await simulate(deck);
    for (const [key, expected] of [['gm', 2.134882918284593e-3], ['gds', 2.372524630160349e-4]] as const) {
      const actual = result.dc!.deviceVectors.get(`@z1[${key}]`)?.[0];
      expect(actual).toBeDefined();
      expect(Math.abs(actual! - expected)).toBeLessThanOrEqual(expected * 1e-4);
    }
  });

  it.each([
    ['low', 'Vg g 0 -0.5', 'Vg g 0 -1.5', 2.9495206391719315e-6, 2.4483410847653044e-7],
    ['cutoff', 'Vg g 0 -0.5', 'Vg g 0 -3', 8.885690141371396e-21, 7.369052846092458e-22],
    ['high', 'Vg g 0 -0.5', 'Vg g 0 0', 0.003163335353555977, 0.0002442388511260125],
    ['reverse', 'Vd d 0 1', 'Vd d 0 -0.5', 0.0026715731081486376, 0.0011137570500897253],
    ['geometry', 'l=1u w=20u', 'l=0.7u w=12u', 0.0015091808573482052, 0.0001603369917577297],
    ['temperature', '\n.op\n', '\n.temp 80\n.op\n', 0.0021346808300723237, 0.0002376837174760872],
  ])('matches native %s OP', async (_name, from, to, gm, gds) => {
    const result = await simulate(deck.replace(from, to));
    for (const [key, expected] of [['gm', gm], ['gds', gds]] as const) {
      const actual = result.dc!.deviceVectors.get(`@z1[${key}]`)![0];
      expect(Number.isFinite(actual)).toBe(true);
      expect(Math.abs(actual - expected), `${key}: ${actual} vs ${expected}`)
        .toBeLessThanOrEqual(Math.abs(expected) > 1e-10 ? Math.abs(expected) * 1e-4 : 1e-12);
    }
  });

  it.each(['', ' dtemp=10', ' ts=40 td=45'])('matches separate temperature sweep points with instance%s', async instance => {
    const circuit = deck.replace('l=1u w=20u', `l=1u w=20u${instance}`);
    const sweep = (await simulate(circuit.replace('\n.op\n', '\n.dc temp 27 80 26.5\n'))).dcSweep!;
    for (const [index, temperature] of [27, 53.5, 80].entries()) {
      const op = (await simulate(circuit.replace('\n.op\n', `\n.temp ${temperature}\n.op\n`))).dc!;
      for (const key of ['gm', 'gds']) {
        expect(sweep.deviceVectors.get(`@z1[${key}]`)![index]).toBeCloseTo(op.deviceVectors.get(`@z1[${key}]`)![0], 12);
      }
    }
  });

  it('restores circuit temperature after a sweep with instance offsets', async () => {
    const circuit = deck.replace('l=1u w=20u', 'l=1u w=20u dtemp=10')
      .replace('\n.op\n', '\n.temp 45\n.op\n');
    const expected = (await simulate(circuit)).dc!.deviceVectors.get('@z1[gds]')![0];
    const result = await simulate(circuit.replace('\n.op\n', '\n.dc temp 27 80 26.5\n.op\n'));
    expect(result.dc!.deviceVectors.get('@z1[gds]')![0]).toBeCloseTo(expected, 12);
  });

  it('does not save the unrequested derivative', async () => {
    const result = await simulate(deck.replace('@Z1[GM] @z1[gds]', '@Z1[GM]'));
    expect(result.dc!.deviceVectors.has('@z1[gm]')).toBe(true);
    expect(result.dc!.deviceVectors.has('@z1[gds]')).toBe(false);
  });

  it('saves aligned sweep vectors without altering other outputs', async () => {
    const sweep = deck.replace('.save @Z1[GM] @z1[gds]', '.save all @z1[id] @z1[ig] @z1[is] SAVES')
      .replace('\n.op\n', '\n.dc Vd 0.2 0.8 0.2\n');
    const saved = (await simulate(sweep.replace('SAVES', '@Z1[GM] @z1[gds]'))).dcSweep!;
    const plain = (await simulate(sweep.replace('SAVES', ''))).dcSweep!;
    expect(Array.from(saved.sweepValues)).toEqual([0.2, 0.4, 0.6000000000000001, 0.8]);
    for (const [key, values] of [
      ['gm', [0.0011004304595699892, 0.0017484655148331126, 0.0019709067784735666, 0.002072174635145227]],
      ['gds', [0.0017676646150790302, 0.0005524800567754325, 0.00031203181420844583, 0.0002536535558902005]],
    ] as const) {
      const actual = saved.deviceVectors.get(`@z1[${key}]`)!;
      expect(actual.length).toBe(values.length);
      values.forEach((value, i) => expect(Math.abs(actual[i] - value), `${key}[${i}]`).toBeLessThanOrEqual(value * 1e-4));
      expect(plain.deviceVectors.has(`@z1[${key}]`)).toBe(false);
    }
    expect(saved.voltages).toEqual(plain.voltages);
    expect(saved.currents).toEqual(plain.currents);
    for (const key of ['id', 'ig', 'is']) expect(saved.deviceVectors.get(`@z1[${key}]`)).toEqual(plain.deviceVectors.get(`@z1[${key}]`));
  });

  it('reads the final TEMPER-dependent device state after an unsaved control sweep', async () => {
    const control = deck.replace('nmf level=2', 'nmf level=2 vto={-1.26 + 0.001*temper}')
      .replace('.save @Z1[GM] @z1[gds]\n.op', () => `.control
 dc temp 27 80 26.5
 let output = @z1[gds]
 echo result $&output
 .endc`);
    const result = await simulate(control);
    const actual = Number(result.control!.output[0].split(' ')[1]);
    const finalOp = (await simulate(deck.replace('nmf level=2', 'nmf level=2 vto={-1.26 + 0.001*temper}')
      .replace('\n.op\n', '\n.temp 80\n.op\n'))).dc!.deviceVectors.get('@z1[gds]')![0];
    expect(Math.abs(actual - finalOp)).toBeLessThan(1e-9);
  });

  it('reads the final temperature state after an unsaved control sweep', async () => {
    const control = deck.replace('.save @Z1[GM] @z1[gds]\n.op', () => `.control
 dc temp 27 80 26.5
 let output = @z1[gds]
 echo result $&output
 .endc`);
    const result = await simulate(control);
    const actual = Number(result.control!.output[0].split(' ')[1]);
    const finalOp = (await simulate(deck.replace('\n.op\n', '\n.temp 80\n.op\n'))).dc!.deviceVectors.get('@z1[gds]')![0];
    expect(Math.abs(actual - finalOp)).toBeLessThan(1e-9);
  });

  it('reads OP derivatives repeatedly through control let', async () => {
    const control = deck.replace('.save @Z1[GM] @z1[gds]\n.op', () => `.control
op
let first = @Z1[GM]
let second = @z1[gm]
let output = @z1[gds]
echo op $&first $&second $&output
.endc`);
    const result = await simulate(control);
    expect(result.control!.output.length, JSON.stringify(result.control!.output)).toBe(1);
    const values = result.control!.output[0].split(' ').slice(1).map(Number);
    expect(values.every(Number.isFinite), JSON.stringify(result.control!.output)).toBe(true);
    expect(values[0]).toBe(values[1]);
    expect(Math.abs(values[0] - 0.002134882918284593)).toBeLessThanOrEqual(0.002134882918284593e-4);
    expect(Math.abs(values[2] - 0.00023725246301603485)).toBeLessThanOrEqual(0.00023725246301603485e-4);
  });

  it('retains explicit control sweep vectors through repeated reads', async () => {
    const control = deck.replace('.save @Z1[GM] @z1[gds]\n.op', () => `.control
save all @Z1[GM] @z1[gds]
dc Vd 0.2 0.8 0.2
let copy = @z1[gm]
let residual = vecmax(abs(copy - @z1[gm]))
echo residual $&residual
.endc`);
    const result = await simulate(control);
    expect(result.control!.output).toEqual(['residual 0']);
    const sweep = result.control!.runs[0].result.dcSweep!;
    expect(Array.from(sweep.sweepValues)).toEqual([0.2, 0.4, 0.6000000000000001, 0.8]);
    for (const [key, values] of [
      ['gm', [0.0011004304595699892, 0.0017484655148331126, 0.0019709067784735666, 0.002072174635145227]],
      ['gds', [0.0017676646150790302, 0.0005524800567754325, 0.00031203181420844583, 0.0002536535558902005]],
    ] as const) {
      const actual = sweep.deviceVectors.get(`@z1[${key}]`)!;
      expect(actual.length).toBe(values.length);
      values.forEach((value, i) => expect(Math.abs(actual[i] - value), `${key}[${i}]`).toBeLessThanOrEqual(value * 1e-4));
    }
  });

  it.each(['.tran 1n 2n', '.ac lin 2 1 2'])('rejects unsupported %s saves with typed errors', async analysis => {
    await expect(simulate(deck.replace('\n.op\n', `\n${analysis}\n`))).rejects.toBeInstanceOf(InvalidCircuitError);
  });

  it('rejects level 3 derivative saves', async () => {
    await expect(simulate(deck.replace('nmf level=2', 'nmf level=3'))).rejects.toBeInstanceOf(InvalidCircuitError);
  });
});
