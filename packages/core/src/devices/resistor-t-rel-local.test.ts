import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

// Self-authored MIT test decks. Native values: ngspice-47, ngbehavior=psa,
// numdgt=15, with the exact decks below and .save all enabling DC output.
const cases = [
  [27, '', -1.00000000000000e-3],
  [27, 'T_ABS=50', -8.13008130081301e-4],
  [27, 'T_REL_GLOBAL=10', -9.09090909090909e-4],
  [27, 'T_MEASURED=50', -1.29870129870130e-3],
  [40, '', -8.84955752212389e-4],
  [40, 'T_ABS=50', -8.13008130081301e-4],
  [40, 'T_REL_GLOBAL=10', -8.13008130081301e-4],
  [40, 'T_MEASURED=50', -1.11111111111111e-3],
] as const;

function deck(temp: number, extra: string, local: string): string {
  return `resistor local temperature
V1 n 0 1
R1 n 0 RM
.model RM R (R=1000 TC1=0.01 ${local} ${extra})
.temp ${temp}
.save all
.op
.dc V1 1 2 1
.print op i(v1)
.print dc i(v1)
.end
`;
}

function close(actual: number, expected: number): void {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(1e-12 + 1e-10 * Math.abs(expected));
}

describe('resistor model T_REL_LOCAL', () => {
  it.each(cases)('ignores local temperature at %s C with %s', async (temp, extra, native) => {
    const result = await simulate(deck(temp, extra, 'T_REL_LOCAL=50'));
    const baseline = await simulate(deck(temp, extra, ''));
    close(result.dc!.current('V1'), native);
    close(result.dc!.current('V1'), baseline.dc!.current('V1'));
    const actual = result.dcSweep!.current('V1');
    const control = baseline.dcSweep!.current('V1');
    expect(actual).toHaveLength(2);
    for (let i = 0; i < actual.length; i++) {
      close(actual[i], native * (i + 1));
      close(actual[i], control[i]);
    }
    expect(result.warnings.some(w => w.type === 'parse' && /RM/i.test(w.message)
      && /unrecognized parameter \(t_rel_local\) - ignored/i.test(w.message))).toBe(true);
  });

  it.each(['t_rel_local = 50', 'T_REL_LOCAL 50'])('accepts native syntax %s', async local => {
    const result = await simulate(deck(40, '', local));
    close(result.dc!.current('V1'), -8.84955752212389e-4);
    expect(result.warnings.some(w => /RM.*unrecognized parameter \(t_rel_local\) - ignored/i.test(w.message))).toBe(true);
  });

  it('still rejects unrelated resistor model parameters', async () => {
    await expect(simulate(deck(27, 'UNKNOWN=5', 'T_REL_LOCAL=50'))).rejects.toThrow(/UNKNOWN/);
  });
});
