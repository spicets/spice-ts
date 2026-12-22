import { accumulateDigits, parseNumber } from './tokenizer.js';

// Linear source gains use INPevaluate, which consumes a suffix before ignoring
// the token tail. It does not interpret embedded digits as RKM decimals.
export function parseControlledGain(token: string): number {
  const match = /^([+-]?)(\d*)(?:\.(\d*))?(?:[ed]([+-]?\d*))?(meg|mil|[tgkmunpfa])?/i.exec(token);
  if (!match || (!match[2] && !match[3])) return parseNumber(token);
  const [, sign, integer, fraction = '', exponent, scale] = match;
  let mantissa = accumulateDigits(accumulateDigits(0, integer), fraction);
  const scales: Record<string, number> = { t: 12, g: 9, meg: 6, k: 3, m: -3, u: -6, n: -9, p: -12, f: -15, a: -18, mil: -6 };
  const suffix = scale?.toLowerCase();
  if (suffix === 'mil') mantissa *= 25.4;
  const power = -fraction.length + (Number(exponent) || 0) + (suffix ? scales[suffix] : 0);
  return (sign === '-' ? -1 : 1) * mantissa * Number(`1e${power}`);
}
