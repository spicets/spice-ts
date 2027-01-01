import { describe, expect, it } from 'vitest';
import { parse } from '../parser/index.js';
import { simulate } from '../simulate.js';
import { MNAAssembler } from '../mna/assembler.js';
import { BSIM3v3 } from './bsim3v3.js';

const invalid = [NaN, Infinity, -Infinity, -273.15, -300];
const deck = (polarity: number) => `BSIM3 temperature
VD d 0 ${polarity}
VG g 0 ${polarity * 1.2}
M1 d g 0 0 MOD W=10u L=1u
.model MOD ${polarity === 1 ? 'NMOS' : 'PMOS'} level=49
.op
.end`;

describe('BSIM3 invalid circuit temperature (#3305)', () => {
  for (const polarity of [1, -1]) {
    it.each(invalid)('rejects %s atomically, polarity ' + polarity, temperature => {
      const compiled = parse(deck(polarity)).compile();
      const device = compiled.devices.find(d => d instanceof BSIM3v3)!;
      if (!(device instanceof BSIM3v3)) throw new Error('BSIM3 missing');
      const asm = new MNAAssembler(compiled.nodeCount, compiled.branchCount);
      asm.solution[compiled.nodeNames.indexOf('d')] = polarity;
      asm.solution[compiled.nodeNames.indexOf('g')] = polarity * 1.2;
      const stamp = () => {
        asm.clear();
        device.stamp(asm.getStampContext());
        return { rhs: Array.from(asm.b), matrix: Array.from({ length: compiled.nodeCount }, (_, r) =>
          Array.from({ length: compiled.nodeCount }, (_, c) => asm.G.get(r, c))) };
      };
      device.setTemperature(80);
      const before = stamp();
      expect(before.rhs.every(Number.isFinite)).toBe(true);
      expect(before.matrix.flat().every(Number.isFinite)).toBe(true);
      const model = device.model;
      const size = device.size;
      expect(() => device.setTemperature(temperature)).toThrowError(expect.objectContaining({
        code: 'INVALID_CIRCUIT', message: expect.stringContaining('M1'),
      }));
      expect(device.getTemperature()).toBe(80);
      expect(device.model).toBe(model);
      expect(device.size).toBe(size);
      expect(stamp()).toEqual(before);
      device.setTemperature(-40);
      expect(device.getTemperature()).toBe(-40);
      expect(stamp().rhs.every(Number.isFinite)).toBe(true);
    });
  }

  it('rejects an invalid temperature sweep without emitting a result', async () => {
    await expect(simulate(deck(1).replace('.op', '.dc temp -300 -300 1')))
      .rejects.toMatchObject({ code: 'INVALID_CIRCUIT' });
  });
});
