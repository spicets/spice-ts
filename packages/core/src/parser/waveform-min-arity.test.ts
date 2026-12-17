// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import { ParseError } from '../errors.js';
import { CurrentSource } from '../devices/current-source.js';
import { VoltageSource } from '../devices/voltage-source.js';
import { parse } from './index.js';

describe('independent source waveform minimum arity (#2857)', () => {
  for (const source of ['Vbad', 'Ibad']) {
    for (const waveform of ['PULSE', 'SIN', 'SINE']) {
      for (const args of ['', '1']) {
        it(`rejects ${source} ${waveform}(${args}) with source context`, () => {
          const card = `${source} out 0 ${waveform}(${args})`;
          let caught: unknown;
          try { parse(`minimum arity\n${card}\n.end`); } catch (error) { caught = error; }
          expect(caught).toBeInstanceOf(ParseError);
          expect(caught).toMatchObject({ line: 2, context: card });
          expect((caught as Error).message).toContain(source);
          expect((caught as Error).message).toContain(`${waveform} source requires at least two values`);
        });
      }
    }
  }
  it.each(['V1', 'I1'])('preserves two-value defaults and AC/DC terms for %s', source => {
    for (const waveform of ['PULSE', 'SIN', 'SINE']) {
      const card = `${source} out 0 DC 3 ${waveform}(1 2) AC 4 5`;
      const device = parse(`two values\n${card}\n.end`).compile().devices[0] as VoltageSource | CurrentSource;
      expect(device.waveform).toEqual(waveform === 'PULSE'
        ? { type: 'pulse', dc: 3, ac: { magnitude: 4, phase: 5 }, v1: 1, v2: 2, delay: 0, rise: 0, fall: 0, width: Infinity, period: Infinity }
        : { type: 'sin', dc: 3, ac: { magnitude: 4, phase: 5 }, offset: 1, amplitude: 2, frequency: 0, delay: undefined, damping: undefined, phase: undefined });
    }
  });
});
