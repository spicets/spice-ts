// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

// Self-authored decks, MIT licensed.
describe('PWL whitespace options', () => {
  it.each(['V', 'I'])('%s source simulates whitespace options like assignments', async kind => {
    const deck = (options: string) => `PWL options\n${kind}1 ${kind === 'V' ? 'out 0' : '0 out'} PWL(0 0 1u 1 2u 0) ${options}\nR1 out 0 1\n.tran .05u 6u\n.end`;
    const assigned = (await simulate(deck('TD=1u R=0'))).transient!;
    const spaced = (await simulate(deck('TD 1u R 0'))).transient!;
    expect(spaced.time).toEqual(assigned.time);
    expect(spaced.voltage('out')).toEqual(assigned.voltage('out'));
  });
});
