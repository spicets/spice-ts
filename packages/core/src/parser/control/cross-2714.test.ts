import { describe, expect, it } from 'vitest';
import { simulate } from '../../simulate.js';

// Self-authored MIT deck. Oracle: ngspice-47 src/frontend/postcoms.c com_cross.
const deck = `cross oracle
V1 1 0 1
R1 1 0 1k
.control
op
compose a values 1 2 3
compose b values 10 20 30
compose c values 4 5 6
cross first 0 a b c
cross second 2 a b c
let twice=second*2
echo $&first / $&second / $&twice / $&a / $&b / $&c
.endc
.end`;

const withCommands = (commands: string) => deck.replace(
  'cross first 0 a b c\ncross second 2 a b c\nlet twice=second*2\necho $&first / $&second / $&twice / $&a / $&b / $&c', () => commands,
);

describe('cross real-vector extraction (#2714)', () => {
  it('extracts samples for downstream expressions without changing inputs', async () => {
    const result = await simulate(deck);
    expect(result.control?.output).toEqual(['1 10 4 / 3 30 6 / 6 60 12 / 1 2 3 / 10 20 30 / 4 5 6']);
    const changed = await simulate(deck.replace('compose a values 1 2 3', 'compose a values 7 8 9'));
    expect(changed.control?.output).toEqual(['7 10 4 / 9 30 6 / 18 60 12 / 7 8 9 / 10 20 30 / 4 5 6']);
    expect((await simulate(deck)).control?.output).toEqual(result.control?.output);
  });

  it('extracts samples from complete spaced expressions in a list', async () => {
    const result = await simulate(withCommands(`cross x 0 a + b c
echo spaced $&x
cross y 1 (a + b) (b - c)
echo groups $&y`));
    expect(result.control?.output).toEqual(['spaced 11 4', 'groups 22 15']);
  });

  it('zero-fills short vectors, including unequal source lengths', async () => {
    const result = await simulate(withCommands('compose short values 8\ncross x 2 a short b\necho result $&x'));
    expect(result.control?.output).toEqual(['result 3 0 30']);
  });

  it('preserves the destination on invalid indices, but clears it for missing inputs', async () => {
    const result = await simulate(withCommands(`compose keep values 77 88
echo before $&keep
cross keep nope a
echo bad $&keep
cross keep -1 a
echo neg $&keep
cross keep 1.9 a
echo fractional $&keep
cross keep
echo short $&keep
cross keep 0 a missing b
echo missing $&keep
compose keep values 77 88
cross keep 0
echo empty $&keep`));
    expect(result.control?.output).toEqual(['before 77 88', 'bad 77 88', 'neg 77 88', 'fractional 77 88', 'short 77 88', 'missing', 'empty']);
  });

  it('explicitly rejects complex input vectors', async () => {
    await expect(simulate(withCommands('cross result 0 a i b'))).rejects.toThrow(/cross.*complex/i);
  });

  it.each(['op1.all', 'OP1.ALL', 'const.all'])('rejects qualified all expansion %s', async expression => {
    await expect(simulate(withCommands(`cross result 0 ${expression}`))).rejects.toThrow(/cross.*all/i);
  });

  it('does not silently treat the native all-vector expansion as a missing vector', async () => {
    await expect(simulate(withCommands('cross result 0 all'))).rejects.toThrow(/cross.*all/i);
  });
});
