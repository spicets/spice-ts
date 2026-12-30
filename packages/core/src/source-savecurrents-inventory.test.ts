import { describe, expect, it } from 'vitest';
import { simulate } from './simulate.js';

const body = `V1 in 0 0
R1 in out 1k
R2 out 0 1k
I1 out 0 100u`;

describe('independent source DC save inventory', () => {
  it.each(['top-level', 'control'])('omits automatic voltage aliases in %s DC', async kind => {
    const analysis = kind === 'control' ? '.control\nsave all\ndc V1 0 0.3 0.1\n.endc' : '.dc V1 0 0.3 0.1';
    const result = await simulate(`source inventory\n.option savecurrents\n${body}\n${analysis}\n.end`);
    const sweep = kind === 'control' ? result.control!.runs[0].result.dcSweep! : result.dcSweep!;
    expect([...sweep.deviceVectors.keys()].sort()).toEqual(['@i1[current]', '@r1[i]', '@r2[i]']);
    expect(sweep.current('V1')).toHaveLength(4);
  });

  it.each(['top-level', 'control'])('preserves explicit voltage saves in %s with and without savecurrents', async kind => {
    for (const option of ['', '.option savecurrents']) {
      const analysis = kind === 'control' ? '.control\nsave all @V1[I] @v1[i]\ndc V1 0 0.3 0.1\n.endc' : '.save all @V1[I] @v1[i]\n.dc V1 0 0.3 0.1';
      const result = await simulate(`explicit source\n${option}\n${body}\n${analysis}\n.end`);
      const sweep = kind === 'control' ? result.control!.runs[0].result.dcSweep! : result.dcSweep!;
      expect([...sweep.deviceVectors.keys()].filter(name => name === '@v1[i]')).toEqual(['@v1[i]']);
      expect([...sweep.deviceVectors.get('@v1[i]')!]).toEqual([...sweep.current('V1')]);
    }
  });

  it('isolates automatic DC and transient inventories in mixed decks', async () => {
    const result = await simulate(`mixed source inventory\n.option savecurrents\n${body}\n.dc V1 0 0.3 0.1\n.tran 1u 3u\n.end`);
    expect(result.dcSweep!.deviceVectors.has('@v1[i]')).toBe(false);
    expect(result.transient!.deviceVectors.has('@v1[i]')).toBe(true);
  });
});
