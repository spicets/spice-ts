import { describe, expect, it } from 'vitest';
import { simulate } from '../../simulate.js';
import { createTransientSim } from '../../analysis/transient-driver.js';
import { parse } from '../../parser/index.js';
import { UnsupportedModelParameterError } from '../../errors.js';
import { setupBsim4Model, setupBsim4Instance } from './setup.js';
import { preprocessBsim4 } from './temp.js';
import { evaluateBsim4Junction } from '../bsim4-junction.js';

describe('BSIM4 gate-sidewall TAT boundaries', () => {
  it.each([5e-6, 12e-6])('uses effective width, finger count and JTWEFF for width %s', w => {
    const model = setupBsim4Model({ jtsswgs: 1e-4, jtsswgd: 2e-4, jtweff: 1e-6 });
    const instance = setupBsim4Instance(model, { l: 1e-6, w, nf: 2 }, { d: 1, g: 2, s: 0, b: 3 });
    const p = preprocessBsim4(model, instance);
    const geometry = p.size.weffCJ * 2 * (1 + Math.sqrt(1e-6 / p.size.weffCJ));
    expect(p.sourceJunction.gateSidewallTat!.saturationCurrent).toBeCloseTo(geometry * 1e-4, 20);
    expect(p.drainJunction.gateSidewallTat!.saturationCurrent).toBeCloseTo(geometry * 2e-4, 20);
  });
  it('adds gate-edge, ordinary sidewall and bottom leakage independently', () => {
    const current = (jtss: number, jtssws: number, jtsswgs: number) => {
      const model = setupBsim4Model({ jtss, jtssws, jtsswgs });
      const instance = setupBsim4Instance(model, { l: 1e-6, w: 5e-6, as: 1e-12, ps: 20e-6 }, { d: 1, g: 2, s: 0, b: 3 });
      return evaluateBsim4Junction(preprocessBsim4(model, instance).sourceJunction, -1, 1e-12).current;
    };
    const off = current(0, 0, 0);
    const sum = current(1, 0, 0) + current(0, 1e-4, 0) + current(0, 0, 1e-4) - 2 * off;
    expect(current(1, 1e-4, 1e-4)).toBeCloseTo(sum, 18);
  });
  it.each(['jtsswgs', 'jtsswgd'].flatMap(parameter => [false, true].map(parsed => ({ parameter, parsed }))))
  ('rejects forced transient with $parameter, parsed=$parsed', async ({ parameter, parsed }) => {
    const deck = `TAT forced transient\nVd d 0 1\nVg g 0 1\nM1 d g 0 0 mod L=1u W=5u\n.model mod NMOS LEVEL=54 VERSION=4.8 ${parameter}=1e-4\n.op\n.end\n`;
    await expect(createTransientSim(parsed ? parse(deck) : deck, { stopTime: 20e-9, timestep: 1e-9 }))
      .rejects.toBeInstanceOf(UnsupportedModelParameterError);
  });
  it.each(['.ac dec 1 1 10', '.tran 1n 10n'])('rejects enabled TAT for %s', async analysis => {
    const deck = `TAT analysis boundary\n.model n nmos level=54 version=4.8 jtsswgs=1e-4\nVd d 0 0\nVg g 0 0\nVb b 0 -0.5\nM1 d g 0 b n l=1u w=5u\n${analysis}\n.end\n`;
    await expect(simulate(deck)).rejects.toBeInstanceOf(UnsupportedModelParameterError);
  });
});
