import { describe, expect, it } from 'vitest';
import { simulate } from '../../simulate.js';

// Self-authored decks, MIT. Append is scoped to one script's virtual artifacts,
// never to a pre-existing host disk file.
const deck = (commands: string) => `append oracle\nV1 in 0 dc 0 ac 1\nR1 in out 1k\nC1 out 0 1u\n.control\n${commands}\n.endc\n.end\n`;

it('appends repeated wrdata writes and sends the full virtual file to the callback', async () => {
  const calls: string[] = [];
  const result = await simulate(deck('op\nset appendwrite\nwrdata out.dat v(in)\nwrdata out.dat v(in)'), {
    writeControlFile: (_path, contents) => { calls.push(contents); },
  });
  expect(result.control!.files).toHaveLength(1);
  const contents = result.control!.files![0].contents;
  expect(calls).toHaveLength(2);
  expect(calls[0].trim().split(/\s+/).map(Number)).toEqual([0, 0]);
  expect(calls[1].trim().split('\n').map(row => row.trim().split(/\s+/).map(Number))).toEqual([[0, 0], [0, 0]]);
  expect(contents).toBe(calls[0] + calls[0]);
  expect(calls.at(-1)).toBe(contents);
});

describe('ngspice-47 identical AC decks', () => {
  // ngspice -b in a fresh directory, with the exact deck string below.
  const oracle = [
    [100, 0.716956800, -0.450477243, 100, 1, 0],
    [200, 0.387726637, -0.487231661, 200, 1, 0],
    [300, 0.219632627, -0.413997749, 300, 1, 0],
  ];
  it.each([[false, false], [false, true], [true, false], [true, true]])(
    'matches ordered complex columns and repeated headers (single=%s names=%s)', async (single, names) => {
      const commands = 'ac lin 3 100 300\n' + (single ? 'set wr_singlescale\n' : '')
        + (names ? 'set wr_vecnames\n' : '')
        + 'set appendwrite\nwrdata out.dat v(out) v(in)\nwrdata out.dat v(out) v(in)';
      const text = (await simulate(deck(commands))).control!.files![0].contents;
      const lines = text.trim().split('\n').map(line => line.trim().split(/\s+/));
      const header = single ? ['frequency', 'v(out)', 'v(out)', 'v(in)', 'v(in)']
        : ['frequency', 'v(out)', 'v(out)', 'frequency', 'v(in)', 'v(in)'];
      const expected = oracle.map(row => single ? [row[0], row[1], row[2], row[4], row[5]] : row);
      expect(lines).toHaveLength(names ? 8 : 6);
      for (let block = 0; block < 2; block++) {
        const start = block * (names ? 4 : 3);
        if (names) expect(lines[start]).toEqual(header);
        expected.forEach((row, i) => {
          const actual = lines[start + (names ? 1 : 0) + i].map(Number);
          expect(actual).toHaveLength(row.length);
          row.forEach((value, j) => expect(Math.abs(actual[j] - value)).toBeLessThanOrEqual(1e-10 * Math.max(1, Math.abs(value))));
        });
      }
    },
  );
});

it('isolates paths, quoted filenames, overwrite toggles, and separate executions', async () => {
  const commands = 'ac lin 3 100 300\nset appendwrite\nwrdata "a b.dat" v(out)\nwrdata other.dat v(in)\nwrdata "a b.dat" v(out)\nunset appendwrite\nwrdata other.dat v(out)\nset appendwrite\nwrdata other.dat v(in)';
  const first = (await simulate(deck(commands))).control!.files!;
  expect(first).toHaveLength(2);
  const quoted = first.find(file => file.path === '"a b.dat"')!;
  const other = first.find(file => file.path === 'other.dat')!;
  const aRows = quoted.contents.trim().split('\n').map(row => row.trim());
  const bRows = other.contents.trim().split('\n').map(row => row.trim());
  expect(aRows).toHaveLength(6);
  expect(aRows.slice(0, 3)).toEqual(aRows.slice(3));
  expect(bRows).toHaveLength(6);
  expect(bRows.slice(0, 3)).toEqual(aRows.slice(0, 3));
  expect(bRows[3].trim().split(/\s+/).map(Number)).toEqual([100, 1, 0]);
  expect((await simulate(deck(commands))).control!.files).toEqual(first);
});

it('retains line-aware validation and callback errors while appendwrite is active', async () => {
  for (const command of ['wrdata out.dat missing', 'let short=1\nwrdata out.dat short']) {
    const commands = `ac lin 3 100 300\nset appendwrite\n${command}`;
    await expect(simulate(deck(commands))).rejects.toMatchObject({ code: 'CONTROL_SCRIPT_ERROR', line: 6 + commands.split('\n').length - 1 });
  }
  await expect(simulate(deck('op\nset appendwrite\nwrdata out.dat v(in)'), {
    writeControlFile: () => { throw new Error('denied'); },
  })).rejects.toMatchObject({ code: 'CONTROL_SCRIPT_ERROR', line: 8, message: expect.stringContaining('denied') });
});
