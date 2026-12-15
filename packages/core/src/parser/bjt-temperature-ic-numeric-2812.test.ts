import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parse } from './index.js';
import { BJT } from '../devices/bjt.js';
import { ParseError } from '../errors.js';

// Self-authored MIT fixture. ngspice-47: ngspice -b <deck> with
// .control / op / print @q1[temp] i(vc) / quit / .endc.
const deck = (instance: string) => `BJT temperature numeric #2812
VC c 0 0.1
VB b 0 0.05
Q1 c b 0 qm ${instance}
.model qm NPN(IS=1e-14 BF=100 CJE=1n CJC=1n)
.op
.end`;

describe('BJT temperature and IC numeric literals (#2812)', () => {
  it('resolves TEMP=2k5 to 2000 C through the public API', async () => {
    const circuit = parse(deck('TEMP=2k5'));
    const q = circuit.compile().devices.find(device => device.name === 'Q1') as BJT;
    expect(q.getTemperature()).toBe(2000);
    const actual = (await simulate(deck('TEMP=2k5'))).dc!.current('VC');
    const explicit = (await simulate(deck('TEMP=2000'))).dc!.current('VC');
    expect(actual).toBe(explicit);
    expect(Math.abs(actual - (-4.83932924781323e4)) / 4.83932924781323e4).toBeLessThanOrEqual(1e-5);
  });

  it.each(['NPN', 'PNP'])('matches DTEMP and ordinary numbers for %s', async type => {
    const make = (instance: string) => type === 'NPN' ? deck(instance) : deck(instance)
      .replace('VC c 0 0.1', 'VC c 0 -0.1').replace('VB b 0 0.05', 'VB b 0 -0.05')
      .replace('qm NPN', 'qm PNP');
    for (const [actual, reference] of [['DTEMP=2m5', 'DTEMP=0.002'], ['TEMP=5e1', 'TEMP=50'], ['TEMP=50', 'TEMP=50'], ['DTEMP=2m', 'DTEMP=0.002']]) {
      const getQ = (value: string) => parse(make(value)).compile().devices.find(d => d.name === 'Q1') as BJT;
      expect(getQ(actual).getTemperature()).toBe(getQ(reference).getTemperature());
      expect((await simulate(make(actual))).dc!.current('VC')).toBe((await simulate(make(reference))).dc!.current('VC'));
    }
  });

  it.each(['TEMP=1k5!', 'TEMP=1e999', 'DTEMP=NaN', 'DTEMP=1e999', 'IC=200m5!', 'IC=1e999', 'IC=200m5,1e999', 'NOPE=1k5'])(
    'retains structured errors for %s', value => {
      try {
        parse(deck(value));
        throw new Error('expected parse failure');
      } catch (error) {
        expect(error).toBeInstanceOf(ParseError);
        expect(error).toMatchObject({ line: 4, context: `Q1 c b 0 qm ${value.replace(',', ' ')}` });
      }
    },
  );

  it.each([['IC=200m5', 'IC=0.2'], ['IC=200m5,1m5', 'IC=0.2,0.001']])(
    'matches compiled values and UIC waveform for %s', async (input, reference) => {
      const tran = (ic: string) => `BJT IC numeric #2812
VCC supply 0 2
RC supply c 1k
RB b 0 10k
Q1 c b 0 qm ${ic}
.model qm NPN(IS=1e-14 BF=100 CJE=1n CJC=1n)
.tran 1n 20n uic
.end`;
      const actualCircuit = parse(tran(input));
      const explicitCircuit = parse(tran(reference));
      const instance = (circuit: typeof actualCircuit) =>
        (circuit.compile().devices.find(d => d.name === 'Q1') as unknown as { instance: { ICVBE?: number; ICVCE?: number } }).instance;
      expect(instance(actualCircuit)).toEqual(instance(explicitCircuit));
      const actual = (await simulate(tran(input))).transient!;
      const explicit = (await simulate(tran(reference))).transient!;
      expect(actual.time).toEqual(explicit.time);
      expect(actual.voltage('b')).toEqual(explicit.voltage('b'));
      expect(actual.voltage('c')).toEqual(explicit.voltage('c'));
    },
  );
});
