import { describe, expect, it } from 'vitest';
import { simulate } from '../../simulate.js';

// Self-authored MIT deck, also suitable for ngspice-47.
const deck = (commands: string) => `settype vectors
V1 in 0 dc 1 ac 1
R1 in 0 1k
.control
${commands}
.endc
.end`;

describe('settype raw metadata', () => {
  it('resolves voltage and current probe names to stored vectors', async () => {
    const result = await simulate(deck(`op
settype voltage v(in)
settype current i(v1)
write probes.raw all`));
    const raw = result.control!.files![0].contents;
    expect(raw).toContain('\tv(in)\tvoltage');
    expect(raw).toContain('\ti(v1)\tcurrent');
  });

  it('prefers a literal probe-named vector over the underlying node', async () => {
    const result = await simulate(deck(`op
let v(in) = 2
settype current v(in)
write literal.raw all`));
    const raw = result.control!.files![0].contents;
    expect(raw).toContain('\ti(v(in))\tcurrent');
    expect(raw).toContain('\tin\tnotype');
  });

  it('exports branch-current names without the branch suffix or mutating the vector', async () => {
    const result = await simulate(deck(`op
settype current v1#branch
write branch.raw all
settype notype v1#branch
write untyped.raw all`));
    const [branch, untyped] = result.control!.files!.map(file => file.contents);
    expect(branch).toContain('\ti(v1)\tcurrent');
    expect(branch).not.toContain('i(v1#branch)');
    expect(untyped).toContain('\tv1#branch\tnotype');
  });

  it('honors keep#branch when writing current vectors and restores default naming on unset', async () => {
    const result = await simulate(deck(`op
settype current v1#branch
set filetype=ascii
write default.raw all
set keep#branch
write kept.raw all
unset keep#branch
write unset.raw all`));
    const [defaultRaw, kept, unset] = result.control!.files!.map(file => file.contents);
    expect(defaultRaw).toContain('\ti(v1)\tcurrent');
    expect(kept).toContain('\tv1#branch\tcurrent');
    expect(kept).not.toContain('\ti(v1)\tcurrent');
    expect(unset).toContain('\ti(v1)\tcurrent');
  });

  it('exports selected vectors with their assigned types and values', async () => {
    const result = await simulate(deck(`let a = vector(3) + 1
let b = vector(3) + 2
settype voltage a
settype current b
write selected.raw a b`));
    const raw = result.control!.files![0].contents;
    const variables = raw.split('Variables:\n')[1].split('Values:')[0].trim().split('\n').map(line => line.trim().split(/\s+/).slice(1));
    const values = raw.split('Values:\n')[1].trim().split('\n').map(line => Number(line.trim().split(/\s+/).at(-1)));
    expect(variables).toEqual([['v(a)', 'voltage'], ['i(b)', 'current']]);
    expect(values).toEqual([1, 2, 2, 3, 3, 4]);
    expect(raw).toContain('Flags: real');
  });

  it('retypes multiple case-insensitive names without changing copied source vectors', async () => {
    const result = await simulate(deck(`setplot new
let a = vector(3) + 1
let b = a
let zed = a
settype VOLTAGE A B
settype CURRENT b
settype NOTYPE a
write all.raw all
write selected.raw a b zed`));
    const [all, selected] = result.control!.files!.map(file => file.contents);
    for (const raw of [all, selected]) {
      expect(raw).toContain('\ta\tnotype');
      expect(raw).toContain('\ti(b)\tcurrent');
      expect(raw).toContain('\tzed\tnotype');
      expect(raw).toContain('Flags: real');
    }
    expect(selected).toMatch(/0\t1\n\t1\n\t1/);
    expect(selected).toMatch(/2\t3\n\t3\n\t3/);
  });

  it('preserves complex samples and vector types through explicit export', async () => {
    const result = await simulate(deck(`ac lin 3 100 300
let custom = v(in) * (1,2)
settype voltage custom
write complex.raw custom`));
    const raw = result.control!.files![0].contents;
    expect(raw).toContain('Flags: complex');
    expect(raw).toContain('\tv(custom)\tvoltage');
    expect(raw).toContain('\t1,2');
  });

  it.each(['settype', 'settype voltage', 'settype voltage missing'])('rejects invalid input %s', async command => {
    await expect(simulate(deck(`op\nlet probe = 1\n${command}`))).rejects.toMatchObject({ code: 'CONTROL_SCRIPT_ERROR' });
  });

  it('does not elide unsupported or malformed settype in simple scripts', async () => {
    await expect(simulate(deck('op\nsettype temperature v(in)'))).rejects.toMatchObject({ code: 'UNSUPPORTED_CONTROL_COMMAND', command: 'settype' });
    await expect(simulate(deck('op\nsettype voltage'))).rejects.toMatchObject({ code: 'CONTROL_SCRIPT_ERROR' });
  });

  it('reports unsupported types instead of silently assigning notype', async () => {
    await expect(simulate(deck('let a = 1\nsettype frequency a'))).rejects.toMatchObject({ code: 'UNSUPPORTED_CONTROL_COMMAND' });
  });
});
