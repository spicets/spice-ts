import type { AnalysisDirective } from '@spice-ts/core';
import type { SimulationRequestV1 } from '@spice-ts/core/protocol';
import { paramsSchema } from './params.js';

type ACAnalysis = Extract<AnalysisDirective, { type: 'ac' }>;

export interface ImpedanceSelectors { phaseCrossingOccurrence?: number; reactanceCrossingOccurrence?: number; reactanceCrossingDirection?: 'rising' | 'falling' | 'either'; magnitudeCrossingDirection?: 'rising' | 'falling' | 'either'; magnitudeCrossingOccurrence?: number; phaseLevelsDeg?: number[]; phaseCrossingDirection?: 'rising' | 'falling' | 'either'; port: { positive: string; negative: string }; sweep?: ACAnalysis; includeAdmittance?: boolean; includeSeriesEquivalent?: boolean; includeParallelEquivalent?: boolean; spotFrequenciesHz?: number[]; reactanceLevelsOhm?: number[]; magnitudeLevelsOhm?: number[]; referenceResistanceOhm?: number; includeMatchingMetrics?: boolean; includeQualityFactor?: boolean }
export interface ImpedanceSpectrum { frequencyHz: number[]; positive: { magnitude: number; phaseDegrees: number }[]; negative: { magnitude: number; phaseDegrees: number }[] }
export const impedanceProperties = {
  phaseLevelsDeg: { type: 'array', minItems: 1, maxItems: 128, items: { type: 'number', minimum: -Number.MAX_VALUE, maximum: Number.MAX_VALUE }, description: 'Unwrapped phase levels anchored to the first defined principal phase. Sampled crossings interpolate in sweep coordinates, not a new solve or proof of resonance; zero impedance breaks the phase trace.' },
  phaseCrossingOccurrence: { type: 'integer', minimum: 1, maximum: 1000, description: 'Select the 1-based matching phase crossing per level in sweep order (default 1); requires phaseLevelsDeg. Consecutive exact-level samples form one hit.' },
  phaseCrossingDirection: { enum: ['rising', 'falling', 'either'], description: 'Phase direction in sweep traversal order; defaults to either. Flat exact hits match either only.' },
  magnitudeCrossingOccurrence: { type: 'integer', minimum: 1, maximum: 128, description: 'Select the 1-based matching magnitude crossing per level in sweep order (default 1); requires magnitudeLevelsOhm. Consecutive exact-level samples form one hit; directional hits use the first qualifying segment endpoint.' },
  magnitudeCrossingDirection: { enum: ['rising', 'falling', 'either'], description: 'Magnitude direction in sweep traversal order; defaults to either. Flat exact hits match either only; requires magnitudeLevelsOhm.' },
  reactanceCrossingOccurrence: { type: 'integer', minimum: 1, maximum: 1000, description: 'Select the 1-based matching reactance crossing per level in sweep order (default 1); requires reactanceLevelsOhm. Consecutive exact-level samples form one hit; directional hits use the first qualifying segment endpoint.' },
  reactanceCrossingDirection: { enum: ['rising', 'falling', 'either'], description: 'Reactance direction in sweep traversal order; defaults to either. Flat exact hits match either only; requires reactanceLevelsOhm.' },
  magnitudeLevelsOhm: { type: 'array', minItems: 1, maxItems: 128, items: { type: 'number', exclusiveMinimum: 0, maximum: Number.MAX_VALUE }, description: 'Positive finite sampled magnitude levels. Selected crossings interpolate sampled |Z| in linear frequency for lin sweeps and log frequency for dec/oct sweeps, not a new simulation or physical resonance.' },
  reactanceLevelsOhm: { type: 'array', minItems: 1, maxItems: 128, items: { type: 'number', minimum: -Number.MAX_VALUE, maximum: Number.MAX_VALUE }, description: 'Sampled reactance levels. Selected interpolated crossings are not proof of physical resonance.' },
  includeQualityFactor: { type: 'boolean', description: 'Include local series impedance Q = |reactance| / resistance, not resonator or loaded Q.' },
  includeMatchingMetrics: { type: 'boolean', description: 'Include sampled-point return loss and VSWR; requires referenceResistanceOhm.' },
  referenceResistanceOhm: { type: 'number', exclusiveMinimum: 0, maximum: Number.MAX_VALUE, description: 'Positive finite reference resistance for sampled-point voltage reflection coefficients.' },
  includeAdmittance: { type: 'boolean' },
  includeParallelEquivalent: { type: 'boolean', description: 'Add local frequency-specific parallel C/L equivalents to sampled points and in-range spots, not physical topology.' },
  includeSeriesEquivalent: { type: 'boolean', description: 'Add local frequency-specific series C/L equivalents to sampled points and in-range spots, not physical topology.' },
  port: { type: 'object', additionalProperties: false, required: ['positive', 'negative'], properties: {
    positive: { type: 'string', minLength: 1, maxLength: 256 }, negative: { type: 'string', minLength: 1, maxLength: 256 },
  } },
  sweep: { type: 'object', additionalProperties: false, required: ['variation', 'points', 'startFreq', 'stopFreq'], properties: {
    variation: { enum: ['dec', 'oct', 'lin'] }, points: { type: 'integer', minimum: 1 }, startFreq: { type: 'number', exclusiveMinimum: 0 }, stopFreq: { type: 'number', exclusiveMinimum: 0 },
  } }, params: paramsSchema,
  spotFrequenciesHz: { type: 'array', maxItems: 128, items: { type: 'number', exclusiveMinimum: 0 }, description: 'Optional positive finite frequencies. Real and imaginary impedance are interpolated linearly in log frequency (linear frequency for lin sweeps); no extrapolation.' },
};
const number = { type: 'number' };
const finiteNumber = { type: 'number', minimum: -Number.MAX_VALUE, maximum: Number.MAX_VALUE };
const extremum = { type: 'object', additionalProperties: false, required: ['magnitudeOhm', 'frequencyHz'], properties: { magnitudeOhm: number, frequencyHz: number } };
export const impedanceOutputSchema = {
  type: 'object', additionalProperties: false, required: ['port', 'points', 'summary'], properties: {
    port: impedanceProperties.port,
    phaseCrossings: { type: 'array', minItems: 1, maxItems: 128, description: 'Selected sampled unwrapped phase crossing per level in request order. Undefined zero-impedance samples break the trace.', items: { type: 'object', additionalProperties: false, required: ['phaseDeg', 'frequencyHz'], properties: { phaseDeg: finiteNumber, frequencyHz: { anyOf: [finiteNumber, { type: 'null' }] }, reason: { const: 'undefined_phase' } } } },
    magnitudeCrossings: { type: 'array', minItems: 1, maxItems: 128, description: 'Selected sampled/interpolated magnitude-level crossings in sweep order, not physical resonance or a new simulation; null when absent.', items: { type: 'object', additionalProperties: false, required: ['magnitudeOhm', 'frequencyHz'], properties: { magnitudeOhm: { type: 'number', exclusiveMinimum: 0, maximum: Number.MAX_VALUE }, frequencyHz: { anyOf: [finiteNumber, { type: 'null' }] } } } },
    reactanceCrossings: { type: 'array', minItems: 1, maxItems: 128, description: 'Selected sampled/interpolated reactance-level crossings in sweep order, not proof of physical resonance; null when absent.', items: { type: 'object', additionalProperties: false, required: ['reactanceOhm', 'frequencyHz'], properties: { reactanceOhm: finiteNumber, frequencyHz: { anyOf: [finiteNumber, { type: 'null' }] } } } },
    spots: { type: 'array', maxItems: 128, description: 'Requested frequencies in input order. Complex impedance is interpolated in log frequency, or linear frequency for lin sweeps; out-of-range values are null.', items: { type: 'object', additionalProperties: false,
      required: ['frequencyHz', 'resistanceOhm', 'reactanceOhm', 'magnitudeOhm', 'phaseDeg', 'outOfRange'], properties: {
        seriesCapacitanceF: { type: ['number', 'null'] }, seriesInductanceH: { type: ['number', 'null'] },
        parallelCapacitanceF: { type: ['number', 'null'] }, parallelInductanceH: { type: ['number', 'null'] },
        seriesEquivalentReason: { const: 'unrepresentable' }, parallelEquivalentReason: { enum: ['zero_impedance', 'unrepresentable'] },
        frequencyHz: number, resistanceOhm: { type: ['number', 'null'] }, reactanceOhm: { type: ['number', 'null'] }, magnitudeOhm: { type: ['number', 'null'] }, phaseDeg: { type: ['number', 'null'] }, outOfRange: { type: 'boolean' },
      } } },
    points: { type: 'array', minItems: 1, items: { type: 'object', additionalProperties: false,
      allOf: [
        { if: { required: ['reflectionReason'] }, then: { required: ['reflection'], properties: { reflection: { type: 'null' } } } },
        { if: { required: ['reflection'], properties: { reflection: { type: 'null' } } }, then: { required: ['reflectionReason'] } },
        { if: { required: ['returnLossDb'], properties: { returnLossDb: { type: 'null' } } }, then: { required: ['returnLossReason'] } },
        { if: { required: ['returnLossReason'] }, then: { required: ['returnLossDb'], properties: { returnLossDb: { type: 'null' } } } },
        { if: { required: ['vswr'], properties: { vswr: { type: 'null' } } }, then: { required: ['vswrReason'] } },
        { if: { required: ['vswrReason'] }, then: { required: ['vswr'], properties: { vswr: { type: 'null' } } } },
        { if: { required: ['returnLossDb'] }, then: { required: ['vswr'] } },
        { if: { required: ['vswr'] }, then: { required: ['returnLossDb'] } },
      ],
      required: ['frequencyHz', 'magnitudeOhm', 'phaseDeg', 'resistanceOhm', 'reactanceOhm'], properties: {
        frequencyHz: number, magnitudeOhm: number, phaseDeg: number, resistanceOhm: number, reactanceOhm: number, conductanceS: number, susceptanceS: number,
        qualityFactor: { type: ['number', 'null'], description: 'Local series impedance Q; null for nonpositive resistance or an unrepresentable ratio.' },
        reflection: { anyOf: [{ type: 'null' }, { type: 'object', additionalProperties: false, required: ['real', 'imaginary', 'magnitude'], properties: { real: finiteNumber, imaginary: finiteNumber, magnitude: { ...finiteNumber, minimum: 0 } } }] },
        reflectionReason: { enum: ['zero-denominator', 'unrepresentable'] },
        returnLossDb: { type: ['number', 'null'], minimum: -Number.MAX_VALUE, maximum: Number.MAX_VALUE },
        returnLossReason: { enum: ['infinite-perfect-match', 'undefined-reflection'] },
        vswr: { type: ['number', 'null'], minimum: 1, maximum: Number.MAX_VALUE },
        vswrReason: { enum: ['unbounded', 'nonpassive', 'undefined-reflection', 'unrepresentable'] },
        seriesCapacitanceF: { type: ['number', 'null'] }, seriesInductanceH: { type: ['number', 'null'] },
        parallelCapacitanceF: { type: ['number', 'null'] }, parallelInductanceH: { type: ['number', 'null'] },
        parallelEquivalentReason: { enum: ['zero_impedance', 'unrepresentable'], description: 'Zero impedance has no reciprocal; unrepresentable means the reciprocal or nonzero equivalent is outside the finite positive number range.' },
        seriesEquivalentReason: { const: 'unrepresentable', description: 'The nonzero equivalent is outside the representable finite positive number range.' },
      } } },
    summary: { type: 'object', additionalProperties: false, required: ['min', 'max', 'resonanceHz'], properties: {
      min: extremum, max: extremum, resonanceHz: { type: 'array', items: number },
    } },
  },
};
export const impedanceErrorCodes = ['UNKNOWN_NODE', 'SHORTED_PORT', 'MISSING_AC_SWEEP'] as const;
export const impedanceFailureSchema = {
  type: 'object', additionalProperties: false, required: ['error'], properties: {
    error: { type: 'object', additionalProperties: false, required: ['code', 'message', 'phase', 'retryable', 'details'], properties: {
      code: { enum: impedanceErrorCodes }, message: { type: 'string' }, phase: { const: 'validation' }, retryable: { const: false }, details: { type: 'object' },
    } },
  },
};
export function impedanceInvalid(message: string, reason?: typeof impedanceErrorCodes[number]): never {
  throw { code: 'INVALID_REQUEST', message, phase: 'validation', retryable: false, details: reason ? { impedanceCode: reason } : {} };
}
export function impedanceArgs(raw: unknown): ImpedanceSelectors {
  const a = raw as Record<string, unknown> | null;
  if (!a || typeof a !== 'object' || Array.isArray(a) || Object.keys(a).some(k => !['request', 'port', 'sweep', 'params', 'includeAdmittance', 'includeSeriesEquivalent', 'includeParallelEquivalent', 'spotFrequenciesHz', 'referenceResistanceOhm', 'includeMatchingMetrics', 'includeQualityFactor', 'reactanceLevelsOhm', 'reactanceCrossingOccurrence', 'reactanceCrossingDirection', 'magnitudeLevelsOhm', 'magnitudeCrossingDirection', 'magnitudeCrossingOccurrence', 'phaseLevelsDeg', 'phaseCrossingDirection', 'phaseCrossingOccurrence'].includes(k))) impedanceInvalid('Expected request, port and supported impedance options');
  if (a.reactanceCrossingOccurrence !== undefined && (typeof a.reactanceCrossingOccurrence !== 'number' || !Number.isInteger(a.reactanceCrossingOccurrence) || a.reactanceCrossingOccurrence < 1 || a.reactanceCrossingOccurrence > 1000 || a.reactanceLevelsOhm === undefined)) impedanceInvalid('Expected reactance crossing occurrence 1 to 1000 with reactance levels');
  if (a.reactanceCrossingDirection !== undefined && (!['rising', 'falling', 'either'].includes(a.reactanceCrossingDirection as string) || a.reactanceLevelsOhm === undefined)) impedanceInvalid('Expected rising, falling or either reactance crossing direction with reactance levels');
  if (a.magnitudeCrossingOccurrence !== undefined && (typeof a.magnitudeCrossingOccurrence !== 'number' || !Number.isInteger(a.magnitudeCrossingOccurrence) || a.magnitudeCrossingOccurrence < 1 || a.magnitudeCrossingOccurrence > 128 || a.magnitudeLevelsOhm === undefined)) impedanceInvalid('Expected magnitude crossing occurrence 1 to 128 with magnitude levels');
  if (a.magnitudeCrossingDirection !== undefined && (!['rising', 'falling', 'either'].includes(a.magnitudeCrossingDirection as string) || a.magnitudeLevelsOhm === undefined)) impedanceInvalid('Expected rising, falling or either magnitude crossing direction with magnitude levels');
  if (a.phaseLevelsDeg !== undefined && (!Array.isArray(a.phaseLevelsDeg) || a.phaseLevelsDeg.length < 1 || a.phaseLevelsDeg.length > 128 || !a.phaseLevelsDeg.every(v => typeof v === 'number' && Number.isFinite(v)))) impedanceInvalid('Expected 1 to 128 finite phase levels');
  if (a.phaseCrossingOccurrence !== undefined && (typeof a.phaseCrossingOccurrence !== 'number' || !Number.isInteger(a.phaseCrossingOccurrence) || a.phaseCrossingOccurrence < 1 || a.phaseCrossingOccurrence > 1000 || a.phaseLevelsDeg === undefined)) impedanceInvalid('Expected phase crossing occurrence 1 to 1000 with phase levels');
  if (a.phaseCrossingDirection !== undefined && !['rising', 'falling', 'either'].includes(a.phaseCrossingDirection as string)) impedanceInvalid('Expected rising, falling or either phase crossing direction');
  if (a.includeQualityFactor !== undefined && typeof a.includeQualityFactor !== 'boolean') impedanceInvalid('Expected includeQualityFactor to be a boolean');
  if (a.referenceResistanceOhm !== undefined && (typeof a.referenceResistanceOhm !== 'number' || !Number.isFinite(a.referenceResistanceOhm) || a.referenceResistanceOhm <= 0)) impedanceInvalid('Expected a positive finite reference resistance');
  if (a.includeMatchingMetrics !== undefined && typeof a.includeMatchingMetrics !== 'boolean') impedanceInvalid('Expected includeMatchingMetrics to be a boolean');
  if (a.includeMatchingMetrics === true && a.referenceResistanceOhm === undefined) impedanceInvalid('Matching metrics require referenceResistanceOhm');
  if (a.includeAdmittance !== undefined && typeof a.includeAdmittance !== 'boolean') impedanceInvalid('Expected includeAdmittance to be a boolean');
  if (a.includeSeriesEquivalent !== undefined && typeof a.includeSeriesEquivalent !== 'boolean') impedanceInvalid('Expected includeSeriesEquivalent to be a boolean');
  if (a.includeParallelEquivalent !== undefined && typeof a.includeParallelEquivalent !== 'boolean') impedanceInvalid('Expected includeParallelEquivalent to be a boolean');
  const p = a.port as Record<string, unknown> | null;
  if (!p || typeof p !== 'object' || Array.isArray(p) || Object.keys(p).some(k => !['positive', 'negative'].includes(k))
    || ![p.positive, p.negative].every(v => typeof v === 'string' && /^[^\s(),;*$]+$/.test(v) && v.length <= 256)) impedanceInvalid('Expected positive and negative node names');
  const normalize = (s: string) => /^(0|gnd)$/i.test(s) ? '0' : s.toLowerCase();
  const port = { positive: normalize(p.positive as string), negative: normalize(p.negative as string) };
  if (port.positive === port.negative) impedanceInvalid('Port terminals are the same node', 'SHORTED_PORT');
  let sweep: ACAnalysis | undefined;
  if (a.sweep !== undefined) {
    const s = a.sweep as Record<string, unknown>;
    if (!s || typeof s !== 'object' || Array.isArray(s) || Object.keys(s).some(k => !['variation', 'points', 'startFreq', 'stopFreq'].includes(k))
      || !['dec', 'oct', 'lin'].includes(s.variation as string) || !Number.isSafeInteger(s.points) || (s.points as number) < 1
      || typeof s.startFreq !== 'number' || !Number.isFinite(s.startFreq) || s.startFreq <= 0
      || typeof s.stopFreq !== 'number' || !Number.isFinite(s.stopFreq) || s.stopFreq < s.startFreq) impedanceInvalid('Expected a finite positive AC sweep');
    sweep = { type: 'ac', ...s } as ACAnalysis;
  }
  if (a.spotFrequenciesHz !== undefined && (!Array.isArray(a.spotFrequenciesHz) || a.spotFrequenciesHz.length > 128 || !a.spotFrequenciesHz.every(v => typeof v === 'number' && Number.isFinite(v) && v > 0))) impedanceInvalid('Expected at most 128 positive finite spot frequencies');
  if (a.reactanceLevelsOhm !== undefined && (!Array.isArray(a.reactanceLevelsOhm) || a.reactanceLevelsOhm.length < 1 || a.reactanceLevelsOhm.length > 128 || !a.reactanceLevelsOhm.every(v => typeof v === 'number' && Number.isFinite(v)))) impedanceInvalid('Expected 1 to 128 finite reactance levels');
  if (a.magnitudeLevelsOhm !== undefined && (!Array.isArray(a.magnitudeLevelsOhm) || a.magnitudeLevelsOhm.length < 1 || a.magnitudeLevelsOhm.length > 128 || !a.magnitudeLevelsOhm.every(v => typeof v === 'number' && Number.isFinite(v) && v > 0))) impedanceInvalid('Expected 1 to 128 positive finite magnitude levels');
  return { port, sweep, phaseCrossingOccurrence: a.phaseCrossingOccurrence as number | undefined, reactanceCrossingOccurrence: a.reactanceCrossingOccurrence as number | undefined, magnitudeCrossingOccurrence: a.magnitudeCrossingOccurrence as number | undefined, reactanceCrossingDirection: a.reactanceCrossingDirection as ImpedanceSelectors['reactanceCrossingDirection'], magnitudeCrossingDirection: a.magnitudeCrossingDirection as ImpedanceSelectors['magnitudeCrossingDirection'], phaseLevelsDeg: a.phaseLevelsDeg as number[] | undefined, phaseCrossingDirection: a.phaseCrossingDirection as ImpedanceSelectors['phaseCrossingDirection'], magnitudeLevelsOhm: a.magnitudeLevelsOhm as number[] | undefined, reactanceLevelsOhm: a.reactanceLevelsOhm as number[] | undefined, includeQualityFactor: a.includeQualityFactor as boolean | undefined, includeMatchingMetrics: a.includeMatchingMetrics as boolean | undefined, includeAdmittance: a.includeAdmittance as boolean | undefined, includeSeriesEquivalent: a.includeSeriesEquivalent as boolean | undefined, includeParallelEquivalent: a.includeParallelEquivalent as boolean | undefined, spotFrequenciesHz: a.spotFrequenciesHz as number[] | undefined, referenceResistanceOhm: a.referenceResistanceOhm as number | undefined };
}
export function impedanceQualityFactor(resistanceOhm: number, reactanceOhm: number): number | null {
  const ratio = Math.abs(reactanceOhm) / resistanceOhm;
  return resistanceOhm > 0 && Number.isFinite(ratio) ? ratio : null;
}
export function impedancePlan(request: SimulationRequestV1, sweep: ACAnalysis): SimulationRequestV1 {
  // Reuse the standard bounded AC point estimator without executing a user deck during preflight.
  return { ...request, input: { format: 'spice', source: `.ac ${sweep.variation} ${sweep.points} ${sweep.startFreq} ${sweep.stopFreq}` } };
}
export function impedanceReport(s: ImpedanceSpectrum, selectors: ImpedanceSelectors) {
  if (!s.frequencyHz.length || s.positive.length !== s.frequencyHz.length || s.negative.length !== s.frequencyHz.length) impedanceInvalid('Incomplete impedance spectrum');
  const equivalent = (frequencyHz: number, reactanceOhm: number) => {
    if (!selectors.includeSeriesEquivalent) return {};
    if (reactanceOhm === 0) return { seriesCapacitanceF: null, seriesInductanceH: null };
    if (frequencyHz <= 0) impedanceInvalid('Expected a positive frequency for series equivalent');
    const x = Math.abs(reactanceOhm);
    let value = reactanceOhm < 0 ? (1 / x) / frequencyHz / (2 * Math.PI) : (x / frequencyHz) / (2 * Math.PI);
    // Recover finite results when intermediate division overflowed or underflowed.
    if (!Number.isFinite(value) || value === 0) {
      const logValue = reactanceOhm < 0
        ? -Math.log(x) - Math.log(frequencyHz) - Math.log(2 * Math.PI)
        : Math.log(x) - Math.log(frequencyHz) - Math.log(2 * Math.PI);
      value = Math.exp(logValue);
    }
    const representable = Number.isFinite(value) && value > 0;
    return {
      seriesCapacitanceF: reactanceOhm < 0 && representable ? value : null,
      seriesInductanceH: reactanceOhm > 0 && representable ? value : null,
      ...(representable ? {} : { seriesEquivalentReason: 'unrepresentable' }),
    };
  };
  const parallel = (frequencyHz: number, resistanceOhm: number, reactanceOhm: number) => {
    if (!selectors.includeParallelEquivalent) return {};
    const scale = Math.max(Math.abs(resistanceOhm), Math.abs(reactanceOhm));
    const re = resistanceOhm / scale; const im = reactanceOhm / scale;
    const denominator = re * re + im * im;
    const susceptanceS = (-im / denominator) / scale;
    const empty = { parallelCapacitanceF: null, parallelInductanceH: null };
    if (scale === 0 || !Number.isFinite(susceptanceS) || (reactanceOhm !== 0 && susceptanceS === 0)) return { ...empty, parallelEquivalentReason: scale === 0 ? 'zero_impedance' : 'unrepresentable' };
    if (susceptanceS === 0) return empty;
    const b = Math.abs(susceptanceS);
    let value = susceptanceS > 0 ? (b / frequencyHz) / (2 * Math.PI) : (1 / b) / frequencyHz / (2 * Math.PI);
    if (!Number.isFinite(value) || value === 0) {
      value = Math.exp((susceptanceS > 0 ? Math.log(b) : -Math.log(b)) - Math.log(frequencyHz) - Math.log(2 * Math.PI));
    }
    if (!Number.isFinite(value) || value === 0) return { ...empty, parallelEquivalentReason: 'unrepresentable' };
    return { parallelCapacitanceF: susceptanceS > 0 ? value : null, parallelInductanceH: susceptanceS < 0 ? value : null };
  };
  const points = s.frequencyHz.map((frequencyHz, i) => {
    const p = s.positive[i]; const n = s.negative[i];
    const angle = Math.PI / 180;
    const resistanceOhm = p.magnitude * Math.cos(p.phaseDegrees * angle) - n.magnitude * Math.cos(n.phaseDegrees * angle);
    const reactanceOhm = p.magnitude * Math.sin(p.phaseDegrees * angle) - n.magnitude * Math.sin(n.phaseDegrees * angle);
    const magnitudeOhm = Math.hypot(resistanceOhm, reactanceOhm);
    const phaseDeg = Math.atan2(reactanceOhm, resistanceOhm) / angle;
    if (![frequencyHz, resistanceOhm, reactanceOhm, magnitudeOhm, phaseDeg].every(Number.isFinite)) impedanceInvalid('Non-finite impedance spectrum');
    const reflection = () => {
      const r0 = selectors.referenceResistanceOhm;
      if (r0 === undefined) return {};
      if (resistanceOhm === -r0 && reactanceOhm === 0) return { reflection: null, reflectionReason: 'zero-denominator' };
      const scale = Math.max(Math.abs(resistanceOhm), Math.abs(reactanceOhm), r0);
      const sum = resistanceOhm + r0;
      const difference = resistanceOhm - r0;
      // Normalize both the operands and denominator before complex division.
      const a = Number.isFinite(difference) ? difference / scale : resistanceOhm / scale - r0 / scale;
      const b = reactanceOhm / scale;
      const c = Number.isFinite(sum) ? sum / scale : resistanceOhm / scale + r0 / scale;
      const q = Math.max(Math.abs(c), Math.abs(b));
      const cr = c / q; const ci = b / q;
      const denominator = cr * cr + ci * ci;
      const real = ((a * cr + b * ci) / denominator) / q;
      const doubledReference = r0 <= Number.MAX_VALUE / 2 ? (2 * r0) / scale : 2 * (r0 / scale);
      // Retain guard bits when normalizing a tiny reactance would round before
      // division by q; remove the power-of-two scale only at the end. Bound
      // 1/q so the guarded intermediate remains safely finite.
      const guard = 2 ** 52;
      const imaginary = Math.abs(b) < 1e-300 && q >= 1 / guard
        ? (((doubledReference * ((reactanceOhm * guard / scale) / q)) / denominator) / q) / guard
        : ((doubledReference * ci) / denominator) / q;
      const magnitude = Math.hypot(real, imaginary);
      return [real, imaginary, magnitude].every(Number.isFinite)
        ? { reflection: { real, imaginary, magnitude } }
        : { reflection: null, reflectionReason: 'unrepresentable' };
    };
    const reflected = reflection();
    const matching = () => {
      if (!selectors.includeMatchingMetrics) return {};
      const gamma = reflected.reflection;
      if (!gamma) return { returnLossDb: null, returnLossReason: 'undefined-reflection', vswr: null, vswrReason: 'undefined-reflection' };
      const r0 = selectors.referenceResistanceOhm!;
      if (resistanceOhm === r0 && reactanceOhm === 0) return { returnLossDb: null, returnLossReason: 'infinite-perfect-match', vswr: 1 };
      // log(hypot(a,b)) without overflow or underflow, retaining a nonzero mismatch.
      const logHypot = (a: number, b: number) => {
        const scale = Math.max(Math.abs(a), Math.abs(b));
        return Math.log(scale) + Math.log(Math.hypot(a / scale, b / scale));
      };
      const scale = Math.max(Math.abs(resistanceOhm), Math.abs(reactanceOhm), r0);
      const sum = resistanceOhm + r0;
      const diff = resistanceOhm - r0;
      const logD = Number.isFinite(sum) ? logHypot(sum, reactanceOhm) : Math.log(scale) + logHypot(resistanceOhm / scale + r0 / scale, reactanceOhm / scale);
      const logN = Number.isFinite(diff) ? logHypot(diff, reactanceOhm) : Math.log(scale) + logHypot(resistanceOhm / scale - r0 / scale, reactanceOhm / scale);
      // Around |Gamma| = 1, subtraction of nearly equal logarithms loses the
      // mismatch. Use |Gamma|² = 1 - 4 R R0 / |Z+R0|² instead.
      const delta = Math.exp(Math.log(4) + Math.log(Math.abs(resistanceOhm)) + Math.log(r0) - 2 * logD);
      const logGamma = gamma.magnitude === 1 && delta < 0.5
        ? Math.log1p(resistanceOhm < 0 ? delta : -delta) / 2
        // Subnormal magnitudes have too few significant bits for accurate logarithms.
        : gamma.magnitude >= 2 ** -1022 && gamma.magnitude !== 1 ? Math.log(gamma.magnitude) : logN - logD;
      const returnLossDb = resistanceOhm === 0 ? 0 : -20 / Math.LN10 * logGamma;
      if (resistanceOhm < 0) return { returnLossDb, vswr: null, vswrReason: 'nonpassive' };
      if (resistanceOhm === 0) return { returnLossDb, vswr: null, vswrReason: 'unbounded' };
      // VSWR = (|Z+R|+|Z-R|)^2 / (4 R Re(Z)); log domain avoids overflow.
      const logSum = Math.max(logD, logN) + Math.log1p(Math.exp(-Math.abs(logD - logN)));
      const logVswr = 2 * logSum - Math.log(4) - Math.log(r0) - Math.log(resistanceOhm);
      const vswr = Math.exp(logVswr);
      return Number.isFinite(vswr) ? { returnLossDb, vswr: Math.max(1, vswr) } : { returnLossDb, vswr: null, vswrReason: 'unrepresentable' };
    };
    const point = { frequencyHz, resistanceOhm, reactanceOhm, magnitudeOhm, phaseDeg, ...equivalent(frequencyHz, reactanceOhm), ...reflected, ...matching(),
      ...(selectors.includeQualityFactor ? { qualityFactor: impedanceQualityFactor(resistanceOhm, reactanceOhm) } : {}) };
    if (!selectors.includeAdmittance && !selectors.includeParallelEquivalent) return point;
    if (selectors.includeParallelEquivalent && frequencyHz <= 0) impedanceInvalid('Expected a positive frequency for parallel equivalent');
    const scale = Math.max(Math.abs(resistanceOhm), Math.abs(reactanceOhm));
    const re = resistanceOhm / scale; const im = reactanceOhm / scale;
    const denominator = re * re + im * im;
    const conductanceS = (re / denominator) / scale;
    const susceptanceS = (-im / denominator) / scale;
    const representable = scale !== 0 && [conductanceS, susceptanceS].every(Number.isFinite)
      && !(resistanceOhm !== 0 && conductanceS === 0)
      && !(reactanceOhm !== 0 && susceptanceS === 0);
    if (selectors.includeAdmittance && !representable) impedanceInvalid(scale === 0 ? 'Cannot compute admittance of zero impedance' : 'Admittance is not representable');
    if (selectors.includeAdmittance) return { ...point, ...parallel(frequencyHz, resistanceOhm, reactanceOhm), conductanceS, susceptanceS };
    return { ...point, ...parallel(frequencyHz, resistanceOhm, reactanceOhm) };
  });
  let min = points[0]; let max = points[0];
  const resonanceHz: number[] = [];
  // Only isolated zero crossings, never a flat zero-phase resistor or a +/-180-degree wrap.
  for (let i = 0; i < points.length; i++) {
    const p = points[i]; const prev = points[i - 1]; const next = points[i + 1];
    if (p.magnitudeOhm < min.magnitudeOhm) min = p;
    if (p.magnitudeOhm > max.magnitudeOhm) max = p;
    if (p.phaseDeg === 0 && prev && next && prev.phaseDeg * next.phaseDeg < 0 && p.magnitudeOhm > 0) resonanceHz.push(p.frequencyHz);
    if (prev && prev.phaseDeg * p.phaseDeg < 0 && Math.abs(p.phaseDeg - prev.phaseDeg) < 180) {
      const fraction = -prev.phaseDeg / (p.phaseDeg - prev.phaseDeg);
      resonanceHz.push(selectors.sweep?.variation === 'lin'
        ? prev.frequencyHz + fraction * (p.frequencyHz - prev.frequencyHz)
        : Math.exp(Math.log(prev.frequencyHz) + fraction * Math.log(p.frequencyHz / prev.frequencyHz)));
    }
  }
  const extreme = (p: typeof min) => ({ magnitudeOhm: p.magnitudeOhm, frequencyHz: p.frequencyHz });
  const spots = selectors.spotFrequenciesHz?.map(frequencyHz => {
    const index = points.findIndex(p => p.frequencyHz >= frequencyHz);
    if (index < 0 || frequencyHz < points[0].frequencyHz) return { frequencyHz, resistanceOhm: null, reactanceOhm: null, magnitudeOhm: null, phaseDeg: null, outOfRange: true };
    const upper = points[index];
    if (upper.frequencyHz === frequencyHz) return { frequencyHz, resistanceOhm: upper.resistanceOhm, reactanceOhm: upper.reactanceOhm, magnitudeOhm: upper.magnitudeOhm, phaseDeg: upper.phaseDeg, outOfRange: false, ...equivalent(frequencyHz, upper.reactanceOhm), ...parallel(frequencyHz, upper.resistanceOhm, upper.reactanceOhm) };
    const lower = points[index - 1];
    // log1p preserves nearby frequency differences; log subtraction avoids overflow for wide spans.
    const logRatio = (value: number) => {
      const relative = (value - lower.frequencyHz) / lower.frequencyHz;
      return Number.isFinite(relative) ? Math.log1p(relative) : Math.log(value) - Math.log(lower.frequencyHz);
    };
    const fraction = selectors.sweep?.variation === 'lin'
      ? (frequencyHz - lower.frequencyHz) / (upper.frequencyHz - lower.frequencyHz)
      : logRatio(frequencyHz) / logRatio(upper.frequencyHz);
    const resistanceOhm = lower.resistanceOhm + fraction * (upper.resistanceOhm - lower.resistanceOhm);
    const reactanceOhm = lower.reactanceOhm + fraction * (upper.reactanceOhm - lower.reactanceOhm);
    return { frequencyHz, resistanceOhm, reactanceOhm, magnitudeOhm: Math.hypot(resistanceOhm, reactanceOhm), phaseDeg: Math.atan2(reactanceOhm, resistanceOhm) * 180 / Math.PI, outOfRange: false, ...equivalent(frequencyHz, reactanceOhm), ...parallel(frequencyHz, resistanceOhm, reactanceOhm) };
  });
  const reactanceCrossings = selectors.reactanceLevelsOhm?.map(reactanceOhm => {
    let frequencyHz: number | null = null;
    let count = 0;
    let lastExactStart = -1;
    const occurrence = selectors.reactanceCrossingOccurrence ?? 1;
    for (let i = 0; i < points.length; i++) {
      const current = points[i];
      const direction = selectors.reactanceCrossingDirection ?? 'either';
      if (direction === 'either' && current.reactanceOhm === reactanceOhm) {
        if ((i === 0 || points[i - 1].reactanceOhm !== reactanceOhm) && ++count === occurrence) { frequencyHz = current.frequencyHz; break; }
        continue;
      }
      if (i === 0) continue;
      const previous = points[i - 1];
      const rising = current.reactanceOhm > previous.reactanceOhm;
      const falling = current.reactanceOhm < previous.reactanceOhm;
      if ((direction === 'rising' && !rising) || (direction === 'falling' && !falling)) continue;
      if (direction !== 'either' && (rising || falling) && (previous.reactanceOhm === reactanceOhm || current.reactanceOhm === reactanceOhm)) {
        let exactStart = previous.reactanceOhm === reactanceOhm ? i - 1 : i;
        while (exactStart > 0 && points[exactStart - 1].reactanceOhm === reactanceOhm) exactStart--;
        if (exactStart !== lastExactStart) {
          lastExactStart = exactStart;
          if (++count === occurrence) { frequencyHz = previous.reactanceOhm === reactanceOhm ? previous.frequencyHz : current.frequencyHz; break; }
        }
        continue;
      }
      if ((previous.reactanceOhm < reactanceOhm && reactanceOhm < current.reactanceOhm) || (current.reactanceOhm < reactanceOhm && reactanceOhm < previous.reactanceOhm)) {
        if (++count !== occurrence) continue;
        let a = Math.abs(reactanceOhm - previous.reactanceOhm);
        let b = Math.abs(current.reactanceOhm - reactanceOhm);
        if (!Number.isFinite(a + b)) {
          const scale = Math.max(Math.abs(previous.reactanceOhm), Math.abs(current.reactanceOhm), Math.abs(reactanceOhm));
          a = Math.abs(reactanceOhm / scale - previous.reactanceOhm / scale);
          b = Math.abs(current.reactanceOhm / scale - reactanceOhm / scale);
        }
        const t = a / (a + b);
        const f0 = previous.frequencyHz; const f1 = current.frequencyHz;
        const interpolated = selectors.sweep?.variation === 'lin'
          ? (1 - t) * f0 + t * f1
          : Math.exp((1 - t) * Math.log(f0) + t * Math.log(f1));
        frequencyHz = Number.isFinite(interpolated) ? interpolated : null;
        break;
      }
    }
    return { reactanceOhm, frequencyHz };
  });
  const magnitudeCrossings = selectors.magnitudeLevelsOhm?.map(magnitudeOhm => {
    let frequencyHz: number | null = null;
    let count = 0;
    let lastExactStart = -1;
    const occurrence = selectors.magnitudeCrossingOccurrence ?? 1;
    for (let i = 0; i < points.length; i++) {
      const current = points[i];
      const direction = selectors.magnitudeCrossingDirection ?? 'either';
      if (direction === 'either' && current.magnitudeOhm === magnitudeOhm) {
        if (i === 0 || points[i - 1].magnitudeOhm !== magnitudeOhm) {
          if (++count === occurrence) { frequencyHz = current.frequencyHz; break; }
        }
        continue;
      }
      if (i === 0) continue;
      const previous = points[i - 1];
      const rising = current.magnitudeOhm > previous.magnitudeOhm;
      const falling = current.magnitudeOhm < previous.magnitudeOhm;
      if ((direction === 'rising' && !rising) || (direction === 'falling' && !falling)) continue;
      if (direction !== 'either' && (rising || falling) && (previous.magnitudeOhm === magnitudeOhm || current.magnitudeOhm === magnitudeOhm)) {
        let exactStart = previous.magnitudeOhm === magnitudeOhm ? i - 1 : i;
        while (exactStart > 0 && points[exactStart - 1].magnitudeOhm === magnitudeOhm) exactStart--;
        if (exactStart !== lastExactStart) {
          lastExactStart = exactStart;
          if (++count === occurrence) { frequencyHz = previous.magnitudeOhm === magnitudeOhm ? previous.frequencyHz : current.frequencyHz; break; }
        }
        continue;
      }
      if ((previous.magnitudeOhm < magnitudeOhm && magnitudeOhm < current.magnitudeOhm) || (current.magnitudeOhm < magnitudeOhm && magnitudeOhm < previous.magnitudeOhm)) {
        if (++count !== occurrence) continue;
        const a = Math.abs(magnitudeOhm - previous.magnitudeOhm);
        const b = Math.abs(current.magnitudeOhm - magnitudeOhm);
        // The values are nonnegative, so the bracket width cannot exceed MAX_VALUE.
        const width = a + b;
        const t = a / width;
        const f0 = previous.frequencyHz; const f1 = current.frequencyHz;
        // Subnormal fractions lose precision (or underflow) before frequency multiplication.
        const weighted = (frequency: number, distance: number) => {
          const fraction = distance / width;
          if (fraction >= 2 ** -1022) return fraction * frequency;
          const ratio = frequency / width;
          if (ratio >= 2 ** -1022 && Number.isFinite(ratio)) return distance * ratio;
          // If both ratios are tiny, multiplying first can retain a normal
          // intermediate even though either division would lose precision.
          const product = distance * frequency;
          if (product >= 2 ** -1022 && Number.isFinite(product)) return product / width;
          // Scale a tiny product before division, without changing its value.
          const scale = 2 ** 512;
          const scaledFrequency = frequency * scale;
          if (Number.isFinite(scaledFrequency)) return ((distance * scaledFrequency) / width) / scale;
          return (product / width);
        };
        const interpolated = selectors.sweep?.variation === 'lin'
          ? weighted(f0, b) + weighted(f1, a)
          : Math.exp((1 - t) * Math.log(f0) + t * Math.log(f1));
        frequencyHz = Number.isFinite(interpolated) ? interpolated : null;
        break;
      }
    }
    return { magnitudeOhm, frequencyHz };
  });
  const phaseCrossings = selectors.phaseLevelsDeg?.map(phaseDeg => {
    let previous: { phase: number; frequency: number } | undefined;
    let undefinedPhase = false;
    let plateauStart: number | undefined;
    let plateauId: number | undefined;
    let lastExactId: number | undefined;
    let count = 0;
    const occurrence = selectors.phaseCrossingOccurrence ?? 1;
    for (const [index, point] of points.entries()) {
      if (point.magnitudeOhm === 0) { previous = undefined; plateauStart = undefined; plateauId = undefined; undefinedPhase = true; continue; }
      let phase = point.phaseDeg;
      if (previous) {
        phase += 360 * Math.round((previous.phase - phase) / 360);
        const rising = phase > previous.phase;
        const falling = phase < previous.phase;
        const allowed = selectors.phaseCrossingDirection === 'rising' ? rising : selectors.phaseCrossingDirection === 'falling' ? falling : true;
        if (allowed && ((previous.phase <= phaseDeg && phaseDeg <= phase) || (phase <= phaseDeg && phaseDeg <= previous.phase))) {
          const t = phase === previous.phase ? 0 : (phaseDeg - previous.phase) / (phase - previous.phase);
          const frequencyHz = selectors.sweep?.variation === 'lin'
            ? (1 - t) * previous.frequency + t * point.frequencyHz
            : Math.exp((1 - t) * Math.log(previous.frequency) + t * Math.log(point.frequencyHz));
          // Both edges of one exact-level run share an id, even across a plateau.
          const exactId = previous.phase === phaseDeg ? plateauId : phase === phaseDeg ? index : undefined;
          if (exactId === undefined || exactId !== lastExactId) {
            lastExactId = exactId;
            if (++count === occurrence) return { phaseDeg, frequencyHz: previous.phase === phaseDeg && plateauStart !== undefined ? plateauStart : Number.isFinite(frequencyHz) ? frequencyHz : null };
          }
        }
      }
      if (phase === phaseDeg && selectors.phaseCrossingDirection !== 'rising' && selectors.phaseCrossingDirection !== 'falling' && (plateauId ?? index) !== lastExactId) {
        lastExactId = plateauId ?? index;
        if (++count === occurrence) return { phaseDeg, frequencyHz: point.frequencyHz };
      }
      plateauId = phase === phaseDeg ? (plateauId ?? index) : undefined;
      plateauStart = phase === phaseDeg ? (plateauStart ?? point.frequencyHz) : undefined;
      previous = { phase, frequency: point.frequencyHz };
    }
    return { phaseDeg, frequencyHz: null, ...(undefinedPhase ? { reason: 'undefined_phase' as const } : {}) };
  });
  return { ...(phaseCrossings === undefined ? {} : { phaseCrossings }), ...(magnitudeCrossings === undefined ? {} : { magnitudeCrossings }), ...(reactanceCrossings === undefined ? {} : { reactanceCrossings }), port: selectors.port, points, summary: { min: extreme(min), max: extreme(max), resonanceHz }, ...(spots === undefined ? {} : { spots }) };
}
