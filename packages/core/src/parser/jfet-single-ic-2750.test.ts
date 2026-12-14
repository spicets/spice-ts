import { expect, it } from 'vitest';
import { parseJFETInstance } from './jfet-parser.js';

it('accepts a single JFET initial condition without consuming OFF', () => {
  expect(parseJFETInstance(['J1', 'd', 'g', '0', 'JM', 'IC=0.2', 'OFF'], 2).params)
    .toEqual({ ICVDS: 0.2, ICVGS: 0, OFF: true });
});
