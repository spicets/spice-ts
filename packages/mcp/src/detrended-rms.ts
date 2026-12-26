// Integrate centered, scaled piecewise-linear segments in O(n), without
// resampling or an iterative fit. Time is normalized to the window [0, 1].
export function detrendedRms(x: number[], y: number[], lo: number, hi: number): number {
  const duration = hi - lo;
  const halfDuration = Number.isFinite(duration) ? duration / 2 : hi / 2 - lo / 2;
  const fraction = (a: number, b: number, total: number, halfTotal: number) => {
    const difference = a - b;
    if (Number.isFinite(total)) return difference / total;
    return (Number.isFinite(difference) ? difference / 2 : a / 2 - b / 2) / halfTotal;
  };
  const segments: [number, number, number, number, number, number][] = [];
  const firstAtOrAfter = x.findIndex(t => t >= lo);
  const start = x[firstAtOrAfter] === lo ? firstAtOrAfter : firstAtOrAfter - 1;
  const end = x.findIndex(t => t >= hi);
  // Remove the chord at original knots before clipping. Scale only when knot
  // offsets are large enough for an offset or residual subtraction to overflow.
  let amplitudeScale = 1;
  for (let i = start; i <= end; i++) {
    if (Math.abs(y[i] - y[start]) > Number.MAX_VALUE / 2) {
      amplitudeScale = 0.25;
      break;
    }
  }
  const origin = y[start] * amplitudeScale;
  const drift = y[end] * amplitudeScale - origin;
  const span = x[end] - x[start];
  const chordSlope = drift / span;
  // Subnormal slopes have too few significant bits to remove the drift accurately.
  const useSlope = Number.isFinite(chordSlope) && Math.abs(chordSlope) >= 2 ** -1022;
  const timeScale = Number.isFinite(span) ? 1 : 0.5;
  const scaledSpan = x[end] * timeScale - x[start] * timeScale;
  const residual = (i: number) => {
    const offset = y[i] * amplitudeScale - origin;
    if (i === start || i === end) return 0;
    const distance = x[i] - x[start];
    const product = drift * distance;
    // Normalize both dimensions with exact binary scaling before multiplication.
    const binaryScale = (value: number) => value === 0 || !Number.isFinite(value) ? 1
      : 2 ** Math.max(-1023, Math.min(1023, -Math.floor(Math.log2(Math.abs(value)))));
    const factor = binaryScale(span);
    const amplitudeFactor = binaryScale(Math.max(Math.abs(offset), Math.abs(drift)));
    const compensatedSpan = span * factor;
    const compensatedDistance = distance * factor;
    const compensatedDrift = drift * amplitudeFactor;
    const compensatedOffset = offset * amplitudeFactor;
    const compensatedProduct = compensatedDrift * compensatedDistance;
    const offsetProduct = compensatedOffset * compensatedSpan;
    // Recover multiplication roundoff before subtracting nearly equal products.
    // Dekker splitting requires normal products and finite split operands.
    const splitter = 2 ** 27 + 1;
    if (compensatedDistance / factor === distance
        && compensatedOffset / amplitudeFactor === offset && compensatedDrift / amplitudeFactor === drift
        && Number.isFinite(offsetProduct) && Number.isFinite(compensatedProduct)
        && Math.abs(offsetProduct) >= 2 ** -969 && Math.abs(compensatedProduct) >= 2 ** -969
        && Math.abs(offsetProduct) < 2 ** 970 && Math.abs(compensatedProduct) < 2 ** 970
        && [compensatedOffset, compensatedSpan, compensatedDrift, compensatedDistance].every(v => Math.abs(v) < 2 ** 996)) {
      const error = (a: number, b: number, p: number) => {
        const ca = splitter * a; const cb = splitter * b;
        const ah = ca - (ca - a); const bh = cb - (cb - b);
        const al = a - ah; const bl = b - bh;
        return ((ah * bh - p) + ah * bl + al * bh) + al * bl;
      };
      return (((offsetProduct - compensatedProduct) + (error(compensatedOffset, compensatedSpan, offsetProduct) - error(compensatedDrift, compensatedDistance, compensatedProduct))) / compensatedSpan) / amplitudeFactor;
    }
    const chord = Number.isFinite(span) && Number.isFinite(product) && (Math.abs(product) >= 2 ** -1022 || drift === 0)
      ? product / span
      : useSlope ? chordSlope * distance
        : drift * ((x[i] * timeScale - x[start] * timeScale) / scaledSpan);
    return offset - chord;
  };
  for (let i = 1; i < x.length; i++) {
    const left = Math.max(lo, x[i - 1]); const right = Math.min(hi, x[i]);
    if (right <= left) continue;
    const width = x[i] - x[i - 1];
    const halfWidth = Number.isFinite(width) ? width / 2 : x[i] / 2 - x[i - 1] / 2;
    const a = fraction(left, x[i - 1], width, halfWidth);
    const b = fraction(right, x[i - 1], width, halfWidth);
    const clippedWidth = right - left;
    const halfClippedWidth = Number.isFinite(clippedWidth) ? clippedWidth / 2 : right / 2 - left / 2;
    const weight = fraction(right, left, duration, halfDuration);
    const rootWeight = Number.isFinite(clippedWidth)
      ? Math.sqrt(clippedWidth) / (Number.isFinite(duration) ? Math.sqrt(duration) : Math.sqrt(halfDuration)) / (Number.isFinite(duration) ? 1 : Math.SQRT2)
      : Math.sqrt(halfClippedWidth) / Math.sqrt(halfDuration);
    const v0 = residual(i - 1); const v1 = residual(i);
    segments.push([fraction(left, lo, duration, halfDuration), fraction(right, lo, duration, halfDuration), v0 * (1 - a) + v1 * a, v0 * (1 - b) + v1 * b, weight, rootWeight]);
  }
  let scale = 0;
  for (const [, , a, b] of segments) scale = Math.max(scale, Math.abs(a), Math.abs(b));
  if (!Number.isFinite(scale)) return NaN;
  if (scale === 0) return 0;
  let mean = 0; let covariance = 0;
  for (const [a, b, raw0, raw1, weight] of segments) {
    const v0 = raw0 / scale; const v1 = raw1 / scale;
    mean += weight * (v0 + v1) / 2;
    covariance += weight * ((v0 + v1) / 2 * ((a + b) / 2 - 0.5) + (v1 - v0) * weight / 12);
  }
  const slope = 12 * covariance;
  let rms = 0;
  for (const [a, b, raw0, raw1, , rootWeight] of segments) {
    const r0 = raw0 / scale - mean - slope * (a - 0.5);
    const r1 = raw1 / scale - mean - slope * (b - 0.5);
    // Taking square roots before division retains representable pulse energy
    // even when width / duration or its squared contribution underflows.
    rms = Math.hypot(rms, rootWeight * ((r0 + r1) / 2), rootWeight * ((r1 - r0) / Math.sqrt(12)));
  }
  return (rms * scale) / amplitudeScale;
}
