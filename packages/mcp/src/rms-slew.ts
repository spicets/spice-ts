// Reduce original segment slopes with duration weights, without resampling.
export function rmsSlew(x: number[], y: number[], lo: number, hi: number): number {
  const duration = hi - lo;
  const rootDuration = Number.isFinite(duration) ? Math.sqrt(duration) : Math.sqrt(hi / 2 - lo / 2) * Math.SQRT2;
  let rms = 0;
  for (let i = 1; i < x.length; i++) {
    const left = Math.max(lo, x[i - 1]); const right = Math.min(hi, x[i]);
    if (right <= left) continue;
    const width = x[i] - x[i - 1];
    const delta = y[i] - y[i - 1];
    const clipped = right - left;
    const rootClipped = Number.isFinite(clipped) ? Math.sqrt(clipped) : Math.sqrt(right / 2 - left / 2) * Math.SQRT2;
    const rootWeight = rootClipped / rootDuration;
    const slope = delta / width;
    let term = Math.abs(slope) * rootWeight;
    if (!Number.isFinite(slope) || (slope === 0 && y[i] !== y[i - 1]) || (term === 0 && slope !== 0)) {
      // Normalize binary exponents when intermediate division would overflow or underflow.
      const halfDelta = Number.isFinite(delta) ? delta : y[i] / 2 - y[i - 1] / 2;
      const halfWidth = Number.isFinite(width) ? width : x[i] / 2 - x[i - 1] / 2;
      const components = [Math.abs(halfDelta), halfWidth, rootClipped, rootDuration];
      if (components[0] === 0) continue;
      const exponents = components.map(v => Math.max(-1074, Math.min(1023, Math.floor(Math.log2(v)))));
      const mantissas = components.map((v, j) => v / 2 ** exponents[j]);
      let exponent = exponents[0] - exponents[1] + exponents[2] - exponents[3]
        + (Number.isFinite(delta) ? 0 : 1) - (Number.isFinite(width) ? 0 : 1);
      let mantissa = mantissas[0] / mantissas[1] * (mantissas[2] / mantissas[3]);
      while (mantissa >= 2) { mantissa /= 2; exponent++; }
      while (mantissa < 1) { mantissa *= 2; exponent--; }
      term = exponent > 1023 ? Infinity : exponent < -1074 ? 0 : mantissa * 2 ** exponent;
    }
    rms = Math.hypot(rms, term);
  }
  return rms;
}
