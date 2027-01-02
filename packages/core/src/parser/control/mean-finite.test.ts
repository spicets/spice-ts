import { describe, expect, it } from 'vitest';
import { simulate } from '../../simulate.js';

// Self-authored control decks, MIT. Expectations are analytic, not native extreme-scale oracles.
describe('finite control vector means', () => {
  it('prints the mean of repeated large finite values', async () => {
    const result = await simulate(`Finite mean self-authored MIT
V1 in 0 1
R1 in 0 1k
.control
let x = vector(2)*0+1e308
let m = mean(x)
print m
write mean.raw m
.endc
.end`);
    const raw = result.control!.files![0].contents;
    const value = Number(raw.split('Values:\n')[1].trim().split(/\s+/).at(-1));
    expect(Number.isFinite(value)).toBe(true);
    expect(Math.abs(value / 1e308 - 1)).toBeLessThan(1e-12);
  });
});
