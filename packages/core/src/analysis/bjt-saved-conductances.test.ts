import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

// Self-authored netlists, MIT licence. Compare identical decks with ngspice-47.
const keys = ['gm', 'go', 'gpi', 'gmu'] as const;
const saves = keys.map(key => `@q1[${key}]`).join(' ');
const hasNgspice = spawnSync('ngspice', ['--version'], { encoding: 'utf8' }).status === 0;

function deck(type: 'NPN' | 'PNP', resistors: boolean): string {
  const sign = type === 'NPN' ? 1 : -1;
  return `BJT conductances MIT
Vcc c 0 ${3 * sign}
Vb b 0 ${0.65 * sign}
Q1 c b 0 QM area=2 m=3
.model QM ${type}(IS=1e-15 BF=100 VAF=100 ${resistors ? 'RC=10 RB=20 RE=5' : ''})`;
}

function native(source: string, command: string): number[][] {
  const input = `${source}
.control
set noaskquit
set numdgt=17
save ${saves}
${command}
${keys.map(key => `print @q1[${key}]`).join('\n')}
quit
.endc
.end\n`;
  const run = spawnSync('ngspice', ['-b'], { input, encoding: 'utf8' });
  expect(run.status, run.stderr).toBe(0);
  if (command === 'op') {
    return keys.map(key => {
      const match = new RegExp(`@q1\\[${key}\\]\\s*=\\s*([-+\\deE.]+)`, 'i').exec(run.stdout);
      expect(match, run.stdout).not.toBeNull();
      return [Number(match![1])];
    });
  }
  const blocks = run.stdout.split(/Index\s+[^\n]*@q1\[/i).slice(1);
  expect(blocks.length, run.stdout).toBe(keys.length);
  return blocks.map(block => [...block.matchAll(/^\s*\d+\s+[-+\deE.]+\s+([-+\deE.]+)/gm)].map(match => Number(match[1])));
}

describe('BJT saved conductances', () => {
  it('saves finite operating-point conductances', async () => {
    const result = await simulate(`${deck('NPN', false)}\n.save ${saves}\n.op\n.end`);
    for (const key of keys) {
      const values = result.dc!.deviceVectors.get(`@q1[${key}]`);
      expect(values?.length).toBe(1);
      expect(Number.isFinite(values![0])).toBe(true);
    }
  });

  it.each(['NPN', 'PNP'] as const)('saves aligned %s sweeps without changing other outputs', async type => {
    const sign = type === 'NPN' ? 1 : -1;
    const source = deck(type, true);
    const analysis = `.dc Vb ${-0.2 * sign} ${0.8 * sign} ${0.25 * sign}`;
    const saved = (await simulate(`${source}\n.save all ${saves}\n${analysis}\n.end`)).dcSweep!;
    const plain = (await simulate(`${source}\n.save all\n${analysis}\n.end`)).dcSweep!;
    expect(saved.sweepValues.length).toBe(5);
    expect(saved.voltages).toEqual(plain.voltages);
    expect(saved.currents).toEqual(plain.currents);
    for (const key of keys) {
      const values = saved.deviceVectors.get(`@q1[${key}]`);
      expect(values?.length).toBe(5);
      expect(Array.from(values!).every(Number.isFinite)).toBe(true);
      expect(plain.deviceVectors.has(`@q1[${key}]`)).toBe(false);
    }
  });

  it.skipIf(!hasNgspice).each(['NPN', 'PNP'] as const)('matches ngspice-47 %s OP and DC, with and without series resistances', async type => {
    const sign = type === 'NPN' ? 1 : -1;
    const errors: number[] = [];
    const losses: string[] = [];
    for (const resistors of [false, true]) {
      const source = deck(type, resistors);
      for (const analysis of ['op', `dc Vb ${-0.2 * sign} ${0.8 * sign} ${0.25 * sign}`]) {
        const expected = native(source, analysis);
        const result = await simulate(`${source}\n.save ${saves}\n.${analysis}\n.end`);
        const vectors = analysis === 'op' ? result.dc!.deviceVectors : result.dcSweep!.deviceVectors;
        keys.forEach((key, k) => {
          const actual = vectors.get(`@q1[${key}]`)!;
          expect(actual.length).toBe(analysis === 'op' ? 1 : 5);
          expect(expected[k].length).toBe(actual.length);
          expected[k].forEach((value, i) => {
            expect(Number.isFinite(actual[i])).toBe(true);
            const error = Math.abs(actual[i] - value);
            errors.push(error);
            if (error > 1e-11 + 1e-5 * Math.abs(value)) losses.push(`${type} series=${resistors} ${analysis} ${key} point=${i} native=${value} actual=${actual[i]} error=${error}`);
          });
        });
      }
    }
    console.log(`${type} matched=${errors.length} max=${Math.max(...errors)} rms=${Math.sqrt(errors.reduce((sum, error) => sum + error * error, 0) / errors.length)} S`);
    expect(losses).toEqual([]);
  });
});
