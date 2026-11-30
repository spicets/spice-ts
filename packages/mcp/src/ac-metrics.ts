import type { SimulationResultV1 } from '@spice-ts/core/protocol';

const metricNames = ['dcGainDb', 'f3dbHz', 'unityGainHz', 'phaseMarginDeg', 'gainMarginDb', 'peakingDb', 'peakFrequencyHz'] as const;
type Metric = typeof metricNames[number];
const reasonCodes = ['NON_FINITE_GAIN', 'NO_HALF_POWER_CROSSING', 'NO_UNITY_GAIN_CROSSING', 'NO_PHASE_CROSSING'] as const;
type ReasonCode = typeof reasonCodes[number];
type GainCrossingDirection = 'ascending' | 'descending' | 'either';
export interface AcMetricsArgs { output: string; input?: string; analysis?: number; step?: number; gainBandHz?: [number, number]; groupDelayAtHz?: number; groupDelayFrequenciesHz?: number[]; includeBandpass?: boolean; includeComplexTransfer?: boolean; frequenciesHz?: number[]; gainCrossingsDb?: number[]; gainCrossingDirection?: GainCrossingDirection; gainCrossingOccurrence?: number; phaseCrossingsDeg?: number[]; phaseCrossingDirection?: GainCrossingDirection; phaseCrossingOccurrence?: number }
const bandpassNames = ['peakFrequencyHz', 'lowerHalfPowerHz', 'upperHalfPowerHz', 'bandwidthHz', 'qualityFactor'] as const;
type BandpassMetric = typeof bandpassNames[number];
type BandpassReason = 'NON_FINITE_GAIN' | 'NO_LOWER_HALF_POWER_CROSSING' | 'NO_UPPER_HALF_POWER_CROSSING' | 'NON_FINITE_BANDPASS';
export const acMetricsProperties = {
  output: { type: 'string', minLength: 1, maxLength: 256 },
  input: { type: 'string', minLength: 1, maxLength: 256 },
  gainBandHz: { type: 'array', minItems: 2, maxItems: 2, items: { type: 'number', exclusiveMinimum: 0 }, description: 'One increasing band within the sampled sweep. Integrates sampled squared transfer magnitude as piecewise-linear power gain in linear Hz, including interpolated boundaries; not continuous analog noise integration, a dB/log-frequency average, or a new simulation.' },
  analysis: { type: 'integer', minimum: 0 },
  step: { type: 'integer', minimum: 0 },
  frequenciesHz: { type: 'array', minItems: 1, maxItems: 128, items: { type: 'number', exclusiveMinimum: 0 }, description: 'Transfer spots in request order. Gain dB and unwrapped phase are interpolated linearly in log frequency; no extrapolation.' },
  gainCrossingsDb: { type: 'array', minItems: 1, maxItems: 32, items: { type: 'number' }, description: 'Requested gain targets in dB; qualifying crossings in sweep order, interpolated in log frequency without extrapolation. Direction defaults to descending.' },
  gainCrossingDirection: { type: 'string', enum: ['ascending', 'descending', 'either'], description: 'Direction for gainCrossingsDb only, default descending. Qualifying non-flat segments count; shared endpoints count once and flat target plateaus do not. Zero gain permits an exact finite endpoint but no interpolation through it.' },
  gainCrossingOccurrence: { type: 'integer', minimum: 1, maximum: 1000, description: 'One-based qualifying gain crossing occurrence per target, default 1; requires gainCrossingsDb.' },
  phaseCrossingsDeg: { type: 'array', minItems: 1, maxItems: 32, items: { type: 'number' }, description: 'Requested phase targets in degrees; qualifying unwrapped phase crossings in sweep order, interpolated in log frequency without extrapolation. Zero magnitude breaks continuity; unwrapping restarts at principal phase.' },
  phaseCrossingOccurrence: { type: 'integer', minimum: 1, maximum: 1000, description: 'One-based qualifying phase crossing occurrence per target, default 1; requires phaseCrossingsDeg.' },
  phaseCrossingDirection: { type: 'string', enum: ['ascending', 'descending', 'either'], description: 'Direction for phaseCrossingsDeg only, which is required. Default descending. Qualifying non-flat segments count; shared endpoints count once and flat plateaus do not.' },
  includeComplexTransfer: { type: 'boolean', description: 'Return up to 10000 sampled rectangular transfer values, without interpolation.' },
  includeBandpass: { type: 'boolean', description: 'Report sampled global peak and nearest half-power crossings, interpolating gain in dB linearly in log frequency. The first maximum wins ties; crossings are never extrapolated.' },
  groupDelayFrequenciesHz: { type: 'array', minItems: 1, maxItems: 128, items: { type: 'number', exclusiveMinimum: 0 }, description: 'Group delays in request order; sampled differences and linear-Hz interpolation, without extrapolation.' },
  groupDelayAtHz: { type: 'number', exclusiveMinimum: 0, description: 'Frequency in Hz for group delay. Sample delays use centered phase differences, or one-sided differences at endpoints; between samples delays are linearly interpolated in Hz. No extrapolation; adjacent phase changes must be below 180 degrees.' },
};
export const acMetricsOutputSchema = {
  type: 'object', additionalProperties: false,
  required: [...metricNames, 'referenceFrequencyHz', 'reasons'],
  properties: {
    bandGain: { type: 'object', additionalProperties: false, required: ['integralGainSquaredHz', 'meanGainSquared', 'rmsGain'], properties: {
      integralGainSquaredHz: { type: 'number', minimum: 0 }, meanGainSquared: { type: 'number', minimum: 0 }, rmsGain: { type: 'number', minimum: 0 },
    } },
    ...Object.fromEntries(metricNames.map(key => [key, { type: ['number', 'null'] }])),
    groupDelaySeconds: { type: 'number' },
    groupDelays: { type: 'array', minItems: 1, maxItems: 128, items: {
      type: 'object', additionalProperties: false, required: ['frequencyHz', 'delaySeconds'],
      properties: { frequencyHz: { type: 'number', exclusiveMinimum: 0 }, delaySeconds: { type: ['number', 'null'] }, reason: { type: 'string', enum: ['OUT_OF_RANGE', 'UNDEFINED_PHASE'] } },
      allOf: [{ if: { properties: { delaySeconds: { type: 'null' } }, required: ['delaySeconds'] }, then: { required: ['reason'] }, else: { not: { required: ['reason'] } } }],
    } },
    complexTransfer: { type: 'array', minItems: 1, maxItems: 10000, items: {
      type: 'object', additionalProperties: false, required: ['frequencyHz', 'real', 'imaginary'],
      properties: { frequencyHz: { type: 'number', exclusiveMinimum: 0 }, real: { type: 'number' }, imaginary: { type: 'number' } },
    } },
    phaseCrossings: { type: 'array', minItems: 1, maxItems: 32, items: {
      type: 'object', additionalProperties: false, required: ['targetDeg', 'frequencyHz'],
      properties: { targetDeg: { type: 'number' }, frequencyHz: { type: ['number', 'null'], exclusiveMinimum: 0 }, reason: { type: 'string', enum: ['NO_PHASE_CROSSING'] } },
      allOf: [{ if: { properties: { frequencyHz: { type: 'null' } }, required: ['frequencyHz'] }, then: { required: ['reason'] }, else: { not: { required: ['reason'] } } }],
    } },
    gainCrossings: { type: 'array', minItems: 1, maxItems: 32, items: {
      type: 'object', additionalProperties: false, required: ['targetDb', 'frequencyHz'],
      properties: { targetDb: { type: 'number' }, frequencyHz: { type: ['number', 'null'], exclusiveMinimum: 0 } },
    } },
    spots: {
      type: 'array', minItems: 1, maxItems: 128,
      items: { type: 'object', additionalProperties: false, required: ['frequencyHz', 'gainDb', 'phaseDeg', 'reasons'],
        allOf: ['gainDb', 'phaseDeg'].map(key => ({
          if: { properties: { [key]: { type: 'null' } }, required: [key] },
          then: { properties: { reasons: { required: [key] } } },
          else: { properties: { reasons: { not: { required: [key] } } } },
        })),
        properties: {
        frequencyHz: { type: 'number', exclusiveMinimum: 0 }, gainDb: { type: ['number', 'null'] }, phaseDeg: { type: ['number', 'null'] },
        reasons: { type: 'object', additionalProperties: false, properties: {
          gainDb: { type: 'string', enum: ['OUT_OF_RANGE', 'UNDEFINED_VALUE'] }, phaseDeg: { type: 'string', enum: ['OUT_OF_RANGE', 'UNDEFINED_VALUE'] },
        } },
      } },
    },
    bandpass: {
      type: 'object', additionalProperties: false, required: [...bandpassNames, 'reasons'],
      properties: {
        ...Object.fromEntries(bandpassNames.map(key => [key, { type: ['number', 'null'] }])),
        reasons: { type: 'object', additionalProperties: false, properties: Object.fromEntries(bandpassNames.map(key => [key, { type: 'string', enum: ['NON_FINITE_GAIN', 'NO_LOWER_HALF_POWER_CROSSING', 'NO_UPPER_HALF_POWER_CROSSING', 'NON_FINITE_BANDPASS'] }])) },
      },
    },
    referenceFrequencyHz: { type: 'number', exclusiveMinimum: 0 },
    reasons: {
      type: 'object', additionalProperties: false,
      properties: Object.fromEntries(metricNames.map(key => [key, { type: 'string', enum: reasonCodes }])),
    },
  },
};

function invalid(message: string, details: Record<string, string> = {}): never {
  throw { code: 'INVALID_REQUEST', message, phase: 'validation', retryable: false, details };
}

function validateGainBand(value: unknown): void {
  if (value !== undefined && (!Array.isArray(value) || value.length !== 2
    || Array.from(value).some(hz => typeof hz !== 'number' || !Number.isFinite(hz) || hz <= 0)
    || value[0] >= value[1])) invalid('Gain band must contain two increasing finite positive frequencies', { reason: 'INVALID_GAIN_BAND' });
}

function validateFrequencies(value: unknown): void {
  if (value !== undefined && (!Array.isArray(value) || value.length < 1 || value.length > 128
    || Array.from(value).some(hz => typeof hz !== 'number' || !Number.isFinite(hz) || hz <= 0))) {
    invalid('Spot frequencies must contain 1 to 128 finite positive numbers', { reason: 'INVALID_SPOT_FREQUENCIES' });
  }
}

function validateGainCrossings(value: unknown): void {
  if (value !== undefined && (!Array.isArray(value) || value.length < 1 || value.length > 32
    || Array.from(value).some(db => typeof db !== 'number' || !Number.isFinite(db)))) {
    invalid('Gain crossings must contain 1 to 32 finite dB targets', { reason: 'INVALID_GAIN_CROSSINGS' });
  }
}

function validateGainCrossingDirection(value: unknown): void {
  if (value !== undefined && value !== 'ascending' && value !== 'descending' && value !== 'either') {
    invalid('Gain crossing direction must be ascending, descending or either', { reason: 'INVALID_GAIN_CROSSING_DIRECTION' });
  }
}

function validateGainCrossingOccurrence(value: unknown, targets: unknown): void {
  if (value !== undefined && (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 1000 || targets === undefined)) {
    invalid('Gain crossing occurrence requires gainCrossingsDb and must be an integer from 1 to 1000', { reason: 'INVALID_GAIN_CROSSING_OCCURRENCE' });
  }
}

function validatePhaseCrossings(value: unknown): void {
  if (value !== undefined && (!Array.isArray(value) || value.length < 1 || value.length > 32
    || Array.from(value).some(deg => typeof deg !== 'number' || !Number.isFinite(deg)))) {
    invalid('Phase crossings must contain 1 to 32 finite degree targets', { reason: 'INVALID_PHASE_CROSSINGS' });
  }
}

function validatePhaseCrossingDirection(value: unknown, targets: unknown): void {
  if (value !== undefined && ((value !== 'ascending' && value !== 'descending' && value !== 'either') || targets === undefined)) {
    invalid('Phase crossing direction requires phaseCrossingsDeg and must be ascending, descending or either', { reason: 'INVALID_PHASE_CROSSING_DIRECTION' });
  }
}

function validatePhaseCrossingOccurrence(value: unknown, targets: unknown): void {
  if (value !== undefined && (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 1000 || targets === undefined)) {
    invalid('Phase crossing occurrence requires phaseCrossingsDeg and must be an integer from 1 to 1000', { reason: 'INVALID_PHASE_CROSSING_OCCURRENCE' });
  }
}

export function acMetricsArgs(raw: unknown): AcMetricsArgs {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) invalid('Expected AC metric selectors');
  const a = raw as Record<string, unknown>;
  validateGainBand(a.gainBandHz);
  validateFrequencies(a.frequenciesHz);
  validateFrequencies(a.groupDelayFrequenciesHz);
  validateGainCrossings(a.gainCrossingsDb);
  validateGainCrossingDirection(a.gainCrossingDirection);
  validateGainCrossingOccurrence(a.gainCrossingOccurrence, a.gainCrossingsDb);
  validatePhaseCrossings(a.phaseCrossingsDeg);
  validatePhaseCrossingDirection(a.phaseCrossingDirection, a.phaseCrossingsDeg);
  validatePhaseCrossingOccurrence(a.phaseCrossingOccurrence, a.phaseCrossingsDeg);
  if (a.groupDelayAtHz !== undefined && (typeof a.groupDelayAtHz !== 'number' || !Number.isFinite(a.groupDelayAtHz) || a.groupDelayAtHz <= 0)) {
    invalid('Group delay frequency must be finite and positive', { reason: 'INVALID_GROUP_DELAY_FREQUENCY' });
  }
  if (Object.keys(a).some(key => !['request', 'output', 'input', 'analysis', 'step', 'gainBandHz', 'groupDelayAtHz', 'groupDelayFrequenciesHz', 'includeBandpass', 'includeComplexTransfer', 'frequenciesHz', 'gainCrossingsDb', 'gainCrossingDirection', 'gainCrossingOccurrence', 'phaseCrossingsDeg', 'phaseCrossingDirection', 'phaseCrossingOccurrence'].includes(key))
    || (a.includeComplexTransfer !== undefined && typeof a.includeComplexTransfer !== 'boolean')
    || (a.includeBandpass !== undefined && typeof a.includeBandpass !== 'boolean')
    || typeof a.output !== 'string' || !a.output.length || a.output.length > 256
    || (a.input !== undefined && (typeof a.input !== 'string' || !a.input.length || a.input.length > 256))
    || (a.analysis !== undefined && (!Number.isInteger(a.analysis) || (a.analysis as number) < 0))
    || (a.step !== undefined && (!Number.isInteger(a.step) || (a.step as number) < 0))) {
    invalid('Expected output node, optional input node and nonnegative analysis and step indices');
  }
  return a as unknown as AcMetricsArgs;
}

/** Reduce a single AC sweep; never extrapolate a crossing outside sampled frequencies. */
export function acMetrics(result: SimulationResultV1, args: AcMetricsArgs) {
  validateGainBand(args.gainBandHz);
  validateFrequencies(args.frequenciesHz);
  validateFrequencies(args.groupDelayFrequenciesHz);
  validateGainCrossings(args.gainCrossingsDb);
  validateGainCrossingDirection(args.gainCrossingDirection);
  validateGainCrossingOccurrence(args.gainCrossingOccurrence, args.gainCrossingsDb);
  validatePhaseCrossings(args.phaseCrossingsDeg);
  validatePhaseCrossingDirection(args.phaseCrossingDirection, args.phaseCrossingsDeg);
  validatePhaseCrossingOccurrence(args.phaseCrossingOccurrence, args.phaseCrossingsDeg);
  if (args.groupDelayAtHz !== undefined && (!Number.isFinite(args.groupDelayAtHz) || args.groupDelayAtHz <= 0)) {
    invalid('Group delay frequency must be finite and positive', { reason: 'INVALID_GROUP_DELAY_FREQUENCY' });
  }
  if (args.includeComplexTransfer !== undefined && typeof args.includeComplexTransfer !== 'boolean') invalid('includeComplexTransfer must be boolean');
  const selected = result.analyses.filter(a => args.analysis === undefined ? a.type === 'ac' : a.analysisIndex === args.analysis);
  if (!selected.length || selected.some(a => a.type !== 'ac') || new Set(selected.map(a => a.analysisIndex)).size !== 1) invalid('Select exactly one AC analysis');
  const traces = args.step === undefined ? selected : selected.filter(a => (a.step?.index ?? 0) === args.step);
  if (!traces.length) invalid('No AC trace has the requested step index', { reason: 'UNKNOWN_STEP' });
  if (traces.length !== 1 || traces[0].type !== 'ac') invalid('Select exactly one AC trace; specify a step for stepped analyses');
  const a = traces[0];
  const node = (name: string) => {
    const key = Object.keys(a.voltagePhasors).find(key => key.toLowerCase() === name.toLowerCase());
    if (key === undefined) invalid('Unknown voltage node', { reason: 'UNKNOWN_NODE', node: name });
    return a.voltagePhasors[key];
  };
  const voltage = (selector: string) => {
    if (!/[(),]/.test(selector)) return node(selector);
    const match = /^v\(\s*([^\s(),]+)\s*,\s*([^\s(),]+)\s*\)$/i.exec(selector);
    if (!match || selector.length > 256) invalid('Invalid differential voltage selector', { reason: 'INVALID_SELECTOR' });
    const operand = (name: string) => name === '0'
      ? a.frequencyHz.map(() => ({ magnitude: 0, phaseDegrees: 0 })) : node(name);
    const positive = operand(match[1]); const negative = operand(match[2]);
    if (positive.length !== a.frequencyHz.length || negative.length !== a.frequencyHz.length) invalid('AC frequencies must be finite, positive and increasing');
    return positive.map((p, i) => {
      const q = negative[i];
      if (![p.magnitude, p.phaseDegrees, q.magnitude, q.phaseDegrees].every(Number.isFinite) || p.magnitude < 0 || q.magnitude < 0) {
        invalid('Transfer function contains invalid phasors or a zero input', { reason: 'UNDEFINED_TRANSFER' });
      }
      // Subtract in p's frame, using the relative angle before converting to
      // radians. Independent sine evaluations lose tiny phase differences.
      const principal = (angle: number) => {
        const r = angle % 360;
        return r >= 180 ? r - 360 : r < -180 ? r + 360 : r;
      };
      const pa = principal(p.phaseDegrees); const qa = principal(q.phaseDegrees);
      let delta = qa - pa;
      // Split the wrap at ±180 to retain differences smaller than an ulp of 360.
      if (delta > 180) delta = (qa - 180) - (pa + 180);
      else if (delta < -180) delta = (qa + 180) - (pa - 180);
      const radians = delta * Math.PI / 180;
      const sineHalf = Math.sin(radians / 2);
      const real = (p.magnitude - q.magnitude) + q.magnitude * (2 * sineHalf * sineHalf);
      const imag = -q.magnitude * Math.sin(radians);
      return { magnitude: Math.hypot(real, imag), phaseDegrees: pa + Math.atan2(imag, real) * 180 / Math.PI };
    });
  };
  const out = voltage(args.output);
  const input = args.input === undefined ? undefined : voltage(args.input);
  const f = a.frequencyHz;
  if (args.groupDelayAtHz !== undefined && f.length < 2) invalid('Group delay requires at least two frequency samples', { reason: 'INSUFFICIENT_GROUP_DELAY_POINTS' });
  if (!f.length || out.length !== f.length || (input && input.length !== f.length)
    || f.some((v, i) => !Number.isFinite(v) || v <= 0 || (i > 0 && v <= f[i - 1]))) invalid('AC frequencies must be finite, positive and increasing');
  if (args.gainBandHz && (args.gainBandHz[0] < f[0] || args.gainBandHz[1] > f[f.length - 1])) invalid('Gain band is outside the sweep', { reason: 'GAIN_BAND_OUT_OF_RANGE' });
  if (args.groupDelayAtHz !== undefined) {
    if (args.groupDelayAtHz < f[0] || args.groupDelayAtHz > f[f.length - 1]) invalid('Group delay frequency is outside the sweep', { reason: 'GROUP_DELAY_OUT_OF_RANGE' });
  }
  if (args.includeComplexTransfer && f.length > 10000) invalid('Complex transfer exceeds 10000 samples', { reason: 'TOO_MANY_COMPLEX_TRANSFER_SAMPLES' });
  const complexTransfer: { frequencyHz: number; real: number; imaginary: number }[] | undefined = args.includeComplexTransfer ? [] : undefined;
  const db: number[] = []; const phase: number[] = [];
  const requestedPhase: number[] | undefined = args.phaseCrossingsDeg && [];
  for (let i = 0; i < f.length; i++) {
    const p = out[i]; const q = input?.[i];
    if (!Number.isFinite(p.magnitude) || p.magnitude < 0 || !Number.isFinite(p.phaseDegrees)
      || (q && (!Number.isFinite(q.magnitude) || q.magnitude <= 0 || !Number.isFinite(q.phaseDegrees)))) {
      invalid('Transfer function contains invalid phasors or a zero input', { reason: 'UNDEFINED_TRANSFER' });
    }
    if (args.groupDelayAtHz !== undefined && p.magnitude === 0) invalid('Group delay is undefined for zero output magnitude', { reason: 'UNDEFINED_TRANSFER' });
    if (complexTransfer) {
      const angle = ((p.phaseDegrees % 360) - ((q?.phaseDegrees ?? 0) % 360)) * Math.PI / 180;
      const ratio = p.magnitude / (q?.magnitude ?? 1);
      // Halving the numerator avoids overflow where the complex magnitude is
      // above MAX_VALUE but each rectangular component is representable.
      const halfRatio = Number.isFinite(ratio) ? 0 : (p.magnitude / 2) / q!.magnitude;
      const component = (factor: number) => Number.isFinite(ratio) ? ratio * factor : halfRatio * (2 * factor);
      const real = component(Math.cos(angle)); const imaginary = component(Math.sin(angle));
      if ((p.magnitude !== 0 && ratio === 0) || !Number.isFinite(real) || !Number.isFinite(imaginary)) invalid('Complex transfer is not representable', { reason: 'UNDEFINED_TRANSFER' });
      complexTransfer.push({ frequencyHz: f[i], real, imaginary });
    }
    db.push(20 * Math.log10(p.magnitude / (q?.magnitude ?? 1)));
    let angle = p.phaseDegrees - (q?.phaseDegrees ?? 0);
    // Choose the principal initial phase, then unwrap relative to the preceding sample.
    angle = ((angle + 180) % 360 + 360) % 360 - 180;
    if (requestedPhase) {
      // A zero phasor breaks phase continuity; restart from principal phase.
      let requestedAngle = p.magnitude === 0 ? NaN : angle;
      const previous = requestedPhase[i - 1];
      if (Number.isFinite(previous)) {
        while (requestedAngle - previous > 180) requestedAngle -= 360;
        while (requestedAngle - previous < -180) requestedAngle += 360;
      }
      requestedPhase.push(requestedAngle);
    }
    if (i > 0) {
      while (angle - phase[i - 1] > 180) angle -= 360;
      while (angle - phase[i - 1] < -180) angle += 360;
    }
    phase.push(angle);
  }
  let bandGain: { integralGainSquaredHz: number; meanGainSquared: number; rmsGain: number } | undefined;
  if (args.gainBandHz) {
    const [low, high] = args.gainBandHz;
    let integral = 0;
    for (let i = 1; i < f.length; i++) {
      const left = Math.max(low, f[i - 1]); const right = Math.min(high, f[i]);
      if (right <= left) continue;
      const power = (j: number) => {
        const magnitude = out[j].magnitude / (input?.[j].magnitude ?? 1);
        const value = magnitude * magnitude;
        if (!Number.isFinite(value) || (out[j].magnitude !== 0 && value === 0)) invalid('Band power gain is not representable', { reason: 'NON_FINITE_BAND_GAIN' });
        return value;
      };
      const p0 = power(i - 1); const p1 = power(i);
      const interpolate = (hz: number) => {
        const t = (hz - f[i - 1]) / (f[i] - f[i - 1]);
        return (1 - t) * p0 + t * p1;
      };
      const a = interpolate(left); const b = interpolate(right);
      const average = Math.min(a, b) + Math.abs(a - b) / 2;
      const segment = average * (right - left);
      if (!Number.isFinite(segment) || (segment === 0 && (p0 > 0 || p1 > 0))) invalid('Band integral is not representable', { reason: 'NON_FINITE_BAND_GAIN' });
      integral += segment;
    }
    const mean = integral / (high - low); const rms = Math.sqrt(mean);
    if (!Number.isFinite(integral) || !Number.isFinite(mean) || !Number.isFinite(rms) || (integral > 0 && mean === 0)) invalid('Band gain is not representable', { reason: 'NON_FINITE_BAND_GAIN' });
    bandGain = { integralGainSquaredHz: integral, meanGainSquared: mean, rmsGain: rms };
  }
  type Crossing = { hz: number; index: number; fraction: number };
  const crossing = (values: number[], target: number, allowZeroGainEndpoint = false, direction: GainCrossingDirection = 'descending', occurrence = 1): Crossing | undefined => {
    let count = 0; let lastEndpoint = -1;
    for (let i = 1; i < f.length; i++) {
      // Zero gain can match the adjacent finite endpoint in the appropriate
      // direction, but cannot support interpolation through -Infinity.
      const zeroEndpoint = allowZeroGainEndpoint && direction !== 'ascending' && values[i - 1] === target && values[i] === -Infinity ? i - 1
        : allowZeroGainEndpoint && direction !== 'descending' && values[i - 1] === -Infinity && values[i] === target ? i : -1;
      if (zeroEndpoint !== -1) {
        if (zeroEndpoint !== lastEndpoint) {
          lastEndpoint = zeroEndpoint;
          if (++count === occurrence) return { hz: f[zeroEndpoint], index: i, fraction: zeroEndpoint === i ? 1 : 0 };
        }
        continue;
      }
      if (!Number.isFinite(values[i - 1]) || !Number.isFinite(values[i])) continue;
      if ((direction !== 'ascending' && values[i - 1] >= target && values[i] <= target && values[i - 1] > values[i])
        || (direction !== 'descending' && values[i - 1] <= target && values[i] >= target && values[i - 1] < values[i])) {
        const fraction = (target - values[i - 1]) / (values[i] - values[i - 1]);
        const endpoint = fraction === 0 ? i - 1 : fraction === 1 ? i : -1;
        if (endpoint !== -1 && endpoint === lastEndpoint) continue;
        lastEndpoint = endpoint;
        if (++count === occurrence) return { hz: Math.exp(Math.log(f[i - 1]) + fraction * Math.log(f[i] / f[i - 1])), index: i, fraction };
      }
    }
    return undefined;
  };
  const at = (values: number[], c: Crossing) => values[c.index - 1] + c.fraction * (values[c.index] - values[c.index - 1]);
  const reasons: Partial<Record<Metric, ReasonCode>> = {};
  const finite = (key: Metric, value: number | undefined, reason: ReasonCode) => {
    if (value !== undefined && Number.isFinite(value)) return value;
    reasons[key] = reason;
    return null;
  };
  const bandwidth = crossing(db, db[0] - 10 * Math.log10(2));
  const unity = crossing(db, 0);
  const phaseCrossing = crossing(phase, -180);
  // Sampled maximum only: do not invent an inter-sample resonant peak.
  let peakIndex = 0;
  for (let i = 1; i < db.length; i++) if (db[i] > db[peakIndex]) peakIndex = i;
  let bandpass: (Record<BandpassMetric, number | null> & { reasons: Partial<Record<BandpassMetric, BandpassReason>> }) | undefined;
  if (args.includeBandpass) {
    const why: Partial<Record<BandpassMetric, BandpassReason>> = {};
    const peak = Number.isFinite(db[peakIndex]) ? f[peakIndex] : null;
    const target = db[peakIndex] - 10 * Math.log10(2);
    // Search outwards from the first global maximum. Interpolate dB in log Hz,
    // matching the existing low-pass crossing convention. Never extrapolate.
    const find = (direction: -1 | 1): number | null => {
      for (let i = peakIndex; i + direction >= 0 && i + direction < f.length; i += direction) {
        const j = i + direction;
        if (!Number.isFinite(db[i]) || !Number.isFinite(db[j])) return null;
        if (db[i] >= target && db[j] <= target && db[i] > db[j]) {
          const fraction = (target - db[i]) / (db[j] - db[i]);
          const hz = Math.exp(Math.log(f[i]) + fraction * (Math.log(f[j]) - Math.log(f[i])));
          return Math.min(Math.max(hz, Math.min(f[i], f[j])), Math.max(f[i], f[j]));
        }
      }
      return null;
    };
    const lower = peak === null ? null : find(-1);
    const upper = peak === null ? null : find(1);
    if (peak === null) why.peakFrequencyHz = 'NON_FINITE_GAIN';
    if (lower === null) why.lowerHalfPowerHz = peak === null ? 'NON_FINITE_GAIN' : 'NO_LOWER_HALF_POWER_CROSSING';
    if (upper === null) why.upperHalfPowerHz = peak === null ? 'NON_FINITE_GAIN' : 'NO_UPPER_HALF_POWER_CROSSING';
    let width = lower === null || upper === null ? null : upper - lower;
    let q = width === null || peak === null ? null : peak / width;
    const missing = why.lowerHalfPowerHz ?? why.upperHalfPowerHz;
    if (width !== null && (!Number.isFinite(width) || width <= 0)) { width = null; q = null; }
    if (q !== null && !Number.isFinite(q)) q = null;
    if (width === null) why.bandwidthHz = missing ?? 'NON_FINITE_BANDPASS';
    if (q === null) why.qualityFactor = missing ?? 'NON_FINITE_BANDPASS';
    bandpass = { peakFrequencyHz: peak, lowerHalfPowerHz: lower, upperHalfPowerHz: upper, bandwidthHz: width, qualityFactor: q, reasons: why };
  }
  let groupDelaySeconds: number | undefined;
  if (args.groupDelayAtHz !== undefined) {
    // Differentiate unwrapped transfer phase at samples, then interpolate in linear Hz.
    const delayAt = (i: number) => {
      const left = Math.max(0, i - 1); const right = Math.min(f.length - 1, i + 1);
      return -(phase[right] - phase[left]) / 360 / (f[right] - f[left]);
    };
    const right = f.findIndex(hz => hz >= args.groupDelayAtHz!);
    const left = Math.max(0, right - 1);
    const fraction = left === right ? 0 : (args.groupDelayAtHz - f[left]) / (f[right] - f[left]);
    groupDelaySeconds = delayAt(left) + fraction * (delayAt(right) - delayAt(left));
    if (!Number.isFinite(groupDelaySeconds)) invalid('Group delay is not finite', { reason: 'UNDEFINED_TRANSFER' });
  }
  const groupDelays = args.groupDelayFrequenciesHz?.map(frequencyHz => {
    const unavailable = (reason: 'OUT_OF_RANGE' | 'UNDEFINED_PHASE') => ({ frequencyHz, delaySeconds: null, reason });
    if (frequencyHz < f[0] || frequencyHz > f[f.length - 1]) return unavailable('OUT_OF_RANGE');
    if (f.length < 2) return unavailable('UNDEFINED_PHASE');
    const right = f.findIndex(hz => hz >= frequencyHz);
    // At an exact knot only that sample's stencil is needed.
    const left = f[right] === frequencyHz ? right : right - 1;
    const sampleDelay = (i: number): number | undefined => {
      const lo = Math.max(0, i - 1); const hi = Math.min(f.length - 1, i + 1);
      for (let j = lo; j <= hi; j++) {
        if (out[j].magnitude === 0 || (j > lo && Math.abs(phase[j] - phase[j - 1]) >= 180)) return undefined;
      }
      const value = -(phase[hi] - phase[lo]) / 360 / (f[hi] - f[lo]);
      return Number.isFinite(value) ? value : undefined;
    };
    const a = sampleDelay(left); const b = left === right ? a : sampleDelay(right);
    if (a === undefined || b === undefined) return unavailable('UNDEFINED_PHASE');
    const fraction = left === right ? 0 : (frequencyHz - f[left]) / (f[right] - f[left]);
    const value = a + fraction * (b - a);
    return Number.isFinite(value) ? { frequencyHz, delaySeconds: value } : unavailable('UNDEFINED_PHASE');
  });
  const spots = args.frequenciesHz?.map(frequencyHz => {
    const undefinedSpot = (reason: 'OUT_OF_RANGE' | 'UNDEFINED_VALUE') => ({
      frequencyHz, gainDb: null, phaseDeg: null, reasons: { gainDb: reason, phaseDeg: reason },
    });
    if (frequencyHz < f[0] || frequencyHz > f[f.length - 1]) return undefinedSpot('OUT_OF_RANGE');
    const right = f.findIndex(hz => hz >= frequencyHz);
    const left = f[right] === frequencyHz ? right : right - 1;
    if (!Number.isFinite(db[left]) || !Number.isFinite(db[right])) return undefinedSpot('UNDEFINED_VALUE');
    const logRatio = (x: number, base: number) => {
      const relative = (x - base) / base;
      return Number.isFinite(relative) ? Math.log1p(relative) : Math.log(x) - Math.log(base);
    };
    const fraction = left === right ? 0 : logRatio(frequencyHz, f[left]) / logRatio(f[right], f[left]);
    const gainDb = left === right ? db[left] : db[left] + fraction * (db[right] - db[left]);
    const phaseDeg = left === right ? phase[left] : phase[left] + fraction * (phase[right] - phase[left]);
    if (!Number.isFinite(gainDb) || !Number.isFinite(phaseDeg)) return undefinedSpot('UNDEFINED_VALUE');
    return { frequencyHz, gainDb, phaseDeg, reasons: {} };
  });
  // Preserve legacy metrics and ordinary rounding; division can overflow,
  // underflow, or lose significant precision for subnormal ratios.
  const crossingDb = args.gainCrossingsDb && db.map((gain, i) => {
    const ratio = out[i].magnitude / (input?.[i].magnitude ?? 1);
    return out[i].magnitude > 0 && (!Number.isFinite(ratio) || ratio < 2 ** -1022)
      ? 20 * (Math.log10(out[i].magnitude) - Math.log10(input?.[i].magnitude ?? 1))
      : gain;
  });
  const gainCrossings = args.gainCrossingsDb?.map(targetDb => {
    const c = crossing(crossingDb!, targetDb, true, args.gainCrossingDirection, args.gainCrossingOccurrence);
    if (!c) return { targetDb, frequencyHz: null };
    // The frequency ratio can overflow even when both endpoints are finite.
    const hz = Number.isFinite(c.hz) ? c.hz : Math.exp((1 - c.fraction) * Math.log(f[c.index - 1]) + c.fraction * Math.log(f[c.index]));
    return { targetDb, frequencyHz: hz };
  });
  const phaseCrossings = args.phaseCrossingsDeg?.map(targetDeg => {
    const c = crossing(requestedPhase!, targetDeg, false, args.phaseCrossingDirection, args.phaseCrossingOccurrence);
    if (!c) return { targetDeg, frequencyHz: null, reason: 'NO_PHASE_CROSSING' as const };
    const hz = Number.isFinite(c.hz) ? c.hz : Math.exp((1 - c.fraction) * Math.log(f[c.index - 1]) + c.fraction * Math.log(f[c.index]));
    return { targetDeg, frequencyHz: hz };
  });
  return {
    dcGainDb: finite('dcGainDb', db[0], 'NON_FINITE_GAIN'),
    f3dbHz: finite('f3dbHz', bandwidth?.hz, 'NO_HALF_POWER_CROSSING'),
    unityGainHz: finite('unityGainHz', unity?.hz, 'NO_UNITY_GAIN_CROSSING'),
    phaseMarginDeg: finite('phaseMarginDeg', unity ? 180 + at(phase, unity) : undefined, 'NO_UNITY_GAIN_CROSSING'),
    gainMarginDb: finite('gainMarginDb', phaseCrossing ? -at(db, phaseCrossing) : undefined, 'NO_PHASE_CROSSING'),
    peakingDb: finite('peakingDb', db[peakIndex] - db[0], 'NON_FINITE_GAIN'),
    peakFrequencyHz: finite('peakFrequencyHz', Number.isFinite(db[peakIndex]) ? f[peakIndex] : undefined, 'NON_FINITE_GAIN'),
    referenceFrequencyHz: f[0], reasons,
    ...(bandGain === undefined ? {} : { bandGain }),
    ...(complexTransfer === undefined ? {} : { complexTransfer }),
    ...(groupDelaySeconds === undefined ? {} : { groupDelaySeconds }),
    ...(groupDelays === undefined ? {} : { groupDelays }),
    ...(bandpass === undefined ? {} : { bandpass }),
    ...(spots === undefined ? {} : { spots }),
    ...(gainCrossings === undefined ? {} : { gainCrossings }),
    ...(phaseCrossings === undefined ? {} : { phaseCrossings }),
  };
}
