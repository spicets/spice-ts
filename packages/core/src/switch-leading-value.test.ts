import { describe, expect, it } from 'vitest';
import { simulate } from './simulate.js';

type Kind = 'S' | 'W';

// Self-authored MIT deck, reference ngspice-47: ngspice -n -b, numdgt=17.
function deck(kind: Kind, fields: string, control: number): string {
  const source = kind === 'S' ? control : -control;
  const terminals = kind === 'S' ? 'ctl 0' : 'VC';
  const model = kind === 'S' ? 'SW(ron=1 roff=1meg vt=1 vh=0.1)' : 'CSW(ron=1 roff=1meg it=0.001 ih=0.0001)';
  return `switch 2968
V1 in 0 1
VC ${kind === 'S' ? 'ctl 0' : '0 ctl'} ${source}
RC ctl 0 1k
R1 out 0 1k
${kind}1 in out ${terminals} sm ${fields}
.model sm ${model}
.op
.end`;
}

function close(actual: number, expected: number): void {
  expect(Math.abs(actual - expected), `${actual} vs ${expected}`).toBeLessThanOrEqual(1e-10 + 1e-8 * Math.abs(expected));
}

describe.each(['S', 'W'] as const)('%s native switch leading value', kind => {
  it.each(['', '0 OFF', '2 OFF', '2k OFF', 'ON', '2 ON'])('matches ngspice OP for %s', async fields => {
    for (const control of [0, 1, 2]) {
      const op = (await simulate(deck(kind, fields, control))).dc!;
      const on = control === 2 || (kind === 'S' && control === 1 && fields.endsWith('ON'));
      close(op.voltage('out'), on ? 9.99000999000999146e-1 : 9.99000999000999e-4);
      close(op.current('V1'), on ? -9.9900099900085415e-4 : -9.9900099900099887e-7);
      close(op.current('VC'), (kind === 'S' ? -1 : 1) * control * 0.001);
    }
  });

  it.each(['2 OFF ON', '2 ON OFF'])('preserves ordered flags in the hysteresis band for %s', async fields => {
    const op = (await simulate(deck(kind, fields, 1))).dc!;
    const on = kind === 'S' && fields.endsWith('ON');
    close(op.voltage('out'), on ? 9.99000999000999146e-1 : 9.99000999000999e-4);
    close(op.current('V1'), on ? -9.9900099900085415e-4 : -9.9900099900099887e-7);
    close(op.current('VC'), kind === 'S' ? -0.001 : 0.001);
  });

  it.each(['OFF 2', '2 3', 'bogus=1', 'NaN', '1e999'])('rejects %s with a structured error', async fields => {
    await expect(simulate(deck(kind, fields, 2))).rejects.toMatchObject({ code: 'PARSE_ERROR', line: 6 });
  });
});
