import { describe, expect, it } from 'vitest';
import { parseTitleless as parse } from './index.js';
import { VoltageSource } from '../devices/voltage-source.js';
import { CurrentSource } from '../devices/current-source.js';

function waveform(card: string) {
  const source = parse(card).compile().devices[0];
  if (!(source instanceof VoltageSource) && !(source instanceof CurrentSource)) throw new Error('Expected independent source');
  return source.waveform;
}

describe('PWL option native literals', () => {
  it.each(['V', 'I'])('%s source reads TD and R with native scale semantics', kind => {
    expect(waveform(`${kind}1 x 0 PWL(0 0 1m 1 2m 0) TD=1m5 R=1m5`)).toMatchObject({
      type: 'pwl', delay: 0.001, repeat: 0.001,
    });
  });
});
