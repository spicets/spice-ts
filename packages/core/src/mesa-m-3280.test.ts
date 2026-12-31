import { expect, it } from 'vitest';
import { simulate } from './simulate.js';
import { resolveMESAInstance } from './devices/mesa-model.js';
import { createTransientSim } from './analysis/transient-driver.js';
import { parse } from './parser/index.js';
import { Resistor } from './devices/resistor.js';

// Self-authored MIT deck. ngspice-47 a80f6e3e95d51534905b1f23410a951802666656.
// Reproduce with ngspice -b: use this deck with `.control`, `set numdgt=17`,
// `set wr_singlescale`, `dc Vd -0.5 0.5 0.5` (or `op`), then
// `wrdata output i(vd) i(vg) i(vs)` and `.endc`. Each run was repeated twice.
const rows = [
  [2, '0.7u', '20u', 2, [[0.0009994763412847834, -0.0002526250188151334, -0.0007468513224696859], [1.973822735622835e-18, 1.0947163960899542e-21, -1.9749174520189245e-18], [-9.044377397469726e-7, 2.74269077274749e-9, 9.016950489293959e-7]]],
  [2, '1.2u', '35u', 3, [[0.002458627913246425, -0.0010732302878567496, -0.0013853976253896487], [1.0345936109860202e-15, 1.6792829973004623e-18, -1.0362728939833208e-15], [-1.410725599437649e-6, 1.2339108752796206e-8, 1.3983864906628502e-6]]],
  [3, '0.7u', '20u', 2, [[0.0024954033565367374, -0.00023005769529043892, -0.0022653456612462216], [2.527500159488312e-18, 6.325702950487443e-22, -2.5281327297833615e-18], [-8.635957660852936e-6, 2.742757422442403e-9, 8.633214903482152e-6]]],
  [3, '1.2u', '35u', 3, [[0.004367871228777532, -0.0009923705033566918, -0.003375500725420755], [1.5723335711793277e-15, 1.1506630530313247e-18, -1.5734842342323588e-15], [-1.3180877617125545e-5, 1.2339412836898914e-8, 1.3168538204323937e-5]]],
] as const;
const terminals = ['vd', 'vg', 'vs'] as const;
const opReference = [
  [[0.0009994763412847834, -0.0002526250188151334, -0.0007468513224696859], [-9.044377397469726e-7, 2.742690769561843e-9, 9.016950489293965e-7]],
  [[0.002458627913246425, -0.0010732302878567496, -0.0013853976253896487], [-1.4107255995996465e-6, 1.2339108739422796e-8, 1.3983864906628502e-6]],
  [[0.0024954033565367374, -0.00023005769529043892, -0.0022653456612462216], [-8.63595766068014e-6, 2.7427571457068405e-9, 8.633214903486062e-6]],
  [[0.004367871228777532, -0.0009923705033566918, -0.003375500725420755], [-1.3180877616445156e-5, 1.2339411907904129e-8, 1.3168538204326983e-5]],
] as const;
function deck(level: number, length: string, width: string, m: number, parallel: boolean, analysis: string): string {
  const instance = (index: number) => `Z${index} d g s mod l=${length} w=${width} ts=35 td=55`;
  const devices = parallel ? Array.from({ length: m }, (_, i) => instance(i + 1)).join('\n') : `${instance(1)} m=${m}`;
  return `MESA static M test
Vd d 0 0
Vg g 0 0
Vs s 0 0
${devices}
.model mod NMF(level=${level} n=1.44 vs=1.9e5 mu=0.25 d=1e-7 vto=0.15 m=2 lambda=0.15 sigma0=0.02 vsigmat=0.5 rd=5 rs=4 rg=3 ri=2 rf=2 rtc1=0.001)
${analysis}
.end`;
}
function near(actual: number, reference: number): void {
  expect(Math.abs(actual - reference), `${actual} vs ${reference}`).toBeLessThanOrEqual(1e-12 + 2e-5 * Math.abs(reference));
}

it.each(rows)('level %i M=%i matches parallel instances and native DC', async (level, length, width, m, reference) => {
  const one = (await simulate(deck(level, length, width, m, false, '.dc Vd -0.5 0.5 0.5'))).dcSweep!;
  const parallel = (await simulate(deck(level, length, width, m, true, '.dc Vd -0.5 0.5 0.5'))).dcSweep!;
  expect(one.sweepValues).toHaveLength(3);
  const errors: number[] = [];
  const kcl: number[] = [];
  for (let i = 0; i < 3; i++) {
    const values = terminals.map((name, j) => {
      const value = one.current(name)[i];
      near(value, parallel.current(name)[i]);
      near(value, reference[i][j]);
      errors.push(Math.abs(value - reference[i][j]));
      return value;
    });
    expect(Math.abs(values[0] + values[1] + values[2])).toBeLessThanOrEqual(1e-12);
    kcl.push(Math.abs(values[0] + values[1] + values[2]));
  }
  console.info(`DC level=${level} m=${m} n=${errors.length} maxA=${Math.max(...errors)} rmsA=${Math.sqrt(errors.reduce((a, x) => a + x * x, 0) / errors.length)} kclA=${Math.max(...kcl)}`);
});

it.each(rows)('level %i M=%i matches parallel instances and native OP', async (level, length, width, m) => {
  const index = rows.findIndex(row => row[0] === level && row[3] === m);
  const errors: number[] = [];
  const kcl: number[] = [];
  for (const [i, bias] of [-0.5, 0.5].entries()) {
    const make = (parallel: boolean) => deck(level, length, width, m, parallel, '.op').replace('Vd d 0 0', `Vd d 0 ${bias}`);
    const one = (await simulate(make(false))).dc!;
    const parallel = (await simulate(make(true))).dc!;
    const values = terminals.map((name, j) => {
      const value = one.current(name);
      near(value, parallel.current(name));
      near(value, opReference[index][i][j]);
      errors.push(Math.abs(value - opReference[index][i][j]));
      return value;
    });
    kcl.push(Math.abs(values[0] + values[1] + values[2]));
    expect(kcl[i]).toBeLessThanOrEqual(1e-12);
  }
  console.info(`OP level=${level} m=${m} n=${errors.length} maxA=${Math.max(...errors)} rmsA=${Math.sqrt(errors.reduce((a, x) => a + x * x, 0) / errors.length)} kclA=${Math.max(...kcl)}`);
});

it('keeps omitted and explicit M=1 identical', async () => {
  const explicit = deck(2, '0.7u', '20u', 1, false, '.op');
  const a = (await simulate(explicit)).dc!;
  const b = (await simulate(explicit.replace(' m=1\n', '\n'))).dc!;
  for (const name of terminals) expect(a.current(name)).toBe(b.current(name));
  const sweep = explicit.replace('.op', '.dc Vd -0.5 0.5 0.5');
  const c = (await simulate(sweep)).dcSweep!;
  const d = (await simulate(sweep.replace(' m=1\n', '\n'))).dcSweep!;
  for (const name of terminals) expect(c.current(name)).toEqual(d.current(name));
});

it('scales all five temperature-adjusted synthetic resistances', () => {
  const compiled = parse(deck(2, '0.7u', '20u', 2, false, '.op')).compile();
  const expected = { RD: 5 * 1.028 / 2, RS: 4 * 1.008 / 2, RG: 3 * 1.008 / 2,
    RI: 2 * 1.008 / 2, RF: 2 * 1.028 / 2 };
  for (const [suffix, value] of Object.entries(expected)) {
    const resistor = compiled.devices.find(device => device.name.toUpperCase() === `Z1.${suffix}`);
    expect(resistor).toBeInstanceOf(Resistor);
    if (resistor instanceof Resistor) expect(resistor.resistance).toBeCloseTo(value, 12);
  }
});

it.each([0, -1, Infinity, NaN])('rejects invalid M=%s', m => {
  expect(() => resolveMESAInstance({ M: m })).toThrow(expect.objectContaining({ code: 'INVALID_CIRCUIT' }));
});

it.each(['.tran 1n 10n', '.ac lin 2 1 10', '.sens v(d)'])('rejects multiplied MESA %s', async analysis => {
  await expect(simulate(deck(2, '0.7u', '20u', 2, false, analysis)))
    .rejects.toThrow(expect.objectContaining({ code: 'UNSUPPORTED_MODEL_PARAMETER' }));
});

it('rejects dynamic createTransientSim without a tran card', async () => {
  await expect(createTransientSim(deck(2, '0.7u', '20u', 2, false, '.op')))
    .rejects.toThrow(expect.objectContaining({ code: 'UNSUPPORTED_MODEL_PARAMETER' }));
});

it.each(['ac lin 2 1 10', 'tran 1n 10n'])('rejects dynamically requested control %s', async command => {
  await expect(simulate(deck(2, '0.7u', '20u', 2, false, `.control\n${command}\n.endc`)))
    .rejects.toThrow(expect.objectContaining({ code: 'UNSUPPORTED_MODEL_PARAMETER' }));
});
