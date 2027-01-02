import type { SimulationResultV1 } from '@spice-ts/core/protocol';

export interface TranMetricsArgs {
  signal: string;
  referenceSignal?: string;
  analysis?: number;
  step?: number;
  initialValue?: number;
  finalValue?: number;
  settlingBandPercent?: number;
  riseTimePercent?: [number, number];
  timeRangeS?: [number, number];
  statisticsOnly?: boolean;
  includeSignalStatistics?: boolean;
  includeStandardDeviation?: boolean;
}
export interface TranMetrics {
  initialValue: number; finalValue: number; unit: 'V' | 'A';
  riseTimeS: number | null; fallTimeS: number | null;
  maxRiseSlewPerS: number; maxFallSlewPerS: number; slewUnit: 'V/s' | 'A/s';
  overshootPercent: number; undershootPercent: number;
  settlingTimeS: number; peakValue: number; peakTimeS: number;
  correlation?: { referenceSignal: string; covariance: number; covarianceUnit: string; coefficient: number | null };
  signalStatistics?: { mean: number; rms: number; peakToPeak: number; unit: 'V' | 'A'; standardDeviation?: number };
}
const codes = ['NOT_TRANSIENT', 'UNKNOWN_STEP', 'SIGNAL_NOT_FOUND', 'NO_TRANSITION', 'NOT_SETTLED', 'INVALID_DATA'] as const;
type MetricsError = { error: { code: typeof codes[number]; message: string } };
const metricNames = ['initialValue', 'finalValue', 'riseTimeS', 'fallTimeS', 'overshootPercent', 'undershootPercent', 'settlingTimeS', 'peakValue', 'peakTimeS', 'maxRiseSlewPerS', 'maxFallSlewPerS'] as const;
export const tranMetricsProperties = {
  signal: { type: 'string', minLength: 1, maxLength: 256 },
  referenceSignal: { type: 'string', minLength: 1, maxLength: 256 },
  analysis: { type: 'integer', minimum: 0 },
  step: { type: 'integer', minimum: 0 },
  statisticsOnly: { type: 'boolean', default: false, description: 'Return only signal statistics; requires includeSignalStatistics and excludes transition options.' },
  includeSignalStatistics: { type: 'boolean', default: false },
  includeStandardDeviation: { type: 'boolean', default: false, description: 'Include time-weighted population standard deviation; requires includeSignalStatistics.' },
  timeRangeS: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2, description: 'Increasing simulation-time bounds in seconds, within the selected trace.' },
  initialValue: { type: 'number' }, finalValue: { type: 'number' },
  settlingBandPercent: { type: 'number', exclusiveMinimum: 0, exclusiveMaximum: 100, default: 2 },
  riseTimePercent: { type: 'array', items: { type: 'number', exclusiveMinimum: 0, exclusiveMaximum: 100 }, minItems: 2, maxItems: 2, default: [10, 90], description: 'Low and high transition-normalized percentages, in increasing order, for rise/fall time.' },
};
const statisticsSchema = {
  type: 'object', required: ['mean', 'rms', 'peakToPeak', 'unit'], additionalProperties: false,
  properties: { mean: { type: 'number' }, rms: { type: 'number' }, peakToPeak: { type: 'number' }, unit: { enum: ['V', 'A'] }, standardDeviation: { type: 'number', minimum: 0 } },
};
export const tranMetricsOutputSchemas = [
  { type: 'object', required: ['signalStatistics'], additionalProperties: false, properties: { signalStatistics: statisticsSchema } },
  {
    type: 'object', required: [...metricNames, 'unit', 'slewUnit'], additionalProperties: false,
    properties: {
      ...Object.fromEntries(metricNames.map(key => [key, { type: key === 'riseTimeS' || key === 'fallTimeS' ? ['number', 'null'] : 'number' }])),
      unit: { enum: ['V', 'A'] },
      slewUnit: { enum: ['V/s', 'A/s'] },
      correlation: {
        type: 'object', required: ['referenceSignal', 'covariance', 'covarianceUnit', 'coefficient'], additionalProperties: false,
        properties: { referenceSignal: { type: 'string' }, covariance: { type: 'number' }, covarianceUnit: { enum: ['V*V', 'V*A', 'A*V', 'A*A'] }, coefficient: { type: ['number', 'null'], minimum: -1, maximum: 1 } },
      },
      signalStatistics: statisticsSchema,
    },
  },
  {
    type: 'object', required: ['error'], additionalProperties: false,
    properties: { error: {
      type: 'object', required: ['code', 'message'], additionalProperties: false,
      properties: { code: { enum: codes }, message: { type: 'string' } },
    } },
  },
];

export function tranMetricsArgs(raw: unknown): TranMetricsArgs {
  const a = raw as Record<string, unknown> | null;
  if (!a || typeof a !== 'object' || Array.isArray(a)
    || Object.keys(a).some(key => !['request', ...Object.keys(tranMetricsProperties)].includes(key))
    || typeof a.signal !== 'string' || !a.signal.length || a.signal.length > 256
    || (a.referenceSignal !== undefined && (typeof a.referenceSignal !== 'string' || !a.referenceSignal.length || a.referenceSignal.length > 256))
    || (a.analysis !== undefined && (!Number.isInteger(a.analysis) || (a.analysis as number) < 0))
    || (a.step !== undefined && (!Number.isInteger(a.step) || (a.step as number) < 0))
    || (a.statisticsOnly !== undefined && typeof a.statisticsOnly !== 'boolean')
    || (a.statisticsOnly === true && (a.includeSignalStatistics !== true || ['referenceSignal', 'initialValue', 'finalValue', 'settlingBandPercent', 'riseTimePercent'].some(key => key in a)))
    || (a.includeSignalStatistics !== undefined && typeof a.includeSignalStatistics !== 'boolean')
    || (a.includeStandardDeviation !== undefined && typeof a.includeStandardDeviation !== 'boolean')
    || (a.includeStandardDeviation === true && a.includeSignalStatistics !== true)
    || ['initialValue', 'finalValue', 'settlingBandPercent'].some(key => a[key] !== undefined && (typeof a[key] !== 'number' || !Number.isFinite(a[key])))
    || (a.timeRangeS !== undefined && (!Array.isArray(a.timeRangeS) || a.timeRangeS.length !== 2
      || Array.from(a.timeRangeS).some(value => typeof value !== 'number' || !Number.isFinite(value))
      || a.timeRangeS[0] >= a.timeRangeS[1]))
    || (a.riseTimePercent !== undefined && (!Array.isArray(a.riseTimePercent) || a.riseTimePercent.length !== 2
      || Array.from(a.riseTimePercent).some(value => typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value >= 100)
      || a.riseTimePercent[0] >= a.riseTimePercent[1]))
    || (a.settlingBandPercent !== undefined && ((a.settlingBandPercent as number) <= 0 || (a.settlingBandPercent as number) >= 100))) {
    throw { code: 'INVALID_REQUEST', message: 'Expected signal, optional nonnegative integer analysis and step, finite endpoint values, an increasing finite timeRangeS, settlingBandPercent between 0 and 100, and increasing riseTimePercent endpoints between 0 and 100', phase: 'validation', retryable: false, details: {} };
  }
  return a as unknown as TranMetricsArgs;
}

const error = (code: MetricsError['error']['code'], message: string): MetricsError => ({ error: { code, message } });

function signalStatistics(x: number[], y: number[], unit: 'V' | 'A', includeStandardDeviation?: boolean): { signalStatistics: NonNullable<TranMetrics['signalStatistics']> } | MetricsError {
  const duration = x[x.length - 1] - x[0];
  const halfDuration = Number.isFinite(duration) ? duration / 2 : x[x.length - 1] / 2 - x[0] / 2;
  const rootWeightAt = (i: number) => {
    const width = x[i] - x[i - 1];
    if (Number.isFinite(duration)) return Math.sqrt(width) / Math.sqrt(duration);
    return Number.isFinite(width)
      ? (Math.sqrt(width) / Math.sqrt(halfDuration)) / Math.SQRT2
      : Math.sqrt(x[i] / 2 - x[i - 1] / 2) / Math.sqrt(halfDuration);
  };
  let scale = 0; let min = y[0]; let max = y[0];
  for (const value of y) { scale = Math.max(scale, Math.abs(value)); min = Math.min(min, value); max = Math.max(max, value); }
  let mean = 0; let scaledMean = 0; let rms = 0;
  if (scale !== 0) {
    for (let i = 1; i < x.length; i++) {
      const rootWeight = rootWeightAt(i);
      const left = y[i - 1] / scale; const right = y[i] / scale;
      const midpoint = y[i - 1] + (y[i] - y[i - 1]) / 2;
      mean += (midpoint * rootWeight) * rootWeight;
      scaledMean += ((left / 2 + right / 2) * rootWeight) * rootWeight;
      // (a² + ab + b²)/3 = ((a+b)/2)² + ((a-b)/sqrt(12))².
      rms = Math.hypot(rms, rootWeight * ((left + right) / 2), (rootWeight / Math.sqrt(12)) * (left - right));
    }
    if (!Number.isFinite(mean)) mean = Math.max(min / scale, Math.min(max / scale, scaledMean)) * scale;
    rms = Math.min(1, rms) * scale;
  }
  const peakToPeak = max - min;
  if (![mean, rms, peakToPeak].every(Number.isFinite)) return error('INVALID_DATA', 'Signal statistics arithmetic is not finite');
  const signalStatistics: NonNullable<TranMetrics['signalStatistics']> = { mean, rms, peakToPeak, unit };
  if (includeStandardDeviation) {
    // Anchor near the time-weighted mean, not a potentially brief extreme.
    // Subtract before scaling to preserve small ripple on a large DC offset.
    let anchor = y[0];
    for (const value of y) if (Math.abs(value - mean) < Math.abs(anchor - mean)) anchor = value;
    const centered = peakToPeak === 0 ? y.map(() => 0) : y.map(value => (value - anchor) / peakToPeak);
    let center = 0;
    for (let i = 1; i < x.length; i++) {
      const rootWeight = rootWeightAt(i);
      const weight = rootWeight * rootWeight;
      center += weight * (centered[i - 1] / 2 + centered[i] / 2);
    }
    let deviation = 0;
    for (let i = 1; i < x.length; i++) {
      const rootWeight = rootWeightAt(i);
      const left = centered[i - 1] - center; const right = centered[i] - center;
      deviation = Math.hypot(deviation, rootWeight * (left / 2 + right / 2), rootWeight * ((left - right) / Math.sqrt(12)));
    }
    const standardDeviation = deviation * peakToPeak;
    if (!Number.isFinite(standardDeviation)) return error('INVALID_DATA', 'Standard deviation arithmetic is not finite');
    signalStatistics.standardDeviation = standardDeviation;
  }
  return { signalStatistics };
}

/** Endpoint levels default to first/last samples; no extrapolation. */
export function tranMetrics(result: SimulationResultV1, args: TranMetricsArgs): TranMetrics | { signalStatistics: NonNullable<TranMetrics['signalStatistics']> } | MetricsError {
  const selected = result.analyses.filter(a => args.analysis === undefined ? a.type === 'tran' : a.analysisIndex === args.analysis);
  if (!selected.length || selected.some(a => a.type !== 'tran') || new Set(selected.map(a => a.analysisIndex)).size !== 1) return error('NOT_TRANSIENT', 'Select exactly one transient analysis');
  const traces = args.step === undefined ? selected : selected.filter(a => (a.step?.index ?? 0) === args.step);
  if (!traces.length) return error('UNKNOWN_STEP', 'No transient trace has the requested step index');
  if (traces.length !== 1 || traces[0].type !== 'tran') return error('NOT_TRANSIENT', 'Select exactly one transient trace');
  const a = traces[0];
  const match = /^([vi])\(([^()]+)\)$/i.exec(args.signal);
  const values = match?.[1].toLowerCase() === 'v' ? a.voltagesV : a.currentsA;
  const key = match ? Object.keys(values).find(key => key.toLowerCase() === match[2].toLowerCase()) : undefined;
  let x = a.timeS;
  let y = key === undefined ? undefined : values[key];
  if (!y && match?.[1].toLowerCase() === 'v') {
    const terminals = match[2].split(',').map(name => name.trim());
    if (terminals.length === 2 && terminals.every(Boolean)) {
      const resolve = (name: string): number[] | undefined => {
        if (/^(0|gnd)$/i.test(name)) return x.map(() => 0);
        const found = Object.keys(a.voltagesV).find(node => node.toLowerCase() === name.toLowerCase());
        return found === undefined ? undefined : a.voltagesV[found];
      };
      const positive = resolve(terminals[0]); const negative = resolve(terminals[1]);
      if (positive && negative) {
        if (positive.length !== x.length || negative.length !== x.length
          || !Array.from(positive).every(Number.isFinite) || !Array.from(negative).every(Number.isFinite)) return error('INVALID_DATA', 'Expected finite aligned samples and strictly increasing times');
        y = positive.map((value, i) => value - negative[i]);
      }
    }
  }
  if (!y) return error('SIGNAL_NOT_FOUND', 'Expected an existing v(node) or i(branch) signal');
  if (x.length < 2 || y.length !== x.length || y.some(v => !Number.isFinite(v))
    || x.some((v, i) => !Number.isFinite(v) || (i > 0 && v <= x[i - 1]))) return error('INVALID_DATA', 'Expected finite aligned samples and strictly increasing times');
  let reference: number[] | undefined;
  const referenceMatch = args.referenceSignal === undefined ? null : /^([vi])\(([^()]+)\)$/i.exec(args.referenceSignal);
  if (args.referenceSignal !== undefined) {
    if (referenceMatch) {
      const source = referenceMatch[1].toLowerCase() === 'v' ? a.voltagesV : a.currentsA;
      const referenceKey = Object.keys(source).find(name => name.toLowerCase() === referenceMatch[2].toLowerCase());
      reference = referenceKey === undefined ? undefined : source[referenceKey];
      if (!reference && referenceMatch[1].toLowerCase() === 'v') {
        const terminals = referenceMatch[2].split(',').map(name => name.trim());
        if (terminals.length === 2 && terminals.every(Boolean)) {
          const node = (name: string) => {
            if (/^(0|gnd)$/i.test(name)) return x.map(() => 0);
            const found = Object.keys(a.voltagesV).find(key => key.toLowerCase() === name.toLowerCase());
            return found === undefined ? undefined : a.voltagesV[found];
          };
          const left = node(terminals[0]); const right = node(terminals[1]);
          if (left && right) {
            if (left.length !== x.length || right.length !== x.length || !left.every(Number.isFinite) || !right.every(Number.isFinite)) return error('INVALID_DATA', 'Expected finite aligned reference samples');
            reference = left.map((value, i) => value - right[i]);
          }
        }
      }
    }
    if (!reference) return error('SIGNAL_NOT_FOUND', 'Expected an existing reference v(node) or i(branch) signal');
    if (reference.length !== x.length || !Array.from(reference).every(Number.isFinite)) return error('INVALID_DATA', 'Expected finite aligned reference samples');
  }
  if (args.timeRangeS) {
    const [start, end] = args.timeRangeS;
    if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end || start < x[0] || end > x[x.length - 1]) {
      throw { code: 'INVALID_REQUEST', message: 'timeRangeS must be increasing and within the selected transient trace', phase: 'validation', retryable: false, details: {} };
    }
    const fractionAt = (time: number, i: number) => {
      const width = x[i] - x[i - 1];
      return Number.isFinite(width) ? (time - x[i - 1]) / width
        : (time / 2 - x[i - 1] / 2) / (x[i] / 2 - x[i - 1] / 2);
    };
    const sampleAt = (time: number, samples: number[]) => {
      const i = x.findIndex(t => t >= time);
      if (x[i] === time) return samples[i];
      const fraction = fractionAt(time, i);
      const left = samples[i - 1]; const right = samples[i];
      const delta = right - left;
      return Number.isFinite(delta) ? left + fraction * delta : (1 - fraction) * left + fraction * right;
    };
    const clippedReference = reference ? [sampleAt(start, reference)] : undefined;
    const clippedX = [start]; const clippedY = [sampleAt(start, y)];
    for (let i = 0; i < x.length; i++) {
      if (x[i] > start && x[i] < end) { clippedX.push(x[i]); clippedY.push(y[i]); if (clippedReference) clippedReference.push(reference![i]); }
    }
    clippedX.push(end); clippedY.push(sampleAt(end, y));
    if (clippedReference) { clippedReference.push(sampleAt(end, reference!)); reference = clippedReference; }
    x = clippedX; y = clippedY;
  }
  if (args.statisticsOnly) return signalStatistics(x, y, match![1].toLowerCase() === 'v' ? 'V' : 'A', args.includeStandardDeviation);
  const initialValue = args.initialValue ?? y[0]; const finalValue = args.finalValue ?? y[y.length - 1];
  const delta = finalValue - initialValue;
  if (Math.abs(delta) <= Number.EPSILON * 16 * Math.max(Math.abs(initialValue), Math.abs(finalValue))) return error('NO_TRANSITION', 'Initial and final levels do not define a transition');
  const z = y.map(v => (v - initialValue) / delta);
  if (!z.every(Number.isFinite)) return error('INVALID_DATA', 'Normalized response is not finite');
  const interpolate = (i: number, level: number) => x[i - 1] + (x[i] - x[i - 1]) * ((level - z[i - 1]) / (z[i] - z[i - 1]));
  const crossing = (level: number) => {
    for (let i = 1; i < x.length; i++) {
      if (z[i - 1] <= level && z[i] >= level && z[i] > z[i - 1]) return interpolate(i, level);
    }
    return undefined;
  };
  const [lowPercent, highPercent] = args.riseTimePercent ?? [10, 90];
  const low = crossing(lowPercent / 100); const high = crossing(highPercent / 100);
  if (low === undefined || high === undefined || high < low) return error('NO_TRANSITION', `No ordered ${lowPercent}% and ${highPercent}% crossings in the sampled interval`);
  const band = (args.settlingBandPercent ?? 2) / 100;
  let lastOutside = -1; let peak = 0; let minimum = 0;
  for (let i = 0; i < z.length; i++) {
    if (Math.abs(z[i] - 1) > band) lastOutside = i;
    if (z[i] > z[peak]) peak = i;
    if (z[i] < z[minimum]) minimum = i;
  }
  if (lastOutside === x.length - 1) return error('NOT_SETTLED', 'Final sample lies outside the requested settling band');
  const settlingTimeS = lastOutside < 0 ? x[0] : interpolate(lastOutside + 1, z[lastOutside] < 1 ? 1 - band : 1 + band);
  // Require a terminal hold lasting at least 10% of the sampled duration.
  if (settlingTimeS > x[x.length - 1] - (x[x.length - 1] - x[0]) * 0.1) return error('NOT_SETTLED', 'Response did not remain in band for the final 10% of the sampled duration; extend the run or supply a known finalValue');
  let maxRiseSlewPerS = 0; let maxFallSlewPerS = 0;
  for (let i = 1; i < x.length; i++) {
    const dy = y[i] - y[i - 1]; const dt = x[i] - x[i - 1];
    const slope = dy / dt;
    if (!Number.isFinite(dy) || !Number.isFinite(dt) || !Number.isFinite(slope)) return error('INVALID_DATA', 'Slew arithmetic is not finite');
    maxRiseSlewPerS = Math.max(maxRiseSlewPerS, slope);
    maxFallSlewPerS = Math.min(maxFallSlewPerS, slope);
  }
  const metrics: TranMetrics = {
    initialValue, finalValue, unit: match![1].toLowerCase() === 'v' ? 'V' : 'A',
    maxRiseSlewPerS, maxFallSlewPerS, slewUnit: match![1].toLowerCase() === 'v' ? 'V/s' : 'A/s',
    riseTimeS: delta > 0 ? high - low : null, fallTimeS: delta < 0 ? high - low : null,
    overshootPercent: Math.max(0, z[peak] - 1) * 100,
    undershootPercent: Math.max(0, -z[minimum]) * 100,
    settlingTimeS, peakValue: y[peak], peakTimeS: x[peak],
  };
  if (Object.values(metrics).some(v => typeof v === 'number' && !Number.isFinite(v))) return error('INVALID_DATA', 'Metric arithmetic is not finite');
  if (args.includeSignalStatistics) {
    const statistics = signalStatistics(x, y, metrics.unit, args.includeStandardDeviation);
    if ('error' in statistics) return statistics;
    metrics.signalStatistics = statistics.signalStatistics;
  }
  if (reference) {
    const duration = x[x.length - 1] - x[0];
    // Center before scaling to retain small variations on a large DC offset.
    // If subtraction overflows, scale first instead.
    const normalize = (values: number[]) => {
      let scale = 0;
      for (const value of values) scale = Math.max(scale, Math.abs(value - values[0]));
      if (Number.isFinite(scale)) return { scale, values: values.map(value => scale === 0 ? 0 : (value - values[0]) / scale) };
      scale = 0;
      for (const value of values) scale = Math.max(scale, Math.abs(value));
      return { scale, values: values.map(value => value / scale - values[0] / scale) };
    };
    const ny = normalize(y); const nr = normalize(reference);
    const scaleY = ny.scale; const scaleR = nr.scale;
    const ys = ny.values; const rs = nr.values;
    let meanY = 0; let meanR = 0;
    for (let i = 1; i < x.length; i++) {
      const weight = (x[i] - x[i - 1]) / duration;
      meanY += weight * (ys[i - 1] / 2 + ys[i] / 2);
      meanR += weight * (rs[i - 1] / 2 + rs[i] / 2);
    }
    let cov = 0; let varY = 0; let varR = 0;
    for (let i = 1; i < x.length; i++) {
      const weight = (x[i] - x[i - 1]) / duration;
      const y0 = ys[i - 1] - meanY; const y1 = ys[i] - meanY;
      const r0 = rs[i - 1] - meanR; const r1 = rs[i] - meanR;
      cov += weight * ((y0 * r0 + y1 * r1) / 3 + (y0 * r1 + y1 * r0) / 6);
      varY += weight * (y0 * y0 + y0 * y1 + y1 * y1) / 3;
      varR += weight * (r0 * r0 + r0 * r1 + r1 * r1) / 3;
    }
    const constant = y.every(value => value === y[0]) || reference.every(value => value === reference![0]);
    const covariance = constant ? 0 : (cov * Math.max(scaleY, scaleR)) * Math.min(scaleY, scaleR);
    const rawCoefficient = constant ? null : cov / Math.sqrt(varY) / Math.sqrt(varR);
    if (!Number.isFinite(covariance) || (rawCoefficient !== null && !Number.isFinite(rawCoefficient))) return error('INVALID_DATA', 'Correlation arithmetic is not finite');
    const coefficient = rawCoefficient === null ? null : Math.max(-1, Math.min(1, rawCoefficient));
    metrics.correlation = { referenceSignal: args.referenceSignal!, covariance, covarianceUnit: `${metrics.unit}*${referenceMatch![1].toLowerCase() === 'v' ? 'V' : 'A'}`, coefficient };
  }
  return metrics;
}
