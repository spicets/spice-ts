import { describe, expect, it } from 'vitest';
import { parseDiodeInstanceParams } from './diode-parser.js';

describe('diode instance initial condition', () => {
  it('accepts a finite IC followed by other instance parameters', () => {
    expect(parseDiodeInstanceParams(['D1', 'a', '0', 'DM', 'IC=0.2', 'AREA=2', 'M=3', 'TEMP=30'], 4))
      .toEqual({ IC: 0.2, AREA: 2, M: 3, TEMP: 30 });
  });
});
