// SPDX-License-Identifier: MIT
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

const deck = (name: string) => readFileSync(new URL(`../../../../benchmarks/table-native-literals/${name}.cir`, import.meta.url), 'utf8');

describe('TABLE native literal coordinates (#2829)', () => {
  it.each([['e', 1.5], ['g', -1.5]] as const)('simulates %s midpoint against ngspice', async (name, expected) => {
    const result = await simulate(deck(name));
    expect(Math.abs(result.dc!.voltage('out') - expected)).toBeLessThan(1e-8);
  });
});
