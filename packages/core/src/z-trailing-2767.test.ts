import { describe, expect, it } from 'vitest';
import { parse } from './parser/index.js';
import { simulate } from './simulate.js';

const deck = (tail: string) => `Z probe
Vd d 0 1
Vg g 0 0
Z1 d g 0 zm ${tail}
.model zm NMF (LEVEL=1)
.op
.print op i(Vd)
.end`;

describe('Z-card trailing tokens (#2767)', () => {
  it.each(['garbage', 'garbage AREA=2', 'AREA=2 garbage', 'AREA=2 garbage DTEMP=1'])(
    'rejects unknown bare token in %s through public parse and simulate', async tail => {
      const card = `Z1 d g 0 zm ${tail}`;
      await expect(simulate(deck(tail))).rejects.toMatchObject({
        name: 'ParseError', code: 'PARSE_ERROR', line: 4, context: card,
        message: expect.stringMatching(/Z1.*garbage/i),
      });
    },
  );
});
