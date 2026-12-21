import { describe, expect, it } from 'vitest';
import { simulate } from './simulate.js';

type Kind = 'S' | 'W';

// Self-authored MIT test decks. Oracle: ngspice-47, https://ngspice.sourceforge.io/,
// `ngspice -n -b <deck>`, .control print with numdgt=17.
function deck(kind: Kind, fields: string, control: number): string {
  const source = kind === 'S' ? control : -control;
  const terminals = kind === 'S' ? 'ctl 0' : 'VC';
  const model = kind === 'S' ? 'SW(ron=1 roff=1meg vt=1 vh=0.1)' : 'CSW(ron=1 roff=1meg it=0.001 ih=0.0001)';
  return `switch native numeric 2980
V1 in 0 1
VC ${kind === 'S' ? 'ctl 0' : '0 ctl'} ${source}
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

describe.each(['S', 'W'] as const)('%s native leading switch numeric', kind => {
  it.each(['1e3k ON', '2k2 ON', '2 ON', 'OFF', '1e3k OFF'])('matches ngspice-47 OP for %s', async fields => {
    for (const control of [0, 1, 2]) {
      const op = (await simulate(deck(kind, fields, control))).dc!;
      const on = control === 2 || (kind === 'S' && control === 1 && fields.endsWith('ON'));
      close(op.voltage('out'), on ? 9.99000999000999146e-1 : 9.99000999000999000e-4);
      close(op.current('V1'), on ? -9.9900099900085415e-4 : -9.9900099900099887e-7);
      close(op.current('VC'), (kind === 'S' ? -1 : 1) * control * 0.001);
    }
  });

  it.each([['1e3k invalid=1', 'invalid=1'], ['1e3k ON 3', '3']])('reports invalid trailing field for %s', async (fields, invalid) => {
    await expect(simulate(deck(kind, fields, 2))).rejects.toMatchObject({
      code: 'PARSE_ERROR', line: 6, message: expect.stringContaining(`'${invalid}'`),
    });
  });
});
