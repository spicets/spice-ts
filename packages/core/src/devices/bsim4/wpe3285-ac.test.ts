import { describe, expect, it } from 'vitest';
import { simulate } from '../../simulate.js';
import { UnsupportedModelParameterError } from '../../errors.js';
import { cases } from './wpe3285-ac-vectors.js';

describe('BSIM4 explicit WPE AC against ngspice-47', () => {
  it('matches each complex output component at aligned frequencies', async () => {
    const losses: string[] = [];
    let max = 0, sum = 0, count = 0, maxPhase = 0, maxKcl = 0, maxRel = 0, sumRel = 0;
    for (const c of cases) {
      const result = await simulate(c.deck);
      expect(Number.isFinite(result.dc!.voltage('d'))).toBe(true);
      const ac = result.ac!;
      const vectors = [ac.voltage('d'), ...['Vg', 'Vdd', 'Vs', 'Vb'].map(n => ac.current(n))];
      expect(ac.frequencies).toHaveLength(5);
      for (let i = 0; i < c.rows.length; i++) {
        expect(ac.frequencies[i] / c.rows[i][0]).toBeCloseTo(1, 12);
        let kr = 0, ki = 0;
        for (let j = 0; j < vectors.length; j++) {
          const point = vectors[j][i];
          const real = point.magnitude * Math.cos(point.phase * Math.PI / 180);
          const imag = point.magnitude * Math.sin(point.phase * Math.PI / 180);
          if (j > 0) { kr += real; ki += imag; }
          const rr = c.rows[i][1 + 2*j], ri = c.rows[i][2 + 2*j];
          if (j === 0) maxPhase = Math.max(maxPhase, Math.abs(Math.atan2(Math.sin((point.phase * Math.PI / 180) - Math.atan2(ri, rr)), Math.cos((point.phase * Math.PI / 180) - Math.atan2(ri, rr)))) * 180 / Math.PI);
          for (const [actual, reference] of [[real, rr], [imag, ri]]) {
            const error = Math.abs(actual - reference);
            max = Math.max(max, error); sum += error * error; count++;
            const rel = error / Math.max(Math.abs(reference), 1e-30);
            maxRel = Math.max(maxRel, rel); sumRel += rel * rel;
            if (!Number.isFinite(error) || error > 1e-12 + 2e-5 * Math.abs(reference)) losses.push(`${c.pol} ${c.temp} ${c.layout} ${c.mode} f=${ac.frequencies[i]} vector=${j} actual=${actual} reference=${reference}`);
          }
        }
        maxKcl = Math.max(maxKcl, Math.hypot(kr, ki));
      }
    }
    console.info(JSON.stringify({ cases: cases.length, count, max, rms: Math.sqrt(sum / count), maxRel, rmsRel: Math.sqrt(sumRel / count), maxPhaseDegrees: maxPhase, maxKcl, losses }));
    expect(maxKcl).toBeLessThanOrEqual(1e-12);
    expect(count).toBe(800);
    expect(losses).toEqual([]);
  }, 120_000);
  it('exercises both WPE corrections and a frequency-dependent output phase', async () => {
    for (const mode of ['vth', 'body']) {
      const c = cases.find(x => x.pol === 'n' && x.temp === 27 && x.layout === 0 && x.mode === mode)!;
      const active = (await simulate(c.deck)).ac!.voltage('d');
      const omitted = (await simulate(c.deck.replace(' SCA=0.1 SCB=0.2 SCC=0.3', ''))).ac!.voltage('d');
      expect(Math.abs(active[0].magnitude - omitted[0].magnitude)).toBeGreaterThan(1e-5);
      expect(Math.abs(active[4].phase - active[0].phase)).toBeGreaterThan(1);
    }
  });
  it('keeps omitted and zero integrals equal to WPEMOD=0', async () => {
    const deck = cases[0].deck;
    const omitted = deck.replace(' SCA=0.1 SCB=0.2 SCC=0.3', '');
    const zero = deck.replace('SCA=0.1 SCB=0.2 SCC=0.3', 'SCA=0 SCB=0 SCC=0');
    const baseline = omitted.replace('WPEMOD=1 WEB=0.5 WEC=0.25 KVTH0WE=0.1 K2WE=0', 'WPEMOD=0');
    const outputs = await Promise.all([omitted, zero, baseline].map(async input => (await simulate(input)).ac!.voltage('d')));
    expect(outputs[0]).toEqual(outputs[1]);
    expect(outputs[0]).toEqual(outputs[2]);
  });
  it.each(['MOBMOD=1', 'TEMPMOD=1', 'TEMPMOD=2', 'TEMPMOD=3', 'PERMOD=0', 'LKVTH0WE=1'])('rejects unsupported WPE combination %s', async parameter => {
    await expect(simulate(cases[0].deck.replace('WPEMOD=1', `WPEMOD=1 ${parameter}`))).rejects.toBeInstanceOf(UnsupportedModelParameterError);
  });
  it('rejects automatic SC integral derivation', async () => {
    await expect(simulate(cases[0].deck.replace('SCA=0.1 SCB=0.2 SCC=0.3', 'SC=1u'))).rejects.toBeInstanceOf(UnsupportedModelParameterError);
  });
});
