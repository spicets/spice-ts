import { describe, expect, it } from 'vitest';
import { parse } from '../parser/index.js';
import { simulate } from '../simulate.js';

const deck = (model: string, gate = 3) => `VDMOS whitespace model
m1 d g 0 DM
vd d 0 1
vg g 0 ${gate}
.model DM VDMOS (${model})
.op
.end
`;

describe('VDMOS whitespace parameters (#2891)', () => {
  it('parses whitespace VTO and KP through the public netlist parser', () => {
    const model = parse(deck('VTO 2 KP 1 RD 0 RS 0')).compile().models.get('DM')!;
    expect(model.params).toMatchObject({ VTO: 2, KP: 1, RD: 0, RS: 0 });
  });

  it('simulates whitespace parameters identically to equals parameters', async () => {
    const whitespace = await simulate(deck('VTO 2 KP 1 RD 0 RS 0'));
    const equals = await simulate(deck('VTO=2 KP=1 RD=0 RS=0'));
    expect(whitespace.dc!.current('vd')).toBeCloseTo(equals.dc!.current('vd'), 12);
  });
});
