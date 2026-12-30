import { describe, expect, it } from 'vitest';
import { parse } from './parser/index.js';
import { InvalidCircuitError } from './errors.js';

describe('HFETA finite state', () => {
  it('rejects unrepresentable geometry during public compilation', () => {
    const deck = `HFETA geometry
vd d 0 1
vg g 0 0
z1 d g 0 h l=1e200 w=1e200
.model h nhfet level=5
.op
.end`;
    expect(() => parse(deck).compile()).toThrow(InvalidCircuitError);
  });
});
