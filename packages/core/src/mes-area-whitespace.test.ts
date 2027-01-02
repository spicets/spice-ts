import { describe, expect, it } from 'vitest';
import { ParseError } from './errors.js';
import { parse } from './parser/index.js';
import { parseZInstance } from './parser/z-device-parser.js';
import { simulate } from './simulate.js';

// Self-authored MIT decks. ngspice-47: ngspice -n -b, .op, print i(vd) i(vg), numdgt=17.
const references = [
  [0.5, 1, -0.0010919540239985057, 1.519997906581318e-12],
  [0.5, 2, -0.0021839080469970113, 1.5399958131626358e-12],
  [0.5, 3, -0.0032758620699955164, 1.559993719743954e-12],
  [1, 1, -0.001494252875073219, 2.0199980702642605e-12],
  [1, 2, -0.002988505748646438, 2.0399961405285207e-12],
  [1, 3, -0.004482758622219656, 2.059994210792781e-12],
] as const;

function deck(model: 'NMF' | 'PMF', bias: number, area: string, analysis = '.op'): string {
  const polarity = model === 'NMF' ? 1 : -1;
  return `MES area oracle
Vd d 0 ${polarity * bias}
Vg g 0 ${-polarity * 0.5}
Z1 d g 0 NZ ${area}
.model NZ ${model}(LEVEL=1 VTO=-2 BETA=1m)
${analysis}
.end`;
}

function close(actual: number, expected: number, relative: number): void {
  expect(Math.abs(actual - expected), `${actual} vs ${expected}`).toBeLessThanOrEqual(relative * Math.abs(expected) + 1e-12);
}

describe('native whitespace MES AREA', () => {
  it('matches assigned AREA and ngspice for NMF at two biases and three areas', async () => {
    const model = 'NMF';
    const polarity = 1;
    for (const [bias, area, drain, gate] of references) {
      const spaced = (await simulate(deck(model, bias, `area ${area}`))).dc!;
      const assigned = (await simulate(deck(model, bias, `area=${area}`))).dc!;
      for (const [source, native] of [['Vd', drain], ['Vg', gate]] as const) {
        close(spaced.current(source), assigned.current(source), 1e-12);
        close(spaced.current(source), polarity * native, 1e-6);
      }
    }
    const one = (await simulate(deck(model, 1, 'area 1'))).dc!.current('Vd');
    const two = (await simulate(deck(model, 1, 'area 2'))).dc!.current('Vd');
    expect(Math.abs(two - one)).toBeGreaterThan(0.001);
    close(two, 2 * one, 1e-8);
  });

  it('matches assigned syntax across a DC sweep', async () => {
    const spaced = (await simulate(deck('NMF', 1, 'area 2', '.dc Vd 0.5 1 0.25'))).dcSweep!;
    const assigned = (await simulate(deck('NMF', 1, 'area=2', '.dc Vd 0.5 1 0.25'))).dcSweep!;
    expect([...spaced.sweepValues]).toEqual([...assigned.sweepValues]);
    expect(spaced.current('Vd')).toHaveLength(3);
    const native = [
      [-0.0021839080469970113, 1.5399958131626358e-12],
      [-0.0027155172426493106, 1.789996040182262e-12],
      [-0.002988505748646438, 2.0399961405285207e-12],
    ];
    for (let i = 0; i < 3; i++) {
      for (const [source, column] of [['Vd', 0], ['Vg', 1]] as const) {
        close(spaced.current(source)[i], assigned.current(source)[i], 1e-12);
        close(spaced.current(source)[i], native[i][column], 1e-6);
      }
    }
  });

  it.each(['1k5', '2m', '+2.5e1', '1mil5'])('preserves assigned native numeric semantics for %s', (value) => {
    const prefix = ['Z1', 'd', 'g', '0', 'NZ'];
    expect(parseZInstance([...prefix, 'AREA', value, 'L=2u', 'W=3u', 'TEMP=30'], 4, '').params)
      .toEqual(parseZInstance([...prefix, `AREA=${value}`, 'L=2u', 'W=3u', 'TEMP=30'], 4, '').params);
  });

  it.each(['area', 'area bogus', 'area L=2'])('reports structured errors for %s', (field) => {
    const text = deck('NMF', 1, field);
    try {
      parse(text);
      expect.fail('expected a parse error');
    } catch (error) {
      expect(error).toBeInstanceOf(ParseError);
      expect(error).toMatchObject({ code: 'PARSE_ERROR', line: 4, context: `Z1 d g 0 NZ ${field}` });
      expect(String(error)).toContain('Z1');
    }
  });

  it('accepts whitespace AREA for level-1 PMF', async () => {
    const spaced = (await simulate(deck('PMF', 1, 'area 2'))).dc!;
    const assigned = (await simulate(deck('PMF', 1, 'area=2'))).dc!;
    close(spaced.current('vd'), assigned.current('vd'), 1e-12);
  });

  it('retains model-family validation for AREA on HFET1', async () => {
    const text = deck('NMF', 1, 'area 2').replace('NMF(LEVEL=1 VTO=-2 BETA=1m)', 'NHFET(LEVEL=5)');
    await expect(simulate(text)).rejects.toThrow(/Unsupported .*instance parameter: 'AREA'/i);
  });
});
