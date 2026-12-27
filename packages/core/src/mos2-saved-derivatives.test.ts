import { describe, expect, it } from 'vitest';
import { simulate } from './simulate.js';

// Self-authored MIT circuits. ngspice-47, two identical runs per case, numdgt=17.
// mos2ask.c returns the retained MOS2gm/MOS2gds/MOS2gmbs without sign adjustment.
// https://github.com/ngspice/ngspice/blob/ngspice-47/src/spicelib/devices/mos2/mos2ask.c
const cases = [
  {"name":"n-normal-dc","deck":"MOS2 self-authored MIT n-normal\nvd d 0 1\nvg g 0 0\nvb b 0 -0.5\nm1 d g 0 b nm w=10u l=1u\n.model nm nmos(level=2 vto=0.7 kp=100u gamma=0.4 phi=0.7 lambda=0.03)\n\n.save @m1[gm] @m1[gds] @m1[gmbs]\n.dc vg 0 2 1\n","reference":[[0,0,0],[0.00017215518525572865,5.222314170435247e-07,3.0407664857155e-05],[0.0010309278350515462,6.225769204435037e-05,0.00015991529171496905]]},
  {"name":"n-normal-op","deck":"MOS2 self-authored MIT n-normal\nvd d 0 1\nvg g 0 2\nvb b 0 -0.5\nm1 d g 0 b nm w=10u l=1u\n.model nm nmos(level=2 vto=0.7 kp=100u gamma=0.4 phi=0.7 lambda=0.03)\n\n.save @m1[gm] @m1[gds] @m1[gmbs]\n.op\n","reference":[[0.0010309278350515462,6.225769204435037e-05,0.00015991529171496905]]},
  {"name":"p-normal-dc","deck":"MOS2 self-authored MIT p-normal\nvd d 0 -1\nvg g 0 0\nvb b 0 0.5\nm1 d g 0 b nm w=10u l=1u\n.model nm pmos(level=2 vto=-0.7 kp=100u gamma=0.4 phi=0.7 lambda=0.03)\n\n.save @m1[gm] @m1[gds] @m1[gmbs]\n.dc vg 0 -2 -1\n","reference":[[0,0,0],[0.00017215518525572865,5.222314170435247e-07,3.0407664857155e-05],[0.0010309278350515462,6.225769204435037e-05,0.00015991529171496905]]},
  {"name":"p-normal-op","deck":"MOS2 self-authored MIT p-normal\nvd d 0 -1\nvg g 0 -2\nvb b 0 0.5\nm1 d g 0 b nm w=10u l=1u\n.model nm pmos(level=2 vto=-0.7 kp=100u gamma=0.4 phi=0.7 lambda=0.03)\n\n.save @m1[gm] @m1[gds] @m1[gmbs]\n.op\n","reference":[[0.0010309278350515462,6.225769204435037e-05,0.00015991529171496905]]},
  {"name":"n-reverse-dc","deck":"MOS2 self-authored MIT n-reverse\nvd d 0 1\nvg g 0 0\nvb b 0 -0.5\nm1 0 g d b nm w=10u l=1u\n.model nm nmos(level=2 vto=0.7 kp=100u gamma=0.4 phi=0.7 lambda=0.03)\n\n.save @m1[gm] @m1[gds] @m1[gmbs]\n.dc vg 0 2 1\n","reference":[[0,0,0],[0.00017215518525572865,5.222314170435247e-07,3.0407664857155e-05],[0.0010309278350515462,6.225769204435037e-05,0.00015991529171496905]]},
  {"name":"n-reverse-op","deck":"MOS2 self-authored MIT n-reverse\nvd d 0 1\nvg g 0 2\nvb b 0 -0.5\nm1 0 g d b nm w=10u l=1u\n.model nm nmos(level=2 vto=0.7 kp=100u gamma=0.4 phi=0.7 lambda=0.03)\n\n.save @m1[gm] @m1[gds] @m1[gmbs]\n.op\n","reference":[[0.0010309278350515462,6.225769204435037e-05,0.00015991529171496905]]},
  {"name":"p-reverse-dc","deck":"MOS2 self-authored MIT p-reverse\nvd d 0 -1\nvg g 0 0\nvb b 0 0.5\nm1 0 g d b nm w=10u l=1u\n.model nm pmos(level=2 vto=-0.7 kp=100u gamma=0.4 phi=0.7 lambda=0.03)\n\n.save @m1[gm] @m1[gds] @m1[gmbs]\n.dc vg 0 -2 -1\n","reference":[[0,0,0],[0.00017215518525572865,5.222314170435247e-07,3.0407664857155e-05],[0.0010309278350515462,6.225769204435037e-05,0.00015991529171496905]]},
  {"name":"p-reverse-op","deck":"MOS2 self-authored MIT p-reverse\nvd d 0 -1\nvg g 0 -2\nvb b 0 0.5\nm1 0 g d b nm w=10u l=1u\n.model nm pmos(level=2 vto=-0.7 kp=100u gamma=0.4 phi=0.7 lambda=0.03)\n\n.save @m1[gm] @m1[gds] @m1[gmbs]\n.op\n","reference":[[0.0010309278350515462,6.225769204435037e-05,0.00015991529171496905]]},
  {"name":"n-multi-dc","deck":"MOS2 self-authored MIT n-multi\nvd d 0 1\nvg g 0 0\nvb b 0 -0.5\nm1 d g 0 b nm w=10u l=1u m=2 ad=20p as=20p\n.model nm nmos(level=2 vto=0.7 kp=100u gamma=0.4 phi=0.7 lambda=0.03)\n\n.save @m1[gm] @m1[gds] @m1[gmbs]\n.dc vg 0 2 1\n","reference":[[0,0,0],[0.0003443103705114573,1.0444628340870493e-06,6.081532971431e-05],[0.0020618556701030924,0.00012451538408870074,0.0003198305834299381]]},
  {"name":"n-multi-op","deck":"MOS2 self-authored MIT n-multi\nvd d 0 1\nvg g 0 2\nvb b 0 -0.5\nm1 d g 0 b nm w=10u l=1u m=2 ad=20p as=20p\n.model nm nmos(level=2 vto=0.7 kp=100u gamma=0.4 phi=0.7 lambda=0.03)\n\n.save @m1[gm] @m1[gds] @m1[gmbs]\n.op\n","reference":[[0.0020618556701030924,0.00012451538408870074,0.0003198305834299381]]},
  {"name":"p-temp-dc","deck":"MOS2 self-authored MIT p-temp\nvd d 0 -1\nvg g 0 0\nvb b 0 0.5\nm1 d g 0 b nm w=10u l=1u temp=65 dtemp=5\n.model nm pmos(level=2 vto=-0.7 kp=100u gamma=0.4 phi=0.7 lambda=0.03)\n.temp 45\n.save @m1[gm] @m1[gds] @m1[gmbs]\n.dc vg 0 -2 -1\n","reference":[[0,0,0],[0.00018422773350584655,7.169291511161723e-07,3.3209555986294046e-05],[0.0008621278995301816,9.839704882180814e-05,0.0001368693087491994]]},
  {"name":"p-temp-op","deck":"MOS2 self-authored MIT p-temp\nvd d 0 -1\nvg g 0 -2\nvb b 0 0.5\nm1 d g 0 b nm w=10u l=1u temp=65 dtemp=5\n.model nm pmos(level=2 vto=-0.7 kp=100u gamma=0.4 phi=0.7 lambda=0.03)\n.temp 45\n.save @m1[gm] @m1[gds] @m1[gmbs]\n.op\n","reference":[[0.0008621278995301816,9.839704882180814e-05,0.0001368693087491994]]},
  {"name":"n-circuit-temp-dc","deck":"MOS2 self-authored MIT n-circuit-temp\nvd d 0 1\nvg g 0 0\nvb b 0 -0.5\nm1 d g 0 b nm w=10u l=1u\n.model nm nmos(level=2 vto=0.7 kp=100u gamma=0.4 phi=0.7 lambda=0.03)\n.temp 45\n.save @m1[gm] @m1[gds] @m1[gmbs]\n.dc vg 0 2 1\n","reference":[[0,0,0],[0.00017450731411274516,5.863599638778723e-07,3.114129567815599e-05],[0.0009446869062845403,7.608558259260789e-05,0.00014812395554098215]]},
  {"name":"n-circuit-temp-op","deck":"MOS2 self-authored MIT n-circuit-temp\nvd d 0 1\nvg g 0 2\nvb b 0 -0.5\nm1 d g 0 b nm w=10u l=1u\n.model nm nmos(level=2 vto=0.7 kp=100u gamma=0.4 phi=0.7 lambda=0.03)\n.temp 45\n.save @m1[gm] @m1[gds] @m1[gmbs]\n.op\n","reference":[[0.0009446869062845403,7.608558259260789e-05,0.00014812395554098215]]},
  {"name":"p-dtemp-dc","deck":"MOS2 self-authored MIT p-dtemp\nvd d 0 -1\nvg g 0 0\nvb b 0 0.5\nm1 d g 0 b nm w=10u l=1u dtemp=5\n.model nm pmos(level=2 vto=-0.7 kp=100u gamma=0.4 phi=0.7 lambda=0.03)\n.temp 45\n.save @m1[gm] @m1[gds] @m1[gmbs]\n.dc vg 0 -2 -1\n","reference":[[0,0,0],[0.00018001895990619134,6.388604864160679e-07,3.218541813101267e-05],[0.0009228466645464735,8.553512605028153e-05,0.000145142953673739]]},
  {"name":"p-dtemp-op","deck":"MOS2 self-authored MIT p-dtemp\nvd d 0 -1\nvg g 0 -2\nvb b 0 0.5\nm1 d g 0 b nm w=10u l=1u dtemp=5\n.model nm pmos(level=2 vto=-0.7 kp=100u gamma=0.4 phi=0.7 lambda=0.03)\n.temp 45\n.save @m1[gm] @m1[gds] @m1[gmbs]\n.op\n","reference":[[0.0009228466645464735,8.553512605028153e-05,0.000145142953673739]]},
  {"name":"n-rd-rs-dc","deck":"MOS2 self-authored MIT n-rd-rs\nvd supply 0 1.5\nrload supply d 100\nvg g 0 0\nvb b 0 -0.5\nm1 d g 0 b nm w=10u l=1u\n.model nm nmos(level=2 vto=0.7 kp=100u gamma=0.4 phi=0.7 lambda=0.03 rd=10 rs=12)\n\n.save @m1[gm] @m1[gds] @m1[gmbs]\n.dc vg 0 2 1\n","reference":[[0,0,0],[0.00017463278260490222,5.373689699958547e-07,3.084400521870945e-05],[0.0010747363362393516,1.9861043018994425e-05,0.00016570132350085992]]},
  {"name":"n-rd-rs-op","deck":"MOS2 self-authored MIT n-rd-rs\nvd supply 0 1.5\nrload supply d 100\nvg g 0 2\nvb b 0 -0.5\nm1 d g 0 b nm w=10u l=1u\n.model nm nmos(level=2 vto=0.7 kp=100u gamma=0.4 phi=0.7 lambda=0.03 rd=10 rs=12)\n\n.save @m1[gm] @m1[gds] @m1[gmbs]\n.op\n","reference":[[0.0010747354200357452,1.9861008981495013e-05,0.00016570116304568948]]},
];
const keys = ['gm', 'gds', 'gmbs'];

describe('MOS2 saved derivatives', () => {
  it('resolves a hierarchical control read without aliasing unsupported models', async () => {
    const result = await simulate(`MOS2 hierarchy
vd d 0 1
vg g 0 2
vb b 0 -0.5
.subckt cell d g b
m1 d g 0 b nm w=10u l=1u
.model nm nmos(level=2 vto=0.7 kp=100u gamma=0.4 phi=0.7 lambda=0.03)
.ends
x1 d g b cell
.control
op
let value = @m.x1.m1[gm]
echo value $&value
.endc
.end`);
    expect(result.control!.output[0]).toMatch(/^value 0\.0010309/);
    const unsupported = cases[1].deck.replace('level=2', 'level=3');
    const other = await simulate(`${unsupported}.end`);
    expect(other.dc!.deviceVectors.has('@m1[gm]')).toBe(false);
  });
  it('retains a saved control OP vector after a later operating point', async () => {
    const deck = cases[1].deck.replace(/\.save [^\n]+\n/, '').replace('.op\n', '');
    const result = await simulate(`${deck}.control
save @m1[gm] @m1[gds] @m1[gmbs]
op
let old = @m1[gm]
alter vg = 1
op
setplot op1
let residual = abs(old - @m1[gm])
echo residual $&residual
.endc
.end`);
    expect(result.control!.output).toEqual(['residual 0']);
  });
  it('retains the first sweep after another control analysis', async () => {
    const deck = cases[0].deck.replace(/\.save [^\n]+\n/, '').replace(/\.dc [^\n]+\n/, '');
    const result = await simulate(`${deck}.control
save @m1[gm] @m1[gds] @m1[gmbs]
dc vg 0 2 1
let old = @m1[gm]
dc vg 2 3 .5
setplot dc1
let residual = vecmax(abs(old - @m1[gm]))
echo residual $&residual
.endc
.end`);
    expect(result.control!.output).toEqual(['residual 0']);
  });

  it.each(['gm', 'gds', 'gmbs'])('rejects %s saves outside OP/DC', async key => {
    const deck = cases[1].deck.replace(/\.save [^\n]+/, `.save @m1[${key}]`).replace('.op', '.tran 1n 2n');
    await expect(simulate(`${deck}.end`)).rejects.toThrow(/Unsupported saved device vector.*MOS2 tran/);
  });

  it.each(cases)('matches ngspice for $name with top-level and retained control saves', async ({ deck, reference }) => {
    const top = await simulate(`${deck}.end`);
    const command = deck.includes('.dc ') ? deck.match(/\.dc ([^\n]+)/)![1] : undefined;
    const controlDeck = deck.replace(/\.save [^\n]+\n/, '').replace(/\.(?:dc|op)[^\n]*\n/, '');
    const controlled = await simulate(`${controlDeck}.control\nsave @m1[gm] @m1[gds] @m1[gmbs]\n${command ? `dc ${command}` : 'op'}\n.endc\n.end`);
    const control = controlled.control!.runs[0].result;
    for (const result of [top, control]) {
      const vectors = (result.dc ?? result.dcSweep)!.deviceVectors;
      for (const [j, key] of keys.entries()) {
        const values = vectors.get(`@m1[${key}]`)!;
        expect(values).toHaveLength(reference.length);
        for (const [i, actual] of values.entries()) {
          const expected = reference[i][j];
          expect(Number.isFinite(actual)).toBe(true);
          expect(Math.abs(actual - expected)).toBeLessThanOrEqual(1e-11 + 1e-5 * Math.abs(expected));
        }
      }
    }
  });
});
