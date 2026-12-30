import { describe, expect, it } from 'vitest';
import { parse } from './parser/index.js';

const deck = (model: string, instance = '') => `MES finite state
Vd d 0 1
Vg g 0 0
Z1 d g 0 zm ${instance}
.model zm NMF (LEVEL=1 ${model})
.op
.end`;

describe('MES finite state', () => {
  it.each(['BETA=1e200', 'IS=1e200'])(
    'rejects unrepresentable %s scale at compile time', model => {
      expect(() => parse(deck(model, 'AREA=1e200')).compile()).toThrow(expect.objectContaining({
        name: 'InvalidCircuitError',
      }));
    },
  );
});
