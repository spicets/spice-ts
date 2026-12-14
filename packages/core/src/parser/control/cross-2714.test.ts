import { describe, expect, it } from 'vitest';
import { simulate } from '../../simulate.js';

// Self-authored MIT deck. Oracle: https://github.com/ngspice/ngspice/blob/ngspice-47/src/frontend/postcoms.c#L945-L1017
const deck = (commands: string) => `cross oracle\nR1 1 0 1k\n.control\n${commands}\n.endc\n.end`;

describe('control cross', () => {
  it('extracts ordered samples repeatedly and keeps inputs usable', async () => {
    const result = await simulate(deck(`compose a values 1 2 3
compose b values 4 5 6
compose c values 7 8 9
cross x 0 a b c
cross y 2 c a b
cross z 5 a b c
let twice = x * 2
echo $&x
echo $&y
echo $&z
echo $&twice
echo $&a`));
    expect(result.control!.output).toEqual(['1 4 7', '9 3 6', '0 0 0', '2 8 14', '1 2 3']);
  });

  it('matches native mismatched lengths and leaves the target on invalid indexes', async () => {
    const result = await simulate(deck(`compose a values 1 2 3
compose b values 7
let x = 42
cross x bogus a b
cross x -1 a b
 echo $&x
cross x 1.9 a b
 echo $&x
cross x 2 a b
 echo $&x`));
    expect(result.control!.output).toEqual(['42', '2 0', '3 0']);
  });

  it('accepts native numeric index forms and evaluates real expressions', async () => {
    // ngspice-47, identical self-authored deck: exp 20; suffix 0; decimal 20; expr 11.
    const result = await simulate(deck(`compose a values 10 20 30
cross x 1e0 a
 echo $&x
cross x 1k a
 echo $&x
cross x 1.0 a
 echo $&x
cross x 0 a+1
 echo $&x`));
    expect(result.control!.output).toEqual(['20', '0', '20', '11']);
  });

  it('handles missing inputs like ngspice without producing partial samples', async () => {
    const result = await simulate(deck(`compose a values 1 2 3
let x = 42
cross x 1 a missing
 echo $&x
cross x 0
 echo $&x
cross only
 echo done`));
    expect(result.control!.output).toEqual(['', '', 'done']);
    expect(result.warnings.map(warning => warning.message)).toEqual(expect.arrayContaining([
      expect.stringMatching(/missing/), expect.stringMatching(/too few args/),
    ]));
  });

  it('does not emit partial samples for a zero-length input', async () => {
    // ngspice-47: a failed cross makes emptyvec empty; the following cross also yields empty.
    const result = await simulate(deck(`compose a values 10 20
cross emptyvec 0 missing
cross z 0 a emptyvec
 echo EMPTY $&z`));
    expect(result.control!.output).toEqual(['EMPTY']);
    expect(result.warnings.map(warning => warning.message)).toEqual(expect.arrayContaining([
      expect.stringMatching(/emptyvec/),
    ]));
  });

  it('does not leak vectors into another simulation', async () => {
    await simulate(deck('compose a values 1 2\ncross x 0 a'));
    await expect(simulate(deck('let z = x'))).rejects.toThrow();
  });

  it('rejects complex inputs explicitly', async () => {
    await expect(simulate(deck('cross x 0 i'))).rejects.toThrow(/complex/i);
  });
});
