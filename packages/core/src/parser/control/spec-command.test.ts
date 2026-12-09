import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { simulate } from '../../simulate.js';
import { ControlScriptError } from './errors.js';

// Self-authored MIT deck, compared to ngspice 47 with set numdgt=15.
const mixed = `* spec mixed tone
v1 in 0 sin(0.5 1 1.15k)
v2 drive in sin(0 0.3 2.2k)
r1 drive out 1k
c1 out 0 100n
.tran 1u 10m`;

async function probe(control: string, expressions: string[]) {
  const lets = expressions.map((e, i) => `let probe${i} = ${e}\necho $&probe${i}`);
  const result = await simulate(`${mixed}\n.control\nset numdgt=17\n${control}\n${lets.join('\n')}\n.endc\n.end`);
  return result.control!.output.slice(-expressions.length).map(Number);
}

function compare(actual: number[], expected: number[][]): void {
  const errors = expected.map(([re, im], i) => Math.hypot(actual[2*i] - re, actual[2*i+1] - im) / Math.max(1e-9, Math.hypot(re, im)));
  console.log('spec parity', JSON.stringify({ max: Math.max(...errors), rms: Math.sqrt(errors.reduce((a, x) => a + x*x, 0) / errors.length), count: errors.length }));
  expect(Math.max(...errors)).toBeLessThanOrEqual(1e-3);
}

describe('independent ngspice-47 fixture', () => {
  it.each(['default', 'hanning', 'none', 'gaussian'])('matches mixed RC fixture with %s window', async window => {
    const fixture = (name: string) => readFileSync(new URL(`./fixtures/spec/${name}`, import.meta.url), 'utf8');
    const deck = fixture('mixed-rc.cir').split('.control')[0];
    const lines = fixture('mixed-rc.out').split('\n');
    const ranges: Record<string, [number, number?]> = {
      default: [28, 42], hanning: [54, 68], none: [80], gaussian: [92],
    };
    const [start, second] = ranges[window];
    const rows = lines.slice(start, start + 7).map(line => line.trim().split(/[,\s]+/).map(Number));
    const out = second === undefined ? rows.map(row => row.slice(3, 5)) :
      lines.slice(second, second + 7).map(line => line.trim().split(/[,\s]+/).map(Number).slice(1));
    const expected = [...rows.map(row => row.slice(second === undefined ? 1 : 2, second === undefined ? 3 : 4)), ...out];
    const expressions = ['in', 'out'].flatMap(n => Array.from({ length: 7 }, (_, i) => [`real(v(${n})[${i}])`, `imag(v(${n})[${i}])`]).flat());
    const lets = expressions.map((e, i) => `let probe${i} = ${e}\necho $&probe${i}`);
    const setting = window === 'default' ? '' : `set specwindow=${window}`;
    const frequencies = Array.from({ length: 7 }, (_, i) => `let hz${i} = frequency[${i}]\necho $&hz${i}`).join('\n');
    const result = await simulate(`${deck}\n.control\nset numdgt=17\n${setting}\ntran 1u 10m\nspec 0 3000 500 v(in) v(out)\nlet bins = length(frequency)\necho $&bins\n${frequencies}\n${lets.join('\n')}\n.endc\n.end`);
    expect(Number(result.control!.output.at(-expressions.length - 8))).toBe(7);
    expect(result.control!.output.slice(-expressions.length - 7, -expressions.length).map(Number)).toEqual([0, 500, 1000, 1500, 2000, 2500, 3000]);
    expect(expected).toHaveLength(14);
    expect(expected.every(pair => pair.length === 2 && pair.every(Number.isFinite))).toBe(true);
    compare(result.control!.output.slice(-expressions.length).map(Number), expected);
  });
});

describe('spec command', () => {
  it('creates a spectrum plot on the requested frequency grid', async () => {
    const result = await simulate(`* spec sine
v1 out 0 sin(0 1 1k)
r1 out 0 1k
.tran 1u 10m
.control
set numdgt=17
run
spec 1k 3k 1k v(out)
echo $curplot
let f = frequency[0]
echo $&f
let r0 = real(v(out)[0])
let i0 = imag(v(out)[0])
let r1 = real(v(out)[1])
let i1 = imag(v(out)[1])
let r2 = real(v(out)[2])
let i2 = imag(v(out)[2])
echo $&r0 $&i0 $&r1 $&i1 $&r2 $&i2
.endc
.end`);
    expect(result.control!.output.at(-3)).toMatch(/^sp/);
    expect(Number(result.control!.output.at(-2))).toBe(1000);
    compare(result.control!.output.at(-1)!.split(' ').map(Number), [
      [-1.38104480757292e-15, 0.9993004896571661],
      [-1.34152967528124e-15, 1.389117037062813e-14],
      [8.592151146799596e-15, 8.501502965457987e-15],
    ]);
  });

  it('matches ngspice 47 on multiple vectors of a mixed non-bin-centred RC tone with DC', async () => {
    const expected = [
      [0.4997891125724137, 0], [-0.00125828388430234, 6.207711023810777e-12],
      [-0.169796476826690, 9.464965946210493e-10], [0.008066889171887951, -4.51762000787909e-11],
      [0.0005153920912858153, -2.99524992512883e-12], [0.0001235368315685498, -7.77431414934143e-13],
      [0.00004596396218297885, -3.15347820297829e-13],
      [0.4998857195802358, 0], [-0.000800816758025915, -0.000496466322018586],
      [-0.111556834804396, -0.0805453814154752], [0.00528780087427113, 0.00386017869615007],
      [0.0003279926745099436, 0.0002594332682913645], [0.0000736753521284636, 0.00006585078784575408],
      [0.00002520780704811971, 0.00002551578263802231],
    ];
    const expressions = ['drive', 'out'].flatMap(n => Array.from({ length: 7 }, (_, i) => [`real(v(${n})[${i}])`, `imag(v(${n})[${i}])`]).flat());
    const actual = await probe('run\nlinearize\nspec 0 3k 500 v(drive) v(out)', expressions);
    compare(actual, expected);
  });

  it('uses the ngspice none window and rounds the grid outwards', async () => {
    const expected = [
      [0.0682616598721516, -1.65502939583210e-10], [0.2270102662088622, -1.10096443811447e-9],
      [-0.07893381339012, 5.743723316201321e-10], [-0.0273432431057608, 2.654004242710482e-10],
      [-0.0148578539510051, 1.803338291446262e-10], [-0.00953601272637173, 1.389812219191455e-10],
      [0.05611504613728069, 0.01761869100183816], [0.1580254323863555, 0.0992698629899525],
      [-0.0452878259066042, -0.0427142409357498], [-0.013144719779267, -0.016559899665699],
      [-0.00616807661321067, -0.00974091716533593], [-0.00352056780456426, -0.00669862213273417],
    ];
    const expressions = ['drive', 'out'].flatMap(n => Array.from({ length: 6 }, (_, i) => [`real(v(${n})[${i}])`, `imag(v(${n})[${i}])`]).flat());
    compare(await probe('set specwindow=none\nrun\nlinearize\nspec 750 2600 500 v(drive) v(out)', expressions), expected);
    expect(await probe('run\nlinearize\nspec 750 2600 500 v(out)', ['length(frequency)', 'frequency[0]', 'frequency[5]'])).toEqual([6, 500, 3000]);
  });

  it('uses the spec-specific gaussian window normalization', async () => {
    const expected = [[0.4871739465314685, 0], [0.01215539914174178, 0.003803943955575795],
      [-0.0211672313950214, -0.0185485514373782], [-0.00826513544357886, -0.00839154476309601],
      [-0.00129704761240253, -0.00453985501533419], [-0.0000418164764619391, -0.00299170545071094],
      [-0.000589847476180709, -0.00155238969422255]];
    const expressions = Array.from({ length: 7 }, (_, i) => [`real(v(out)[${i}])`, `imag(v(out)[${i}])`]).flat();
    compare(await probe('set specwindow=gaussian\nset specwindoworder=4\nrun\nlinearize\nspec 0 3k 500 v(out)', expressions), expected);
  });

  it('retains the spectrum after switching plots and shares the sp plot counter', async () => {
    expect(await probe('run\nlinearize\nspec 0 3k 500 v(out)\nsetplot tran2\nfft v(out)\nsetplot sp2',
      ['length(frequency)', 'real(v(out)[0])'])).toEqual([7, expect.closeTo(0.4998857195802358, 10)]);
  });

  it.each(['-1 2k 1k v(out)', '1k 1k 1k v(out)', '0 2k 0 v(out)', '0 2k -1 v(out)', '0 2k 3k v(out)', '0 2k 1k v(missing)', '0 2k 1k', '0 900k 1k v(out)', '0 20 10 v(out)'])('rejects invalid spec %s', async args => {
    await expect(probe(`run\nspec ${args}`, [])).rejects.toBeInstanceOf(ControlScriptError);
  });
});
