// Pearson correlation of the two overlapping piecewise-linear traces.
export function autocorrelation(time: number[], values: number[], from: number, to: number, lag: number): number {
  const end = to - lag;
  const wide = !Number.isFinite(end - from);
  const distance = (a: number, b: number) => wide ? a / 2 - b / 2 : a - b;
  const duration = distance(end, from);
  if (!Number.isFinite(duration) || duration <= 0) return NaN;
  const firstIndex = Math.max(0, time.findIndex(t => t > from) - 1);
  const last = time.findIndex(t => t >= to);
  const relevant = values.slice(firstIndex, last + 1);
  const origin = relevant[0];
  const half = relevant.some(value => !Number.isFinite(value - origin));
  const difference = (value: number) => half ? value / 2 - origin / 2 : value - origin;
  let scale = 0;
  for (const value of relevant) scale = Math.max(scale, Math.abs(difference(value)));
  if (!Number.isFinite(scale) || scale === 0) return NaN;
  const normalized = values.map((value, i) => i >= firstIndex && i <= last ? difference(value) / scale : 0);
  const knots = [from, end];
  for (const t of time) {
    if (t > from && t < end) knots.push(t);
    const shifted = t - lag;
    if (shifted > from && shifted < end) knots.push(shifted);
  }
  knots.sort((a, b) => a - b);
  const interpolate = (t: number, start: number): [number, number] => {
    let i = start;
    while (i + 1 < time.length - 1 && time[i + 1] < t) i++;
    const span = time[i + 1] - time[i];
    const f = Number.isFinite(span) ? (t - time[i]) / span
      : (t / 2 - time[i] / 2) / (time[i + 1] / 2 - time[i] / 2);
    return [normalized[i] + (normalized[i + 1] - normalized[i]) * f, i];
  };
  const segments: [number, number, number, number, number][] = [];
  let first = 0; let second = 0;
  for (let k = 1; k < knots.length; k++) {
    const a = knots[k - 1]; const b = knots[k];
    if (a === b) continue;
    const [x0, i] = interpolate(a, first); const [x1, j] = interpolate(b, i); first = j;
    const [y0, p] = interpolate(a + lag, second); const [y1, q] = interpolate(b + lag, p); second = q;
    segments.push([distance(b, a) / duration, x0, x1, y0, y1]);
  }
  let mx = 0; let my = 0;
  if (!segments.length || segments.every(([, a, b]) => a === segments[0][1] && b === segments[0][1])
    || segments.every(([, , , c, d]) => c === segments[0][3] && d === segments[0][3])) return NaN;
  for (const [w, a, b, c, d] of segments) { mx += w * (a / 2 + b / 2); my += w * (c / 2 + d / 2); }
  let xx = 0; let yy = 0; let xy = 0;
  for (const [w, a, b, c, d] of segments) {
    const x0 = a - mx; const x1 = b - mx; const y0 = c - my; const y1 = d - my;
    xx += w * (x0 * x0 + x0 * x1 + x1 * x1) / 3;
    yy += w * (y0 * y0 + y0 * y1 + y1 * y1) / 3;
    xy += w * (2 * x0 * y0 + x0 * y1 + x1 * y0 + 2 * x1 * y1) / 6;
  }
  if (!(xx > 0) || !(yy > 0)) return NaN;
  const result = xy / Math.sqrt(xx) / Math.sqrt(yy);
  return Number.isFinite(result) ? Math.max(-1, Math.min(1, result)) : NaN;
}
