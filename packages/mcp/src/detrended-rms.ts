// Integrate centered, scaled piecewise-linear segments in O(n), without
// resampling or an iterative fit. Time is normalized to the window [0, 1].
export function detrendedRms(x: number[], y: number[], lo: number, hi: number): number {
  const duration = hi - lo;
  if (!Number.isFinite(duration)) return NaN;
  const segments: [number, number, number, number][] = [];
  let origin: number | undefined;
  for (let i = 1; i < x.length; i++) {
    const left = Math.max(lo, x[i - 1]); const right = Math.min(hi, x[i]);
    if (right <= left) continue;
    const width = x[i] - x[i - 1];
    if (!Number.isFinite(width)) return NaN;
    const a = (left - x[i - 1]) / width; const b = (right - x[i - 1]) / width;
    origin ??= y[a <= 0.5 ? i - 1 : i];
    const v0 = y[i - 1] - origin; const v1 = y[i] - origin;
    segments.push([(left - lo) / duration, (right - lo) / duration, v0 * (1 - a) + v1 * a, v0 * (1 - b) + v1 * b]);
  }
  // Subtract the endpoint chord before fitting. It is itself affine, so it
  // does not change the residual and keeps a small ripple near a large drift.
  const first = segments[0][2]; const last = segments[segments.length - 1][3];
  for (const segment of segments) {
    segment[2] -= first * (1 - segment[0]) + last * segment[0];
    segment[3] -= first * (1 - segment[1]) + last * segment[1];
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
