import { describe, expect, it } from 'vitest';
import { parse } from './parser/index.js';

const deck = (level: number, instance: string, model = '') => `MESA finite state
VD d 0 1
VG g 0 0
Z1 d g 0 h ${instance}
.model h nmf level=${level} ${model}
.end
`;

describe.each([2, 3])('MESA level %i finite state', level => {
  it('rejects overflowed active geometry while compiling a text deck', () => {
    expect(() => parse(deck(level, 'L=1e200 W=1e200')).compile())
      .toThrow(expect.objectContaining({ code: 'INVALID_CIRCUIT' }));
  });
});
