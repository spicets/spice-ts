import type { SimulationResultV1 } from '@spice-ts/core/protocol';
import { tranMetricsArgs, tranMetricsProperties, type TranMetricsArgs } from './tran-metrics.js';

type HistogramArgs = Pick<TranMetricsArgs, 'signal' | 'analysis' | 'step' | 'timeRangeS'> & { edges: number[] };
type Bucket = { durationS: number; fraction: number };

export const histogramProperties = {
  signal: tranMetricsProperties.signal, analysis: tranMetricsProperties.analysis, step: tranMetricsProperties.step,
  timeRangeS: tranMetricsProperties.timeRangeS,
  edges: { type: 'array', minItems: 2, maxItems: 65, items: { type: 'number' }, description: 'Strictly increasing finite amplitude boundaries. Bins include their left edge, except the last bin also includes its right edge.' },
};
const bucketSchema = { type: 'object', additionalProperties: false, required: ['durationS', 'fraction'], properties: { durationS: { type: 'number', minimum: 0 }, fraction: { type: 'number', minimum: 0, maximum: 1 } } };
export const histogramOutputSchema = {
  type: 'object', additionalProperties: false, required: ['edges', 'bins', 'underflow', 'overflow', 'durationS', 'unit'],
  properties: { edges: histogramProperties.edges, bins: { type: 'array', minItems: 1, maxItems: 64, items: bucketSchema }, underflow: bucketSchema, overflow: bucketSchema, durationS: { type: 'number', exclusiveMinimum: 0 }, unit: { enum: ['V', 'A'] } },
};
const invalid = (message: string): never => { throw { code: 'INVALID_REQUEST', message, phase: 'validation', retryable: false, details: {} }; };
export function histogramArgs(raw: unknown): HistogramArgs {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return invalid('Expected histogram arguments');
  const a = raw as Record<string, unknown>;
  if (Object.keys(a).some(key => !['request', ...Object.keys(histogramProperties)].includes(key)) || !Array.isArray(a.edges)) return invalid('Expected 2 to 65 strictly increasing finite edges');
  const { edges, ...selectors } = a;
  if (!Array.isArray(edges) || edges.length < 2 || edges.length > 65 || Array.from(edges).some((v, i) => typeof v !== 'number' || !Number.isFinite(v) || (i > 0 && v <= edges[i - 1]))) return invalid('Expected 2 to 65 strictly increasing finite edges');
  return { ...tranMetricsArgs(selectors), edges };
}
const failure = (code: string, message: string) => ({ error: { code, message } });
// Compute a position without overflowing when opposite endpoints are near Number.MAX_VALUE.
const position = (value: number, left: number, right: number) => {
  const width = right - left;
  return Number.isFinite(width) ? (value - left) / width : (value / 2 - left / 2) / (right / 2 - left / 2);
};
const interpolate = (left: number, right: number, t: number) => {
  const delta = right - left;
  return Number.isFinite(delta) ? left + t * delta : (1 - t) * left + t * right;
};

export function tranHistogram(result: SimulationResultV1, args: HistogramArgs) {
  const selected = result.analyses.filter(a => args.analysis === undefined ? a.type === 'tran' : a.analysisIndex === args.analysis);
  if (!selected.length || selected.some(a => a.type !== 'tran') || new Set(selected.map(a => a.analysisIndex)).size !== 1) return failure('NOT_TRANSIENT', 'Select exactly one transient analysis');
  const traces = args.step === undefined ? selected : selected.filter(a => (a.step?.index ?? 0) === args.step);
  if (!traces.length) return failure('UNKNOWN_STEP', 'No transient trace has the requested step index');
  if (traces.length !== 1 || traces[0].type !== 'tran') return failure('NOT_TRANSIENT', 'Select exactly one transient trace');
  const a = traces[0]; const x = a.timeS;
  const match = /^([vi])\(([^()]+)\)$/i.exec(args.signal);
  const values = match?.[1].toLowerCase() === 'v' ? a.voltagesV : a.currentsA;
  const key = match && Object.keys(values).find(name => name.toLowerCase() === match[2].toLowerCase());
  let y = key ? values[key] : undefined;
  if (!y && match?.[1].toLowerCase() === 'v') {
    const terminals = match[2].split(',').map(name => name.trim());
    const resolve = (name: string) => {
      if (/^(0|gnd)$/i.test(name)) return x.map(() => 0);
      const found = Object.keys(a.voltagesV).find(node => node.toLowerCase() === name.toLowerCase());
      return found === undefined ? undefined : a.voltagesV[found];
    };
    if (terminals.length === 2 && terminals.every(Boolean)) {
      const left = resolve(terminals[0]); const right = resolve(terminals[1]);
      if (left && right) {
        if (left.length !== x.length || right.length !== x.length || !left.every(Number.isFinite) || !right.every(Number.isFinite)) return failure('INVALID_DATA', 'Expected finite aligned samples');
        y = left.map((v, i) => v - right[i]);
      }
    }
  }
  if (!y) return failure('SIGNAL_NOT_FOUND', 'Expected an existing v(node) or i(branch) signal');
  if (x.length < 2 || y.length !== x.length || !Array.from(y).every(Number.isFinite) || Array.from(x).some((v, i) => !Number.isFinite(v) || (i > 0 && v <= x[i - 1]))) return failure('INVALID_DATA', 'Expected finite aligned samples and strictly increasing times');
  const [start, end] = args.timeRangeS ?? [x[0], x[x.length - 1]];
  if (start < x[0] || end > x[x.length - 1]) return invalid('timeRangeS must be increasing and within the selected transient trace');
  const durationS = end - start;
  if (!Number.isFinite(durationS) || durationS <= 0) return failure('INVALID_DATA', 'Selected duration must be finite and positive');
  const durations = Array<number>(args.edges.length + 1).fill(0);
  for (let i = 1; i < x.length; i++) {
    const lo = Math.max(start, x[i - 1]); const hi = Math.min(end, x[i]);
    if (hi <= lo) continue;
    const left = y[i - 1];
    const right = y[i];
    const width = hi - lo;
    if (left === right) {
      let bucket = args.edges.findIndex(edge => left < edge);
      if (bucket < 0) bucket = left === args.edges[args.edges.length - 1] ? args.edges.length - 1 : args.edges.length;
      durations[bucket] += width;
    } else {
      const low = Math.min(left, right); const high = Math.max(left, right);
      const lowTime = left < right ? x[i - 1] : x[i];
      const highTime = left < right ? x[i] : x[i - 1];
      let previous = lowTime;
      for (let j = 0; j <= args.edges.length; j++) {
        const edge = args.edges[j];
        const next = j === args.edges.length || edge >= high ? highTime : edge <= low ? lowTime : interpolate(lowTime, highTime, position(edge, low, high));
        durations[j] += Math.max(0, Math.min(hi, Math.max(previous, next)) - Math.max(lo, Math.min(previous, next)));
        previous = next;
      }
    }
  }
  const bucket = (duration: number): Bucket => ({ durationS: duration, fraction: duration / durationS });
  return { edges: args.edges, bins: durations.slice(1, -1).map(bucket), underflow: bucket(durations[0]), overflow: bucket(durations[durations.length - 1]), durationS, unit: match?.[1].toLowerCase() === 'v' ? 'V' : 'A' };
}
