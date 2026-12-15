import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseZInstance } from './z-device-parser.js';
import { simulate } from '../simulate.js';

const deck = readFileSync(new URL('./z-instance-native-numeric.cir', import.meta.url), 'utf8');

describe('Z instance native numeric values (#2807)', () => {
  it('uses the native scale for AREA=1k5', () => {
    expect(parseZInstance(['Z1', 'd', 'g', '0', 'zm', 'AREA=1k5'], 4, '').params.AREA).toBe(1000);
  });

  it('simulates the identical MES operating point deck', async () => {
    const result = await simulate(deck);
    const native = -1.49425287357472;
    expect(Math.abs(result.dc!.current('Vd') - native)).toBeLessThanOrEqual(5e-4 * Math.abs(native) + 1e-12);
  });
});
