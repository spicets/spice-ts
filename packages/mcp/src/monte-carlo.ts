import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { SimulationRequestV1, SpiceApiErrorV1 } from '@spice-ts/core/protocol';
import { measurementListSchema } from './measure.js';
import { overrideComponent } from './sweep.js';
import { legacyTargetKey, numericPath, numericPathKey } from './numeric-path.js';

export const MAX_MONTE_CARLO_RUNS = 1000;
type Tolerance = { element: string; sigma: number; distribution: 'gaussian' | 'uniform'; quantity?: 'path' | 'value' | 'acMagnitude' | 'sinAmplitude' | 'sinFrequency' | 'sinDelay' | 'sinDamping' | 'pulseHigh' | 'pulseWidth' | 'pulsePeriod' | 'expHigh' | 'sffmAmplitude' | 'sffmSignalFrequency' | 'sffmCarrierFrequency' | 'amCarrierAmplitude' | 'amModulationAmplitude' };
type Scalar = { value: number; unit: string };
type Statistics = { count: number; unit: string; mean: number; std: number; min: number; max: number; p5: number; p95: number };

export const monteCarloProperties = {
  runs: { type: 'integer', minimum: 1, maximum: MAX_MONTE_CARLO_RUNS },
  seed: { type: 'integer', minimum: 0, maximum: 4294967295 },
  tolerances: { type: 'array', minItems: 1, maxItems: 128, items: {
    type: 'object', additionalProperties: false, required: ['element', 'sigma', 'distribution'], properties: {
      element: { type: 'string', minLength: 1, description: 'For quantity path, ELEMENT/params/FIELD[/INDEX/FIELD] targets an existing native numeric parameter.' }, sigma: { type: 'number', minimum: 0, exclusiveMaximum: 0.5 },
      distribution: { enum: ['gaussian', 'uniform'] }, quantity: { enum: ['path', 'value', 'acMagnitude', 'sinAmplitude', 'sinFrequency', 'sinDelay', 'sinDamping', 'pulseHigh', 'pulseWidth', 'pulsePeriod', 'expHigh', 'sffmAmplitude', 'sffmSignalFrequency', 'sffmCarrierFrequency', 'amCarrierAmplitude', 'amModulationAmplitude'] },
    },
  } },
  measurements: measurementListSchema,
};

const record = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
function invalid(message: string): never {
  throw { code: 'INVALID_REQUEST', message, phase: 'validation', retryable: false, details: {} } satisfies SpiceApiErrorV1;
}

/** Literal top-level passive values and supported native source quantities. */
function nominal(request: SimulationRequestV1, element: string, quantity?: Tolerance['quantity']): number {
  if (quantity === 'acMagnitude' && request.input.format !== 'spice-ts') invalid('AC magnitude tolerances require native spice-ts JSON');
  if (quantity === 'sinAmplitude' && request.input.format !== 'spice-ts') invalid('SIN amplitude tolerances require native spice-ts JSON');
  if (quantity === 'sinFrequency' && request.input.format !== 'spice-ts') invalid('SIN frequency tolerances require native spice-ts JSON');
  if (quantity === 'sinDelay' && request.input.format !== 'spice-ts') invalid('SIN delay tolerances require native spice-ts JSON');
  if (quantity === 'sinDamping' && request.input.format !== 'spice-ts') invalid('SIN damping tolerances require native spice-ts JSON');
  if (quantity === 'pulseHigh' && request.input.format !== 'spice-ts') invalid('PULSE high tolerances require native spice-ts JSON');
  if (quantity === 'pulseWidth' && request.input.format !== 'spice-ts') invalid('PULSE width tolerances require native spice-ts JSON');
  if (quantity === 'pulsePeriod' && request.input.format !== 'spice-ts') invalid('PULSE period tolerances require native spice-ts JSON');
  if (quantity === 'expHigh' && request.input.format !== 'spice-ts') invalid('EXP high tolerances require native spice-ts JSON');
  if (quantity === 'sffmAmplitude' && request.input.format !== 'spice-ts') invalid('SFFM amplitude tolerances require native spice-ts JSON');
  if (quantity === 'sffmSignalFrequency' && request.input.format !== 'spice-ts') invalid('SFFM signal frequency tolerances require native spice-ts JSON');
  if (quantity === 'sffmCarrierFrequency' && request.input.format !== 'spice-ts') invalid('SFFM carrier frequency tolerances require native spice-ts JSON');
  if (quantity === 'amCarrierAmplitude' && request.input.format !== 'spice-ts') invalid('AM carrier amplitude tolerances require native spice-ts JSON');
  if (quantity === 'amModulationAmplitude' && request.input.format !== 'spice-ts') invalid('AM modulation amplitude tolerances require native spice-ts JSON');
  if (request.input.format === 'spice-ts') {
    const components = request.input.document?.circuit?.components;
    if (!Array.isArray(components)) invalid('Expected native circuit components');
    const matches = components.filter(c => typeof c?.name === 'string' && c.name.toLowerCase() === element.toLowerCase());
    if (matches.length !== 1) invalid(`Unknown or ambiguous top-level element: ${element}`);
    const component = matches[0];
    const type = element[0].toLowerCase();
    if (typeof component.type !== 'string' || component.type.toLowerCase() !== type) invalid(`Tolerance target ${element} must have matching component type`);
    const source = type === 'v' || type === 'i';
    if (quantity === 'amModulationAmplitude') {
      if (!source || !record(component.params) || component.params.waveform !== 'am') invalid('AM modulation amplitude tolerances require an AM voltage or current source');
      const params = component.params;
      if (['offset', 'carrierAmplitude'].some(key => typeof params[key] !== 'number' || !Number.isFinite(params[key]))
        || ['modulationAmplitude', 'modulationFrequency', 'carrierFrequency', 'delay', 'modulationPhase', 'carrierPhase', 'dc'].some(key => params[key] !== undefined && (typeof params[key] !== 'number' || !Number.isFinite(params[key])))) invalid('AM parameters must be finite numbers');
      // The native AM waveform defaults modulation amplitude to 1. Relative tolerances cannot vary zero.
      const amplitude = params.modulationAmplitude ?? 1;
      if (typeof amplitude !== 'number' || !Number.isFinite(amplitude) || amplitude <= 0) invalid('Nominal AM modulation amplitude must be positive and finite');
      return amplitude;
    }
    if (quantity === 'amCarrierAmplitude') {
      if (!source || !record(component.params) || component.params.waveform !== 'am') invalid('AM carrier amplitude tolerances require an AM voltage or current source');
      const amplitude = component.params.carrierAmplitude;
      if (typeof amplitude !== 'number' || !Number.isFinite(amplitude) || amplitude <= 0) invalid('Nominal AM carrier amplitude must be positive and finite');
      return amplitude;
    }
    if (quantity === 'sffmSignalFrequency') {
      if (!source || !record(component.params) || component.params.waveform !== 'sffm') invalid('SFFM signal frequency tolerances require an SFFM voltage or current source');
      const frequency = component.params.signalFrequency;
      if (typeof frequency !== 'number' || !Number.isFinite(frequency) || frequency <= 0) invalid('Nominal SFFM signal frequency must be positive and finite');
      return frequency;
    }
    if (quantity === 'sffmCarrierFrequency') {
      if (!source || !record(component.params) || component.params.waveform !== 'sffm') invalid('SFFM carrier frequency tolerances require an SFFM voltage or current source');
      const frequency = component.params.carrierFrequency;
      if (typeof frequency !== 'number' || !Number.isFinite(frequency) || frequency <= 0) invalid('Nominal SFFM carrier frequency must be positive and finite');
      return frequency;
    }
    if (quantity === 'sffmAmplitude') {
      if (!source || !record(component.params) || component.params.waveform !== 'sffm') invalid('SFFM amplitude tolerances require an SFFM voltage or current source');
      const amplitude = component.params.amplitude;
      if (typeof amplitude !== 'number' || !Number.isFinite(amplitude) || amplitude <= 0) invalid('Nominal SFFM amplitude must be positive and finite');
      return amplitude;
    }
    if (quantity === 'expHigh') {
      if (!source || !record(component.params) || component.params.waveform !== 'exp') invalid('EXP high tolerances require an EXP voltage or current source');
      const high = component.params.v2;
      if (typeof high !== 'number' || !Number.isFinite(high) || high <= 0) invalid('Nominal EXP high must be positive and finite');
      return high;
    }
    if (quantity === 'pulsePeriod') {
      if (!source || !record(component.params) || component.params.waveform !== 'pulse') invalid('PULSE period tolerances require a PULSE voltage or current source');
      const params = component.params;
      if (['v1', 'v2', 'delay', 'rise', 'fall', 'width'].some(key => Object.hasOwn(params, key)
        && (typeof params[key] !== 'number' || !Number.isFinite(params[key])
          || (!['v1', 'v2'].includes(key) && (params[key] as number) < 0)))) invalid('PULSE levels must be finite and timing values finite and nonnegative');
      const period = component.params.period;
      if (typeof period !== 'number' || !Number.isFinite(period) || period <= 0) invalid('Nominal PULSE period must be positive and finite');
      return period;
    }
    if (quantity === 'pulseWidth') {
      if (!source || !record(component.params) || component.params.waveform !== 'pulse') invalid('PULSE width tolerances require a PULSE voltage or current source');
      const width = component.params.width;
      if (typeof width !== 'number' || !Number.isFinite(width) || width <= 0) invalid('Nominal PULSE width must be positive and finite');
      return width;
    }
    if (quantity === 'pulseHigh') {
      if (!source || !record(component.params) || component.params.waveform !== 'pulse') invalid('PULSE high tolerances require a PULSE voltage or current source');
      const high = component.params.v2;
      if (typeof high !== 'number' || !Number.isFinite(high) || high <= 0) invalid('Nominal PULSE high must be positive and finite');
      return high;
    }
    if (quantity === 'sinDamping') {
      if (!source || !record(component.params) || component.params.waveform !== 'sin') invalid('SIN damping tolerances require a SIN voltage or current source');
      const params = component.params;
      if (['offset', 'amplitude', 'frequency'].some(key => typeof params[key] !== 'number' || !Number.isFinite(params[key]))
        || ['delay', 'phase'].some(key => params[key] !== undefined && (typeof params[key] !== 'number' || !Number.isFinite(params[key])))) invalid('SIN parameters must be finite numbers');
      const damping = params.damping;
      if (typeof damping !== 'number' || !Number.isFinite(damping) || damping <= 0) invalid('Nominal SIN damping must be positive and finite');
      return damping;
    }
    if (quantity === 'sinDelay') {
      if (!source || !record(component.params) || component.params.waveform !== 'sin') invalid('SIN delay tolerances require a SIN voltage or current source');
      const delay = component.params.delay;
      if (typeof delay !== 'number' || !Number.isFinite(delay) || delay <= 0) invalid('Nominal SIN delay must be positive and finite');
      return delay;
    }
    if (quantity === 'sinFrequency') {
      if (!source || !record(component.params) || component.params.waveform !== 'sin') invalid('SIN frequency tolerances require a SIN voltage or current source');
      const frequency = component.params.frequency;
      if (typeof frequency !== 'number' || !Number.isFinite(frequency) || frequency <= 0) invalid('Nominal SIN frequency must be positive and finite');
      return frequency;
    }
    if (quantity === 'sinAmplitude') {
      if (!source || !record(component.params) || component.params.waveform !== 'sin') invalid('SIN amplitude tolerances require a SIN voltage or current source');
      const amplitude = component.params.amplitude;
      if (typeof amplitude !== 'number' || !Number.isFinite(amplitude) || amplitude <= 0) invalid('Nominal SIN amplitude must be positive and finite');
      return amplitude;
    }
    if (quantity === 'acMagnitude') {
      if (!source || !record(component.params) || component.params.waveform !== 'ac') invalid('AC magnitude tolerances require an AC voltage or current source');
      const magnitude = component.params.magnitude;
      if (typeof magnitude !== 'number' || !Number.isFinite(magnitude) || magnitude <= 0) invalid('Nominal AC magnitude must be positive and finite');
      return magnitude;
    }
    if (source && (!record(component.params) || Object.keys(component.params).some(k => !['dc', 'waveform'].includes(k)) ||
      (component.params.waveform !== undefined && component.params.waveform !== 'dc'))) invalid('Tolerance targets require a plain DC source');
    const field = ({ r: 'resistance', c: 'capacitance', l: 'inductance', v: 'dc', i: 'dc' } as Record<string, string>)[type];
    const value = component.params?.[field];
    if (typeof value !== 'number') invalid(`Tolerance target ${element} requires a literal numeric ${field}`);
    if (!Number.isFinite(value) || (source ? value === 0 : value <= 0)) invalid(`Nominal component value for ${element} must be finite and ${source ? 'nonzero' : 'positive'}`);
    return value;
  }
  if (/^[vi]/i.test(element)) invalid('DC source tolerances require native spice-ts JSON');
  if (request.input.format !== 'spice' || typeof request.input.source !== 'string') invalid('Monte Carlo requires SPICE text or native spice-ts JSON IR');
  let depth = 0; let control = false;
  const values: string[] = [];
  const lines = request.input.source.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*\.control\b/i.test(line)) control = true;
    if (/^\s*\.endc\b/i.test(line)) { control = false; continue; }
    if (control) continue;
    if (/^\s*\.subckt\b/i.test(line)) depth++;
    if (/^\s*\.ends\b/i.test(line)) { depth--; continue; }
    const tokens = line.trim().split(/\s+/);
    if (depth !== 0 || tokens[0].toLowerCase() !== element.toLowerCase()) continue;
    if (/^\s*\+/.test(lines[i + 1] ?? '') || tokens.length !== 4) invalid('Tolerance targets require a plain R/C/L scalar card without parameters or continuations');
    values.push(tokens[3]);
  }
  if (values.length !== 1) invalid(`Unknown or ambiguous top-level element: ${element}`);
  const match = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)(meg|[tgkmunpf])?$/i.exec(values[0]);
  if (!match) invalid('Tolerance targets require literal numeric values');
  const scales: Record<string, number> = { t: 1e12, g: 1e9, meg: 1e6, k: 1e3, m: 1e-3, u: 1e-6, n: 1e-9, p: 1e-12, f: 1e-15 };
  const value = Number(match[1]) * (scales[(match[2] ?? '').toLowerCase()] ?? 1);
  if (!Number.isFinite(value) || value <= 0) invalid('Nominal component values must be finite and positive');
  return value;
}

function statistics(samples: Scalar[]): Statistics {
  const values = samples.map(s => s.value).sort((a, b) => a - b);
  const mean = values.reduce((sum, v) => sum + v / values.length, 0);
  const std = values.length === 1 ? 0 : Math.sqrt(values.reduce((sum, v) => sum + ((v - mean) / Math.sqrt(values.length - 1)) ** 2, 0));
  const percentile = (p: number): number => {
    const index = (values.length - 1) * p; const lo = Math.floor(index); const fraction = index - lo;
    return values[lo] * (1 - fraction) + values[Math.ceil(index)] * fraction;
  };
  const result = { count: values.length, unit: samples[0].unit, mean, std, min: values[0], max: values[values.length - 1], p5: percentile(0.05), p95: percentile(0.95) };
  if (!Object.values(result).every(v => typeof v !== 'number' || Number.isFinite(v))) invalid('Non-finite aggregate statistics');
  return result;
}

/** Every draw uses the original nominal; sequential requests retain the worker safety boundary. */
export async function runMonteCarlo(
  args: unknown, request: SimulationRequestV1,
  execute: (request: SimulationRequestV1, measurements: unknown[]) => Promise<CallToolResult>,
  check: () => void,
): Promise<{ runs: number; seed: number; statistics: Statistics[] }> {
  if (!record(args) || Object.keys(args).some(k => !['request', 'runs', 'seed', 'tolerances', 'measurements'].includes(k))) invalid('Invalid Monte Carlo fields');
  const { runs, seed, tolerances, measurements } = args;
  if (typeof runs !== 'number' || !Number.isSafeInteger(runs) || runs <= 0) invalid('runs must be a positive integer');
  if (runs > MAX_MONTE_CARLO_RUNS) throw { code: 'RESOURCE_LIMIT', message: 'Monte Carlo run cap exceeded', phase: 'validation', retryable: false,
    details: { limit: 'maxMonteCarloRuns', maximum: MAX_MONTE_CARLO_RUNS, actual: runs } } satisfies SpiceApiErrorV1;
  if (typeof seed !== 'number' || !Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) invalid('seed must be an unsigned 32-bit integer');
  if (!Array.isArray(tolerances) || !tolerances.length || tolerances.length > 128) invalid('Expected 1 through 128 tolerances');
  if (!Array.isArray(measurements) || !measurements.length || measurements.length > 128) invalid('Expected 1 through 128 measurements');
  const seen = new Set<string>();
  const seenLegacy = new Set<string>();
  const targets = tolerances.map(raw => {
    if (!record(raw) || Object.keys(raw).some(k => !['element', 'sigma', 'distribution', 'quantity'].includes(k))
      || typeof raw.element !== 'string' || (raw.quantity !== 'path' && !/^[RCLVI][\w.:-]*$/i.test(raw.element))
      || typeof raw.sigma !== 'number' || !Number.isFinite(raw.sigma) || raw.sigma < 0 || raw.sigma >= 0.5
      || !['gaussian', 'uniform'].includes(raw.distribution as string)
      || (raw.quantity !== undefined && raw.quantity !== 'path' && raw.quantity !== 'value' && raw.quantity !== 'acMagnitude' && raw.quantity !== 'sinAmplitude' && raw.quantity !== 'sinFrequency' && raw.quantity !== 'sinDelay' && raw.quantity !== 'sinDamping' && raw.quantity !== 'pulseHigh' && raw.quantity !== 'pulseWidth' && raw.quantity !== 'pulsePeriod' && raw.quantity !== 'expHigh' && raw.quantity !== 'sffmAmplitude' && raw.quantity !== 'sffmSignalFrequency' && raw.quantity !== 'sffmCarrierFrequency' && raw.quantity !== 'amCarrierAmplitude' && raw.quantity !== 'amModulationAmplitude')) invalid('Invalid tolerance fields');
    const tolerance = raw as Tolerance;
    const key = tolerance.quantity === 'path' ? numericPathKey(tolerance.element) : legacyTargetKey(tolerance.element, tolerance.quantity ?? 'value');
    const legacy = tolerance.quantity === 'path' ? undefined : tolerance.element.toLowerCase();
    if (seen.has(key) || (legacy !== undefined && seenLegacy.has(legacy))) invalid('Duplicate tolerance target');
    if (legacy !== undefined) seenLegacy.add(legacy);
    seen.add(key);
    const base = tolerance.quantity === 'path' ? numericPath(request, tolerance.element).nominal : nominal(request, tolerance.element, tolerance.quantity);
    return { ...tolerance, nominal: base };
  });
  // Mulberry32; open interval prevents log(0) in the Box-Muller normal draw.
  let state = seed;
  const random = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (((t ^ (t >>> 14)) >>> 0) + 0.5) / 4294967296;
  };
  const samples: Scalar[][] = measurements.map(() => []);
  for (let i = 0; i < runs; i++) {
    check();
    let changed = request;
    for (const target of targets) {
      const draw = target.distribution === 'uniform' ? Math.sqrt(3) * (2 * random() - 1)
        : Math.sqrt(-2 * Math.log(random())) * Math.cos(2 * Math.PI * random());
      // sigma is relative standard deviation: uniform draws span ±sqrt(3) sigma.
      const value = target.nominal * (1 + target.sigma * draw);
      if (!Number.isFinite(value) || (target.nominal !== 0 && (value === 0 || Math.sign(value) !== Math.sign(target.nominal)))) invalid('Perturbed component value crosses zero or is non-finite; reduce sigma');
      if (target.quantity === 'path') changed = numericPath(changed, target.element, value).request;
      else if (/^[vi]/i.test(target.element) && changed.input.format === 'spice-ts') {
        const input = changed.input;
        changed = { ...changed, input: { ...input, document: { ...input.document, circuit: { ...input.document.circuit,
          components: input.document.circuit.components.map(c => typeof c.name === 'string' && c.name.toLowerCase() === target.element.toLowerCase()
            ? { ...c, params: { ...c.params, [target.quantity === 'sffmSignalFrequency' ? 'signalFrequency' : target.quantity === 'sffmCarrierFrequency' ? 'carrierFrequency' : target.quantity === 'amModulationAmplitude' ? 'modulationAmplitude' : target.quantity === 'amCarrierAmplitude' ? 'carrierAmplitude' : target.quantity === 'acMagnitude' ? 'magnitude' : target.quantity === 'sinDamping' ? 'damping' : target.quantity === 'sinDelay' ? 'delay' : target.quantity === 'sinFrequency' ? 'frequency' : target.quantity === 'sinAmplitude' || target.quantity === 'sffmAmplitude' ? 'amplitude' : target.quantity === 'pulseWidth' ? 'width' : target.quantity === 'pulsePeriod' ? 'period' : target.quantity === 'pulseHigh' || target.quantity === 'expHigh' ? 'v2' : 'dc']: value } } : c),
        } } } };
      } else changed = overrideComponent(changed, target.element, value);
    }
    const response = await execute(changed, measurements);
    if (response.isError) throw response.structuredContent!.error;
    const reduced = response.structuredContent?.measurements;
    if (!Array.isArray(reduced) || reduced.length !== samples.length) invalid('Missing measurements');
    reduced.forEach((m, index) => {
      if (!record(m) || typeof m.value !== 'number' || !Number.isFinite(m.value) || typeof m.unit !== 'string') invalid(`Measurement ${index} failed: ${JSON.stringify(m)}`);
      if (samples[index].length && samples[index][0].unit !== m.unit) invalid('Measurement units changed between runs');
      samples[index].push({ value: m.value, unit: m.unit });
    });
    check();
  }
  return { runs, seed, statistics: samples.map(statistics) };
}
