import { describe, expect, it } from 'vitest';
import { simulate } from './simulate.js';

const deck = `altermod ordering
Vd d 0 5
Vg g 0 5
M1 d g 0 power
.model power vdmos (kp=1 VTO=1 VTH0=2 VTO=3)
.control
op
print @power[vto] i(vd)
altermod power vth0=4
op
print @power[vto] i(vd)
.endc
.end
`;

describe('altermod assignment precedence', () => {
  it('uses the last mutation of a VDMOS threshold alias', async () => {
    const result = await simulate(deck);
    expect(result.dc!.current('vd')).toBeCloseTo(-0.500005, 5);
  });

  it('handles repeated mixed-case alias mutations', async () => {
    const commands = 'altermod POWER VtH0=4\naltermod power VTO=2\naltermod power vTh0=4\nop';
    const result = await simulate(deck.replace('print @power[vto] i(vd)\naltermod power vth0=4\nop\nprint @power[vto] i(vd)', commands));
    expect(result.dc!.current('vd')).toBeCloseTo(-0.500005, 5);
  });

  it('preserves the existing fixed priority of level-1 MOS aliases', async () => {
    const mos = (commands: string) => `MOS aliases
Vd d 0 2
Vg g 0 2
M1 d g 0 0 n
.model n nmos (level=1 kp=100u vto=1 vt0=0.5)
.control
${commands}
op
.endc
.end`;
    const altered = await simulate(mos('altermod n vt0=0.3\naltermod n VTO=0.8\naltermod n vt0=0.4'));
    const baseline = await simulate(mos('altermod n VTO=0.8'));
    expect(altered.dc!.current('vd')).toBeCloseTo(baseline.dc!.current('vd'), 14);
  });

  it('preserves ordinary non-alias model mutations', async () => {
    const resistor = (commands: string) => `resistor
V1 a 0 1
R1 a 0 rm
.model rm R (r=1k)
.control
${commands}
op
.endc
.end`;
    const result = await simulate(resistor('altermod rm R=3k\naltermod RM r=2k'));
    expect(result.dc!.current('v1')).toBeCloseTo(-0.0005, 12);
  });
});
