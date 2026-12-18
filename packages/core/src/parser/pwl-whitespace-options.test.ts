// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parseTitleless as parse } from './index.js';
import { VoltageSource } from '../devices/voltage-source.js';
import { CurrentSource } from '../devices/current-source.js';

// Self-authored decks, MIT licensed. A one-ohm load makes V(out) equal to source amps.
const deck = (kind: string, options: string) => `PWL options\n${kind}1 ${kind === 'V' ? 'out 0' : '0 out'} PWL(0 0 1u 1 2u 0) ${options}\nR1 out 0 1\n.tran .05u 7u\n.end`;
const cases = [
  ['TD=1u R=0', 'TD 1u R 0'],
  ['TD=2u R=1u', 'TD 2u R=1u'],
  ['TD=1u R=-1', 'TD=1u R -1'],
] as const;

describe('PWL whitespace options', () => {
  it.each(['V', 'I'])('%s source simulates whitespace and mixed options like assignments', async kind => {
    for (const [assignedOptions, spacedOptions] of cases) {
      const assigned = (await simulate(deck(kind, assignedOptions))).transient!;
      const spaced = (await simulate(deck(kind, spacedOptions))).transient!;
      expect(spaced.time).toEqual(assigned.time);
      const a = assigned.voltage('out');
      const b = spaced.voltage('out');
      expect(b.length).toBeGreaterThan(20);
      for (let i = 0; i < a.length; i++) expect(Math.abs(a[i] - b[i])).toBeLessThanOrEqual(1e-12 + 1e-12 * Math.abs(a[i]));
      expect(Math.max(...a)).toBeGreaterThan(0.9);
      for (const [t, expected] of [[0.5e-6, 0], [4.125e-6, spacedOptions.includes('-1') ? 0 : 0.875], [6.125e-6, spacedOptions.includes('-1') ? 0 : 0.875]] as const) {
        const j = spaced.time.findIndex(time => time >= t);
        expect(j).toBeGreaterThan(0);
        const fraction = (t - spaced.time[j - 1]) / (spaced.time[j] - spaced.time[j - 1]);
        const actual = b[j - 1] + fraction * (b[j] - b[j - 1]);
        expect(Math.abs(actual - expected)).toBeLessThanOrEqual(1e-9 + 1e-6 * Math.abs(expected));
      }
    }
  });

  it.each(['V', 'I'])('%s source preserves option parsing and error context', kind => {
    const card = (options: string) => `${kind}1 out 0 DC 0 AC 2 PWL(0 0 1u 1 2u 0) ${options}`;
    const canonical = parse(card('TD=2u R=1u')).compile().devices[0];
    const mixed = parse(card('TD 1u TD=2u R=0 R 1u')).compile().devices[0];
    if (!(canonical instanceof VoltageSource || canonical instanceof CurrentSource) ||
        !(mixed instanceof VoltageSource || mixed instanceof CurrentSource)) throw new Error('Expected source');
    expect(mixed.waveform).toEqual(canonical.waveform);
    for (const options of ['TD', 'R', 'TD nope', 'R nope', 'R 0.5u', 'R 2u', 'TD 1u X=1']) {
      const context = card(options);
      expect(() => parse(context)).toThrow(expect.objectContaining({ code: 'PARSE_ERROR', line: 1, context }));
    }
  });
});
