import { describe, expect, it } from 'vitest';
import { parseVdmosModelCard } from './vdmos-model.js';

describe('VDMOS model numeric literals (#2800)', () => {
  it('uses the native scale prefix rather than embedded RKM', () => {
    expect(parseVdmosModelCard(['.model', 'power', 'VDMOS', 'KP=1m5']).params.KP).toBe(0.001);
  });
});
