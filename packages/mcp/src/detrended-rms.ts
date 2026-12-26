// Integrate centered, scaled piecewise-linear segments in O(n), without
// resampling or an iterative fit. Time is normalized to the window [0, 1].
export function detrendedRms(x: number[], y: number[], lo: number, hi: number): number {
  const duration = hi - lo;
  if (!Number.isFinite(duration)) return NaN;
  const segments: [number, number, number, number][] = [];
  const start = Math.max(0, x.findIndex(t => t >= lo) - 1);
  const end = x.findIndex(t => t >= hi);
  const origin = y[start];
  // Remove an affine chord at original knots before clipping, to avoid rounding
  // large interpolated values before subtracting the drift.
  const driftSlope = (y[end] - origin) / (x[end] - x[start]);
  for (let i = 1; i < x.length; i++) {
    const left = Math.max(lo, x[i - 1]); const right = Math.min(hi, x[i]);
    if (right <= left) continue;
    const width = x[i] - x[i - 1];
    if (!Number.isFinite(width)) return NaN;
    const a = (left - x[i - 1]) / width; const b = (right - x[i - 1]) / width;
    const v0 = (y[i - 1] - origin) - driftSlope * (x[i - 1] - x[start]);
    const v1 = (y[i] - origin) - driftSlope * (x[i] - x[start]);
    segments.push([(left - lo) / duration, (right - lo) / duration, v0 * (1 - a) + v1 * a, v0 * (1 - b) + v1 * b]);
  }
  let scale = 0;
  for (const [, , a, b] of segments) scale = Math.max(scale, Math.abs(a), Math.abs(b));
  if (!Number.isFinite(scale)) return NaN;
  if (scale === 0) return 0;
  let mean = 0; let covariance = 0;
  for (const [a, b, raw0, raw1] of segments) {
    const v0 = raw0 / scale; const v1 = raw1 / scale;
    const weight = b - a;
    mean += weight * (v0 + v1) / 2;
    covariance += weight * ((v0 + v1) / 2 * ((a + b) / 2 - 0.5) + (v1 - v0) * weight / 12);
  }
  const slope = 12 * covariance;
  let square = 0;
  for (const [a, b, raw0, raw1] of segments) {
    const r0 = raw0 / scale - mean - slope * (a - 0.5);
    const r1 = raw1 / scale - mean - slope * (b - 0.5);
    square += (b - a) * ((r0 + r1) ** 2 / 4 + (r1 - r0) ** 2 / 12);
  }
  return Math.sqrt(square) * scale;
}
