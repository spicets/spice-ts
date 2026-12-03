import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { evaluateSin } from './voltage-source.js';

const waveform = { type: 'sin', offset: -0.5, amplitude: 0.15, frequency: 250000, delay: 1e-6, damping: 30000, phase: 37 } as const;
const initial = -0.5 + 0.15 * Math.sin(37 * Math.PI / 180);

// ngspice-47: op, print v(v) v(i) v(vd) v(id), numdgt=15.
// Independent voltage/current sources each drive a 1k resistor to ground.
const deck = `SIN phase OP oracle
V1 v 0 SIN(-0.5 0.15 250k 1u 30000 37)
R1 v 0 1k
I1 i 0 SIN(-0.5 0.15 250k 1u 30000 37)
R2 i 0 1k
V2 vd 0 DC 0.7 SIN(-0.5 0.15 250k 1u 30000 37)
R3 vd 0 1k
I2 id 0 DC 0.7 SIN(-0.5 0.15 250k 1u 30000 37)
R4 id 0 1k
.op
.end`;

describe('delayed SIN phase', () => {
  it('holds the initial phase through TD, then applies damping and phase', () => {
    for (const time of [0, 0.5e-6, 1e-6, 1.25e-6, 2e-6]) {
      const elapsed = Math.max(0, time - 1e-6);
      const expected = -0.5 + 0.15 * Math.exp(-30000 * elapsed) * Math.sin(2 * Math.PI * 250000 * elapsed + 37 * Math.PI / 180);
      expect(evaluateSin(waveform, time)).toBeCloseTo(expected, 14);
    }
    expect(initial).toBeCloseTo(-0.409727746527193, 14);
    expect(evaluateSin({ type: 'sin', offset: 2, amplitude: 1, frequency: 1 }, 0)).toBe(2);
  });

  it('matches ngspice OP and explicit DC precedence for voltage and current sources', async () => {
    const dc = (await simulate(deck)).dc!;
    expect(dc.voltage('v')).toBeCloseTo(-0.409727746527193, 12);
    expect(dc.voltage('i')).toBeCloseTo(409.7277465271927, 9);
    expect(dc.voltage('vd')).toBeCloseTo(0.7, 12);
    expect(dc.voltage('id')).toBeCloseTo(-700, 9);
  });
});
