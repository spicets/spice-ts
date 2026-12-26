import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { createTransientSim } from '../analysis/transient-driver.js';
import { parse } from './index.js';
import { parseBJTInstance } from './bjt-parser.js';

// Self-authored MIT deck, ngspice-47, numdgt=17, tight options below. PNP is the sign mirror.
// Control commands: op / dc Vcc 0.5 1 0.25, print v(c) v(b) i(Vcc) i(Vbb).
const native = [
  [0.5, -1.1871404242971437e-6, -1.1872805257535953e-8],
  [0.75, -1.1871411840227595e-6, -1.1872300328103715e-8],
  [1, -1.1871419345335241e-6, -1.1871800061608193e-8],
] as const;

function deck(level: number, polarity: 'NPN' | 'PNP', ic: string, analysis: string): string {
  const sign = polarity === 'NPN' ? 1 : -1;
  return `VBIC IC native reference
Vcc c 0 ${sign}
Vbb b 0 ${sign * 0.6}
Q1 c b 0 qmod ${ic}
.model qmod ${polarity} LEVEL=${level} IS=1e-16
.options reltol=1e-9 abstol=1e-18 vntol=1e-9
${analysis}
.end
`;
}

function close(actual: number, expected: number): void {
  expect(Math.abs(actual - expected), `${actual} vs ${expected}`)
    .toBeLessThanOrEqual(Math.abs(expected) > 1e-12 ? Math.abs(expected) * 1e-6 : 1e-12);
}

describe.each([4, 9])('VBIC LEVEL=%s instance IC in static analyses', level => {
  describe.each(['NPN', 'PNP'] as const)('%s', polarity => {
    const sign = polarity === 'NPN' ? 1 : -1;
    it.each(['IC=0.1', 'IC=-0.1', 'IC=0.1,0.2', 'IC=-0.1,-0.2'])(
      'matches ngspice and ignores %s in OP and DC', async ic => {
        const source = deck(level, polarity, ic, '.op');
        const baseline = (await simulate(deck(level, polarity, '', '.op'))).dc!;
        const op = (await simulate(source)).dc!;
        expect([op.voltage('c'), op.voltage('b'), op.current('Vcc'), op.current('Vbb')])
          .toEqual([baseline.voltage('c'), baseline.voltage('b'), baseline.current('Vcc'), baseline.current('Vbb')]);
        close(op.voltage('c'), sign);
        close(op.voltage('b'), sign * 0.6);
        close(op.current('Vcc'), sign * native[2][1]);
        close(op.current('Vbb'), sign * native[2][2]);

        const analysis = `.dc Vcc ${sign * 0.5} ${sign} ${sign * 0.25}`;
        const ordinary = (await simulate(deck(level, polarity, '', analysis))).dcSweep!;
        const sweep = (await simulate(deck(level, polarity, ic, analysis))).dcSweep!;
        for (const node of ['c', 'b']) expect([...sweep.voltage(node)]).toEqual([...ordinary.voltage(node)]);
        for (const sourceName of ['Vcc', 'Vbb']) expect([...sweep.current(sourceName)]).toEqual([...ordinary.current(sourceName)]);
        expect(sweep.sweepValues).toHaveLength(3);
        native.forEach(([bias, collector, base], i) => {
          close(sweep.voltage('c')[i], sign * bias);
          close(sweep.voltage('b')[i], sign * 0.6);
          close(sweep.current('Vcc')[i], sign * collector);
          close(sweep.current('Vbb')[i], sign * base);
        });
      },
    );
    it('preserves IC in parser fields and serialization', () => {
      expect(parseBJTInstance(['Q1', 'c', 'b', '0', 'qmod', 'IC=-0.1,-0.2'], 4))
        .toMatchObject({ params: { ICVBE: -0.1, ICVCE: -0.2 } });
      expect(parse(deck(level, polarity, 'IC=-0.1,-0.2', '.op')).toNetlist()).toContain('IC=-0.1,-0.2');
    });
    it.each(['.tran 1n 20n', '.tran 1n 20n uic', '.op\n.tran 1n 20n', '.op\n.tran 1n 20n uic', '.ac dec 1 1 10', '.pz c 0 b 0 vol pz'])(
      'rejects unsupported analysis %s', analysis => {
        expect(() => parse(deck(level, polarity, 'IC=0.1,0.2', analysis)).compile())
          .toThrow("VBIC 'Q1' does not support instance IC");
      },
    );
  });
});

it('rejects interpreted transient IC after a temperature-dependent reparse', async () => {
  const source = deck(4, 'NPN', 'IC=0.1,0.2', `.temp 27
Raux c 0 {1000+TEMPER}
.op
.control
let x=1
tran 1n 20n uic
.endc`);
  await expect(simulate(source)).rejects.toThrow("VBIC 'Q1' does not support instance IC");
});

it('rejects instance IC when the transient driver receives an OP deck', async () => {
  const source = deck(4, 'NPN', 'IC=0.1,0.2', '.op');
  await expect(createTransientSim(source, { stopTime: 20e-9, timestep: 1e-9 }))
    .rejects.toThrow("VBIC 'Q1' does not support instance IC");
  const circuit = parse(source);
  await expect(createTransientSim(circuit, { stopTime: 20e-9, timestep: 1e-9 }))
    .rejects.toThrow("VBIC 'Q1' does not support instance IC");
  expect(circuit.analyses.map(analysis => analysis.type)).toEqual(['op']);
  await expect(createTransientSim(deck(4, 'NPN', '', '.op'), { stopTime: 20e-9, timestep: 1e-9 }))
    .resolves.toBeDefined();
});

it.each(['IC=', 'IC=bad', 'IC=0,1,2', 'IC=1e999'])('reports structured parse error for %s', ic => {
  try {
    parse(deck(4, 'NPN', ic, '.op'));
    expect.fail('Expected a parse error');
  } catch (error) {
    expect(error).toMatchObject({ code: 'PARSE_ERROR', line: 4 });
  }
});