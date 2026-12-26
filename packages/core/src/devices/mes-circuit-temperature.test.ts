import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

// Self-authored deck, MIT. Reference: ngspice-47, ngspice -b, numdgt=15.
// ngspice src/spicelib/devices/mes/mestemp.c and mesload.c use CONSTvt0.
const deck = (temperature: number, analysis: string, tc = false) => `MES temperature test
Vdd supply 0 3
Vgg gate 0 -0.5
Rd supply drain 100${tc ? ' TC1=0.005' : ''}
Z1 drain gate 0 mod
.model mod NMF (level=1)
.temp ${temperature}
${analysis}
.end
`;

// Corpus-f/lib.ts peak floors and outcomes.ts MATCH_RULE: 1% of reference peak,
// with a 1e-4 V floor for voltages and 1e-10 A floor for branch currents.
function parity(actual: readonly number[], reference: readonly number[], floor: number): void {
  expect(actual).toHaveLength(reference.length);
  const peak = Math.max(floor, ...reference.map(Math.abs));
  actual.forEach((value, i) => expect(Math.abs(value - reference[i])).toBeLessThanOrEqual(0.01 * peak));
}

const op = {
  drain: [2.612068965205034], gate: [-0.5],
  dd: [-3.87931034794965e-3], gg: [3.632067096671118e-12],
};
const sweep = {
  drain: [0.676305157409523, 1.612061596736816, 2.612068965205034],
  gate: [-0.5, -0.5, -0.5],
  dd: [-3.23694842590477e-3, -3.87938403263184e-3, -3.87931034794965e-3],
  gg: [1.696303153685891e-12, 2.632059711872287e-12, 3.632067096692279e-12],
};

describe('MES circuit temperature (#2985)', () => {
  it.each([0, 27, 80])('matches ngspice OP and DC sweep at %s C', async temperature => {
    const dc = (await simulate(deck(temperature, '.op'))).dc!;
    parity([dc.voltage('drain')], op.drain, 1e-4);
    parity([dc.voltage('gate')], op.gate, 1e-4);
    parity([dc.current('Vdd')], op.dd, 1e-10);
    parity([dc.current('Vgg')], op.gg, 1e-10);
    const result = (await simulate(deck(temperature, '.dc Vdd 1 3 1'))).dcSweep!;
    expect([...result.sweepValues]).toEqual([1, 2, 3]);
    parity([...result.voltage('drain')], sweep.drain, 1e-4);
    parity([...result.voltage('gate')], sweep.gate, 1e-4);
    parity([...result.current('Vdd')], sweep.dd, 1e-10);
    parity([...result.current('Vgg')], sweep.gg, 1e-10);
  });

  it('keeps MES vectors independent of circuit temperature for fixed resistors', async () => {
    for (const analysis of ['.op', '.dc Vdd 1 3 1']) {
      const nominal = await simulate(deck(27, analysis));
      for (const temperature of [0, 80]) {
        const actual = await simulate(deck(temperature, analysis));
        expect(actual.dc).toStrictEqual(nominal.dc);
        expect(actual.dcSweep).toStrictEqual(nominal.dcSweep);
      }
    }
  });

  it.each([[0, 2.664439654897825], [27, 2.612068965205034], [80, 2.509267240997373]])(
    'applies temperature to a TC1 resistor at %s C', async (temperature, reference) => {
      const dc = (await simulate(deck(temperature, '.op', true))).dc!;
      parity([dc.voltage('drain')], [reference], 1e-4);
    },
  );
});
