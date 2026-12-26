import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parse } from './index.js';

// Self-authored MIT test deck.
const deck = (params: string) => `MOS assignment
Vd d 0 1
Vg g 0 2
M1 d g 0 0 NM ${params}
.model NM NMOS(LEVEL=1 VTO=0.7 KP=100u)
.op
.end`;

describe('unknown MOS instance assignments', () => {
  it('rejects unknown assignments on public parse and simulation', async () => {
    const text = deck('L=1u W=10u TYPO=7');
    const error = { code: 'PARSE_ERROR', line: 4, context: 'M1 d g 0 0 NM L=1u W=10u TYPO=7', message: expect.stringMatching(/M1.*TYPO|TYPO.*M1/i) };
    expect(() => parse(text)).toThrowError(expect.objectContaining(error));
    await expect(simulate(text)).rejects.toMatchObject(error);
  });

  it('rejects mixed-case unknown assignments between known parameters', async () => {
    const text = deck('L=1u tYpO=7 W=10u');
    const error = { code: 'PARSE_ERROR', line: 4, context: 'M1 d g 0 0 NM L=1u tYpO=7 W=10u', message: expect.stringMatching(/M1.*typo|typo.*M1/i) };
    expect(() => parse(text)).toThrowError(expect.objectContaining(error));
    await expect(simulate(text)).rejects.toMatchObject(error);
  });

  it.each([
    ['L=1u W=10u TEMP=35 DTEMP=2', -0.000776655460862399],
    ['L=2u W=8u M=2 IC=0,0,0 OFF', -0.0006400000010199999],
  ])('preserves the operating point for %s', async (params, current) => {
    expect((await simulate(deck(params))).dc?.current('Vd')).toBe(current);
  });

  it.each(['HDIF=1u', 'NS=1'])('accepts EKV26 instance assignment %s', async (assignment) => {
    const text = deck(`L=1u W=10u ${assignment}`).replace('LEVEL=1 VTO=0.7 KP=100u', 'LEVEL=260');
    expect(() => parse(text)).not.toThrow();
    expect(Number.isFinite((await simulate(text)).dc?.current('Vd'))).toBe(true);
  });

  it.each(['VTO=0.8', 'COX=0.002', 'XD_GMIN=0'])('preserves EKV26 override %s', async (assignment) => {
    const instanceDeck = deck(`L=1u W=10u ${assignment}`).replace('LEVEL=1 VTO=0.7 KP=100u', 'LEVEL=260 VTO=0.6 COX=0.001');
    const modelDeck = deck('L=1u W=10u').replace('LEVEL=1 VTO=0.7 KP=100u', `LEVEL=260 VTO=0.6 COX=0.001 ${assignment}`);
    const actual = (await simulate(instanceDeck)).dc?.current('Vd');
    expect(Number.isFinite(actual)).toBe(true);
    expect(actual).toBe((await simulate(modelDeck)).dc?.current('Vd'));
  });

  it('still rejects unknown EKV26 assignments and delegates unsupported known values', async () => {
    const ekv = (params: string) => deck(params).replace('LEVEL=1 VTO=0.7 KP=100u', 'LEVEL=260');
    await expect(simulate(ekv('L=1u W=10u TYPO=7'))).rejects.toMatchObject({ code: 'PARSE_ERROR' });
    await expect(simulate(ekv('L=1u W=10u XD_GMIN=1'))).rejects.toMatchObject({ code: 'UNSUPPORTED_MODEL_PARAMETER' });
  });

  it('passes known family-specific assignments to their model validators', async () => {
    const text = deck('L=1u W=10u RGATEMOD=4').replace('LEVEL=1 VTO=0.7 KP=100u', 'LEVEL=14');
    expect(() => parse(text)).not.toThrow();
    await expect(simulate(text)).rejects.toMatchObject({
      code: 'UNSUPPORTED_MODEL_PARAMETER', parameter: 'rgatemod',
    });
    expect(() => parse(deck('L=1u W=10u RTH0=1 BJTOFF=1'))).not.toThrow();
  });

  it('rejects unknown assignments in subcircuits with the original source context', async () => {
    const text = `MOS subcircuit
Vd d 0 1
Vg g 0 2
.subckt amp d g
M1 d g 0 0 NM L=1u TYPO=7 W=10u
.ends amp
X1 d g amp
.model NM NMOS(LEVEL=1 VTO=0.7 KP=100u)
.op
.end`;
    await expect(simulate(text)).rejects.toMatchObject({
      code: 'PARSE_ERROR', line: 5, context: 'M1 d g 0 0 NM L=1u TYPO=7 W=10u',
      message: expect.stringMatching(/M1.*TYPO|TYPO.*M1/i),
    });
  });
});
