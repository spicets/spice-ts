import { describe, expect, it } from 'vitest';
import { ParseError } from '../errors.js';
import { parse } from '../parser/index.js';
import { simulate } from '../simulate.js';

// Self-authored MIT deck. ngspice-47: ngspice -b <deck>, twice per case.
const deck = (model: string, gate = 3, sign = 1) => `VDMOS whitespace model
m1 d g 0 DM
vd d 0 ${sign}
vg g 0 ${gate * sign}
.model DM VDMOS (${model})
.control
set noaskquit
set numdgt=15
op
print i(vd)
quit
.endc
.end
`;

function close(actual: number, expected: number, rel: number, abs: number): void {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(rel * Math.abs(expected) + abs);
}

describe('VDMOS whitespace parameters (#2891)', () => {
  it('parses whitespace VTO and KP through the public netlist parser', () => {
    const model = parse(deck('VTO 2 KP 1 RD 0 RS 0')).compile().models.get('DM')!;
    expect(model.params).toMatchObject({ VTO: 2, KP: 1, RD: 0, RS: 0 });
  });

  it('simulates whitespace parameters identically to equals parameters', async () => {
    const whitespace = await simulate(deck('VTO 2 KP 1 RD 0 RS 0'));
    const equals = await simulate(deck('VTO=2 KP=1 RD=0 RS=0'));
    close(whitespace.dc!.current('vd'), equals.dc!.current('vd'), 1e-12, 1e-12);
  });

  it.each([
    [1, 3, -0.500004539890933], [1, 4, -1.50000000020713], [1, 5, -2.50000000000102],
    [-1, 3, 0.5000045398909329], [-1, 4, 1.500000000207127], [-1, 5, 2.50000000000102],
  ])('matches native OP at polarity %i and gate magnitude %i', async (sign, gate, oracle) => {
    const flag = sign === 1 ? 'nchan' : 'pchan';
    const whitespace = deck(`${flag} VTO ${2 * sign} KP 1 RD 0 RS 0`, gate, sign);
    const equals = deck(`${flag} VTO=${2 * sign} KP=1 RD=0 RS=0`, gate, sign);
    expect(parse(whitespace).compile().models.get('DM')).toEqual(parse(equals).compile().models.get('DM'));
    const a = (await simulate(whitespace)).dc!.current('vd');
    const b = (await simulate(equals)).dc!.current('vd');
    close(a, b, 1e-12, 1e-12);
    close(a, oracle, 1e-4, 1e-9);
    close(b, oracle, 1e-4, 1e-9);
  });

  it('supports mixed assignments, continuations, aliases and native scale literals', async () => {
    const text = deck('nchan VTH0 2 KP=1m5\n+ RD 0 RS=0 LAMBDA 2m5');
    const equivalent = deck('nchan VTH0=2 KP=1m5 RD=0 RS=0 LAMBDA=2m5');
    const model = parse(text).compile().models.get('DM')!;
    expect(model.type).toBe('VDMOSN');
    expect(model.params).toMatchObject({ VTH0: 2, KP: 0.001, RD: 0, RS: 0, LAMBDA: 0.002 });
    expect(model).toEqual(parse(equivalent).compile().models.get('DM'));
    close((await simulate(text)).dc!.current('vd'), (await simulate(equivalent)).dc!.current('vd'), 1e-12, 1e-12);
    const unwrapped = text.replace('VDMOS (', 'VDMOS ').replace('LAMBDA 2m5)', 'LAMBDA 2m5');
    expect(parse(unwrapped).compile().models.get('DM')).toEqual(model);
  });

  it('preserves ignored vendor annotations and unknown parameter warnings', async () => {
    const result = await simulate(deck('nchan VTO 2 KP=1 RD 0 RS=0 mfg=Acme Vds=50 Ron=1 Qg=2n mystery 7'));
    expect(result.warnings.some(w => /unrecognized VDMOS model parameter 'mystery'/.test(w.message))).toBe(true);
    expect(result.warnings.some(w => /mfg|vds|ron|qg/i.test(w.message))).toBe(false);
  });

  it.each(['VTO bogus', 'VTO', 'VTO KP=1', 'VTO=bogus'])('rejects malformed or missing value: %s', model => {
    expect(() => parse(deck(model))).toThrow(ParseError);
    expect(() => parse(deck(model))).toThrow(/Cannot parse number/);
  });
});
