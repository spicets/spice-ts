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

  it.each([
    ['garbage', 'garbage'], ['BAD=2', 'BAD=2'], ['AREA=oops', 'AREA=oops'],
    ['AREA=', 'AREA='], ['IC=1,2', 'IC=1'], ['AREA=2 3', '3'],
    ['( AREA=2 ) 3', '3'], ['1e3k AREA=2 3', '3'],
  ])(
    'reports %s at the public parser boundary', (tail, offending) => {
      try {
        parse(deck(tail));
        throw new Error('expected parse failure');
      } catch (error) {
        expect(error).toMatchObject({ name: 'ParseError', code: 'PARSE_ERROR', line: 4, context: `Z1 d g 0 zm ${tail}` });
        expect((error as Error).message).toContain('Z1');
        expect((error as Error).message.toLowerCase()).toContain(offending.toLowerCase());
        if (tail === '1e3k AREA=2 3') expect((error as Error).message).toContain("unsupported token '3'");
      }
    },
  );

  it('keeps the native ignored leading numeric positional value, not AREA', async () => {
    const base = (await simulate(deck(''))).dc!.current('vd');
    const positional = (await simulate(deck('2'))).dc!.current('vd');
    const area = (await simulate(deck('AREA=2'))).dc!.current('vd');
    expect(positional).toBe(base);
    expect(base).toBeCloseTo(-6.01852e-3, 7);
    expect(area).toBe(-0.012037037038057037);
  });

  it.each(['AREA=2', 'AREA = 2', '( AREA=2 )', '2 AREA=2', '( 2 ) AREA=2', '( 1e3k ) AREA=2'])(
    'preserves numeric spelling %s', async tail => {
      const expected = (await simulate(deck('AREA=2'))).dc!.current('vd');
      const actual = (await simulate(deck(tail))).dc!.current('vd');
      expect(actual).toBe(expected);
      // ngspice-47 on the identical deck prints vd#branch = -1.20370e-02 A.
      expect(actual).toBeCloseTo(-1.20370e-2, 7);
    },
  );
});
