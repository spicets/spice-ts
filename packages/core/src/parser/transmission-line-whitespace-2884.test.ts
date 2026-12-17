import { expect, it } from 'vitest';
import { simulate } from '../simulate.js';

const deck = (parameters: string) => `Native whitespace-separated lossless line parameters
V1 in 0 DC 0 AC 1
T1 in 0 out 0 ${parameters}
R1 out 0 50
.ac lin 3 1k 3k
.print ac vr(out) vi(out)
.end`;

it('accepts whitespace-separated parameters through public AC simulation', async () => {
  const whitespace = (await simulate(deck('Z0 50 TD 1u'))).ac!;
  const equals = (await simulate(deck('Z0=50 TD=1u'))).ac!;
  expect(whitespace.voltage('out')).toEqual(equals.voltage('out'));
  expect(whitespace.current('V1')).toEqual(equals.current('V1'));
});
