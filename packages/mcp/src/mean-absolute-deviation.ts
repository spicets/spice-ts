// Integrate in coordinates shifted from the window and scaled by its range.
export function meanAbsoluteDeviation(x: number[], y: number[], lo: number, hi: number): number {
  const first = x.findIndex((value, i) => i > 0 && value > lo);
  const origin = y[first - 1];
  const relevant: number[] = [];
  for (let i = first; i < x.length && x[i - 1] < hi; i++) relevant.push(y[i - 1], y[i]);
  const half = relevant.some(value => !Number.isFinite(value - origin));
  const diff = (value: number) => half ? value / 2 - origin / 2 : value - origin;
  const ratio = (a: number, b: number, c: number, d: number) => {
    const numerator = b - a; const denominator = d - c;
    return Number.isFinite(numerator) && Number.isFinite(denominator)
      ? numerator / denominator : (b / 2 - a / 2) / (d / 2 - c / 2);
  };
  const segments: [number, number, number][] = [];
  for (let i = first; i < x.length && x[i - 1] < hi; i++) {
    const left = Math.max(lo, x[i - 1]); const right = Math.min(hi, x[i]);
    if (right <= left) continue;
    const v0 = diff(y[i - 1]); const v1 = diff(y[i]);
    const interpolate = (at: number) => {
      const fraction = ratio(x[i - 1], at, x[i - 1], x[i]);
      // Avoid losing a tiny interpolation fraction before it is multiplied by the signal.
      if (fraction < Number.MIN_VALUE / Number.EPSILON && at !== x[i - 1]) {
        const distance = at - x[i - 1]; const span = x[i] - x[i - 1];
        if (Number.isFinite(distance) && Number.isFinite(span)) {
          return v0 + (v1 / span - v0 / span) * distance;
        }
      }
      return v0 * (1 - fraction) + v1 * fraction;
    };
    segments.push([ratio(left, right, lo, hi), interpolate(left), interpolate(right)]);
  }
  let scale = 0;
  for (const [, a, b] of segments) scale = Math.max(scale, Math.abs(a), Math.abs(b));
  if (scale === 0) return 0;
  for (const segment of segments) { segment[1] /= scale; segment[2] /= scale; }
  let mean = 0;
  for (const [weight, a, b] of segments) mean += weight * (a / 2 + b / 2);
  let mad = 0;
  for (const [weight, a, b] of segments) {
    const p = Math.abs(a - mean); const q = Math.abs(b - mean);
    const area = (a < mean && b > mean) || (b < mean && a > mean)
      ? (p * (p / (p + q)) + q * (q / (p + q))) / 2 : (p + q) / 2;
    mad += weight * area;
  }
  return half ? (mad * scale) * 2 : mad * scale;
}
