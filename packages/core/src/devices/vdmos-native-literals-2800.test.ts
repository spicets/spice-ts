import { describe, expect, it } from 'vitest';
import { parseVdmosModelCard } from './vdmos-model.js';

// Self-authored MIT readback deck, ngspice-47: ngspice -b vdmos-readbacks-2800.cir.
// Vd d 0 1; Vg g 0 5; M1 d g 0 0 power;
// .model power VDMOS(VTO=-2m5 KP=1e2k LAMBDA=+2m5 RD=0 RS=0)
// .control; op; print @power[vto] @power[kp] @power[lambda]; .endc; .end
// Readbacks: -0.002, 100000, +0.002 respectively (cards on separate lines).
describe('VDMOS model numeric literals (#2800)', () => {
  it('uses the native scale prefix rather than embedded RKM', () => {
    expect(parseVdmosModelCard(['.model', 'power', 'VDMOS', 'KP=1m5']).params.KP).toBe(0.001);
  });

  it.each([
    ['+2m5', 0.002], ['-2m5', -0.002], ['1e2k', 100000],
    ['-2e1m', -0.02], ['1meg5', 1e6], ['1mil5', 25.4 * 1e-6],
    ['0.7', 7 * 0.1], ['42', 42],
  ])('reads %s as %s', (literal, expected) => {
    expect(parseVdmosModelCard(['.model', 'power', 'VDMOS', `KP=${literal}`]).params.KP).toBe(expected);
  });

  it.each([['VDMOS', 'VDMOSN'], ['VDMOSN', 'VDMOSN'], ['VDMOSP', 'VDMOSP']])(
    'preserves %s polarity and ignores datasheet annotations', (declared, type) => {
      expect(parseVdmosModelCard(['.model', 'power', declared, '(', 'VTO=2', 'KP=1m5', 'RD=0',
        'Ron=10m', 'Vds=50', 'Qg=20n', 'mfg=example', ')']))
        .toEqual({ name: 'power', type, params: { VTO: 2, KP: 0.001, RD: 0 } });
    },
  );

  it('retains the pchan flag', () => {
    expect(parseVdmosModelCard(['.model', 'power', 'VDMOS', 'PCHAN', 'VTO=-2']).type).toBe('VDMOSP');
  });

  it('handles long invalid and numeric tails without competing regex backtracking', () => {
    expect(() => parseVdmosModelCard(['.model', 'power', 'VDMOS', `KP=${'x'.repeat(100000)}`])).toThrow('Cannot parse number');
    expect(parseVdmosModelCard(['.model', 'power', 'VDMOS', `KP=1m${'5'.repeat(100000)}`]).params.KP).toBe(0.001);
  });
});
