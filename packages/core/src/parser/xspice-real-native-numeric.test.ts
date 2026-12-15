import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parse } from './index.js';

const fixture = (name: string) => readFileSync(new URL(`./xspice-real-native-numeric/${name}.cir`, import.meta.url), 'utf8');
const gainDeck = fixture('gain');
const voltage = async (deck: string) => (await simulate(deck)).dc!.voltage('out');
const close = (actual: number, expected: number) => {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(Math.max(1, Math.abs(expected)) * 1e-10);
};

describe('XSPICE native real literals (#2817)', () => {
  it('matches ngspice and the explicit value for an embedded suffix', async () => {
    const actual = await voltage(gainDeck);
    const explicit = await voltage(gainDeck.replace('gain=1k5', 'gain=1000'));
    close(actual, 1000);
    close(actual, explicit);
  });

  it.each([
    ['2.5', 2.5],
    ['-2.5e1', -25],
    ['+2.5e1k5', 25000],
    ['-2m5', -0.002],
    ['1meg7', 1e6],
  ])('reads %s as %s', async (literal, expected) => {
    const deck = gainDeck.replace('gain=1k5', `gain=${literal}`);
    expect(() => parse(deck)).not.toThrow();
    close(await voltage(deck), expected);
  });

  it.each([
    ['1d-3', 1], ['1d+3', 1], ['1d3', 1000], ['1e-3', 0.001],
  ])('matches ngspice-47 for scalar literal %s', async (literal, expected) => {
    close(await voltage(gainDeck.replace('1k5', literal)), expected);
  });

  it.each([
    ['1d-3', 0.5], ['1d+3', 0.5], ['1d3', 500],
  ])('matches ngspice-47 for vector literal %s', async (literal, expected) => {
    close(await voltage(fixture('vector').replace('1k5', literal)), expected);
  });

  it('uses the same real conversion for vectors', async () => {
    const deck = fixture('vector');
    close(await voltage(deck), 500);
    close(await voltage(deck), await voltage(deck.replace('1k5', '1000')));
  });

  it('preserves resolved brace numerics', async () => {
    const deck = gainDeck.replace('V1 in', '.param x=2\nV1 in').replace('gain=1k5', 'gain={x*1k}');
    close(await voltage(deck), 2000);
  });
});
