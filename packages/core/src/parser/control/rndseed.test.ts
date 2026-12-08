import { describe, expect, it } from 'vitest';
import { simulate } from '../../simulate.js';

const deck = (script: string) => `rndseed control\nV1 out 0 1\nR1 out 0 1k\n.control\n${script}\n.endc\n.end`;

describe('control rndseed', () => {
  it('accepts rndseed and executes random vector expressions', async () => {
    const result = await simulate(deck('set rndseed=55\nlet a=sunif(0)\nlet b=sgauss(0)\necho $&a $&b'));
    expect(result.control!.output[0].split(' ').map(Number).every(Number.isFinite)).toBe(true);
  });

  it('only reseeds on a changed rndseed, while setseed always resets the stream', async () => {
    const script = 'set rndseed=55\nlet a=sunif(0)\nset rndseed=55\nlet b=sunif(0)\nsetseed 12\nlet c=sunif(0)\nset rndseed=55\nlet d=sunif(0)\nunset rndseed\nset rndseed=55\nlet e=sunif(0)\nsetseed 55\nlet f=sunif(0)\necho $&a $&b $&c $&d $&e $&f';
    const output = (await simulate(deck(script))).control!.output[0].split(' ');
    expect(output[0]).toBe(output[3]);
    expect(output[0]).toBe(output[5]);
    expect(output[1]).toBe(output[4]);
    expect(output[0]).not.toBe(output[1]);
    expect(output[0]).not.toBe(output[2]);
  });

  it('echoes rndseed as a normalized integer', async () => {
    const result = await simulate(deck('set rndseed=007\necho $rndseed'));
    expect(result.control!.output).toEqual(['7']);
  });

  it('exposes setseed through the rndseed variable', async () => {
    const result = await simulate(deck('set rndseed=55\nsetseed 12\necho $rndseed'));
    expect(result.control!.output).toEqual(['12']);
  });

  it('retains the stream across reset and replays across isolated sessions', async () => {
    const script = 'set rndseed=55\nlet a=sunif(0)\nreset\nset rndseed=55\nlet b=sunif(0)\nsetseed 55\nlet c=sunif(0)\nlet d=sgauss(0)\necho $&a $&b $&c $&d';
    const first = (await simulate(deck(script))).control!.output;
    const values = first[0].split(' ');
    expect(values[0]).toBe(values[2]);
    expect(values[0]).not.toBe(values[1]);
    for (let i = 0; i < 5; i++) {
      await simulate(deck('set rndseed=12\nlet x=sgauss(0)'));
      expect((await simulate(deck(script))).control!.output).toEqual(first);
    }
  });

  it.each(['', '=0', '=-1', '=1.5', '=abc', '=2147483648', '=(1 2)'])(
    'rejects invalid rndseed%s with the source line', async value => {
      await expect(simulate(deck(`set rndseed${value}`))).rejects.toThrow(/line 5.*rndseed/is);
    },
  );
});
