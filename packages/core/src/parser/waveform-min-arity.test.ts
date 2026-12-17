// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import { ParseError } from '../errors.js';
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
});
