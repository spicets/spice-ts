import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { SimulationRequestV1, SimulationResultV1, SpiceApiErrorV1 } from '@spice-ts/core/protocol';
import { measureResult, measurementListSchema } from './measure.js';
import { overrideParameters } from './params.js';
import { overrideComponent } from './sweep.js';
import { legacyTargetKey, numericPath, numericPathKey } from './numeric-path.js';

export type Evaluation = { params: Record<string, number>; value: number; error: number };
type Parameter = { name: string; min: number; max: number; kind?: 'path' | 'param' | 'component' | 'source' | 'ac-source' | 'sin-source' | 'sffm-source' | 'sffm-carrier-frequency' | 'sffm-signal-frequency' | 'sffm-modulation-index' | 'sffm-delay' | 'pwl-delay' | 'am-source' | 'am-modulation' | 'am-delay' | 'am-carrier-frequency' | 'am-modulation-frequency' | 'am-carrier-phase' | 'am-modulation-phase' | 'sin-frequency' | 'sin-delay' | 'sin-damping' | 'sin-phase' | 'pulse-width' | 'pulse-period' | 'exp-tau1' | 'exp-tau2' };

export const optimizeProperties = {
  parameters: { type: 'array', minItems: 1, maxItems: 3, items: {
    type: 'object', required: ['name', 'min', 'max'], additionalProperties: false,
    properties: { name: { type: 'string', minLength: 1 }, kind: { type: 'string', enum: ['path', 'param', 'component', 'source', 'ac-source', 'sin-source', 'sffm-source', 'sffm-carrier-frequency', 'sffm-signal-frequency', 'sffm-modulation-index', 'sffm-delay', 'pwl-delay', 'am-source', 'am-modulation', 'am-delay', 'am-carrier-frequency', 'am-modulation-frequency', 'am-carrier-phase', 'am-modulation-phase', 'sin-frequency', 'sin-delay', 'sin-damping', 'sin-phase', 'pulse-width', 'pulse-period', 'exp-tau1', 'exp-tau2'], default: 'param', description: 'path uses ELEMENT/params/FIELD[/INDEX/FIELD] for existing native numeric parameters; source optimizes DC; ac-source optimizes AC magnitude; sin-source optimizes SIN amplitude; sffm-source optimizes SFFM amplitude; sffm-carrier-frequency optimizes SFFM carrier frequency; sffm-signal-frequency optimizes SFFM modulation signal frequency; sffm-modulation-index optimizes SFFM modulation index; sffm-delay optimizes SFFM delay; pwl-delay optimizes PWL delay; am-source optimizes AM carrier amplitude; am-modulation optimizes AM modulation amplitude; am-delay optimizes AM delay; am-carrier-frequency and am-modulation-frequency optimize AM frequencies; am-carrier-phase and am-modulation-phase optimize AM phases in degrees; sin-frequency optimizes SIN frequency; sin-delay optimizes SIN delay; sin-damping optimizes SIN damping; sin-phase optimizes SIN phase in degrees; pulse-width optimizes PULSE width; pulse-period optimizes PULSE period; exp-tau1 and exp-tau2 optimize EXP rise and fall time constants on a native voltage or current source. AC magnitude, SIN and SFFM amplitude, SFFM modulation index and delay, AM carrier and modulation amplitudes, AM delay, PWL delay, SIN delay and damping, and PULSE width bounds must be finite and nonnegative; SIN frequency, SFFM carrier and signal frequencies, AM carrier and modulation frequencies, PULSE period, and EXP tau1/tau2 bounds must be finite and positive; SIN and AM phase bounds may be signed and must be finite. Source names are case-insensitive.' }, min: { type: 'number' }, max: { type: 'number' } },
  } },
  objective: measurementListSchema.items,
  target: { type: 'number' },
  tolerance: { type: 'number', exclusiveMinimum: 0, description: 'Absolute tolerance; defaults to max(abs(target) * 0.001, 1e-9).' },
  maxEvaluations: { type: 'integer', minimum: 1, maximum: 100, default: 40 },
};

const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
function validPwl(params: Record<string, unknown>): boolean {
  const points = params.points;
  if (params.waveform !== 'pwl' || !Array.isArray(points) || points.length < 1 || points.length > 1024 ||
    Object.keys(params).some(k => !['waveform', 'points', 'delay', 'repeat', 'dc'].includes(k)) ||
    (params.dc !== undefined && !finite(params.dc)) ||
    (params.delay !== undefined && (!finite(params.delay) || params.delay < 0)) ||
    points.some((point: unknown, i: number) => !record(point) || Object.keys(point).some(k => !['time', 'value'].includes(k)) ||
      !finite(point.time) || point.time < 0 || !finite(point.value) || (i > 0 && point.time < points[i - 1].time))) return false;
  return params.repeat === undefined || (finite(params.repeat) && params.repeat >= 0 &&
    params.repeat < points[points.length - 1].time && points.some(point => point.time === params.repeat));
}
function invalid(message: string): never {
  throw { code: 'INVALID_REQUEST', message, phase: 'validation', retryable: false, details: {} } satisfies SpiceApiErrorV1;
}

function overrideSource(request: SimulationRequestV1, name: string, value: number, kind: 'source' | 'ac-source' | 'sin-source' | 'sffm-source' | 'sffm-carrier-frequency' | 'sffm-signal-frequency' | 'sffm-modulation-index' | 'sffm-delay' | 'pwl-delay' | 'am-source' | 'am-modulation' | 'am-delay' | 'am-carrier-frequency' | 'am-modulation-frequency' | 'am-carrier-phase' | 'am-modulation-phase' | 'sin-frequency' | 'sin-delay' | 'sin-damping' | 'sin-phase' | 'pulse-width' | 'pulse-period' | 'exp-tau1' | 'exp-tau2'): SimulationRequestV1 {
  const input = request.input;
  if (input.format !== 'spice-ts') invalid('Source optimization requires native spice-ts JSON input');
  const components = input.document?.circuit?.components;
  if (!Array.isArray(components) || components.some(c => !record(c))) invalid('Expected native circuit components');
  const matches = components.filter(c => typeof c.name === 'string' && c.name.toLowerCase() === name.toLowerCase());
  const target = matches[0];
  if (matches.length !== 1 || typeof target.type !== 'string' || !['V', 'I'].includes(target.type.toUpperCase()) ||
    !record(target.params) || (kind === 'sin-source' || kind === 'sin-frequency' || kind === 'sin-delay' || kind === 'sin-damping' || kind === 'sin-phase'
      ? target.params.waveform !== 'sin' || !finite(target.params.offset) || !finite(target.params.amplitude) || target.params.amplitude < 0 ||
        !finite(target.params.frequency) || target.params.frequency <= 0 ||
        (target.params.delay !== undefined && (!finite(target.params.delay) || target.params.delay < 0)) ||
        (target.params.damping !== undefined && (!finite(target.params.damping) || target.params.damping < 0)) ||
        (target.params.phase !== undefined && !finite(target.params.phase)) ||
        Object.keys(target.params).some(k => !['waveform', 'offset', 'amplitude', 'frequency', 'delay', 'damping', 'phase'].includes(k))
      : (kind === 'am-source' || kind === 'am-modulation' || kind === 'am-delay' || kind === 'am-carrier-frequency' || kind === 'am-modulation-frequency' || kind === 'am-carrier-phase' || kind === 'am-modulation-phase')
      ? target.params.waveform !== 'am' || !finite(target.params.offset) || !finite(target.params.carrierAmplitude) ||
        ['modulationAmplitude', 'modulationFrequency', 'carrierFrequency', 'delay', 'modulationPhase', 'carrierPhase', 'dc'].some(k => target.params[k] !== undefined && !finite(target.params[k])) ||
        Object.keys(target.params).some(k => !['waveform', 'offset', 'carrierAmplitude', 'modulationAmplitude', 'modulationFrequency', 'carrierFrequency', 'delay', 'modulationPhase', 'carrierPhase', 'dc'].includes(k))
      : (kind === 'sffm-source' || kind === 'sffm-carrier-frequency' || kind === 'sffm-signal-frequency' || kind === 'sffm-modulation-index' || kind === 'sffm-delay')
      ? target.params.waveform !== 'sffm' || !finite(target.params.offset) || !finite(target.params.amplitude) || target.params.amplitude < 0 ||
        ['carrierFrequency', 'signalFrequency'].some(k => target.params[k] !== undefined && (!finite(target.params[k]) || (target.params[k] as number) <= 0)) ||
        ['modulationIndex', 'delay'].some(k => target.params[k] !== undefined && (!finite(target.params[k]) || (target.params[k] as number) < 0)) ||
        ['signalPhase', 'carrierPhase', 'dc'].some(k => target.params[k] !== undefined && !finite(target.params[k])) ||
        Object.keys(target.params).some(k => !['waveform', 'offset', 'amplitude', 'carrierFrequency', 'signalFrequency', 'modulationIndex', 'delay', 'signalPhase', 'carrierPhase', 'dc'].includes(k))
      : kind === 'pwl-delay' ? !validPwl(target.params)
      : kind === 'exp-tau1' || kind === 'exp-tau2'
      ? target.params.waveform !== 'exp' || !finite(target.params.v1) || !finite(target.params.v2) ||
        ['dc', 'td1', 'tau1', 'td2', 'tau2'].some(k => target.params[k] !== undefined && !finite(target.params[k])) ||
        Object.keys(target.params).some(k => !['waveform', 'dc', 'v1', 'v2', 'td1', 'tau1', 'td2', 'tau2'].includes(k))
      : kind === 'pulse-width' || kind === 'pulse-period'
      ? target.params.waveform !== 'pulse' || !finite(target.params.v1) || !finite(target.params.v2) ||
        ['delay', 'rise', 'fall', 'width', 'period'].some(k => target.params[k] !== undefined && (!finite(target.params[k]) || (target.params[k] as number) < 0)) ||
        (kind === 'pulse-period' && target.params.dc !== undefined && !finite(target.params.dc)) ||
        Object.keys(target.params).some(k => !['waveform', 'v1', 'v2', 'delay', 'rise', 'fall', 'width', 'period', ...(kind === 'pulse-period' ? ['dc'] : [])].includes(k))
      : kind === 'ac-source'
      ? target.params.waveform !== 'ac' || !finite(target.params.magnitude) || target.params.magnitude < 0 ||
        (target.params.dc !== undefined && !finite(target.params.dc)) || (target.params.phase !== undefined && !finite(target.params.phase))
      : !finite(target.params.dc) || (target.params.waveform !== undefined && target.params.waveform !== 'dc')) ||
    target.params.distortionF1 !== undefined || target.params.distortionF2 !== undefined) invalid(`Expected exactly one valid top-level ${kind} voltage or current source`);
  return { ...request, input: { ...input, document: { ...input.document, circuit: { ...input.document.circuit,
    components: components.map(c => c === target ? { ...c, params: { ...c.params, [kind === 'sffm-modulation-index' ? 'modulationIndex' : kind === 'sffm-signal-frequency' ? 'signalFrequency' : kind === 'sffm-carrier-frequency' || kind === 'am-carrier-frequency' ? 'carrierFrequency' : kind === 'am-carrier-phase' ? 'carrierPhase' : kind === 'am-modulation-phase' ? 'modulationPhase' : kind === 'am-modulation-frequency' ? 'modulationFrequency' : kind === 'am-modulation' ? 'modulationAmplitude' : kind === 'am-source' ? 'carrierAmplitude' : kind === 'exp-tau1' ? 'tau1' : kind === 'exp-tau2' ? 'tau2' : kind === 'pulse-width' ? 'width' : kind === 'pulse-period' ? 'period' : kind === 'sin-phase' ? 'phase' : kind === 'sin-damping' ? 'damping' : kind === 'sin-delay' || kind === 'am-delay' || kind === 'sffm-delay' || kind === 'pwl-delay' ? 'delay' : kind === 'sin-frequency' ? 'frequency' : (kind === 'sin-source' || kind === 'sffm-source') ? 'amplitude' : kind === 'ac-source' ? 'magnitude' : 'dc']: value } } : c),
  } } } };
}

/** Deterministic, sequential scalar optimization with one shared simulation budget. */
export async function runOptimize(
  args: unknown,
  request: SimulationRequestV1,
  execute: (request: SimulationRequestV1, measurements: unknown) => Promise<CallToolResult>,
  check: (history: Evaluation[]) => void,
): Promise<object> {
  if (!record(args) || Object.keys(args).some(key => !['request', 'parameters', 'objective', 'target', 'tolerance', 'maxEvaluations'].includes(key))) invalid('Invalid optimize fields');
  if (!Array.isArray(args.parameters) || args.parameters.length < 1 || args.parameters.length > 3) invalid('Expected 1 through 3 parameters');
  for (const p of args.parameters) {
    if (!record(p) || Object.keys(p).some(key => !['name', 'kind', 'min', 'max'].includes(key))
      || typeof p.name !== 'string'
      || !(p.kind === 'path' ? /^.+\/params\/.+$/ : p.kind === 'component' || p.kind === 'source' || p.kind === 'ac-source' || p.kind === 'sin-source' || p.kind === 'sffm-source' || p.kind === 'sffm-carrier-frequency' || p.kind === 'sffm-signal-frequency' || p.kind === 'sffm-modulation-index' || p.kind === 'sffm-delay' || p.kind === 'pwl-delay' || p.kind === 'am-source' || p.kind === 'am-modulation' || p.kind === 'am-delay' || p.kind === 'am-carrier-frequency' || p.kind === 'am-modulation-frequency' || p.kind === 'am-carrier-phase' || p.kind === 'am-modulation-phase' || p.kind === 'sin-frequency' || p.kind === 'sin-delay' || p.kind === 'sin-damping' || p.kind === 'sin-phase' || p.kind === 'pulse-width' || p.kind === 'pulse-period' || p.kind === 'exp-tau1' || p.kind === 'exp-tau2' ? /^[A-Za-z_][\w.:-]*$/ : /^[A-Za-z_]\w*$/).test(p.name)
      || (p.kind !== undefined && p.kind !== 'path' && p.kind !== 'param' && p.kind !== 'component' && p.kind !== 'source' && p.kind !== 'ac-source' && p.kind !== 'sin-source' && p.kind !== 'sffm-source' && p.kind !== 'sffm-carrier-frequency' && p.kind !== 'sffm-signal-frequency' && p.kind !== 'sffm-modulation-index' && p.kind !== 'sffm-delay' && p.kind !== 'pwl-delay' && p.kind !== 'am-source' && p.kind !== 'am-modulation' && p.kind !== 'am-delay' && p.kind !== 'am-carrier-frequency' && p.kind !== 'am-modulation-frequency' && p.kind !== 'am-carrier-phase' && p.kind !== 'am-modulation-phase' && p.kind !== 'sin-frequency' && p.kind !== 'sin-delay' && p.kind !== 'sin-damping' && p.kind !== 'sin-phase' && p.kind !== 'pulse-width' && p.kind !== 'pulse-period' && p.kind !== 'exp-tau1' && p.kind !== 'exp-tau2')
      || !finite(p.min) || !finite(p.max) || (p.min > p.max || (p.min === p.max && p.kind !== 'pulse-period' && p.kind !== 'am-delay' && p.kind !== 'sffm-delay' && p.kind !== 'pwl-delay')) || !Number.isFinite(p.max - p.min)
      || ((p.kind === 'component' || p.kind === 'pulse-period' || p.kind === 'sffm-carrier-frequency' || p.kind === 'sffm-signal-frequency' || p.kind === 'am-carrier-frequency' || p.kind === 'am-modulation-frequency' || p.kind === 'sin-frequency' || p.kind === 'exp-tau1' || p.kind === 'exp-tau2') && p.min <= 0) || ((p.kind === 'ac-source' || p.kind === 'sin-source' || p.kind === 'sffm-source' || p.kind === 'sffm-modulation-index' || p.kind === 'sffm-delay' || p.kind === 'pwl-delay' || p.kind === 'am-source' || p.kind === 'am-modulation' || p.kind === 'am-delay' || p.kind === 'sin-delay' || p.kind === 'sin-damping' || p.kind === 'pulse-width') && p.min < 0)) invalid('Invalid optimize parameter');
  }
  const parameters = args.parameters as Parameter[];
  if (new Set(parameters.map(p => p.kind === 'path' ? numericPathKey(p.name) : p.name.toLowerCase())).size !== parameters.length) invalid('Parameter names must be unique');
  if (new Set(parameters.map(p => p.kind === 'path' ? numericPathKey(p.name) : legacyTargetKey(p.name, p.kind ?? 'param'))).size !== parameters.length) invalid('Overlapping parameter targets');
  if (!finite(args.target)) invalid('target must be finite');
  const target = args.target;
  const tolerance = args.tolerance === undefined ? Math.max(Math.abs(target) * 0.001, 1e-9) : args.tolerance;
  if (!finite(tolerance) || tolerance <= 0) invalid('tolerance must be finite and positive');
  const maxEvaluations = args.maxEvaluations === undefined ? 40 : args.maxEvaluations;
  if (!finite(maxEvaluations) || !Number.isInteger(maxEvaluations) || maxEvaluations < 1) invalid('maxEvaluations must be a positive integer');
  if (maxEvaluations > 100) throw { code: 'RESOURCE_LIMIT', message: 'Optimization evaluation cap exceeded', phase: 'validation', retryable: false,
    details: { limit: 'maxEvaluations', maximum: 100, actual: maxEvaluations } } satisfies SpiceApiErrorV1;

  const midpoint = Object.fromEntries(parameters.map(p => [p.name, p.min + (p.max - p.min) / 2]));
  // Resolve names and input format before any simulation, including tiny budgets.
  const apply = (values: Record<string, number>): SimulationRequestV1 => {
    const paramValues = Object.fromEntries(parameters.filter(p => p.kind === undefined || p.kind === 'param').map(p => [p.name, values[p.name]]));
    let changed = Object.keys(paramValues).length ? overrideParameters(request, paramValues) : request;
    for (const p of parameters) if (p.kind === 'path') changed = numericPath(changed, p.name, values[p.name]).request;
    for (const p of parameters) if (p.kind === 'component') changed = overrideComponent(changed, p.name, values[p.name]);
    for (const p of parameters) if (p.kind === 'source' || p.kind === 'ac-source' || p.kind === 'sin-source' || p.kind === 'sffm-source' || p.kind === 'sffm-carrier-frequency' || p.kind === 'sffm-signal-frequency' || p.kind === 'sffm-modulation-index' || p.kind === 'sffm-delay' || p.kind === 'pwl-delay' || p.kind === 'am-source' || p.kind === 'am-modulation' || p.kind === 'am-delay' || p.kind === 'am-carrier-frequency' || p.kind === 'am-modulation-frequency' || p.kind === 'am-carrier-phase' || p.kind === 'am-modulation-phase' || p.kind === 'sin-frequency' || p.kind === 'sin-delay' || p.kind === 'sin-damping' || p.kind === 'sin-phase' || p.kind === 'pulse-width' || p.kind === 'pulse-period' || p.kind === 'exp-tau1' || p.kind === 'exp-tau2') changed = overrideSource(changed, p.name, values[p.name], p.kind);
    return changed;
  };
  apply(midpoint);
  const history: Evaluation[] = [];
  let best: Evaluation | undefined;
  let evaluations = 0;
  let failure: unknown;
  const cache = new Map<string, Evaluation>();
  const converged = (): boolean => best !== undefined && best.error <= tolerance;
  const stopped = (): boolean => failure !== undefined || converged() || evaluations >= maxEvaluations;
  const objectiveError = (message: string, details?: unknown): void => {
    failure = { code: 'OBJECTIVE_ERROR', message, ...(details === undefined ? {} : { details }) };
  };

  // Use the same selector validator as spice_measure without launching a worker.
  const probe = measureResult({ analyses: [] } as unknown as SimulationResultV1, [args.objective]).measurements[0];
  if ('error' in probe && probe.error.code === 'INVALID_MEASUREMENT') objectiveError(probe.error.message, probe.error);

  const evaluate = async (params: Record<string, number>): Promise<Evaluation | undefined> => {
    const key = JSON.stringify(parameters.map(p => params[p.name]));
    const cached = cache.get(key);
    if (cached) return cached;
    if (stopped()) return undefined;
    check(history);
    const changed = apply(params);
    evaluations++;
    const response = await execute(changed, [args.objective]);
    const content = response.structuredContent;
    if (response.isError) {
      failure = content?.error ?? { code: 'OBJECTIVE_ERROR', message: 'Objective simulation failed without a structured error' };
      check(history);
      return undefined;
    }
    const measurements = content?.measurements;
    const measurement: unknown = Array.isArray(measurements) ? measurements[0] : undefined;
    if (!record(measurement) || measurement.error !== undefined || !finite(measurement.value)) {
      objectiveError('Objective measurement did not return a finite value', record(measurement) ? measurement.error : undefined);
      check(history);
      return undefined;
    }
    const entry: Evaluation = { params: { ...params }, value: measurement.value, error: Math.abs(measurement.value - target) };
    history.push(entry);
    cache.set(key, entry);
    // Strict comparison preserves the earliest evaluation on ties.
    if (!best || entry.error < best.error) best = entry;
    check(history);
    return entry;
  };

  // Endpoints matter for unreachable targets and boundary optima. Golden-section
  // reduction reuses one interior point per iteration and caches repeated tuples.
  const searchAxis = async (base: Record<string, number>, p: Parameter, allowance: number): Promise<void> => {
    const end = Math.min(maxEvaluations, evaluations + allowance);
    const sample = async (x: number): Promise<Evaluation | undefined> => {
      if (evaluations >= end || stopped()) return undefined;
      return evaluate({ ...base, [p.name]: x });
    };
    let lo = p.min; let hi = p.max;
    await sample(lo);
    await sample(hi);
    const ratio = (Math.sqrt(5) - 1) / 2;
    let x1 = hi - ratio * (hi - lo);
    let x2 = lo + ratio * (hi - lo);
    let f1 = await sample(x1);
    let f2 = await sample(x2);
    // A bounded iteration count also protects against floating-point stagnation
    // when all prospective points are already in the tuple cache.
    for (let iteration = 0; iteration < 256 && f1 && f2 && evaluations < end && !stopped(); iteration++) {
      if (f1.error <= f2.error) {
        hi = x2; x2 = x1; f2 = f1;
        x1 = hi - ratio * (hi - lo);
        if (!(lo < x1 && x1 < x2)) break;
        f1 = await sample(x1);
      } else {
        lo = x1; x1 = x2; f1 = f2;
        x2 = lo + ratio * (hi - lo);
        if (!(x1 < x2 && x2 < hi)) break;
        f2 = await sample(x2);
      }
    }
  };

  if (!failure) {
    if (parameters.length === 1) {
      await searchAxis(midpoint, parameters[0], maxEvaluations);
    } else {
      await evaluate(midpoint);
      // Reserve a fair share for every coordinate in each of two passes rather
      // than exhausting the entire budget on the first coordinate.
      const axes = parameters.length * 2;
      for (let axis = 0; axis < axes && !stopped(); axis++) {
        const allowance = Math.ceil((maxEvaluations - evaluations) / (axes - axis));
        await searchAxis(best?.params ?? midpoint, parameters[axis % parameters.length], allowance);
      }
    }
  }
  check(history);
  const reached = converged() && failure === undefined;
  return {
    bestParams: best?.params ?? null,
    achievedValue: best?.value ?? null,
    target, tolerance, converged: reached, evaluations, history,
    ...(failure !== undefined ? { error: failure } : reached ? {} : {
      error: { code: 'TARGET_NOT_REACHED', message: 'Target was not reached within the evaluation budget' },
    }),
  };
}
