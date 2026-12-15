import { accumulateDigits, parseNumber } from './tokenizer.js';

// MOS instance values use ngspice INPevaluate, which consumes the scale
// suffix but ignores any remaining token text rather than interpreting RKM.
export function parseMOSInstanceParams(tokens: string[], start: number): Record<string, number> {
  const params: Record<string, number> = {};
  for (const token of tokens.slice(start)) {
    const eq = token.indexOf('=');
    if (eq <= 0) continue;
    const value = token.slice(eq + 1);
    const match = /^([+-]?)(\d*)(?:\.(\d*))?(?:[ed]([+-]?\d*))?(meg|mil|[tgkmunpfa])?/i.exec(value);
    if (!match || (!match[2] && !match[3])) {
      params[token.slice(0, eq).toUpperCase()] = parseNumber(value);
      continue;
    }
    const [, sign, integer, fraction = '', exponent, scale] = match;
    let mantissa = accumulateDigits(accumulateDigits(0, integer), fraction);
    const scales: Record<string, number> = { t: 12, g: 9, meg: 6, k: 3, m: -3, u: -6, n: -9, p: -12, f: -15, a: -18, mil: -6 };
    const suffix = scale?.toLowerCase();
    if (suffix === 'mil') mantissa *= 25.4;
    const power = -fraction.length + (Number(exponent) || 0) + (suffix ? scales[suffix] : 0);
    params[token.slice(0, eq).toUpperCase()] = (sign === '-' ? -1 : 1) * mantissa * Number(`1e${power}`);
  }
  return params;
}
