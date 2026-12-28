// Values are represented as a normalized mantissa and a base-two exponent so
// clipped fractions and intermediate slopes need not themselves be representable.
type Scaled = { m: number; e: number };

function scaled(value: number, exponent = 0): Scaled {
  if (value === 0 || !Number.isFinite(value)) return { m: value, e: 0 };
  const shift = Math.max(-1022, Math.min(1023, Math.floor(Math.log2(Math.abs(value)))));
  return { m: value / 2 ** shift, e: exponent + shift };
}

function difference(a: number, b: number): Scaled {
  const value = a - b;
  return Number.isFinite(value) ? scaled(value) : scaled(a / 2 - b / 2, 1);
}

function product(numerators: Scaled[], denominators: Scaled[]): Scaled {
  let value: Scaled = { m: 1, e: 0 };
  for (const n of numerators) value = scaled(value.m * n.m, value.e + n.e);
  for (const d of denominators) value = scaled(value.m / d.m, value.e - d.e);
  return value;
}

function add(a: Scaled, b: Scaled): Scaled {
  if (a.m === 0) return b;
  if (b.m === 0) return a;
  const e = Math.max(a.e, b.e);
  return scaled(a.m * 2 ** (a.e - e) + b.m * 2 ** (b.e - e), e);
}

export function linearTrend(x: number[], y: number[], lo: number, hi: number): number {
  const duration = difference(hi, lo);
  let coefficient = 0n;
  let exponent = 0;
  for (let i = 1; i < x.length; i++) {
    const left = Math.max(lo, x[i - 1]);
    const right = Math.min(hi, x[i]);
    if (right <= left) continue;
    const width = difference(right, left);
    const dy = difference(y[i], y[i - 1]);
    const dx = difference(x[i], x[i - 1]);
    const denominator = [dx, duration, duration, duration];
    // The integral of 6u(1-u) over the clipped segment, expressed in
    // distances from the window endpoints before any division.
    const leftMoment = product([scaled(3), difference(left, lo), difference(hi, left)], []);
    const rightMoment = product([scaled(3), difference(right, lo), difference(hi, right)], []);
    const widthMoment = product([width, width], []);
    const moment = add(add(leftMoment, rightMoment), widthMoment);
    const term = product([dy, width, moment], denominator);
    if (!Number.isFinite(term.m)) return NaN;
    if (term.m === 0) continue;
    // Sum rounded binary segment contributions exactly, so a small contribution
    // is not lost between much larger contributions that subsequently cancel.
    const part = BigInt(term.m * 2 ** 52);
    const partExponent = term.e - 52;
    if (coefficient === 0n) { coefficient = part; exponent = partExponent; }
    else if (partExponent < exponent) {
      coefficient = (coefficient << BigInt(exponent - partExponent)) + part;
      exponent = partExponent;
    } else coefficient += part << BigInt(partExponent - exponent);
  }
  if (coefficient === 0n) return 0;
  const sign = coefficient < 0n ? -1 : 1;
  const magnitude = coefficient < 0n ? -coefficient : coefficient;
  const bits = magnitude.toString(2).length;
  const shift = Math.max(0, bits - 53);
  let rounded = magnitude >> BigInt(shift);
  if (shift > 0) {
    const remainder = magnitude - (rounded << BigInt(shift));
    const half = 1n << BigInt(shift - 1);
    if (remainder > half || (remainder === half && (rounded & 1n) === 1n)) rounded++;
  }
  const sum = scaled(sign * Number(rounded), exponent + shift);
  const result = sum.e > 1023 ? sum.m * 2 ** (sum.e - 1023) * 2 ** 1023
    : sum.e < -1022 ? sum.m * 2 ** (sum.e + 1022) * 2 ** -1022
      : sum.m * 2 ** sum.e;
  return result === 0 ? NaN : result;
}
