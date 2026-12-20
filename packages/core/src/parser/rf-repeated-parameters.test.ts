import { describe, expect, it } from 'vitest';
import { parse } from './index.js';
import { simulate } from '../simulate.js';

// Self-authored test decks, MIT license. References are ngspice-47 on identical decks.
const deck = (parameters: string, load = 50) => `RF repeated parameters
V1 in 0 DC 1 ${parameters}
R1 in 0 ${load}
.op
.end`;

function near(actual: number, expected: number): void {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(1e-10 + 1e-8 * Math.abs(expected));
}

describe('repeated RF voltage-port parameters', () => {
  it.each([[50, 0.5, -0.01], [100, 2 / 3, -1 / 150]])(
    'uses final z0 at load %s in the public operating point', async (load, voltage, current) => {
      const repeated = deck('portnum=1 z0=25 z0=50', load);
      expect(parse(repeated)).toBeDefined();
      for (const netlist of [repeated, deck('portnum=1 z0=50', load)]) {
        const result = await simulate(netlist);
        near(result.dc!.voltage('in'), voltage);
        near(result.dc!.current('V1'), current);
      }
    },
  );

  it.each([
    ['portnum', '1', '2'], ['z0', '25', '50'], ['pwr', '0.001', '0.004'],
    ['freq', '1e6', '2e6'], ['phase', '0', '90'],
  ])('uses the last %s in both orders and syntaxes', (key, a, b) => {
    for (const separator of ['=', ' ']) {
      for (const [first, last] of [[a, b], [b, a]]) {
        const prefix = key === 'portnum' ? '' : 'portnum=1 ';
        const repeated = `${prefix}${key}${separator}${first} ${key.toUpperCase()}${separator}${last}`;
        const finalOnly = `${prefix}${key}${separator}${last}`;
        expect(parse(deck(repeated)).toNetlist()).toBe(parse(deck(finalOnly)).toNetlist());
      }
    }
  });

  it('preserves defaults and individual assignments', () => {
    expect(parse(deck('portnum=1')).toNetlist()).toContain('portnum 1 z0 50');
    expect(parse(deck('portnum=1 z0=75')).toNetlist()).toContain('portnum 1 z0 75');
    expect(parse(deck('portnum=1 pwr=0.004')).toNetlist()).toContain('pwr 0.004 freq 1000000000');
  });

  it('matches ngspice transient samples with final power and frequency, ignoring phase', async () => {
    const netlist = `RF repeated transient
V1 in 0 portnum=1 z0=50 pwr=0.001 pwr=0.004 freq=1e6 freq=2e6 phase=90 phase=45
R1 in 0 50
.tran 1e-11 1e-7
.end`;
    const result = await simulate(netlist);
    const time = result.transient!.time;
    const voltage = result.transient!.voltage('in');
    // ngspice-47: tran 1e-8 1e-7 0 1e-11, linearize v(in).
    for (const [t, native] of [[0, 0.447213595499958], [1e-8, 0.44368718188245676],
      [5e-8, 0.3618033981892812], [1e-7, 0.13819660112498688]]) {
      const i = time.findIndex(value => value >= t);
      expect(i).toBeGreaterThanOrEqual(0);
      const actual = i === 0 ? voltage[0] : voltage[i - 1] + (voltage[i] - voltage[i - 1])
        * (t - time[i - 1]) / (time[i] - time[i - 1]);
      expect(Math.abs(actual - native)).toBeLessThanOrEqual(1e-9);
    }
  });

  it.each(['portnum', 'z0', 'pwr', 'freq', 'phase'])('rejects invalid earlier %s assignments', key => {
    const prefix = key === 'portnum' ? '' : 'portnum=1 ';
    for (const invalid of ['oops', '1e999']) {
      expect(() => parse(deck(`${prefix}${key}=${invalid} ${key}=1`))).toThrow();
    }
  });

  it('retains existing invalid and disabled port rules', () => {
    for (const parameters of [
      'z0=25 z0=50', 'portnum=1 z0=oops z0=50',
      'portnum=1 z0=1e999 z0=50', 'portnum=1 pwr=1e999 pwr=0.001',
      'portnum=0 pwr=0.001',
      'SIN(0 1 1k) portnum=1 pwr=0.001',
    ]) expect(() => parse(deck(parameters)), parameters).toThrow();
    expect(parse(deck('portnum=1.5 portnum=1')).toNetlist()).toContain('portnum 1');
    expect(parse(deck('portnum=1 portnum=0')).toNetlist()).not.toContain('portnum');
    expect(parse(deck('portnum=1 z0=50 z0=0')).toNetlist()).not.toContain('portnum');
  });
});
