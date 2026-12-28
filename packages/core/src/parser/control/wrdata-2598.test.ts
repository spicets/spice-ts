import { describe, expect, it } from 'vitest';
import { simulate } from '../../simulate.js';

// Self-authored RC deck, MIT.
const deck = (commands: string) => `RC table\nV1 in 0 dc 0 ac 1 pulse(0 1 0 1u 1u 1m 2m)\nR1 in out 1k\nC1 out 0 1u\n.control\n${commands}\n.endc\n.end`;

describe('wrdata numeric artifacts', () => {
  it('returns a table for a transient plot without writing to the host', async () => {
    const result = await simulate(deck('tran 0.1m 1m\nwrdata rc.dat v(out)'));
    const file = result.control!.files![0];
    expect(file.path).toBe('rc.dat');
    const rows = file.contents.trim().split('\n').map(row => row.trim().split(/\s+/).map(Number));
    expect(rows.length).toBeGreaterThan(1);
    expect(rows[0]).toEqual([0, 0]);
    expect(rows.at(-1)![1]).toBeCloseTo(0.631948425, 7);
    expect(rows.every(row => row.length === 2)).toBe(true);
  });

  it('exports AC complex columns in ngspice order and deterministic precision', async () => {
    const commands = 'ac lin 3 100 300\nwrdata ac.dat v(out) v(in)';
    const file = (await simulate(deck(commands))).control!.files![0];
    const rows = file.contents.trim().split('\n').map(row => row.trim().split(/\s+/).map(Number));
    expect(rows).toHaveLength(3);
    const oracle = [[100, 0.716956800, -0.450477243, 100, 1, 0], [200, 0.387726637, -0.487231661, 200, 1, 0], [300, 0.219632627, -0.413997749, 300, 1, 0]];
    rows.forEach((row, i) => row.forEach((value, j) => expect(value).toBeCloseTo(oracle[i][j], 7)));
    expect((await simulate(deck(commands))).control!.files![0].contents).toBe(file.contents);
  });

  it('honors wr_singlescale and wr_vecnames and evaluates expressions', async () => {
    const commands = 'ac lin 3 100 300\nlet gain=v(out)*2\nset wr_singlescale\nset wr_vecnames\nwrdata ac.dat gain v(in)';
    const text = (await simulate(deck(commands))).control!.files![0].contents;
    const [header, first] = text.trim().split('\n');
    expect(header.trim().split(/\s+/)).toEqual(['frequency', 'gain', 'gain', 'v(in)', 'v(in)']);
    const row = first.trim().split(/\s+/).map(Number);
    expect(row).toHaveLength(5);
    expect(row[1]).toBeCloseTo(2 * 0.7169568, 7);
  });

  it('uses the selected current scale', async () => {
    const text = (await simulate(deck('ac lin 3 100 300\nlet custom=frequency*2\nsetscale custom\nwrdata ac.dat v(out)'))).control!.files![0].contents;
    expect(text.trim().split(/\s+/).map(Number)[0]).toBe(200);
  });

  it('exports operating-point vectors when there is no explicit plot scale', async () => {
    const file = (await simulate(deck('op\nwrdata op.dat v(in) v(out)'))).control!.files![0];
    expect(file.contents.trim().split(/\s+/).map(Number)).toEqual([0, 0, 0, 0]);
  });

  it.each(['wrdata', 'wrdata out.dat', 'ac lin 3 100 300\nwrdata out.dat missing', 'ac lin 3 100 300\nlet short=1\nwrdata out.dat short'])(
    'reports invalid input with source line (%s)', async commands => {
      await expect(simulate(deck(commands))).rejects.toMatchObject({ code: 'CONTROL_SCRIPT_ERROR', line: 6 + commands.split('\n').length - 1 });
    },
  );

  it('sends accumulated appendwrite contents and then overwrites the sink', async () => {
    const calls: string[] = [];
    const result = await simulate(deck('op\nset appendwrite\nwrdata out.dat v(in)\nwrdata out.dat v(out)\nunset appendwrite\nwrdata out.dat v(in)'), {
      writeControlFile: (_path, contents) => { calls.push(contents); },
    });
    expect(calls).toHaveLength(3);
    expect(calls[0].trim().split(/\s+/).map(Number)).toEqual([0, 0]);
    expect(calls[1].trim().split('\n').map(row => row.trim().split(/\s+/).map(Number))).toEqual([[0, 0], [0, 0]]);
    expect(calls[2].trim().split(/\s+/).map(Number)).toEqual([0, 0]);
    expect(calls[1]).toBe(calls[0] + calls[0]);
    expect(calls[2]).toBe(calls[0]);
    expect(result.control!.files).toEqual([{ path: 'out.dat', contents: calls[2] }]);
  });

  it('preserves a quoted filename with spaces as ngspice does', async () => {
    const file = (await simulate(deck('op\nwrdata "ac results.dat" v(out)'))).control!.files![0];
    expect(file.path).toBe('"ac results.dat"');
    expect(file.contents.trim().split(/\s+/).map(Number)).toEqual([0, 0]);
  });

  it('only writes through an explicit host callback, and wraps sink failures', async () => {
    const commands = 'ac lin 3 100 300\nwrdata out.dat v(out)';
    const calls: string[] = [];
    const result = await simulate(deck(commands), { writeControlFile: (path, contents) => { calls.push(path, contents); } });
    expect(calls).toEqual(['out.dat', result.control!.files![0].contents]);
    await expect(simulate(deck(commands), { writeControlFile: () => { throw new Error('denied'); } })).rejects.toMatchObject({ code: 'CONTROL_SCRIPT_ERROR', message: expect.stringContaining('denied') });
  });
});
