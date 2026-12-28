import { describe, expect, it } from 'vitest';
import { simulate } from './simulate.js';

type Kind = 'S' | 'W';

// Self-authored fixture, MIT. Reference: Homebrew ngspice-47, ngspice -n -b, numdgt=17.
function deck(kind: Kind, fields: string): string {
  const source = kind === 'S' ? 'ctl 0 2' : '0 ctl -2';
  const terminals = kind === 'S' ? 'ctl 0' : 'VC';
  const model = kind === 'S' ? 'SW(ron=1 roff=1meg vt=1 vh=0.1)' : 'CSW(ron=1 roff=1meg it=0.001 ih=0.0001)';
  return `switch native numeric 2980
V1 in 0 1
VC ${source}
RC ctl 0 1k
R1 out 0 1k
${kind}1 in out ${terminals} sm ${fields}
.model sm ${model}
.op
.control
set numdgt=17
op
print v(out) i(v1) i(vc)
.endc
.end
`;
}

function close(actual: number, expected: number): void {
  expect(Math.abs(actual - expected), `${actual} vs ${expected}`).toBeLessThanOrEqual(Math.max(1e-12, 1e-9 * Math.abs(expected)));
}

it('rejects errors exceeding both the absolute and relative limits', () => {
  const expected = -9.9900099900085415e-4;
  expect(() => close(expected + 1.5e-12, expected)).toThrow();
  expect(() => close(expected + 0.5e-12, expected)).not.toThrow();
  expect(() => close(1 + 0.5e-9, 1)).not.toThrow();
});

describe.each(['S', 'W'] as const)('%s native leading numeric', kind => {
  it.each(['1e3k ON', '1k5 ON', '2 ON', '2 OFF'])('matches native OP for %s', async fields => {
    const op = (await simulate(deck(kind, fields))).dc!;
    close(op.voltage('out'), 9.99000999000999146e-1);
    close(op.current('V1'), -9.9900099900085415e-4);
    close(op.current('VC'), kind === 'S' ? -2e-3 : 2e-3);
  });

  it.each(['1e3k bogus=1', 'bogus=1', '1e999'])('reports invalid field %s', async fields => {
    await expect(simulate(deck(kind, fields))).rejects.toMatchObject({ code: 'PARSE_ERROR', line: 6 });
  });
});
