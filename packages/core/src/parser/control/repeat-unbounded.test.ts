import { describe, expect, it } from 'vitest';
import { parse } from '../index.js';
import { simulate } from '../../simulate.js';
import { runControlScript, type ControlHost } from './interpreter.js';
import { parseControlScript } from './script.js';
import { extractControlBlocks } from './source.js';

// Self-authored MIT test decks. Oracles: ngspice-47, `ngspice -b <deck>`.
// https://nmg.gitlab.io/ngspice-manual/interactiveinterpreter/controlstructures/repeat-end.html
const deck = (script: string) => `repeat test\nV1 1 0 1\nR1 1 0 1k\n.control\n${script}\n.endc\n.end`;

const cases = [
  ['immediate break', 'let n = 0\nrepeat\nbreak\nlet n = 99\nend\necho result $&n', 'result 0'],
  ['mutation and vector', 'let n = 0\nlet v = vector(3)\nrepeat\nlet n = n + 1\nlet v = v + 1\nif n >= 4\nbreak\nend\nend\necho result $&n $&v', 'result 4 4 5 6'],
  ['nested counted and unbounded', 'let n = 0\nlet hits = 0\nrepeat 3\nlet k = 0\nrepeat\nlet n = n + 1\nlet k = k + 1\nif k = 2\nbreak\nend\nend\nlet hits = hits + 1\nend\necho result $&n $&hits', 'result 6 3'],
  ['continue', 'let n = 0\nlet hits = 0\nrepeat\nlet n = n + 1\nif n < 3\ncontinue\nend\nlet hits = hits + 1\nif n = 4\nbreak\nend\nend\necho result $&n $&hits', 'result 4 2'],
] as const;

describe('count-less repeat', () => {
  it.each(cases)('matches ngspice-47: %s', async (_name, script, expected) => {
    const result = await simulate(deck(`${script}\nquit`));
    expect(result.control?.output).toEqual([expected]);
  });

  it.each(['quit', 'exit'])('propagates %s out of the loop', async command => {
    const result = await simulate(deck(`let n = 0\nrepeat\nlet n = n + 1\necho result $&n\n${command}\nend\necho skipped`));
    expect(result.control?.output).toEqual(['result 1']);
    expect(result.control?.quit).toBe(true);
  });

  it('propagates a goto out of the loop', async () => {
    const result = await simulate(deck('repeat\ngoto done\necho skipped\nend\nlabel done\necho reached\nquit'));
    expect(result.control?.output).toEqual(['reached']);
  });

  it.each(['quit', 'exit'])('propagates nonzero %s status', async command => {
    await expect(simulate(deck(`repeat\necho before\n${command} 3\nend`))).rejects.toMatchObject({
      code: 'CONTROL_SCRIPT_EXIT', exitCode: 3, output: ['before'],
    });
  });

  it('uses the existing structured budget error with the repeat source line', () => {
    const input = deck('repeat\nlet n = 1\nend');
    const script = parseControlScript(extractControlBlocks(input, true).blocks);
    expect(() => runControlScript(script, {} as ControlHost, 3)).toThrowError(expect.objectContaining({
      name: 'ControlScriptError', code: 'CONTROL_SCRIPT_ERROR', line: 5, context: 'repeat',
      message: expect.stringContaining('loop exceeded 3 iterations'),
    }));
  });

  it('preflights commands inside the loop instead of omitting it', () => {
    expect(() => parse(deck('repeat\nspec 10 1000 10 v(1)\nbreak\nend'))).toThrow('Unsupported .control command');
    expect(() => parse(deck('repeat\nac nonsense\nbreak\nend'))).toThrow();
  });
});
