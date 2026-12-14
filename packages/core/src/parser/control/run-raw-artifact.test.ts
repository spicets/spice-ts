import { describe, expect, it } from 'vitest';
import { simulate } from '../../simulate.js';

// Self-authored MIT deck, identical to the ngspice-47 oracle.
const deck = (commands: string, analysis = '.tran 10u 3m') => `RC single transient - self-authored MIT
V1 in 0 PULSE(0 1 0 1n 1n 1m 2m)
R1 in out 1k
C1 out 0 1u
${analysis}
.control
set filetype=ascii
${commands}
.endc
.end
`;

describe('run raw artifacts', () => {
  it('exports the deck transient as a virtual raw artifact', async () => {
    const result = await simulate(deck('run out.raw'));
    expect(result.control?.files?.[0]?.path).toBe('out.raw');
    expect(result.control?.files?.[0]?.contents).toContain('Values:');
  });

  it('preserves every transient vector from the ordinary run', async () => {
    const ordinary = (await simulate(deck('run'))).control!.runs[0].result.transient!;
    const artifact = (await simulate(deck('run out.raw'))).control!.files![0].contents;
    const [header, values] = artifact.split('Values:\n');
    const names = [...header.matchAll(/^\s*\d+\s+(\S+)\s+\S+$/gm)].map(match => match[1]);
    const rows = values.trim().split('\n').map(line => Number(line.trim().split(/\s+/).at(-1)));
    const vectors = [ordinary.time, ordinary.voltage('in'), ordinary.voltage('out'), ordinary.current('v1')];
    expect(names).toEqual(['time', 'in', 'out', 'v1#branch']);
    expect(rows).toHaveLength(ordinary.time.length * names.length);
    vectors.forEach((vector, j) => Array.from(vector).forEach((value, i) => expect(rows[i * names.length + j]).toBe(value)));
    // ngspice-47 on this exact deck, last point at 3 ms.
    const last = rows.slice(-4);
    [0.003, 1, 0.7176707883159792, -0.0002823292116840208].forEach((value, i) => expect(last[i]).toBeCloseTo(value, 12));
  });

  it.each(['.op', '.dc V1 0 1 0.25'])('exports %s', async analysis => {
    const result = await simulate(deck('run out.raw', analysis));
    expect(result.control!.runs).toHaveLength(1);
    expect(result.control!.files![0].contents).toContain('Values:');
  });

  it('exports the analytic OP and DC values of an unloaded divider', async () => {
    const divider = (analysis: string) => `divider\nV1 in 0 1\nR1 in out 1k\nR2 out 0 1k\n${analysis}\n.control\nrun out.raw\n.endc\n.end`;
    for (const analysis of ['.op', '.dc V1 0 1 0.25']) {
      const contents = (await simulate(divider(analysis))).control!.files![0].contents;
      const [header, values] = contents.split('Values:\n');
      const names = [...header.matchAll(/^\s*\d+\s+(\S+)\s+\S+$/gm)].map(match => match[1]);
      const data = values.trim().split('\n').map(line => Number(line.trim().split(/\s+/).at(-1)));
      const input = names.indexOf('in'), output = names.indexOf('out'), current = names.indexOf('v1#branch');
      expect(Math.min(input, output, current)).toBeGreaterThanOrEqual(0);
      const sweep = analysis === '.op' ? [1] : [0, 0.25, 0.5, 0.75, 1];
      expect(data).toHaveLength(sweep.length * names.length);
      sweep.forEach((v, i) => {
        expect(data[i * names.length + input]).toBeCloseTo(v, 12);
        expect(data[i * names.length + output]).toBeCloseTo(v / 2, 12);
        expect(data[i * names.length + current]).toBeCloseTo(-v / 2000, 12);
      });
    }
  });

  it.each([[`'single space.raw'`, 'single space.raw'], ['"with space.raw"', '"with space.raw"'], ['""', '""']])('matches native filename quoting %s', async (word, path) => {
    const result = await simulate(deck(`run ${word}`));
    expect(result.control!.files![0].path).toBe(path);
  });

  it('keeps artifacts virtual and scoped to the request', async () => {
    const calls: string[] = [];
    const first = await simulate(deck('run out.raw\nrun next.raw'), { writeControlFile: path => calls.push(path) });
    expect(first.control!.files!.map(file => file.path)).toEqual(['out.raw', 'next.raw']);
    expect(first.control!.runs).toHaveLength(2);
    expect(calls).toEqual([]);
    expect((await simulate(deck('run'))).control!.files ?? []).toEqual([]);
  });

  it('preserves device save selectors in the artifact', async () => {
    const plain = await simulate(deck('save @r1[i] all\nrun', '.dc V1 0 1 0.25'));
    const raw = await simulate(deck('save @r1[i] all\nrun out.raw', '.dc V1 0 1 0.25'));
    const expected = plain.control!.runs[0].result.dcSweep!.deviceVectors.get('@r1[i]')!;
    expect(expected).toHaveLength(5);
    const [header, values] = raw.control!.files![0].contents.split('Values:\n');
    const names = [...header.matchAll(/^\s*\d+\s+(\S+)\s+\S+$/gm)].map(match => match[1]);
    const index = names.indexOf('@r1[i]');
    expect(index).toBeGreaterThanOrEqual(0);
    const rows = values.trim().split('\n').map(line => Number(line.trim().split(/\s+/).at(-1)));
    expect(expected.map((value, i) => rows[i * names.length + index] - value)).toEqual(expected.map(() => 0));
  });

  it.each(['run a.raw b.raw', 'run > out.raw'])('rejects invalid arguments %s', async command => {
    await expect(simulate(deck(command))).rejects.toThrow();
  });

  it.each(['', '.op\n.dc V1 0 1 0.25'])('rejects non-single analysis before writing', async analysis => {
    const calls: string[] = [];
    await expect(simulate(deck('run out.raw', analysis), { writeControlFile: path => calls.push(path) })).rejects.toThrow();
    expect(calls).toEqual([]);
  });

  it('rejects single directives producing multiple plots before execution', async () => {
    await expect(simulate(deck('run out.raw', '.noise v(out) V1 dec 5 1 100'))).rejects.toMatchObject({ code: 'UNSUPPORTED_CONTROL_COMMAND' });
  });
});
