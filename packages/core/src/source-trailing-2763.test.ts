import { describe, expect, it } from 'vitest';
import { parse } from './parser/index.js';
import { simulate } from './simulate.js';
import { ParseError } from './errors.js';
import { CurrentSource } from './devices/current-source.js';
import { VoltageSource } from './devices/voltage-source.js';

// Self-authored MIT fixtures. ngspice-47, identical titled decks with a 1k load:
// DC 1 garbage and DC 1 2, for both V and I, exit 1 (unknown parameter).
const deck = (card: string) => `source test\n${card}\nR1 a 0 1k\n.op\n.end\n`;

describe('independent source trailing clauses (#2763)', () => {
  it.each(['V1 a 0 DC 1 garbage', 'I1 a 0 DC 1m garbage'])('reports %s on public parse and simulate', async (card) => {
    try {
      parse(deck(card));
      expect.fail('source card was accepted');
    } catch (error) {
      expect(error).toBeInstanceOf(ParseError);
      expect(error).toMatchObject({ code: 'PARSE_ERROR', line: 2, context: card });
      expect((error as Error).message).toContain(card.split(' ')[0]);
      expect((error as Error).message).toContain('garbage');
    }
    await expect(simulate(deck(card))).rejects.toMatchObject({ code: 'PARSE_ERROR', line: 2, context: card });
  });

  it.each(['V', 'I'])('rejects numeric and unknown tails for %s DC, bare and AC clauses', async (kind) => {
    for (const suffix of ['DC 1 2', '1 garbage', '1 2', 'AC 1 garbage', 'AC 1 2 3', 'DC 1 AC 2 30 garbage']) {
      const card = `${kind}1 a 0 ${suffix}`;
      expect(() => parse(deck(card)), card).toThrow(ParseError);
      await expect(simulate(deck(card)), card).rejects.toMatchObject({ code: 'PARSE_ERROR', line: 2, context: card });
    }
  });

  it.each(['V', 'I'])('uses repeated %s DC and AC clauses like ngspice-47', async (kind) => {
    const cases = [
      ['DC 1 DC 2', { type: 'dc', value: 2 }, 2],
      ['DC 1 DC', { type: 'dc', value: 0 }, 0],
      ['1 DC 2 DC 3', { type: 'dc', value: 1 }, 1],
      ['AC 1 45 AC 2', { type: 'ac', dc: 0, magnitude: 2, phase: 45 }, 0],
      ['AC 1 45 AC 2 0 AC 3', { type: 'ac', dc: 0, magnitude: 3, phase: 0 }, 0],
      ['DC 1 DC 2 AC 1 45 AC 2 SIN(0 1 1k)', { type: 'sin', dc: 2, ac: { magnitude: 2, phase: 45 } }, 2],
      ['DC 1 DC SIN(5 1 1k)', { type: 'sin', dc: 0 }, 0],
    ] as const;
    for (const [clause, waveform, dc] of cases) {
      const input = deck(`${kind}1 a 0 ${clause}`);
      const source = parse(input).compile().devices.find(d => d.name === `${kind}1`) as VoltageSource | CurrentSource;
      expect(source.waveform, clause).toMatchObject(waveform);
      expect((await simulate(input)).dc!.voltage('a'), clause).toBeCloseTo(kind === 'V' ? dc : -1000 * dc, 8);
    }
  });

  it.each(['V', 'I'])('rejects a repeated %s AC clause without a magnitude', async (kind) => {
    const card = `${kind}1 a 0 AC 2 AC`;
    expect(() => parse(deck(card))).toThrow(ParseError);
    await expect(simulate(deck(card))).rejects.toMatchObject({ code: 'PARSE_ERROR', line: 2, context: card });
  });

  it.each([
    ['DC 1 DC 2', 2],
    ['DC 1 DC', 0],
    ['1 DC 2', 1],
  ] as const)('uses the effective DC value for powered RF ports with %s', async (clause, dc) => {
    const input = deck(`V1 a 0 ${clause} portnum 1 pwr 1 freq 1k`);
    const source = parse(input).compile().devices.find(d => d.name === 'V1') as VoltageSource;
    expect(source.waveform).toMatchObject({ type: 'dc', value: dc });
    expect(source.port?.power?.dc).toBe(dc);
    expect((await simulate(input)).dc!.voltage('a')).toBeCloseTo(dc * 1000 / 1050, 8);
  });

  it.each(['V', 'I'])('simulates repeated %s AC magnitude and retained phase', async (kind) => {
    const input = `source test\n${kind}1 a 0 AC 1 45 AC 2\nR1 a 0 1k\n.ac lin 1 1k 1k\n.end\n`;
    const voltage = (await simulate(input)).ac!.voltage('a')[0];
    expect(voltage.magnitude).toBeCloseTo(kind === 'V' ? 2 : 2000, 6);
    expect(voltage.phase).toBeCloseTo(kind === 'V' ? 45 : -135, 6);
  });

  it.each(['V', 'I'])('retains accepted %s source values and compound clauses', async (kind) => {
    const cases = [
      ['DC 1', { type: 'dc', value: 1 }, kind === 'V' ? 1 : -1000],
      ['1', { type: 'dc', value: 1 }, kind === 'V' ? 1 : -1000],
      ['AC 2', { type: 'ac', dc: 0, magnitude: 2, phase: 0 }, 0],
      ['DC 1 AC 2 30', { type: 'ac', dc: 1, magnitude: 2, phase: 30 }, kind === 'V' ? 1 : -1000],
      ['(1) (AC 2)', { type: 'ac', dc: 1, magnitude: 2, phase: 0 }, kind === 'V' ? 1 : -1000],
      ['DC 1 AC 2 30 SIN(0 1 1k)', { type: 'sin', dc: 1, ac: { magnitude: 2, phase: 30 }, offset: 0, amplitude: 1, frequency: 1000 }, kind === 'V' ? 1 : -1000],
    ] as const;
    for (const [clause, waveform, voltage] of cases) {
      const input = deck(`${kind}1 a 0 ${clause}`);
      const source = parse(input).compile().devices.find(d => d.name === `${kind}1`) as VoltageSource | CurrentSource;
      expect(source.waveform).toMatchObject(waveform);
      expect((await simulate(input)).dc!.voltage('a')).toBeCloseTo(voltage, 8);
    }
  });
});
