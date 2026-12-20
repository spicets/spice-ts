import { describe, expect, it } from 'vitest';
import { parse } from './index.js';
import { simulate } from '../simulate.js';

const deck = (instance: string) => `JFET repeated OFF
VD d 0 1
VG g 0 0
J1 d g 0 JM ${instance}
.model JM NJF(VTO=-2 BETA=1m)
.op
.end`;

describe('JFET repeated OFF', () => {
  it('accepts and simulates repeated bare OFF flags', async () => {
    const source = deck('OFF OFF');
    expect(parse(source).toNetlist()).toMatch(/\bOFF\b/i);
    expect((await simulate(source)).dc!.current('VD')).toBeCloseTo(-0.003, 9);
  });
});
