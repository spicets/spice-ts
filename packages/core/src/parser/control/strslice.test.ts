import { describe, expect, it } from 'vitest';
import { simulate } from '../../simulate.js';

// Self-authored MIT deck, run twice with ngspice-47. Source implementation:
// https://github.com/ngspice/ngspice/blob/a80f6e3e95d51534905b1f23410a951802666656/src/frontend/com_strcmp.c
const oracle = `strslice oracle self authored MIT
R1 1 0 1k
.control
strslice piece "abcdef" 1 3
echo slice=$piece
strslice piece "abcdef" -2 9
echo ending=$piece
strslice piece "abcdef" 0 0
echo zero=[$piece]
strslice piece "abcdef" 0 -2
echo negative=[$piece]
strslice piece "" 0 2
echo empty=[$piece]
strslice piece "a bc de" 1 4
echo spaces=[$piece]
strslice piece "abcdef" 7 3
echo beyond=[$piece]
strslice piece "abcdef" -9 3
echo before=[$piece]
if 1
strslice piece "nested" 1 3
end
echo nested=$piece
quit
.endc
.end
`;
const deck = (commands: string) => `strslice oracle\nR1 1 0 1k\n.control\n${commands}\n.endc\n.end`;

describe('control strslice', () => {
  it('stores the extracted string for variable expansion', async () => {
    const result = await simulate(deck('strslice piece "abcdef" 1 3\necho slice=$piece'));
    expect(result.control!.output).toEqual(['slice=bcd']);
  });

  it('matches the repeated ngspice-47 oracle including overwrite and nested scope', async () => {
    const expected = ['slice=bcd', 'ending=ef', 'zero=[]', 'negative=[]', 'empty=[]',
      'spaces=[ bc ]', 'beyond=[]', 'before=[]', 'nested=est'];
    for (let i = 0; i < 2; i++) expect((await simulate(oracle)).control!.output).toEqual(expected);
  });

  it('isolates variables across simulations', async () => {
    await simulate(deck('strslice piece "abcdef" 1 3'));
    await expect(simulate(deck('echo $piece'))).rejects.toMatchObject({ code: 'CONTROL_SCRIPT_ERROR', line: 4 });
  });

  it.each([
    ['strslice a "abc" 1', 'needs a variable'],
    ['strslice a "abc" 1 2 extra', 'needs a variable'],
    ['strslice a "abc" x 2', 'signed 32-bit integers'],
    ['strslice a "abc" 1 2.5', 'signed 32-bit integers'],
    ['strslice a "abc" 2147483648 1', 'signed 32-bit integers'],
    ['strslice a "é" 0 1', 'ASCII strings only'],
  ])('rejects %s with line context', async (command, message) => {
    await expect(simulate(deck(command))).rejects.toMatchObject({
      code: 'CONTROL_SCRIPT_ERROR', line: 4, context: command, message: expect.stringContaining(message),
    });
  });

  it('still rejects unsupported commands in unreachable branches before execution', async () => {
    await expect(simulate(deck('strslice a "abc" 0 1\nif 0\nshell echo no\nend')))
      .rejects.toMatchObject({ code: 'UNSUPPORTED_CONTROL_COMMAND', command: 'shell', line: 6 });
  });

  it('preserves strcmp and supports substitution into strslice arguments', async () => {
    const result = await simulate(deck('set input="abcdef"\nset pos=1\nstrslice part "$input" $pos 3\nstrcmp cmp "$part" "bcd"\necho $part $cmp'));
    expect(result.control!.output).toEqual(['bcd 0']);
  });
});
