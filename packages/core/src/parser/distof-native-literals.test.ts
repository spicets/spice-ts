import { describe, expect, it } from 'vitest';
import { parse } from './index.js';
import type { VoltageSource } from '../devices/voltage-source.js';
import type { CurrentSource } from '../devices/current-source.js';

describe('native DISTOF source literals', () => {
  it.each(['V1', 'I1'])('parses both tones on %s using native source numbers', name => {
    const source = parse(`native DISTOF\n${name} in 0 DC 0 AC 1 SIN(0 1 1k) DISTOF1 1m5 1e3k DISTOF2 2k5 2m5\nR1 in 0 1k\n.end`)
      .compile().devices.find(device => device.name === name) as VoltageSource | CurrentSource;
    expect(source.waveform.distortionF1).toEqual({ magnitude: 0.001, phase: 1e6 });
    expect(source.waveform.distortionF2).toEqual({ magnitude: 2000, phase: 0.002 });
  });
});
