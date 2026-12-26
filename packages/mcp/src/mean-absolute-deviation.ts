// Integrate in coordinates shifted from the window and scaled by its range.
export function meanAbsoluteDeviation(x: number[], y: number[], lo: number, hi: number): number {
  const first = x.findIndex((value, i) => i > 0 && value > lo);
  const origin = y[first - 1];
  const relevant: number[] = [];
  for (let i = first; i < x.length && x[i - 1] < hi; i++) relevant.push(y[i - 1], y[i]);
  const half = relevant.some(value => !Number.isFinite(value - origin));
  const diff = (value: number) => half ? value / 2 - origin / 2 : value - origin;
  let scale = 0;
  for (const value of relevant) scale = Math.max(scale, Math.abs(diff(value)));
  if (scale === 0) return 0;
  const ratio = (a: number, b: number, c: number, d: number) => {
    const numerator = b - a; const denominator = d - c;
    return Number.isFinite(numerator) && Number.isFinite(denominator)
      ? numerator / denominator : (b / 2 - a / 2) / (d / 2 - c / 2);
  };
  const segments: [number, number, number][] = [];
  for (let i = first; i < x.length && x[i - 1] < hi; i++) {
    const left = Math.max(lo, x[i - 1]); const right = Math.min(hi, x[i]);
    if (right <= left) continue;
    const a = ratio(x[i - 1], left, x[i - 1], x[i]);
    const b = ratio(x[i - 1], right, x[i - 1], x[i]);
    const v0 = diff(y[i - 1]) / scale; const v1 = diff(y[i]) / scale;
    segments.push([ratio(left, right, lo, hi), v0 * (1 - a) + v1 * a, v0 * (1 - b) + v1 * b]);
  }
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
