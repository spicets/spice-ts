import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

// Authored for issue #2728. MIT licence, see the issue-specific oracle receipt.
function deck(polarity: 'NPN' | 'PNP', model: string, analysis: string): string {
  const sign = polarity === 'NPN' ? 1 : -1;
  return `BJT split saturation baseline
VC c 0 ${sign}
VB b 0 ${sign * 0.6}
Q1 c b 0 QMOD
.model QMOD ${polarity}(IS=1e-14 BF=100 BR=1 ${model})
${analysis}
.end
`;
}

describe('BJT split-current baseline #2728', () => {
  for (const polarity of ['NPN', 'PNP'] as const) {
    for (const analysis of ['.op', '.dc VB -0.2 0.6 0.4']) {
      it(`${polarity} ${analysis} accepts unequal split saturation currents`, async () => {
        const result = await simulate(deck(polarity, 'IBE=2e-14 IBC=7e-14', analysis));
        const currents = result.dcSweep ? [...result.dcSweep.current('VC')] : [result.dc!.current('VC')];
        expect(currents.every(Number.isFinite)).toBe(true);
      });
    }
  }
  it.each([
    ['NPN', '.op', [-0.0001187196303787004]],
    ['NPN', '.dc VB -0.2 0.6 0.4', [-2.2100288060441067e-12, -2.4622567119215315e-11, -0.0001187196303787004]],
    ['PNP', '.op', [0.0001187196293787004]],
    ['PNP', '.dc VB -0.2 0.6 0.4', [2.362256711921532e-11, 1.2100288060441071e-12, 1.6100009632862295e-12]],
  ] as const)('%s %s default-IS baseline', async (polarity, analysis, expected) => {
    const result = await simulate(deck(polarity, '', analysis));
    const currents = result.dcSweep ? [...result.dcSweep.current('VC')] : [result.dc!.current('VC')];
    expect(currents).toEqual(expected);
  });
});
