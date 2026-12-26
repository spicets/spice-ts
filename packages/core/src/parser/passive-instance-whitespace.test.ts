import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parse } from './index.js';
import { parsePassiveElement } from './passive-parser.js';

// Self-authored MIT decks; ngspice-47 -n -b, set numdgt=15.
const deck = (kind: 'C' | 'L', param: string) => `Passive whitespace
V1 in 0 AC 1
R1 in out ${kind === 'C' ? '1k' : '10'}
${kind}1 out 0 ${kind === 'C' ? '1u' : '1m'} ${param}
.ac lin 1 1k 1k
.end`;
const acOracle = {
  C: [[0.02470452303185765, -0.155223096134648], [0.006292724832125706, -0.0790767124146727], [0.002806578272493995, -0.0529027540955512]],
  L: [[0.2830431996751023, 0.4504772433683886], [0.08983016235372465, 0.2859382875468554], [0.0420216333495198, 0.2006385199311398]],
};
const times = [1e-6, 1.04e-6, 1.12e-6, 1.28e-6, 1.6e-6, 2e-6, 2.4e-6, 2.8e-6, 3.2e-6, 3.6e-6, 4e-6, 4.4e-6, 4.8e-6, 5.2e-6, 5.6e-6, 6e-6, 6.4e-6, 6.8e-6, 7.2e-6, 7.6e-6, 8e-6, 8.4e-6, 8.8e-6, 9.2e-6, 9.6e-6];
const tranOracle = {
  C: [0.6333836721816503,0.6308602312566237,0.6258334565055748,0.6158995921165972,0.5965011797664681,0.5731089766383715,0.5506341148094159,0.5290406201110076,0.5082939291262624,0.488360833866409,0.469209428616746,0.4508090588670698,0.4331302722448317,0.4161447713724855,0.3998253685735646,0.3841459423549935,0.3690813955959742,0.3546076153765243,0.3407014343813666,0.3273405938173915,0.314503707785337,0.3021702290486573,0.2903204161447884,0.2789353017861693,0.2679966625004372],
  L: [-6.93034881116346,-6.92757778005144,-6.92203793376591,-6.91097152619794,-6.88889174496409,-6.86139117911592,-6.83400039596576,-6.80671895725931,-6.77954642649181,-6.75248236890102,-6.7255263514603,-6.69867794287163,-6.67193671355877,-6.64530223566034,-6.61877408302297,-6.59235183119453,-6.56603505741731,-6.53982334062123,-6.51371626141715,-6.48771340209014,-6.46181434659277,-6.43601868053851,-6.41032599119504,-6.3847358674777,-6.35924789994285],
};
function close(actual: number, expected: number, rel: number, abs: number) {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(rel * Math.abs(expected) + abs);
}

describe('passive whitespace instance parameters', () => {
  it.each(['W', 'L'])('resolves capacitor model %s before whitespace parameters', name => {
    const source = (suffix: string) => `model ambiguity\nC1 a 0 1u ${suffix}\n.model ${name} C (tc1=0.1)\n.op\n.end`;
    const model = parse(source(`${name} M 2`)).toNetlist();
    expect(model).toMatch(new RegExp(`^C1 .* ${name} .*M=2`, 'im'));
    expect(parse(source(`${name} 2`)).toNetlist()).toMatch(new RegExp(`^C1 .* ${name}(?: |$)`, 'im'));
    const noModel = (suffix: string) => `keyword control\nC1 a 0 1u ${suffix}\n.op\n.end`;
    expect(parse(noModel(`${name} 2`)).toNetlist()).toBe(parse(noModel(`${name}=2`)).toNetlist());
  });

  it.each(['W', 'L'])('resolves scoped capacitor model %s during subcircuit expansion', async name => {
    const source = (model: string) => `scoped model\nV1 in 0 AC 1\nR1 in out 1k\n.subckt cell a b\nC1 a b 1u ${model} M 2\n.model ${model} C (tc1=0.1)\n.ends\nX1 out 0 cell\n.ac lin 1 1k 1k\n.end`;
    const actual = await simulate(source(name));
    const control = await simulate(source('CMOD'));
    expect(actual.ac!.voltage('out')).toEqual(control.ac!.voltage('out'));
  });

  it('reports the original subcircuit capacitor line for a missing parameter value', async () => {
    const source = `location\n.subckt cell a b\nC1 a b 1u M 2 IC\n.ends\nX1 out 0 cell\n.op\n.end`;
    await expect(simulate(source)).rejects.toThrow(/line 3/i);
  });

  it.each(['C', 'L'] as const)('rejects unknown assigned %s parameters in mixed forms', async kind => {
    for (const suffix of ['M 2 X=3', 'X=3 M 2', 'IC 0.7 X=3']) {
      await expect(simulate(deck(kind, suffix))).rejects.toThrow(/Unknown [CL] parameter 'X'/);
      const source = `nested\n.subckt cell a b\n${kind}1 a b 1u ${suffix}\n.ends\nX1 out 0 cell\n.op\n.end`;
      await expect(simulate(source)).rejects.toThrow(/Unknown [CL] parameter 'X'/);
    }
  });

  it.each(['C', 'L'] as const)('retains supported assigned %s parameters in mixed forms', kind => {
    const parsed = parsePassiveElement([`${kind}1`, 'n', '0', '1u', 'M', '2', 'TC1=0.01', 'SCALE=3'], 3, kind, 2);
    expect(parsed.params).toMatchObject({ M: 2, TC1: 0.01, SCALE: 3 });
    // Unknown assignments are no longer silently retained in the assigned-only form.
    expect(() => parsePassiveElement([`${kind}1`, 'n', '0', '1u', 'X=3'], 3, kind, 2)).toThrow(/Unknown [CL] parameter 'X'/);
  });

  it.each(['C', 'L'] as const)('solves %s multipliers like ngspice', async kind => {
    const values: number[] = [];
    for (const m of [1, 2, 3]) {
      const a = (await simulate(deck(kind, `M ${m}`))).ac!.voltage('out')[0];
      const b = (await simulate(deck(kind, `M=${m}`))).ac!.voltage('out')[0];
      const components = (p: { magnitude: number; phase: number }) => [p.magnitude * Math.cos(p.phase * Math.PI / 180), p.magnitude * Math.sin(p.phase * Math.PI / 180)];
      const [re, im] = components(a);
      const [reB, imB] = components(b);
      close(re, reB, 1e-12, 1e-12);
      close(im, imB, 1e-12, 1e-12);
      close(re, acOracle[kind][m - 1][0], 1e-6, 1e-10);
      close(im, acOracle[kind][m - 1][1], 1e-6, 1e-10);
      values.push(re);
    }
    expect(Math.abs(values[1] - values[0])).toBeGreaterThan(1e-3);
    expect(Math.abs(values[1] - values[2])).toBeGreaterThan(1e-3);
  });

  it.each(['C', 'L'] as const)('matches 25 native transient points with %s IC', async kind => {
    const text = (ic: string) => `probe\n${kind}1 out 0 ${kind === 'C' ? '1u' : '1m'} ${ic}\nR1 out 0 10\n.tran 1u 20u uic\n.end`;
    const a = (await simulate(text('IC 0.7'))).transient!;
    const b = (await simulate(text('IC=0.7'))).transient!;
    expect(a.voltage('out')).toEqual(b.voltage('out'));
    const actual = a.voltage('out');
    times.forEach((time, i) => {
      const upper = a.time.findIndex(t => t >= time);
      expect(upper).toBeGreaterThan(0);
      const lowerTime = a.time[upper - 1];
      const lowerValue = actual[upper - 1];
      const f = (time - lowerTime) / (a.time[upper] - lowerTime);
      close(lowerValue + f * (actual[upper] - lowerValue), tranOracle[kind][i], 0.01, 1e-8);
    });
  });

  it.each(['C', 'L'] as const)('handles %s mixed forms and preserves units/models', kind => {
    const unit = kind === 'C' ? 'uF' : 'uH';
    expect(parsePassiveElement([`${kind}1`, 'n', '0', '1', unit, 'coil', 'M', '2', 'IC=0.7'], 3, kind))
      .toMatchObject({ value: 1e-6, modelName: 'coil', params: { M: 2, IC: 0.7000000000000001 } });
    expect(parsePassiveElement([`${kind}1`, 'n', '0', 'coil', '1u', 'M=2', 'IC', '0.7'], 3, kind))
      .toMatchObject({ value: 1e-6, modelName: 'coil', params: { M: 2, IC: 0.7000000000000001 } });
    expect(parsePassiveElement([`${kind}1`, 'n', '0', '1u', 'M', 'IC=0.7'], 3, kind))
      .toMatchObject({ value: 1e-6, modelName: 'M', params: { IC: 0.7000000000000001 } });
    expect(parsePassiveElement([`${kind}1`, 'n', '0', `${kind}=1u`, 'M', '2', 'IC=0.7'], 3, kind))
      .toMatchObject({ value: 1e-6, params: { M: 2, IC: 0.7000000000000001 } });
    for (const suffix of ['M 2 IC', 'M 2 IC bogus', 'M 2 X 3']) {
      expect(() => parse(deck(kind, suffix))).toThrow();
    }
  });
});
