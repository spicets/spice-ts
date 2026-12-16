import { describe, expect, it } from 'vitest';
import { ParseError } from '../errors.js';
import { simulate } from '../simulate.js';
import { parseTitleless as parse } from './index.js';

// Self-authored resistor deck, MIT. ngspice-47 reference: inp2dot.c uses
// IF_INTEGER, and inpgval.c rounds INPevaluate with floor(0.5 + value).
const deck = (variation: string, points: string) => [
  'V1 in 0 AC 1',
  'Rsource in n1 1k',
  'Eamp out 0 n1 0 10',
  'Rload out 0 10k',
  `.noise v(out) V1 ${variation} ${points} 100 1000`,
].join('\n');

describe('.noise native point counts', () => {
  it('matches ngspice-47 resistor noise with an exponent point count', async () => {
    const result = (await simulate(`resistor noise self-authored MIT\n${deck('lin', '1e1')}`)).noise!;
    expect(result.frequencies).toEqual([100, 200, 300, 400, 500, 600, 700, 800, 900, 1000]);
    for (const value of result.outputNoiseDensity) {
      expect(Math.abs(value / 4.071371529487330e-8 - 1)).toBeLessThan(2e-6);
    }
    for (const value of result.inputNoiseDensity) {
      expect(Math.abs(value / 4.071371529487329e-9 - 1)).toBeLessThan(2e-6);
    }
  });

  it.each([
    ['lin', '5', 5], ['lin', '2.5', 3], ['lin', '2.49', 2],
    ['dec', '1e1', 10], ['oct', '1k', 1000], ['dec', '2k2', 2000],
    ['oct', '3.5', 4], ['dec', '3.49', 3],
  ])('parses %s %s as %i points', (variation, token, points) => {
    expect(parse(deck(variation, token)).analyses[0]).toMatchObject({ type: 'noise', variation, points });
  });

  it.each(['bad', '1e999', '1.2.3', '0', '-1', '1+2'])('rejects invalid %s with context', token => {
    try {
      parse(deck('lin', token));
      expect.unreachable('expected a parse error');
    } catch (error) {
      expect(error).toBeInstanceOf(ParseError);
      expect(error).toMatchObject({ line: 5, context: expect.stringContaining('.noise') });
    }
  });
});
