import type { NoiseResult } from '@spice-ts/core';

export interface NoiseMetricsArgs { includeInputNoiseFlatness?: boolean; includeOutputNoiseFlatness?: boolean; includeInputNoiseCrest?: boolean; includeOutputNoiseCrest?: boolean; includeInputNoiseSpread?: boolean; includeOutputNoiseSpread?: boolean; includeInputNoiseCentroid?: boolean; includeOutputNoiseCentroid?: boolean; includeInputNoisePeak?: boolean; includeOutputNoisePeak?: boolean; includeOutputNoiseBandFractions?: boolean; includeInputNoiseBandFractions?: boolean; bandHz?: [number, number]; bandsHz?: [number, number][]; spotFrequenciesHz?: number[]; signalRms?: number; outputSignalRms?: number; outputNoisePercentiles?: number[]; inputNoisePercentiles?: number[]; outputNoiseBandwidthAtHz?: number; inputNoiseBandwidthAtHz?: number }
const positive = { type: 'number', exclusiveMinimum: 0 };
export const noiseMetricsProperties = {
  includeInputNoiseFlatness: { type: 'boolean', description: 'Include dimensionless geometric-to-arithmetic mean input-referred PSD over each sampled band, using piecewise-linear PSD in linear Hz. Not a physical analog whiteness guarantee.' },
  includeOutputNoiseFlatness: { type: 'boolean', description: 'Include dimensionless geometric-to-arithmetic mean output PSD over each sampled band, using piecewise-linear PSD in linear Hz. Not a physical analog whiteness guarantee.' },
  includeInputNoiseCrest: { type: 'boolean', description: 'Include peak input-referred PSD divided by mean input PSD for each band; a dimensionless spectral concentration, not waveform crest factor.' },
  includeOutputNoiseCrest: { type: 'boolean', description: 'Include peak output PSD divided by mean output PSD for each band; a dimensionless spectral concentration, not waveform crest factor.' },
  includeInputNoiseSpread: { type: 'boolean', description: 'Include the input-referred PSD weighted frequency standard deviation in Hz for each sampled band, not an analog bandwidth.' },
  includeOutputNoiseSpread: { type: 'boolean', description: 'Include the output PSD weighted frequency standard deviation in Hz for each sampled band, not an analog bandwidth.' },
  includeInputNoiseCentroid: { type: 'boolean', description: 'Include the input-referred PSD centroid in Hz for each band, with no extrapolation.' },
  includeOutputNoiseCentroid: { type: 'boolean', description: 'Include the output-noise PSD centroid for each band, with no extrapolation.' },
  includeInputNoiseBandFractions: { type: 'boolean', description: 'Include each bandsHz input-noise power fraction of the primary bandHz. Requires bandsHz wholly within the primary band. Overlapping bands are non-additive.' },
  includeOutputNoiseBandFractions: { type: 'boolean', description: 'Include each bandsHz output-noise power fraction of the primary bandHz. Requires bandsHz wholly within the primary band. Overlapping bands are non-additive.' },
  includeInputNoisePeak: { type: 'boolean', description: 'Include the input-referred sampled/piecewise-linear-PSD peak in the primary band; not an inferred analog resonance.' },
  includeOutputNoisePeak: { type: 'boolean', description: 'Include the sampled/piecewise-linear-PSD peak in the primary band; not an inferred analog resonance.' },
  inputNoiseBandwidthAtHz: { ...positive, maximum: Number.MAX_VALUE, description: 'Input noise reference frequency in Hz, within the simulated sweep; no extrapolation.' },
  outputNoiseBandwidthAtHz: { ...positive, maximum: Number.MAX_VALUE, description: 'Reference frequency in Hz, within the simulated sweep; no extrapolation.' },
  bandHz: { type: 'array', items: positive, minItems: 2, maxItems: 2 },
  bandsHz: { type: 'array', minItems: 1, maxItems: 16, items: { type: 'array', items: positive, minItems: 2, maxItems: 2 } },
  spotFrequenciesHz: { type: 'array', items: positive, maxItems: 128 },
  signalRms: { ...positive, maximum: Number.MAX_VALUE, description: 'Input-referred RMS signal in inputUnit (V or A).' },
  outputSignalRms: { ...positive, maximum: Number.MAX_VALUE, description: 'Output-referred RMS signal in volts.' },
  outputNoisePercentiles: { type: 'array', minItems: 1, maxItems: 32, items: { type: 'number', exclusiveMinimum: 0, exclusiveMaximum: 100 } },
  inputNoisePercentiles: { type: 'array', minItems: 1, maxItems: 32, items: { type: 'number', exclusiveMinimum: 0, exclusiveMaximum: 100 } },
};
const bandwidthProperties = {
  inputNoiseBandwidthReferenceHz: { ...positive, description: 'Input noise reference frequency in Hz.' },
  inputEquivalentNoiseBandwidthHz: { type: ['number', 'null'], minimum: 0, description: 'Integrated input noise power divided by input PSD at the reference, in Hz.' },
  inputEquivalentNoiseBandwidthReason: { enum: ['zero reference density', 'nonrepresentable bandwidth'] },
  outputNoiseBandwidthReferenceHz: { ...positive, description: 'Output noise reference frequency in Hz.' },
  outputEquivalentNoiseBandwidthHz: { type: ['number', 'null'], minimum: 0, description: 'Integrated output noise power divided by output PSD at the reference, in Hz.' },
  outputEquivalentNoiseBandwidthReason: { enum: ['zero reference density', 'nonrepresentable bandwidth'] },
};
const flatnessProperties = {
  inputNoiseFlatness: { type: ['number', 'null'], minimum: 0, maximum: 1, description: 'Geometric-to-arithmetic mean input-referred PSD over the sampled, piecewise-linear band; null for zero power.' },
  inputNoiseFlatnessReason: { const: 'zero integrated input noise' },
  outputNoiseFlatness: { type: ['number', 'null'], minimum: 0, maximum: 1, description: 'Geometric-to-arithmetic mean output PSD over the sampled, piecewise-linear band; null for zero power.' },
  outputNoiseFlatnessReason: { const: 'zero integrated output noise' },
};
const crestProperties = {
  inputNoiseSpectralCrest: { type: ['number', 'null'], minimum: 1, description: 'Peak input-referred PSD divided by mean input PSD in the selected band; null for zero noise or a nonrepresentable ratio.' },
  inputNoiseSpectralCrestReason: { enum: ['zero integrated input noise', 'nonrepresentable crest'] },
  outputNoiseSpectralCrest: { type: ['number', 'null'], minimum: 1, description: 'Peak output PSD divided by mean output PSD in the selected band; null for zero noise or a nonrepresentable ratio.' },
  outputNoiseSpectralCrestReason: { enum: ['zero integrated output noise', 'nonrepresentable crest'] },
};
const spreadProperties = {
  inputNoiseSpreadHz: { type: ['number', 'null'], minimum: 0, description: 'Input-referred PSD weighted frequency standard deviation in linear Hz; null for zero integrated input noise.' },
  inputNoiseSpreadReason: { const: 'zero integrated input noise' },
  outputNoiseSpreadHz: { type: ['number', 'null'], minimum: 0, description: 'Output PSD weighted frequency standard deviation in linear Hz; null for zero integrated output noise.' },
  outputNoiseSpreadReason: { const: 'zero integrated output noise' },
};
const centroidProperties = {
  inputNoiseCentroidHz: { type: ['number', 'null'], minimum: 0, description: 'Input-referred PSD weighted mean frequency in Hz (not input amplitude units); null when noise is zero or the centroid cannot be represented.' },
  inputNoiseCentroidReason: { enum: ['zero integrated input noise', 'nonrepresentable centroid'] },
  outputNoiseCentroidHz: { type: ['number', 'null'], minimum: 0, description: 'Output PSD weighted mean frequency in Hz; null when noise is zero or the centroid cannot be represented.' },
  outputNoiseCentroidReason: { enum: ['zero integrated output noise', 'nonrepresentable centroid'] },
};
const method = 'trapezoidal PSD integration in linear frequency; linear PSD at clipped band edges; density linear in log-frequency for spots; no extrapolation';
export const noiseMetricsOutputSchema = {
  type: 'object', additionalProperties: false,
  required: ['bandHz', 'integratedOutputNoiseVrms', 'integratedInputNoiseRms', 'inputUnit', 'spots', 'method'],
  properties: {
    ...bandwidthProperties,
    ...centroidProperties,
    ...spreadProperties,
    ...crestProperties,
    ...flatnessProperties,
    inputNoisePeak: { type: 'object', additionalProperties: false, required: ['frequencyHz', 'inputNoisePerSqrtHz'], description: 'Input-referred sampled/piecewise-linear-PSD peak in the primary band.', properties: { frequencyHz: positive, inputNoisePerSqrtHz: { type: 'number', minimum: 0 } } },
    outputNoisePeak: { type: 'object', additionalProperties: false, required: ['frequencyHz', 'outputNoiseVPerSqrtHz'], description: 'Sampled/piecewise-linear-PSD peak in the primary band, not an inferred analog resonance.', properties: { frequencyHz: positive, outputNoiseVPerSqrtHz: { type: 'number', minimum: 0 } } },
    bandHz: noiseMetricsProperties.bandHz,
    bandResults: {
      type: 'array', minItems: 1, maxItems: 16, items: {
        type: 'object', additionalProperties: false,
        required: ['bandHz', 'integratedOutputNoiseVrms', 'integratedInputNoiseRms', 'inputUnit'],
        properties: { ...bandwidthProperties, ...centroidProperties, ...spreadProperties, ...crestProperties, ...flatnessProperties, bandHz: noiseMetricsProperties.bandHz, integratedOutputNoiseVrms: { type: 'number', minimum: 0 }, integratedInputNoiseRms: { type: 'number', minimum: 0 }, inputUnit: { enum: ['V', 'A'] }, outputNoisePowerFraction: { type: ['number', 'null'], minimum: 0, description: 'Dimensionless share of primary-band output-noise power, not a percentage or RMS ratio.' }, outputNoisePowerFractionReason: { const: 'zero integrated output noise' }, inputNoisePowerFraction: { type: ['number', 'null'], minimum: 0, description: 'Dimensionless share of primary-band input-noise power, not a percentage or RMS ratio. Null for zero integrated input noise.' }, inputNoisePowerFractionReason: { const: 'zero integrated input noise' } },
      },
    },
    integratedOutputNoiseVrms: { type: 'number', minimum: 0 },
    integratedInputNoiseRms: { type: 'number', minimum: 0 },
    signalToNoiseRatioDb: { type: ['number', 'null'] },
    signalToNoiseRatioReason: { const: 'zero integrated input noise' },
    outputSignalToNoiseRatioDb: { type: ['number', 'null'], description: 'Output SNR in dB, or null when integrated output noise is zero.' },
    outputSignalToNoiseRatioReason: { const: 'zero integrated output noise' },
    inputNoisePercentileFrequencies: {
      type: 'array', minItems: 1, maxItems: 32, items: {
        type: 'object', additionalProperties: false, required: ['percent', 'frequencyHz'],
        properties: { percent: { type: 'number', exclusiveMinimum: 0, exclusiveMaximum: 100 }, frequencyHz: { type: ['number', 'null'], minimum: 0 }, reason: { const: 'zero integrated input noise' } },
      },
    },
    outputNoisePercentileFrequencies: {
      type: 'array', minItems: 1, maxItems: 32, items: {
        type: 'object', additionalProperties: false, required: ['percent', 'frequencyHz'],
        properties: { percent: { type: 'number', exclusiveMinimum: 0, exclusiveMaximum: 100 }, frequencyHz: { type: ['number', 'null'], minimum: 0 }, reason: { const: 'zero integrated output noise' } },
      },
    },
    inputUnit: { enum: ['V', 'A'] }, method: { const: method },
    spots: {
      type: 'array', maxItems: 128, items: {
        type: 'object', additionalProperties: false,
        required: ['frequencyHz', 'outputNoiseVPerSqrtHz', 'inputNoisePerSqrtHz', 'outOfRange'],
        properties: {
          frequencyHz: positive, outputNoiseVPerSqrtHz: { type: ['number', 'null'], minimum: 0 },
          inputNoisePerSqrtHz: { type: ['number', 'null'], minimum: 0 }, outOfRange: { type: 'boolean' },
        },
      },
    },
  },
};
function invalid(message: string): never {
  throw { code: 'INVALID_REQUEST', message, phase: 'validation', retryable: false, details: {} };
}
export function noiseMetricsArgs(raw: unknown): NoiseMetricsArgs {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) invalid('Expected noise metric selectors');
  const a = raw as Record<string, unknown>;
  const hz = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v > 0;
  if (('request' in a) === ('netlist' in a) || ('netlist' in a && typeof a.netlist !== 'string')) invalid('Expected exactly one netlist or protocol-v1 request');
  if (Object.keys(a).some(k => !['request', 'netlist', 'params', 'bandHz', 'bandsHz', 'spotFrequenciesHz', 'signalRms', 'outputSignalRms', 'outputNoisePercentiles', 'inputNoisePercentiles', 'outputNoiseBandwidthAtHz', 'inputNoiseBandwidthAtHz', 'includeOutputNoisePeak', 'includeInputNoisePeak', 'includeOutputNoiseBandFractions', 'includeInputNoiseBandFractions', 'includeOutputNoiseCentroid', 'includeInputNoiseCentroid', 'includeOutputNoiseSpread', 'includeInputNoiseSpread', 'includeOutputNoiseCrest', 'includeInputNoiseCrest', 'includeOutputNoiseFlatness', 'includeInputNoiseFlatness'].includes(k))
    || ('includeInputNoiseFlatness' in a && typeof a.includeInputNoiseFlatness !== 'boolean')
    || ('includeOutputNoiseFlatness' in a && typeof a.includeOutputNoiseFlatness !== 'boolean')
    || ('includeInputNoiseCrest' in a && typeof a.includeInputNoiseCrest !== 'boolean')
    || ('includeOutputNoiseCrest' in a && typeof a.includeOutputNoiseCrest !== 'boolean')
    || ('includeInputNoiseSpread' in a && typeof a.includeInputNoiseSpread !== 'boolean')
    || ('includeOutputNoiseSpread' in a && typeof a.includeOutputNoiseSpread !== 'boolean')
    || ('includeInputNoiseCentroid' in a && typeof a.includeInputNoiseCentroid !== 'boolean')
    || ('includeOutputNoiseCentroid' in a && typeof a.includeOutputNoiseCentroid !== 'boolean')
    || ('includeInputNoiseBandFractions' in a && typeof a.includeInputNoiseBandFractions !== 'boolean')
    || (a.includeInputNoiseBandFractions === true && !('bandsHz' in a))
    || ('includeOutputNoiseBandFractions' in a && typeof a.includeOutputNoiseBandFractions !== 'boolean')
    || (a.includeOutputNoiseBandFractions === true && !('bandsHz' in a))
    || ('includeInputNoisePeak' in a && typeof a.includeInputNoisePeak !== 'boolean')
    || ('includeOutputNoisePeak' in a && typeof a.includeOutputNoisePeak !== 'boolean')
    || ('outputNoiseBandwidthAtHz' in a && !hz(a.outputNoiseBandwidthAtHz))
    || ('inputNoiseBandwidthAtHz' in a && !hz(a.inputNoiseBandwidthAtHz))
    || ('signalRms' in a && !hz(a.signalRms))
    || ('outputSignalRms' in a && !hz(a.outputSignalRms))
    || ('outputNoisePercentiles' in a && (!Array.isArray(a.outputNoisePercentiles) || a.outputNoisePercentiles.length < 1 || a.outputNoisePercentiles.length > 32 || !a.outputNoisePercentiles.every(v => hz(v) && v < 100)))
    || ('inputNoisePercentiles' in a && (!Array.isArray(a.inputNoisePercentiles) || a.inputNoisePercentiles.length < 1 || a.inputNoisePercentiles.length > 32 || !a.inputNoisePercentiles.every(v => hz(v) && v < 100)))
    || (a.bandHz !== undefined && (!Array.isArray(a.bandHz) || a.bandHz.length !== 2 || !a.bandHz.every(hz) || a.bandHz[0] >= a.bandHz[1]))
    || ('bandsHz' in a && (!Array.isArray(a.bandsHz) || a.bandsHz.length < 1 || a.bandsHz.length > 16 || !a.bandsHz.every(b => Array.isArray(b) && b.length === 2 && b.every(hz) && b[0] < b[1])))
    || (a.spotFrequenciesHz !== undefined && (!Array.isArray(a.spotFrequenciesHz) || a.spotFrequenciesHz.length > 128 || !a.spotFrequenciesHz.every(hz)))) invalid('Expected positive finite signals and bandwidth reference, an increasing positive bandHz pair, 1 to 16 increasing positive bandsHz pairs, and up to 128 positive spotFrequenciesHz');
  return a as NoiseMetricsArgs;
}

export function noiseMetrics(spectrum: NoiseResult, args: NoiseMetricsArgs) {
  const f = spectrum.frequencies;
  const out = spectrum.outputNoiseDensity;
  const input = spectrum.inputNoiseDensity;
  if (!f.length || f.some((v, i) => !Number.isFinite(v) || v <= 0 || (i > 0 && v <= f[i - 1]))
    || [out, input].some(y => y.length !== f.length || y.some(v => !Number.isFinite(v) || v < 0))) invalid('Invalid noise spectrum');
  const band = args.bandHz ?? [f[0], f[f.length - 1]];
  if (band[0] < f[0] || band[1] > f[f.length - 1]) invalid('Noise band lies outside the simulated sweep');
  if (args.bandsHz?.some(b => b[0] < f[0] || b[1] > f[f.length - 1])) invalid('Noise band lies outside the simulated sweep');
  if (args.includeOutputNoiseBandFractions && (!args.bandsHz?.length || args.bandsHz.some(b => b[0] < band[0] || b[1] > band[1]))) invalid('Output noise band fractions require bandsHz wholly within the primary band');
  if (args.includeInputNoiseBandFractions && (!args.bandsHz?.length || args.bandsHz.some(b => b[0] < band[0] || b[1] > band[1]))) invalid('Input noise band fractions require bandsHz wholly within the primary band');
  if (args.outputNoiseBandwidthAtHz !== undefined && (args.outputNoiseBandwidthAtHz < f[0] || args.outputNoiseBandwidthAtHz > f[f.length - 1])) invalid('Noise bandwidth reference lies outside the simulated sweep');
  if (args.inputNoiseBandwidthAtHz !== undefined && (args.inputNoiseBandwidthAtHz < f[0] || args.inputNoiseBandwidthAtHz > f[f.length - 1])) invalid('Noise bandwidth reference lies outside the simulated sweep');
  const peakDensity = (out: number[], band: number[]) => {
    // Compare on a common scale so subnormal candidate densities do not tie by rounding.
    const scale = out.every((density, i) => density <= 2 ** -512 ||
      !((i > 0 && f[i - 1] < band[1] && f[i] >= band[0]) ||
        (i + 1 < f.length && f[i] <= band[1] && f[i + 1] > band[0]) ||
        (f[i] >= band[0] && f[i] <= band[1]))) ? 2 ** 512 : 1;
    const densityAt = (hz: number) => {
      const i = f.findIndex(value => value >= hz);
      if (f[i] === hz) return out[i] * scale;
      if (out[i - 1] === out[i]) return out[i] * scale;
      const rootSpan = Math.sqrt(f[i] - f[i - 1]);
      return Math.hypot((out[i - 1] * scale) * (Math.sqrt(f[i] - hz) / rootSpan), (out[i] * scale) * (Math.sqrt(hz - f[i - 1]) / rootSpan));
    };
    let peak = { frequencyHz: band[0], density: densityAt(band[0]) };
    for (let i = 0; i < f.length; i++) {
      if (f[i] > band[0] && f[i] < band[1] && out[i] * scale > peak.density) {
        peak = { frequencyHz: f[i], density: out[i] * scale };
      }
    }
    const lastDensity = densityAt(band[1]);
    if (lastDensity > peak.density) peak = { frequencyHz: band[1], density: lastDensity };
    return { ...peak, density: peak.density / scale };
  };
  const outputPeak = args.includeOutputNoisePeak ? peakDensity(out, band) : undefined;
  const inputPeak = args.includeInputNoisePeak ? peakDensity(input, band) : undefined;
  const integrate = (y: number[], band: number[]) => {
    let rms = 0; let nonzero = false;
    // Keep subnormal interval contributions on a common scale until after summation.
    // At this threshold even the widest finite interval cannot overflow the scaled RMS.
    const scale = y.every((density, i) => density <= 2 ** -512 ||
      !((i > 0 && f[i - 1] < band[1] && f[i] > band[0]) ||
        (i + 1 < f.length && f[i] < band[1] && f[i + 1] > band[0]))) ? 2 ** 512 : 1;
    for (let i = 1; i < f.length; i++) {
      const left = Math.max(band[0], f[i - 1]); const right = Math.min(band[1], f[i]);
      if (right <= left) continue;
      nonzero ||= y[i - 1] !== 0 || y[i] !== 0;
      if (y[i - 1] === y[i]) {
        rms = Math.hypot(rms, (y[i] * scale) * Math.sqrt(right - left));
        continue;
      }
      const span = f[i] - f[i - 1];
      // Integrate the two linear-PSD basis functions over the clipped interval.
      // Take square roots before dividing: the normalized weight itself can
      // underflow even though its square root and the final RMS are representable.
      const rootSpan = Math.sqrt(span);
      const rootWeight = (d1: number, d2: number) =>
        Math.hypot(Math.sqrt(d1) / rootSpan, Math.sqrt(d2) / rootSpan) / Math.SQRT2;
      const a = rootWeight(f[i] - left, f[i] - right);
      const b = rootWeight(left - f[i - 1], right - f[i - 1]);
      const width = Math.sqrt(right - left);
      const contribution = (density: number, weight: number) => width > 1
        ? (density * weight) * width
        : (density * width) * weight;
      rms = Math.hypot(rms, contribution(y[i - 1] * scale, a), contribution(y[i] * scale, b));
    }
    rms /= scale;
    if (rms === 0 && nonzero) invalid('Noise integration underflow');
    return rms;
  };
  const spot = (frequencyHz: number) => {
    const outOfRange = frequencyHz < f[0] || frequencyHz > f[f.length - 1];
    const at = (y: number[]) => {
      if (outOfRange) return null;
      const i = f.findIndex(hz => hz >= frequencyHz);
      if (i === 0 || f[i] === frequencyHz) return y[i];
      const t = Math.log(frequencyHz / f[i - 1]) / Math.log(f[i] / f[i - 1]);
      return y[i - 1] + t * (y[i] - y[i - 1]);
    };
    return { frequencyHz, outputNoiseVPerSqrtHz: at(out), inputNoisePerSqrtHz: at(input), outOfRange };
  };
  const spots = (args.spotFrequenciesHz ?? []).map(spot);
  const reference = args.outputNoiseBandwidthAtHz === undefined ? undefined : spot(args.outputNoiseBandwidthAtHz).outputNoiseVPerSqrtHz!;
  const bandwidth = (rms: number, selectedBand: number[]): { outputNoiseBandwidthReferenceHz?: number; outputEquivalentNoiseBandwidthHz?: number | null; outputEquivalentNoiseBandwidthReason?: string } => {
    if (reference === undefined) return {};
    // Divide amplitudes before squaring to avoid overflow/underflow of power.
    // A globally flat spectrum has an exact bandwidth equal to the band width.
    const value = out.every(density => density === reference) && reference !== 0
      ? selectedBand[1] - selectedBand[0] : (rms / reference) ** 2;
    return { outputNoiseBandwidthReferenceHz: args.outputNoiseBandwidthAtHz!,
      ...(reference === 0 ? { outputEquivalentNoiseBandwidthHz: null, outputEquivalentNoiseBandwidthReason: 'zero reference density' }
        : !Number.isFinite(value) || (value === 0 && rms !== 0) ? { outputEquivalentNoiseBandwidthHz: null, outputEquivalentNoiseBandwidthReason: 'nonrepresentable bandwidth' }
          : { outputEquivalentNoiseBandwidthHz: value }) };
  };
  const inputReference = args.inputNoiseBandwidthAtHz === undefined ? undefined : spot(args.inputNoiseBandwidthAtHz).inputNoisePerSqrtHz!;
  const inputBandwidth = (rms: number, selectedBand: number[]): { inputNoiseBandwidthReferenceHz?: number; inputEquivalentNoiseBandwidthHz?: number | null; inputEquivalentNoiseBandwidthReason?: string } => {
    if (inputReference === undefined) return {};
    const value = input.every(density => density === inputReference) && inputReference !== 0
      ? selectedBand[1] - selectedBand[0] : (rms / inputReference) ** 2;
    return { inputNoiseBandwidthReferenceHz: args.inputNoiseBandwidthAtHz!,
      ...(inputReference === 0 ? { inputEquivalentNoiseBandwidthHz: null, inputEquivalentNoiseBandwidthReason: 'zero reference density' }
        : !Number.isFinite(value) || (value === 0 && rms !== 0) ? { inputEquivalentNoiseBandwidthHz: null, inputEquivalentNoiseBandwidthReason: 'nonrepresentable bandwidth' }
          : { inputEquivalentNoiseBandwidthHz: value }) };
  };
  const integratedOutputNoiseVrms = integrate(out, band); const integratedInputNoiseRms = integrate(input, band);
  if (![integratedOutputNoiseVrms, integratedInputNoiseRms].every(Number.isFinite)) invalid('Noise integration overflow');
  const integratedPrimaryOutputNoiseVrms = integratedOutputNoiseVrms;
  const integratedPrimaryInputNoiseRms = integratedInputNoiseRms;
  const inputUnit = /^i/i.test(spectrum.inputSource) ? 'A' : 'V';
  const centroidValue = (selectedBand: number[], densities: number[]) => {
    let scale = 0;
    for (let i = 1; i < f.length; i++) {
      if (f[i - 1] < selectedBand[1] && f[i] > selectedBand[0]) scale = Math.max(scale, densities[i - 1], densities[i]);
    }
    if (scale === 0) return { value: null, reason: 'zero' };
    // Extreme ranges can underflow normalized widths or squared densities even
    // when their contribution to the first moment is significant. Integrate
    // each nonnegative linear-PSD basis in log space in that case.
    const span = selectedBand[1] - selectedBand[0];
    const extreme = f.some((hz, i) => {
      if (i === 0 || f[i - 1] >= selectedBand[1] || hz <= selectedBand[0]) return false;
      const width = (Math.min(hz, selectedBand[1]) - Math.max(f[i - 1], selectedBand[0])) / span;
      return width < 2 ** -1022 || [densities[i - 1], densities[i]].some(d =>
        d > 0 && width * (d / scale) ** 2 < 2 ** -1022);
    });
    if (extreme) {
      let logArea = -Infinity; let logMoment = -Infinity;
      const add = (x: number, y: number) => {
        if (x === -Infinity) return y;
        if (y === -Infinity) return x;
        const max = Math.max(x, y);
        return max + Math.log1p(Math.exp(Math.min(x, y) - max));
      };
      for (let i = 1; i < f.length; i++) {
        const left = Math.max(selectedBand[0], f[i - 1]); const right = Math.min(selectedBand[1], f[i]);
        if (right <= left) continue;
        const rootSpan = Math.sqrt(f[i] - f[i - 1]);
        const width = right - left;
        for (const [density, d1, d2] of [
          [densities[i - 1], f[i] - left, f[i] - right],
          [densities[i], left - f[i - 1], right - f[i - 1]],
        ]) {
          if (density === 0 || (d1 === 0 && d2 === 0)) continue;
          const rootWeight = Math.hypot(Math.sqrt(d1) / rootSpan, Math.sqrt(d2) / rootSpan) / Math.SQRT2;
          const maxDistance = Math.max(d1, d2);
          const a = d1 / maxDistance; const b = d2 / maxDistance;
          const basisMean = left + width * ((a + 2 * b) / (3 * (a + b)));
          const area = 2 * Math.log(density) + Math.log(width) + 2 * Math.log(rootWeight);
          logArea = add(logArea, area);
          logMoment = add(logMoment, area + Math.log(basisMean));
        }
      }
      const value = Math.exp(logMoment - logArea);
      if (!Number.isFinite(value) || value === 0) return { value: null, reason: 'nonrepresentable centroid' };
      return { value };
    }
    // Normalize density and frequency before integrating to avoid squaring physical units.
    let total = 0; let mean = 0;
    for (let i = 1; i < f.length; i++) {
      const left = Math.max(selectedBand[0], f[i - 1]); const right = Math.min(selectedBand[1], f[i]);
      if (right <= left) continue;
      const p = (densities[i - 1] / scale) ** 2; const q = (densities[i] / scale) ** 2;
      const at = (hz: number) => { const t = (hz - f[i - 1]) / (f[i] - f[i - 1]); return p * (1 - t) + q * t; };
      const a = at(left); const b = at(right);
      const width = (right - left) / span;
      const area = width * (a + b) / 2;
      const x = (left - selectedBand[0]) / span;
      if (area === 0) continue;
      const segmentMean = x + width * ((a + 2 * b) / (3 * (a + b)));
      const next = total + area;
      mean += (segmentMean - mean) * (area / next);
      total = next;
    }
    const value = selectedBand[0] + span * mean;
    if (!(total > 0) || !Number.isFinite(value)) return { value: null, reason: 'nonrepresentable centroid' };
    return { value };
  };
  const centroid = (selectedBand: number[]) => {
    const output = args.includeOutputNoiseCentroid ? centroidValue(selectedBand, out) : undefined;
    const referred = args.includeInputNoiseCentroid ? centroidValue(selectedBand, input) : undefined;
    return {
      ...(output === undefined ? {} : { outputNoiseCentroidHz: output.value, ...(output.reason ? { outputNoiseCentroidReason: output.reason === 'zero' ? 'zero integrated output noise' : output.reason } : {}) }),
      ...(referred === undefined ? {} : { inputNoiseCentroidHz: referred.value, ...(referred.reason ? { inputNoiseCentroidReason: referred.reason === 'zero' ? 'zero integrated input noise' : referred.reason } : {}) }),
    };
  };
  const spreadValue = (selectedBand: number[], densities: number[]) => {
    let scale = 0;
    for (let i = 1; i < f.length; i++) {
      if (f[i - 1] < selectedBand[1] && f[i] > selectedBand[0]) scale = Math.max(scale, densities[i - 1], densities[i]);
    }
    if (scale === 0) return null;
    // Accumulate endpoint basis functions separately in log-power space. A tiny
    // power fraction can still have a representable frequency-weighted spread.
    let logWeight = -Infinity; let mean = 0; let deviation = 0;
    for (let i = 1; i < f.length; i++) {
      const left = Math.max(selectedBand[0], f[i - 1]); const right = Math.min(selectedBand[1], f[i]);
      if (right <= left) continue;
      const width = right - left; const rootSpan = Math.sqrt(f[i] - f[i - 1]);
      for (const [density, d1, d2] of [
        [densities[i - 1], f[i] - left, f[i] - right],
        [densities[i], left - f[i - 1], right - f[i - 1]],
      ]) {
        if (density === 0 || (d1 === 0 && d2 === 0)) continue;
        const rootWeight = Math.hypot(Math.sqrt(d1) / rootSpan, Math.sqrt(d2) / rootSpan) / Math.SQRT2;
        const maxDistance = Math.max(d1, d2); const a = d1 / maxDistance; const b = d2 / maxDistance;
        const ratio = b / (a + b);
        const segmentMean = (left - selectedBand[0]) + width * ((1 + ratio) / 3);
        const segmentDeviation = width * Math.sqrt(1 / 18 + ratio * (1 - ratio) / 9);
        const segmentLogWeight = 2 * Math.log(density) + Math.log(width) + 2 * Math.log(rootWeight);
        if (logWeight === -Infinity) {
          logWeight = segmentLogWeight; mean = segmentMean; deviation = segmentDeviation;
          continue;
        }
        const maxLog = Math.max(logWeight, segmentLogWeight);
        const nextLog = maxLog + Math.log1p(Math.exp(Math.min(logWeight, segmentLogWeight) - maxLog));
        const rootRetained = Math.exp((logWeight - nextLog) / 2);
        const rootIncoming = Math.exp((segmentLogWeight - nextLog) / 2);
        const delta = segmentMean - mean;
        // A normalized root weight can underflow even when its product with
        // a large frequency distance is representable.
        const weighted = (distance: number, logFactor: number) => {
          if (distance === 0) return 0;
          return logFactor < -300
            ? Math.exp(Math.log(Math.abs(distance)) + logFactor)
            : Math.abs(distance) * Math.exp(logFactor);
        };
        const retainedLog = (logWeight - nextLog) / 2;
        const incomingLog = (segmentLogWeight - nextLog) / 2;
        deviation = Math.hypot(weighted(deviation, retainedLog), weighted(segmentDeviation, incomingLog), weighted(delta, retainedLog + incomingLog));
        mean = rootIncoming > rootRetained ? segmentMean - delta * rootRetained * rootRetained : mean + delta * rootIncoming * rootIncoming;
        logWeight = nextLog;
      }
    }
    return deviation;
  };
  const spread = (selectedBand: number[]) => {
    const output = args.includeOutputNoiseSpread ? spreadValue(selectedBand, out) : undefined;
    const referred = args.includeInputNoiseSpread ? spreadValue(selectedBand, input) : undefined;
    return {
      ...(output === undefined ? {} : { outputNoiseSpreadHz: output, ...(output === null ? { outputNoiseSpreadReason: 'zero integrated output noise' } : {}) }),
      ...(referred === undefined ? {} : { inputNoiseSpreadHz: referred, ...(referred === null ? { inputNoiseSpreadReason: 'zero integrated input noise' } : {}) }),
    };
  };
  // NoiseResult holds amplitudes. Integrate their piecewise-linear squared PSD,
  // using log-sum-exp to avoid overflow and scale dependence at extreme levels.
  const flatnessValue = (selectedBand: number[], rms: number, densities: number[]): number | null => {
    const width = selectedBand[1] - selectedBand[0];
    if (!(width > 0) || !Number.isFinite(width)) invalid('Invalid flatness band');
    if (rms === 0) return null;
    const scale = densities.reduce((max, value) => Math.max(max, value), 0);
    const logDensity = (value: number) => {
      if (value === 0) return -Infinity;
      const ratio = value / scale;
      return 2 * (ratio > 0 ? Math.log(ratio) : Math.log(value) - Math.log(scale));
    };
    const add = (a: number, b: number) => {
      if (a === -Infinity) return b;
      if (b === -Infinity) return a;
      const high = Math.max(a, b);
      return high + Math.log1p(Math.exp(Math.min(a, b) - high));
    };
    const mix = (a: number, b: number, left: number, right: number, span: number) => add(
      right === 0 ? -Infinity : a + Math.log(right) - Math.log(span),
      left === 0 ? -Infinity : b + Math.log(left) - Math.log(span),
    );
    let geometricLog = 0; let arithmeticLog = -Infinity; let zeroInterval = false;
    for (let i = 1; i < f.length; i++) {
      const left = Math.max(selectedBand[0], f[i - 1]); const right = Math.min(selectedBand[1], f[i]);
      if (right <= left) continue;
      const span = f[i] - f[i - 1];
      const a = logDensity(densities[i - 1]); const b = logDensity(densities[i]);
      const l = mix(a, b, left - f[i - 1], f[i] - left, span);
      const r = mix(a, b, right - f[i - 1], f[i] - right, span);
      const weight = (right - left) / width;
      if (!(weight > 0) || !Number.isFinite(weight)) invalid('Flatness interval unrepresentable');
      if (l === -Infinity && r === -Infinity) { zeroInterval = true; continue; }
      const high = Math.max(l, r); const low = Math.min(l, r);
      const delta = low - high;
      const d = -Math.expm1(delta);
      const correction = d === 0 ? 0 : d < 1e-4 ? -d / 2 - d * d / 6 - d * d * d / 12
        : d === 1 ? -1 : -1 - (1 - d) * Math.log1p(-d) / d;
      geometricLog += weight * (high + correction);
      arithmeticLog = add(arithmeticLog, Math.log(weight) + add(l, r) - Math.LN2);
    }
    if (zeroInterval) return 0;
    const value = Math.exp(geometricLog - arithmeticLog);
    if (!(value > 0) || !Number.isFinite(value) || value > 1 + 16 * Number.EPSILON) invalid('Flatness is unrepresentable');
    return Math.min(1, value);
  };
  const flatness = (selectedBand: number[], rms: number): { outputNoiseFlatness?: number | null; outputNoiseFlatnessReason?: 'zero integrated output noise' } => {
    if (!args.includeOutputNoiseFlatness) return {};
    const value = flatnessValue(selectedBand, rms, out);
    return value === null ? { outputNoiseFlatness: null, outputNoiseFlatnessReason: 'zero integrated output noise' as const } : { outputNoiseFlatness: value };
  };
  const inputFlatness = (selectedBand: number[], rms: number): { inputNoiseFlatness?: number | null; inputNoiseFlatnessReason?: 'zero integrated input noise' } => {
    if (!args.includeInputNoiseFlatness) return {};
    const value = flatnessValue(selectedBand, rms, input);
    return value === null ? { inputNoiseFlatness: null, inputNoiseFlatnessReason: 'zero integrated input noise' as const } : { inputNoiseFlatness: value };
  };
  const crestValue = (selectedBand: number[], rms: number, densities: number[]) => {
    const peak = peakDensity(densities, selectedBand).density;
    const rootWidth = Math.sqrt(selectedBand[1] - selectedBand[0]);
    // Divide amplitudes before squaring, avoiding physical PSD overflow/underflow.
    let ratio = (peak / rms) * rootWidth;
    if (!(ratio > 0) || !Number.isFinite(ratio)) ratio = peak * (rootWidth / rms);
    if (!(ratio > 0) || !Number.isFinite(ratio)) ratio = Math.exp(Math.log(peak) + Math.log(rootWidth) - Math.log(rms));
    const value = ratio * ratio;
    return value;
  };
  const crest = (selectedBand: number[], rms: number): { outputNoiseSpectralCrest?: number | null; outputNoiseSpectralCrestReason?: string } => {
    if (!args.includeOutputNoiseCrest) return {};
    if (rms === 0) return { outputNoiseSpectralCrest: null, outputNoiseSpectralCrestReason: 'zero integrated output noise' };
    const value = crestValue(selectedBand, rms, out);
    return Number.isFinite(value)
      ? { outputNoiseSpectralCrest: Math.max(1, value) }
      : { outputNoiseSpectralCrest: null, outputNoiseSpectralCrestReason: 'nonrepresentable crest' };
  };
  const inputCrest = (selectedBand: number[], rms: number): { inputNoiseSpectralCrest?: number | null; inputNoiseSpectralCrestReason?: string } => {
    if (!args.includeInputNoiseCrest) return {};
    if (rms === 0) return { inputNoiseSpectralCrest: null, inputNoiseSpectralCrestReason: 'zero integrated input noise' };
    // A flat PSD has exactly unit crest, independent of rounding in RMS integration.
    const active = input.filter((_, i) => (i > 0 && f[i - 1] < selectedBand[1] && f[i] > selectedBand[0]) ||
      (i + 1 < f.length && f[i] < selectedBand[1] && f[i + 1] > selectedBand[0]));
    const value = active.every(density => density === active[0]) ? 1 : crestValue(selectedBand, rms, input);
    return Number.isFinite(value) && value >= 1
      ? { inputNoiseSpectralCrest: value }
      : { inputNoiseSpectralCrest: null, inputNoiseSpectralCrestReason: 'nonrepresentable crest' };
  };
  const bandResults = args.bandsHz?.map(bandHz => {
    const integratedOutputNoiseVrms = integrate(out, bandHz); const integratedInputNoiseRms = integrate(input, bandHz);
    if (![integratedOutputNoiseVrms, integratedInputNoiseRms].every(Number.isFinite)) invalid('Noise integration overflow');
    // Divide before squaring: individual powers can overflow or underflow even when their ratio is representable.
    const fraction: { outputNoisePowerFraction?: number | null; outputNoisePowerFractionReason?: string } = !args.includeOutputNoiseBandFractions ? {}
      : integratedPrimaryOutputNoiseVrms === 0 ? { outputNoisePowerFraction: null, outputNoisePowerFractionReason: 'zero integrated output noise' }
        : { outputNoisePowerFraction: (integratedOutputNoiseVrms / integratedPrimaryOutputNoiseVrms) ** 2 };
    const inputFraction: { inputNoisePowerFraction?: number | null; inputNoisePowerFractionReason?: string } = !args.includeInputNoiseBandFractions ? {}
      : integratedPrimaryInputNoiseRms === 0 ? { inputNoisePowerFraction: null, inputNoisePowerFractionReason: 'zero integrated input noise' }
        : { inputNoisePowerFraction: (integratedInputNoiseRms / integratedPrimaryInputNoiseRms) ** 2 };
    return { bandHz, integratedOutputNoiseVrms, integratedInputNoiseRms, inputUnit, ...bandwidth(integratedOutputNoiseVrms, bandHz), ...inputBandwidth(integratedInputNoiseRms, bandHz),
      ...fraction, ...inputFraction, ...flatness(bandHz, integratedOutputNoiseVrms), ...inputFlatness(bandHz, integratedInputNoiseRms), ...centroid(bandHz), ...spread(bandHz), ...crest(bandHz, integratedOutputNoiseVrms), ...inputCrest(bandHz, integratedInputNoiseRms) };
  });
  const calculatePercentiles = (densities: number[], rms: number, requested: number[] | undefined, reason: string) => {
    const percentileScale = densities.every((density, i) => density <= 2 ** -512 ||
      !((i > 0 && f[i - 1] < band[1] && f[i] > band[0]) ||
        (i + 1 < f.length && f[i] < band[1] && f[i + 1] > band[0]))) ? 2 ** 512 : 1;
    return requested?.map(percent => {
      if (rms === 0) return { percent, frequencyHz: null, reason };
      // Scale tiny-percentile segment powers before squaring so a segment can
      // remain comparable even when its normalized power would underflow.
      const tiny = percent < 1e-300;
      const targetScale = tiny ? 2 ** 512 : 1;
      const rootTargetScale = tiny ? 2 ** 256 : 1;
      // Normalize by the integrated RMS. Segment power is evaluated as a ratio,
      // keeping both very small and very large densities representable.
      const powers: { left: number; right: number; a: number; b: number; power: number }[] = [];
      for (let i = 1; i < f.length; i++) {
        const left = Math.max(band[0], f[i - 1]); const right = Math.min(band[1], f[i]);
        if (right <= left) continue;
        const rootSpan = Math.sqrt(f[i] - f[i - 1]);
        // Square-root the interpolation weights before division, as in integration:
        // the PSD fraction itself may underflow while its density is representable.
        // Include the root width before the edge density can underflow. Scale
        // tiny endpoint densities as in integration to retain subnormal power.
        const width = Math.sqrt(right - left);
        // Each edge contributes half its power to the trapezoid. Apply this
        // factor before a wide interval can overflow an otherwise finite RMS.
        const contribution = (density: number, weight: number) => width > 1
          ? ((density * percentileScale) * weight) * (width / Math.SQRT2)
          : ((density * percentileScale) * width) * weight;
        const edgeDensity = (hz: number) => {
          const edge = Math.hypot(
            contribution(densities[i - 1], Math.sqrt(f[i] - hz) / rootSpan),
            contribution(densities[i], Math.sqrt(hz - f[i - 1]) / rootSpan),
          );
          return width > 1 ? edge : edge / Math.SQRT2;
        };
        const d0 = edgeDensity(left); const d1 = edgeDensity(right);
        const scale = Math.max(d0, d1);
        const a = scale === 0 ? 0 : (d0 / scale) ** 2;
        const b = scale === 0 ? 0 : (d1 / scale) ** 2;
        const rootPower = (scale / (rms * percentileScale)) * Math.sqrt(a + b);
        const power = (rootPower * rootTargetScale) ** 2;
        powers.push({ left, right, a, b, power });
      }
      const total = powers.reduce((sum, segment) => sum + segment.power / targetScale, 0);
      if (!(total > 0) || !Number.isFinite(total)) invalid('Noise percentile integration overflow or underflow');
      // Keep subnormal percentages scaled until the frequency displacement is
      // computed; percent / 100 and the segment fraction can both underflow.
      let target = total * ((percent * targetScale) / 100);
      for (const segment of powers) {
        if (segment.power === 0) continue;
        if (target > segment.power) { target -= segment.power; continue; }
        if (tiny && target > 0) {
          const logFraction = Math.log(target) - Math.log(segment.power);
          const root = Math.hypot(Math.sqrt(Math.max(0, 1 - Math.exp(logFraction))) * segment.a, Math.exp(logFraction / 2) * segment.b);
          const logPosition = logFraction + Math.log(segment.a + segment.b) - Math.log(segment.a + root);
          const offset = Math.exp(Math.log(segment.right - segment.left) + logPosition);
          return { percent, frequencyHz: Math.min(segment.right, segment.left + offset) };
        }
        const fraction = Math.max(0, Math.min(1, target / segment.power));
        const root = Math.hypot(Math.sqrt(1 - fraction) * segment.a, Math.sqrt(fraction) * segment.b);
        const position = fraction === 0 ? 0 : fraction * (segment.a + segment.b) / (segment.a + root);
        return { percent, frequencyHz: segment.left + (segment.right - segment.left) * Math.min(1, position) };
      }
      return { percent, frequencyHz: powers.filter(segment => segment.power > 0).at(-1)!.right };
    });
  };
  const percentiles = calculatePercentiles(out, integratedOutputNoiseVrms, args.outputNoisePercentiles, 'zero integrated output noise');
  const inputPercentiles = calculatePercentiles(input, integratedInputNoiseRms, args.inputNoisePercentiles, 'zero integrated input noise');
  return { bandHz: band, integratedOutputNoiseVrms, integratedInputNoiseRms, inputUnit, spots, method, ...flatness(band, integratedOutputNoiseVrms), ...inputFlatness(band, integratedInputNoiseRms), ...centroid(band), ...spread(band), ...crest(band, integratedOutputNoiseVrms), ...inputCrest(band, integratedInputNoiseRms), ...bandwidth(integratedOutputNoiseVrms, band), ...inputBandwidth(integratedInputNoiseRms, band),
    ...(outputPeak === undefined ? {} : { outputNoisePeak: { frequencyHz: outputPeak.frequencyHz, outputNoiseVPerSqrtHz: outputPeak.density } }),
    ...(inputPeak === undefined ? {} : { inputNoisePeak: { frequencyHz: inputPeak.frequencyHz, inputNoisePerSqrtHz: inputPeak.density } }),
    ...(bandResults === undefined ? {} : { bandResults }),
    ...(percentiles === undefined ? {} : { outputNoisePercentileFrequencies: percentiles }),
    ...(inputPercentiles === undefined ? {} : { inputNoisePercentileFrequencies: inputPercentiles }),
    ...(args.signalRms === undefined ? {} : integratedInputNoiseRms === 0
      ? { signalToNoiseRatioDb: null, signalToNoiseRatioReason: 'zero integrated input noise' }
      : { signalToNoiseRatioDb: 20 * (Math.log10(args.signalRms) - Math.log10(integratedInputNoiseRms)) }),
    ...(args.outputSignalRms === undefined ? {} : integratedOutputNoiseVrms === 0
      ? { outputSignalToNoiseRatioDb: null, outputSignalToNoiseRatioReason: 'zero integrated output noise' }
      : { outputSignalToNoiseRatioDb: 20 * (Math.log10(args.outputSignalRms) - Math.log10(integratedOutputNoiseVrms)) }),
  };
}
