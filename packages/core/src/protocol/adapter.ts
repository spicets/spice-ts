import type {
  AcResultV1,
  AnalysisResultV1,
  NativeAnalysisV1,
  CircuitComponentV1,
  CircuitModelV1,
  ComplexPolarV1,
  DcResultV1,
  JsonObject,
  JsonValue,
  SimulationOptionsV1,
  SimulationRequestV1,
  SimulationResultV1,
  SpiceApiErrorV1,
  SpiceTsCircuitDocumentV1,
  StepCoordinateV1,
  SubcircuitV1,
  TransientResultV1,
} from './types.js';
import { Circuit, UnsupportedLtraInitialConditionsError, type CompiledCircuit } from '../circuit.js';
import type { JFETInstanceParams } from '../parser/jfet-parser.js';
import { NJF_LEVEL1_PARAMETERS, type JFETParams } from '../devices/jfet.js';
import { VoltageSource } from '../devices/voltage-source.js';
import { CurrentSource } from '../devices/current-source.js';
import { Resistor } from '../devices/resistor.js';
import { BJT } from '../devices/bjt.js';
import { operatingPointReport } from '../op-report.js';
import {
  ConvergenceError,
  CycleError,
  InvalidCircuitError,
  ModelTypeMismatchError,
  ParseError,
  SingularMatrixError,
  SpiceError,
  TimestepTooSmallError,
  UnsupportedCircuitModelTypeError,
} from '../errors.js';
import { parseTitlelessAsync } from '../parser/index.js';
import { parseBehavioralExpression } from '../parser/behavioral-expression.js';
import { VOLTAGE_SOURCE_MULTIPLIER_ERROR } from '../parser/waveform-parser.js';
import type { ACResult, DCSweepResult, DCResult, SimulationResult, StepResult, TransientResult } from '../results.js';
import { simulate } from '../simulate.js';
import type {
  AnalysisCommand, AnalysisDirective, DistortionAnalysis, SimulationOptions, SourceWaveform, StepAnalysis, TransferFunctionAnalysis,
} from '../types.js';
import { DEFAULT_OPTIONS } from '../types.js';
import {
  preflightTopology,
  topologyWarnings,
  TopologyPreflightError,
  type TopologySourcePath,
} from '../validation/topology-preflight.js';
import {
  ProtocolExecutionError,
  ProtocolExecutionGuard,
  type ProtocolExecutionOptionsV1,
} from './execution-guard.js';
import { accumulatedLinearPointCount, directedLinearPointCount } from '../analysis/directed-linear-grid.js';
import { frequencyPointCount } from '../analysis/frequency-grid.js';
import { isValidMaxTimestepOption } from '../analysis/max-timestep.js';
import { nativeFourier, serializeFourier, validateNativeFourier } from './native-four.js';
import { nativeMeasurements, textMeasurements, validateNativeMeasurements } from './native-measure.js';

const MAX_DETAIL_NAMES = 32;
const API_ERROR_CODES = new Set<SpiceApiErrorV1['code']>([
  'INVALID_REQUEST', 'INVALID_INPUT', 'PARSE_ERROR', 'INVALID_CIRCUIT', 'UNSUPPORTED_FEATURE',
  'SINGULAR_MATRIX', 'CONVERGENCE_FAILED', 'TIMESTEP_TOO_SMALL', 'RESOURCE_LIMIT',
  'CANCELLED', 'BACKEND_UNAVAILABLE', 'INTERNAL_ERROR',
]);
const API_ERROR_PHASES = new Set<SpiceApiErrorV1['phase']>([
  'validation', 'parse', 'compile', 'solve', 'serialize', 'transport',
]);

export interface ProtocolValidationResultV1 {
  status: 'valid';
  nodeCount: number;
  branchCount: number;
  analysisCount: number;
  diagnostics?: import('../validation/topology-preflight.js').TopologyWarning[];
}

/** Parse, compile, and validate topology without assembling or solving a matrix. */
export async function validateProtocolV1(
  request: SimulationRequestV1,
  execution?: ProtocolExecutionOptionsV1 & { topologyWarnings?: boolean },
): Promise<ProtocolValidationResultV1> {
  const guard = protocolGuard(request, execution);
  enforceInputLimits(request, guard);
  const circuit = await requestCircuit(request, guard);
  guard.maximum('maxAnalyses', circuit.analyses.length, 'validation');
  const compiled = circuit.compile(guard);
  validateOutputSelection(request, outputSelectionCircuit(request, compiled, guard));
  enforcePointLimit(circuit.analyses, guard, requestReltol(request, circuit), compiled.steps[0]);
  if (request.input.format === 'spice-ts' && request.input.document.sourceSweep) guard.maximum('maxResultPoints', request.input.document.sourceSweep.values.length, 'validation');
  validateNativeTfOutputs(request, compiled);
  validateNativeFourier(request, compiled);
  validateNativeMeasurements(request);
  if (compiled.analyses.length === 0) throw new InvalidCircuitError('No analysis command specified');
  if (!execution?.topologyWarnings) preflightTopology(compiled, protocolSourcePath(request));
  const diagnostics = execution?.topologyWarnings ? topologyWarnings(compiled) : [];
  return {
    status: 'valid',
    nodeCount: compiled.nodeCount,
    branchCount: compiled.branchCount,
    analysisCount: compiled.analyses.length,
    ...(diagnostics.length ? { diagnostics } : {}),
  };
}

/** Native OP readouts using the shared JSON circuit construction path. */
export async function operatingPointReportProtocolV1(request: SimulationRequestV1) {
  if (request.outputs !== undefined) invalidNativeField('/outputs');
  const guard = protocolGuard(request);
  enforceInputLimits(request, guard);
  // Preserve OP report semantics: SPICE analysis/control commands are ignored.
  const input = request.input.format === 'spice'
    ? applyProtocolCircuitOptions(await parseTitlelessAsync(request.input.source), request.options)
    : await requestCircuit(request, guard);
  return operatingPointReport(input, coreOptions(request.options));
}

/** Bounded native pole-zero result, separate from the v1 result/stream union. */
export async function simulatePoleZeroProtocolV1(request: SimulationRequestV1) {
  if (request.outputs !== undefined) invalidNativeField('/outputs');
  const guard = protocolGuard(request);
  enforceInputLimits(request, guard);
  const circuit = await requestCircuit(request, guard);
  guard.maximum('maxAnalyses', circuit.analyses.length + circuit.poleZeroAnalyses.length, 'validation');
  if (circuit.poleZeroAnalyses.length !== 1 || circuit.poleZeroAnalyses[0].mode === 'zer') {
    throw new ProtocolExecutionError({
      code: 'INVALID_REQUEST', message: 'Expected exactly one .pz analysis with mode pol or pz (stability requires poles)',
      phase: 'validation', retryable: false, details: {},
    });
  }
  circuit.analyses.splice(0, circuit.analyses.length);
  const compiled = circuit.compile(guard);
  preflightTopology(compiled, protocolSourcePath(request));
  const result = required((await simulate(circuit, coreOptions(request.options), guard)).poleZero, 'pole-zero result');
  guard.maximum('maxResultPoints', result.poles.length + result.zeros.length, 'serialize');
  guard.maximum('maxSerializedResultBytes', utf8Bytes(JSON.stringify(result)), 'serialize');
  return result;
}

/** Bounded noise spectrum for scalar consumers, separate from the v1 result/stream union. */
export async function simulateNoiseProtocolV1(request: SimulationRequestV1, execution?: ProtocolExecutionOptionsV1, validateOutput = false, onInputKind?: (current: boolean) => void) {
  if (request.outputs !== undefined) invalidNativeField('/outputs');
  const guard = protocolGuard(request, execution);
  enforceInputLimits(request, guard);
  const circuit = await requestCircuit(request, guard);
  guard.maximum('maxAnalyses', circuit.analyses.length, 'validation');
  const noise = circuit.analyses.filter(a => a.type === 'noise');
  if (noise.length !== 1) throw new ProtocolExecutionError({
    code: 'INVALID_REQUEST', message: 'Expected exactly one .noise analysis',
    phase: 'validation', retryable: false, details: {},
  });
  circuit.analyses.splice(0, circuit.analyses.length, noise[0]);
  const compiled = circuit.compile(guard);
  if (validateOutput && request.input.format === 'spice-ts') {
    const nodes = new Set([...compiled.nodeIndexMap.keys()].map(node => node.toLowerCase()));
    const spec = request.input.document.noiseAnalyses![0]!;
    for (const field of ['outputNode', 'outputReferenceNode'] as const) {
      const node = spec[field];
      if (node !== undefined && !['0', 'gnd'].includes(node.toLowerCase()) && !nodes.has(node.toLowerCase())) invalidNativeField(`/input/document/noiseAnalyses/0/${field}`);
    }
  }
  if (onInputKind) {
    const source = compiled.devices.find(device => device.name.toLowerCase() === noise[0]!.inputSource.toLowerCase());
    onInputKind(source instanceof CurrentSource);
  }
  if (compiled.steps.length) throw new ProtocolExecutionError({
    code: 'INVALID_REQUEST', message: 'Stepped noise analyses must be run separately',
    phase: 'validation', retryable: false, details: {},
  });
  enforcePointLimit(noise, guard, requestReltol(request, circuit));
  preflightTopology(compiled, protocolSourcePath(request));
  const result = required((await simulate(circuit, coreOptions(request.options), guard)).noise, 'noise result');
  guard.maximum('maxResultPoints', result.frequencies.length, 'serialize');
  guard.maximum('maxSerializedResultBytes', utf8Bytes(JSON.stringify(result)), 'serialize');
  return result;
}

/** Execute a protocol-v1 request through the existing core simulator. */
export async function simulateProtocolV1(
  request: SimulationRequestV1,
  execution?: ProtocolExecutionOptionsV1,
): Promise<SimulationResultV1> {
  if (request.input.format === 'spice-ts' && request.input.document.noiseAnalyses?.length === 1 && request.input.document.analyses.length === 0 && !request.input.document.poleZeroAnalyses?.length) {
    let currentInput = false;
    const noise = await simulateNoiseProtocolV1(request, execution, true, current => { currentInput = current; });
    const inputUnit = currentInput ? 'A' : 'V';
    const analysis: AnalysisResultV1 = { type: 'noise', analysisIndex: 0, frequencyHz: noise.frequencies,
      outputNoiseDensity: noise.outputNoiseDensity, inputNoiseDensity: noise.inputNoiseDensity,
      outputNoiseDensityUnit: noise.squared ? 'V^2/Hz' : 'V/sqrt(Hz)',
      inputNoiseDensityUnit: noise.squared ? `${inputUnit}^2/Hz` : `${inputUnit}/sqrt(Hz)`,
      integratedOutputNoiseUnit: noise.squared ? 'V^2' : 'V',
      integratedInputNoiseUnit: noise.squared ? `${inputUnit}^2` : inputUnit,
      ...(noise.integratedOutputNoise !== undefined ? { integratedOutputNoise: noise.integratedOutputNoise } : {}),
      ...(noise.integratedInputNoise !== undefined ? { integratedInputNoise: noise.integratedInputNoise } : {}),
    };
    const result: SimulationResultV1 = { status: 'complete', analyses: [analysis] };
    protocolGuard(request, execution).maximum('maxSerializedResultBytes', utf8Bytes(JSON.stringify(result)), 'serialize');
    execution?.onAnalysisComplete?.(analysis);
    return result;
  }
  const guard = protocolGuard(request, execution);
  enforceInputLimits(request, guard);
  const circuit = await requestCircuit(request, guard);
  execution?.onAnalysesParsed?.(circuit.analyses.length + circuit.poleZeroAnalyses.length);
  let preflight: CompiledCircuit | undefined;
  let selection: OutputSelection | undefined;
  if (request.outputs !== undefined) {
    guard.maximum('maxAnalyses', circuit.analyses.length, 'validation');
    preflight = circuit.compile(guard);
    selection = validateOutputSelection(request, outputSelectionCircuit(request, preflight, guard));
  }
  const analyses = circuit.analyses.map(protocolAnalysis);
  guard.maximum('maxAnalyses', analyses.length, 'validation');
  preflight ??= circuit.compile(guard);

  if (analyses.some(analysis => analysis.type === 'disto') && (preflight.steps.length > 0 || preflight.devices.some(device => device instanceof BJT) || (request.input.format === 'spice-ts' && request.input.document.sourceSweep))) {
    throw new UnsupportedProtocolAnalysisError('disto');
  }

  validateNativeTfOutputs(request, preflight);
  validateNativeFourier(request, preflight);
  validateNativeMeasurements(request);
  enforcePointLimit(analyses, guard, requestReltol(request, circuit), preflight.steps[0]);
  if (request.input.format === 'spice-ts' && request.input.document.sourceSweep) guard.maximum('maxResultPoints', request.input.document.sourceSweep.values.length, 'validation');
  preflightTopology(preflight, protocolSourcePath(request));
  const options = coreOptions(request.options);
  const serialized: AnalysisResultV1[] = [];

  for (let analysisIndex = 0; analysisIndex < analyses.length; analysisIndex++) {
    const analysis = analyses[analysisIndex]!;
    circuit.analyses.splice(0, circuit.analyses.length, analysis);
    const nativeSweep = request.input.format === 'spice-ts' && (analysis.type === 'tran' || analysis.type === 'ac' || analysis.type === 'dc')
      ? request.input.document.componentSweep : undefined;
    // A fresh native circuit per step avoids continuation and device-state leaks.
    const sourceSweep = request.input.format === 'spice-ts' ? request.input.document.sourceSweep : undefined;
    const temperatureSweep = request.input.format === 'spice-ts' && (analysis.type === 'ac' || analysis.type === 'dc') ? request.input.document.temperatureSweep : undefined;
    const sweep = nativeSweep ?? sourceSweep ?? temperatureSweep;
    const runs = sweep ? sweep.values.map((value, index) => ({ value, index })) : [undefined];
    for (const run of runs) {
      let runCircuit = circuit;
      if (run && nativeSweep && request.input.format === 'spice-ts') {
        runCircuit = applyProtocolCircuitOptions(circuitFromDocument(steppedComponentDocument(request.input.document, run.value), guard), request.options);
      }
      if (run && sourceSweep && request.input.format === 'spice-ts') {
        runCircuit = applyProtocolCircuitOptions(circuitFromDocument(steppedSourceDocument(request.input.document, run.value), guard), request.options);
      }
      if (run && temperatureSweep && request.input.format === 'spice-ts') {
        const { temperatureSweep: _sweep, ...document } = request.input.document;
        runCircuit = applyProtocolCircuitOptions(circuitFromDocument(document, guard), { ...request.options, temperature: run.value });
      }
      const compiled = runCircuit.compile(guard);
      const result = await simulate(runCircuit, options, guard);
      for (const transient of result.steps ? result.steps.map(step => step.transient) : [result.transient]) {
        if (transient) transient.fourier = nativeFourier(request, analysisIndex, compiled, transient, guard) ?? transient.fourier;
      }
      const completedBefore = serialized.length;
      if (run && sweep) {
        const parameter = temperatureSweep ? 'TEMP' : sourceSweep && request.input.format === 'spice-ts' ? request.input.document.circuit.components.find(c => c.name.toUpperCase() === sourceSweep.source.toUpperCase())!.name : preflight.steps[0]!.param;
        serialized.push(serializeOne(result, analysis, analysisIndex, compiled.nodeNames, compiled.branchNames, runCircuit, { index: run.index, parameter, value: run.value }));
      } else {
        appendAnalysisResult(serialized, result, analysis, analysisIndex, compiled.nodeNames, compiled.branchNames, runCircuit);
      }
      const completedAnalyses = serialized.slice(completedBefore);
      const transients = result.steps ? result.steps.map(step => step.transient) : [result.transient];
      for (const [i, completed] of completedAnalyses.entries()) {
        const transient = transients[i];
        const dcSweep = result.steps ? result.steps[i]?.dcSweep : result.dcSweep;
        if (completed.type === 'dc' && dcSweep) {
          const measurements = request.input.format === 'spice' ? textMeasurements(runCircuit, analysis, result, guard) : nativeMeasurements(request, analysisIndex, analysis, dcSweep, guard);
          if (measurements) completed.measurements = measurements;
        }
        if (completed.type === 'tran' && transient) {
          const measurements = request.input.format === 'spice' ? textMeasurements(runCircuit, analysis, result, guard) : nativeMeasurements(request, analysisIndex, analysis, transient, guard);
          if (measurements) completed.measurements = measurements;
        }
        const ac = result.steps ? result.steps[i]?.ac : result.ac;
        if (completed.type === 'ac' && ac) {
          const measurements = nativeMeasurements(request, analysisIndex, analysis, ac, guard);
          if (measurements) completed.measurements = measurements;
        }
      }
      guard.maximum('maxResultPoints', resultPointCount(serialized), 'serialize');
      guard.maximum(
        'maxSerializedResultBytes',
        utf8Bytes(JSON.stringify({ status: 'complete', analyses: serialized } satisfies SimulationResultV1)),
        'serialize',
      );
      for (const completed of completedAnalyses) {
        execution?.onAnalysisComplete?.(selection ? selectOutputVectors(completed, selection) : completed);
      }
      guard.checkpoint('serialize:analysis');
    }
  }

  circuit.analyses.splice(0, circuit.analyses.length, ...analyses);
  const response: SimulationResultV1 = { status: 'complete', analyses: selection ? serialized.map(result => selectOutputVectors(result, selection)) : serialized };
  return response;
}

type OutputSelection = { nodes: Set<string>; branches: Set<string> };

function steppedSourceDocument(document: SpiceTsCircuitDocumentV1, value: number): SpiceTsCircuitDocumentV1 {
  const { sourceSweep, ...base } = document;
  const components = base.circuit.components.map(component => component.name.toUpperCase() === sourceSweep!.source.toUpperCase()
    ? { ...component, params: { ...component.params, dc: value } } : component);
  return { ...base, circuit: { ...base.circuit, components } };
}

function steppedComponentDocument(document: SpiceTsCircuitDocumentV1, value: number): SpiceTsCircuitDocumentV1 {
  const { componentSweep, ...base } = document;
  const components = base.circuit.components.map(component => {
    if (component.name.toUpperCase() !== componentSweep!.component.toUpperCase()) return component;
    const parameter = { R: 'resistance', C: 'capacitance', L: 'inductance' }[component.type.toUpperCase()]!;
    return { ...component, params: { ...component.params, [parameter]: value } };
  });
  return { ...base, circuit: { ...base.circuit, components } };
}

// Positive sweep values have the same branch topology as the executed circuits.
function outputSelectionCircuit(request: SimulationRequestV1, compiled: CompiledCircuit, guard: ProtocolExecutionGuard): CompiledCircuit {
  if (request.outputs === undefined || request.input.format !== 'spice-ts' || !request.input.document.componentSweep || !['tran', 'ac', 'dc'].includes(request.input.document.analyses[0]?.type ?? '')) return compiled;
  const document = steppedComponentDocument(request.input.document, request.input.document.componentSweep.values[0]!);
  return applyProtocolCircuitOptions(circuitFromDocument(document, guard), request.options).compile(guard);
}

function validateOutputSelection(request: SimulationRequestV1, compiled: CompiledCircuit): OutputSelection | undefined {
  if (request.outputs === undefined) return undefined;
  if (!Array.isArray(request.outputs) || request.outputs.length < 1 || request.outputs.length > 64) invalidNativeField('/outputs');
  if (compiled.poleZeroAnalyses.length || compiled.analyses.some(analysis => !['op', 'dc', 'ac', 'tran', 'disto'].includes(analysis.type))) invalidNativeField('/outputs');
  const selection: OutputSelection = { nodes: new Set(), branches: new Set() };
  for (let index = 0; index < request.outputs.length; index++) {
    const output = request.outputs[index];
    const match = typeof output === 'string' && output.length <= 512 && [...output].length <= 256 ? /^([vi])\(([^\s(),]+)\)(?![\s\S])/i.exec(output) : null;
    if (!match) invalidNativeField(`/outputs/${index}`);
    const voltage = match[1]!.toLowerCase() === 'v';
    const names = voltage ? compiled.nodeNames : compiled.branchNames;
    const name = names.find(candidate => candidate === match[2]) ?? names.find(candidate => candidate.toLowerCase() === match[2]!.toLowerCase());
    if (name === undefined) invalidNativeField(`/outputs/${index}`);
    (voltage ? selection.nodes : selection.branches).add(name);
  }
  return selection;
}

function selectOutputVectors(result: AnalysisResultV1, selection: OutputSelection): AnalysisResultV1 {
  const pick = <T>(record: Record<string, T>, names: Set<string>): Record<string, T> =>
    Object.fromEntries(Object.entries(record).filter(([name]) => names.has(name)));
  if (result.type === 'tf' || result.type === 'noise') return result;
  if (result.type === 'disto') {
    const filter = (harmonic: typeof result.harmonics.second) => ({ voltagesV: pick(harmonic.voltagesV, selection.nodes), currentsA: pick(harmonic.currentsA, selection.branches) });
    return { ...result, harmonics: { second: filter(result.harmonics.second), third: filter(result.harmonics.third) } };
  }
  if (result.type === 'ac') return { ...result, voltagePhasors: pick(result.voltagePhasors, selection.nodes), currentPhasors: pick(result.currentPhasors, selection.branches) };
  if (result.type === 'op') return { ...result, voltagesV: pick(result.voltagesV, selection.nodes), currentsA: pick(result.currentsA, selection.branches) };
  return { ...result, voltagesV: pick(result.voltagesV, selection.nodes), currentsA: pick(result.currentsA, selection.branches) };
}

type ProtocolCoreAnalysis = AnalysisCommand | TransferFunctionAnalysis | DistortionAnalysis;

function protocolAnalysis(analysis: AnalysisDirective): ProtocolCoreAnalysis {
  switch (analysis.type) {
    case 'op':
    case 'dc':
    case 'tran':
    case 'ac':
    case 'tf':
      return analysis;
    case 'disto':
      if (analysis.f2OverF1 !== undefined) throw new UnsupportedProtocolAnalysisError('disto');
      return analysis;
    case 'noise':
    case 'sp':
    case 'sens':
      throw new UnsupportedProtocolAnalysisError(analysis.type);
  }
}

class UnsupportedProtocolAnalysisError extends Error {
  constructor(readonly analysis: string) {
    super(`Protocol v1 does not support '${analysis}' analysis results`);
    this.name = 'UnsupportedProtocolAnalysisError';
  }
}

/** Convert an existing typed core error to its stable protocol-v1 representation. */
export function mapProtocolErrorV1(error: unknown): SpiceApiErrorV1 {
  if (isWireApiError(error)) return wireApiError(error);
  if (error instanceof ProtocolExecutionError) return wireApiError(error.apiError);
  if (error instanceof UnsupportedProtocolAnalysisError) {
    return apiError('UNSUPPORTED_FEATURE', error, 'validation', { analysis: error.analysis });
  }
  if (error instanceof ParseError) {
    return apiError('PARSE_ERROR', error, 'parse', { line: error.line, context: error.context });
  }
  if (error instanceof TimestepTooSmallError) {
    return apiError('TIMESTEP_TOO_SMALL', error, 'solve', {
      ...convergenceDetails(error),
      timestep: error.timestep,
    });
  }
  if (error instanceof SingularMatrixError) {
    const details: JsonObject = {
      involvedNodes: error.involvedNodes.slice(0, MAX_DETAIL_NAMES),
      involvedBranches: error.involvedBranches.slice(0, MAX_DETAIL_NAMES),
    };
    if (error.pivotIndex !== undefined) details.pivotIndex = error.pivotIndex;
    return apiError('SINGULAR_MATRIX', error, 'solve', details);
  }
  if (error instanceof ConvergenceError) {
    return apiError('CONVERGENCE_FAILED', error, 'solve', convergenceDetails(error));
  }
  if (error instanceof CycleError) {
    return apiError('INVALID_CIRCUIT', error, 'compile', { chain: error.chain.slice(0, MAX_DETAIL_NAMES) });
  }
  if (error instanceof TopologyPreflightError) {
    return apiError('INVALID_CIRCUIT', error, 'validation', {
      kind: error.kind,
      involvedNodes: error.involvedNodes.slice(0, MAX_DETAIL_NAMES),
      sourcePaths: error.sourcePaths.slice(0, MAX_DETAIL_NAMES),
    });
  }
  if (error instanceof UnsupportedCircuitModelTypeError) {
    return apiError('UNSUPPORTED_FEATURE', error, 'validation', {
      reason: error.code, modelName: error.modelName, modelType: error.modelType,
    });
  }
  if (error instanceof UnsupportedLtraInitialConditionsError) {
    return apiError('UNSUPPORTED_FEATURE', error, 'validation', { reason: error.code });
  }
  if (error instanceof ModelTypeMismatchError) {
    return apiError('INVALID_CIRCUIT', error, 'compile', {
      reason: error.code,
      deviceName: error.deviceName,
      deviceKind: error.deviceKind,
      modelName: error.modelName,
      modelType: error.modelType,
      expectedTypes: [...error.expectedTypes],
    });
  }
  if (error instanceof InvalidCircuitError) {
    return apiError('INVALID_CIRCUIT', error, 'compile', {});
  }
  if (error instanceof SpiceError) {
    return {
      code: 'INTERNAL_ERROR', message: 'Internal simulation error', retryable: false,
      phase: 'solve', details: {},
    };
  }
  return {
    code: 'INTERNAL_ERROR', message: 'Internal simulation error', retryable: false,
    phase: 'solve', details: {},
  };
}

function protocolSourcePath(request: SimulationRequestV1): TopologySourcePath {
  const paths = new Map<string, string>();
  if (request.input.format === 'spice') {
    request.input.source.split(/\r?\n/).forEach((line, index) => {
      const trimmed = line.trim();
      if (trimmed === '' || trimmed.startsWith('*') || trimmed.startsWith('.')) return;
      const name = trimmed.split(/\s+/, 1)[0];
      if (name) paths.set(name.toUpperCase(), `/input/source/lines/${index}`);
    });
  } else if (request.input.format === 'spice-ts') {
    request.input.document.circuit.components.forEach((component, index) => {
      paths.set(component.name.toUpperCase(), `/input/document/circuit/components/${index}`);
    });
  }

  return deviceName => {
    const rootName = deviceName.split('.', 1)[0]!.toUpperCase();
    return paths.get(deviceName.toUpperCase())
      ?? paths.get(rootName)
      ?? `/compiled/devices/${jsonPointerSegment(deviceName)}`;
  };
}

function jsonPointerSegment(value: string): string {
  return value.replaceAll('~', '~0').replaceAll('/', '~1');
}

function applyProtocolCircuitOptions(circuit: Circuit, options?: SimulationOptionsV1): Circuit {
  for (const field of ['temperature', 'nominalTemperature'] as const) {
    const value = options?.[field];
    if (value !== undefined && (typeof value !== 'number' || !Number.isFinite(value) || value <= -273.15)) {
      throw new ProtocolExecutionError({ code: 'INVALID_REQUEST', message: `${field} must be a finite Celsius value above absolute zero`, phase: 'validation', retryable: false, details: { path: `/options/${field}` } });
    }
  }
  if (options?.rshunt !== undefined) {
    if (typeof options.rshunt !== 'number' || !Number.isFinite(options.rshunt) || options.rshunt <= 1e-30 || (options.backend !== undefined && options.backend !== 'spice-ts-js')) {
      throw new ProtocolExecutionError({ code: 'INVALID_REQUEST', message: 'rshunt requires a finite resistance above 1e-30 ohm and the spice-ts-js backend', phase: 'validation', retryable: false, details: { path: '/options/rshunt' } });
    }
    const rshunt = options.rshunt;
    circuit.setSimulationOptions({ rshunt });
    const reparseAtTemperature = circuit.reparseAtTemperature;
    if (reparseAtTemperature) circuit.reparseAtTemperature = celsius => {
      const evaluated = reparseAtTemperature(celsius);
      evaluated.setSimulationOptions({ rshunt });
      return evaluated;
    };
  }
  if (options?.temperature !== undefined) circuit.setTemperature(options.temperature);
  if (options?.nominalTemperature !== undefined) circuit.setNominalTemperature(options.nominalTemperature);
  return circuit;
}

async function requestCircuit(
  request: SimulationRequestV1,
  guard: ProtocolExecutionGuard,
): Promise<Circuit> {
  switch (request.input.format) {
    case 'spice': {
      const files = request.input.virtualFiles ?? {};
      const circuit = await parseTitlelessAsync(request.input.source, async path => {
        const source = files[path];
        if (source === undefined) throw new ParseError(`Virtual include '${path}' was not provided`, 0, path);
        return source;
      }, guard);
      // Interpreted ngspice control scripts run an open-ended analysis sequence
      // that the protocol's per-analysis limits and result envelope cannot bound.
      if (circuit.controlScript) throw new UnsupportedProtocolAnalysisError('.control script');
      return applyProtocolCircuitOptions(circuit, request.options);
    }
    case 'spice-ts':
      if (request.input.document.temperatureSweep !== undefined && request.options?.temperature !== undefined) invalidNativeField('/options/temperature');
      return applyProtocolCircuitOptions(circuitFromDocument(request.input.document, guard), request.options);
    case 'circuit-json':
      throw new InvalidCircuitError('circuit-json conversion is owned by @spice-ts/circuit-json and is unavailable in core');
  }
}

function protocolGuard(
  request: SimulationRequestV1,
  execution?: ProtocolExecutionOptionsV1,
): ProtocolExecutionGuard {
  return new ProtocolExecutionGuard(request.options?.limits ?? {}, execution);
}

function enforceInputLimits(request: SimulationRequestV1, guard: ProtocolExecutionGuard): void {
  if (request.input.format === 'spice') {
    const files = request.input.virtualFiles ?? {};
    const sourceBytes = utf8Bytes(request.input.source)
      + Object.values(files).reduce((total, source) => total + utf8Bytes(source), 0);
    guard.maximum('maxSourceBytes', sourceBytes, 'validation');
    guard.maximum('maxVirtualFiles', Object.keys(files).length, 'validation');
    return;
  }
  if (request.input.format === 'spice-ts') {
    guard.maximum(
      'maxComponents',
      request.input.document.circuit.components.length,
      'compile',
    );
  }
  guard.maximum('maxSourceBytes', utf8Bytes(JSON.stringify(request.input)), 'validation');
}

function enforcePointLimit(
  analyses: readonly AnalysisDirective[],
  guard: ProtocolExecutionGuard,
  reltol: number,
  step?: StepAnalysis,
): void {
  guard.maximum('maxResultPoints', estimateProtocolResultPointsV1(analyses, step, reltol), 'validation');
}

/**
 * Result points a protocol run of `analyses` is estimated to produce before
 * solving, multiplied by the sweep count of the optional `.step` directive.
 * This is the count the `maxResultPoints` validation check compares. `reltol`
 * is the run's resolved relative tolerance, which sets ngspice's `.ac` DEC/OCT
 * stop tolerance.
 */
export function estimateProtocolResultPointsV1(
  analyses: readonly AnalysisDirective[],
  step?: StepAnalysis,
  reltol: number = DEFAULT_OPTIONS.reltol,
): number {
  const analysisPoints = analyses.reduce(
    (total, analysis) => total + estimatedAnalysisPoints(analysis, reltol),
    0,
  );
  return analysisPoints * estimatedStepCount(step);
}

function requestReltol(request: SimulationRequestV1, circuit: Circuit): number {
  return request.options?.reltol ?? circuit.simulationOptions.reltol ?? DEFAULT_OPTIONS.reltol;
}

function estimatedStepCount(step?: StepAnalysis): number {
  if (!step) return 1;
  if (step.sweepMode === 'list') return step.values?.length ?? 0;
  const start = step.start;
  const stop = step.stop;
  if (start === undefined || stop === undefined) return 0;
  if (step.sweepMode === 'lin') return finiteLinearPoints(start, stop, step.increment ?? 0);
  const points = step.points ?? 0;
  const span = step.sweepMode === 'dec'
    ? Math.log10(stop / start)
    : Math.log2(stop / start);
  return Number.isFinite(span) ? Math.max(0, Math.floor(span * points + 1 + 1e-12)) : 0;
}

function estimatedAnalysisPoints(analysis: AnalysisDirective, reltol: number): number {
  switch (analysis.type) {
    case 'op':
    case 'tf': return 1;
    case 'dc': {
      const primaryPoints = accumulatedLinearPointCount(analysis.start, analysis.stop, analysis.step);
      const secondaryPoints = analysis.secondary === undefined
        ? 1
        : accumulatedLinearPointCount(
          analysis.secondary.start, analysis.secondary.stop, analysis.secondary.step,
        );
      return primaryPoints * secondaryPoints;
    }
    case 'tran': return finiteLinearPoints(analysis.startTime ?? 0, analysis.stopTime, analysis.timestep);
    case 'ac': return frequencyPointCount(analysis, reltol, 'ac');
    case 'noise': return frequencyPointCount(analysis, reltol, 'noise');
    case 'sp':
    case 'disto': return 0;
    case 'sens': {
      if (analysis.mode === 'dc') return 1;
      return frequencyPointCount(analysis, reltol, 'sens');
    }
  }
}

function finiteLinearPoints(start: number, stop: number, step: number): number {
  return directedLinearPointCount(start, stop, step);
}

function resultPointCount(analyses: readonly AnalysisResultV1[]): number {
  return analyses.reduce((total, analysis) => {
    switch (analysis.type) {
      case 'op':
      case 'tf': return total + 1;
      case 'dc': return total + analysis.axis.values.length;
      case 'tran': return total + analysis.timeS.length;
      case 'ac': return total + analysis.frequencyHz.length;
      case 'noise': return total + analysis.frequencyHz.length;
      case 'disto': return total + analysis.frequencyHz.length;
    }
  }, 0);
}

function utf8Bytes(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

function coreOptions(options?: SimulationOptionsV1): SimulationOptions {
  const backend = options?.backend ?? 'spice-ts-js';
  if (backend === 'spice-ts-wasm') {
    throw new InvalidCircuitError("Protocol backend 'spice-ts-wasm' is not available");
  }
  if (!isValidMaxTimestepOption(options?.maxTimestep)) {
    throw new ProtocolExecutionError({
      code: 'INVALID_REQUEST',
      message: "'maxTimestep' must be a positive finite number or 0 (unset)",
      retryable: false,
      phase: 'validation',
      details: { option: 'maxTimestep' },
    });
  }
  return {
    simulator: backend === 'spice-ts-js' ? 'spice-ts' : 'ngspice-wasm',
    abstol: options?.abstol,
    vntol: options?.vntol,
    reltol: options?.reltol,
    maxIterations: options?.maxIterations,
    maxTransientIterations: options?.maxTransientIterations,
    maxTimestep: options?.maxTimestep,
    integrationMethod: options?.integrationMethod,
    trtol: options?.trtol,
    gmin: options?.gmin,
    rshunt: options?.rshunt,
  };
}

/** Reconstruct a circuit from a validated native protocol document. */
export function circuitFromDocument(document: SpiceTsCircuitDocumentV1, guard?: ProtocolExecutionGuard): Circuit {
  const circuit = new Circuit();
  for (const key of Object.keys(document)) {
    if (!['format', 'schemaVersion', 'circuit', 'analyses', 'models', 'subcircuits', 'temperatureSweep', 'componentSweep', 'sourceSweep', 'globalNodes', 'poleZeroAnalyses', 'noiseAnalyses', 'initialConditions', 'nodesets'].includes(key)) {
      invalidNativeField(`/input/document/${jsonPointerSegment(key)}`);
    }
  }
  if (document.sourceSweep !== undefined) {
    const sweep = document.sourceSweep;
    const path = '/input/document/sourceSweep';
    if (!sweep || typeof sweep !== 'object' || Array.isArray(sweep)) invalidNativeField(path);
    for (const key of Object.keys(sweep)) if (!['source', 'values'].includes(key)) invalidNativeField(`${path}/${jsonPointerSegment(key)}`);
    if (document.componentSweep !== undefined || document.temperatureSweep !== undefined) invalidNativeField(path);
    if (typeof sweep.source !== 'string' || !sweep.source) invalidNativeField(`${path}/source`);
    const targets = document.circuit.components.filter(component => component.name.toUpperCase() === sweep.source.toUpperCase());
    if (targets.length !== 1 || !['V', 'I'].includes(targets[0]!.type.toUpperCase())) invalidNativeField(`${path}/source`);
    if (targets[0]!.params.waveform !== undefined && targets[0]!.params.waveform !== 'dc') invalidNativeField(`${path}/source`);
    const params = targets[0]!.params;
    const dc = params.dc;
    if (!hasDistortionDefaultDc(params) && (typeof dc !== 'number' || !Number.isFinite(dc))) {
      const index = document.circuit.components.indexOf(targets[0]!);
      invalidNativeField(`/input/document/circuit/components/${index}/params/dc`);
    }
    if (!Array.isArray(sweep.values) || sweep.values.length < 1 || sweep.values.length > 16) invalidNativeField(`${path}/values`);
    for (const [index, value] of sweep.values.entries()) {
      if (typeof value !== 'number' || !Number.isFinite(value)) invalidNativeField(`${path}/values/${index}`);
    }
    if (document.analyses.length !== 1) invalidNativeField('/input/document/analyses');
    if (document.analyses[0]?.type !== 'op') invalidNativeField('/input/document/analyses/0/type');
    if (document.noiseAnalyses?.length) invalidNativeField('/input/document/noiseAnalyses');
    if (document.poleZeroAnalyses?.length) invalidNativeField('/input/document/poleZeroAnalyses');
  }
  if (document.componentSweep !== undefined) {
    const sweep = document.componentSweep;
    const path = '/input/document/componentSweep';
    if (!sweep || typeof sweep !== 'object' || Array.isArray(sweep)) invalidNativeField(path);
    for (const key of Object.keys(sweep)) if (!['component', 'values'].includes(key)) invalidNativeField(`${path}/${jsonPointerSegment(key)}`);
    if (document.temperatureSweep !== undefined) invalidNativeField(path);
    if (typeof sweep.component !== 'string' || !sweep.component || sweep.component.toUpperCase() === 'TEMP') invalidNativeField(`${path}/component`);
    const targets = document.circuit.components.filter(component => component.name.toUpperCase() === sweep.component.toUpperCase());
    if (targets.length !== 1 || !['R', 'C', 'L'].includes(targets[0]!.type.toUpperCase())) invalidNativeField(`${path}/component`);
    if (!Array.isArray(sweep.values) || sweep.values.length < 1 || sweep.values.length > 16) invalidNativeField(`${path}/values`);
    for (const [index, value] of sweep.values.entries()) {
      if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) invalidNativeField(`${path}/values/${index}`);
    }
    if (document.analyses.length !== 1) invalidNativeField('/input/document/analyses');
    if (!['op', 'tran', 'ac', 'dc'].includes(document.analyses[0]?.type ?? '')) invalidNativeField('/input/document/analyses/0/type');
    if (document.noiseAnalyses?.length) invalidNativeField('/input/document/noiseAnalyses');
    if (document.poleZeroAnalyses?.length) invalidNativeField('/input/document/poleZeroAnalyses');
    circuit.addStep(targets[0]!.name, { values: sweep.values });
  }
  if (document.temperatureSweep !== undefined) {
    const sweep = document.temperatureSweep;
    const path = '/input/document/temperatureSweep';
    if (!sweep || typeof sweep !== 'object' || Array.isArray(sweep)) invalidNativeField(path);
    for (const key of Object.keys(sweep)) if (key !== 'values') invalidNativeField(`${path}/${jsonPointerSegment(key)}`);
    if (!Array.isArray(sweep.values) || sweep.values.length < 1 || sweep.values.length > 16) invalidNativeField(`${path}/values`);
    for (const [index, value] of sweep.values.entries()) {
      if (typeof value !== 'number' || !Number.isFinite(value) || value <= -273.15) invalidNativeField(`${path}/values/${index}`);
    }
    if (document.analyses.length === 0) invalidNativeField('/input/document/analyses');
    for (const [index, analysis] of document.analyses.entries()) {
      if (analysis?.type !== 'op' && !((analysis?.type === 'ac' || analysis?.type === 'dc') && document.analyses.length === 1)) invalidNativeField(`/input/document/analyses/${index}/type`);
    }
    if (document.noiseAnalyses?.length) invalidNativeField('/input/document/noiseAnalyses');
    if (document.poleZeroAnalyses?.length) invalidNativeField('/input/document/poleZeroAnalyses');
    circuit.addStep('TEMP', { values: sweep.values });
  }
  if (document.globalNodes !== undefined) {
    if (!Array.isArray(document.globalNodes)) invalidNativeField('/input/document/globalNodes');
    for (const [index, name] of document.globalNodes.entries()) {
      if (typeof name !== 'string' || !/^[A-Za-z0-9_.:+-]+(?![\s\S])/.test(name)) invalidNativeField(`/input/document/globalNodes/${index}`);
    }
    circuit.addGlobalNodes(document.globalNodes);
  }
  const jfet2Transient = document.analyses.some(analysis => analysis.type === 'tran')
    && document.circuit.components.some(component => component.type.toUpperCase() === 'J'
      && document.models.some(model => model.params.LEVEL === 2 && ['NJF', 'PJF'].includes(model.type.toUpperCase())
        && model.name.toUpperCase() === String(component.model ?? component.params?.modelName ?? '').toUpperCase()));
  const currentSwitchSubcircuitTransient = document.analyses.some(analysis => analysis.type === 'tran')
    && document.subcircuits.some(def => def.components.some(component => component.type.toUpperCase() === 'W'));
  const jfetSubcircuitTransient = document.analyses.some(analysis => analysis.type === 'tran')
    && document.subcircuits.some(def => def.components.some(component => component.type.toUpperCase() === 'J'));
  for (const [index, component] of document.circuit.components.entries()) {
    if (component.type.toUpperCase() === 'W') validateNativeCurrentSwitch(component, document, `/input/document/circuit/components/${index}`);
  }
  for (const model of document.models) circuit.addModel(coreModel(model));
  for (const [index, subcircuit] of document.subcircuits.entries()) {
    for (const [componentIndex, component] of subcircuit.components.entries()) {
      if (component.type.toUpperCase() === 'B') {
        const path = `/input/document/subcircuits/${index}/components/${componentIndex}`;
        if (!isSafeSubcircuitToken(component.name) || !/^b/i.test(component.name)) invalidNativeField(`${path}/name`);
        if (!Array.isArray(component.ports) || component.ports.some(port => !port || !isSafeSubcircuitToken(port.net)
          || typeof port.name !== 'string' || Object.keys(port).some(key => key !== 'name' && key !== 'net'))) invalidNativeField(`${path}/ports`);
        for (const [analysisIndex, analysis] of document.analyses.entries()) {
          if (analysis.type !== 'op' && analysis.type !== 'dc') invalidNativeField(`/input/document/analyses/${analysisIndex}/type`);
        }
        if (document.noiseAnalyses?.length) invalidNativeField('/input/document/noiseAnalyses');
        if (document.poleZeroAnalyses?.length) invalidNativeField('/input/document/poleZeroAnalyses');
      }
      if (component.type.toUpperCase() === 'X') {
        const targetName = component.subcircuit ?? component.params?.subcircuit;
        const target = typeof targetName === 'string' ? document.subcircuits.find(item => item.name.toUpperCase() === targetName.toUpperCase()) : undefined;
        if (subcircuit.components.some(item => ['J', 'S', 'W'].includes(item.type.toUpperCase())) || target?.components.some(item => ['J', 'S', 'W'].includes(item.type.toUpperCase()))) invalidNativeField(`/input/document/subcircuits/${index}/components/${componentIndex}/type`);
      }
      validateNativeResistor(component, `/input/document/subcircuits/${index}/components/${componentIndex}`);
      validateNativeGeometry(component, `/input/document/subcircuits/${index}/components/${componentIndex}`);
      if (jfetSubcircuitTransient) validateTransientSourcePorts(component, `/input/document/subcircuits/${index}/components/${componentIndex}`, true);
      if (jfet2Transient || jfetSubcircuitTransient) validateTransientSource(component, `/input/document/subcircuits/${index}/components/${componentIndex}`);
      if (jfetSubcircuitTransient) validateBoundedTransientSource(component, `/input/document/subcircuits/${index}/components/${componentIndex}`);
      const path = `/input/document/subcircuits/${index}/components/${componentIndex}`;
      if (component.type.toUpperCase() === 'K') invalidNativeField(`${path}/type`);
      // Preserve the legacy rejection for portless definitions containing W.
      if (component.type.toUpperCase() === 'W' && Array.isArray(subcircuit.ports) && !subcircuit.ports.length) invalidNativeField(`${path}/type`);
      if (['S', 'W'].includes(component.type.toUpperCase())) {
        validateNativeSubcircuitSwitch(component, subcircuit, document, index, path);
      }
      if (component.type.toUpperCase() === 'J') {
        // This bounded slice supports one-level definitions with global models only.
        for (const key of Object.keys(subcircuit)) {
          if (!['name', 'ports', 'components', 'models'].includes(key)) invalidNativeField(`/input/document/subcircuits/${index}/${jsonPointerSegment(key)}`);
        }
        for (const field of ['temperatureSweep', 'componentSweep', 'sourceSweep'] as const) {
          if (document[field] !== undefined) invalidNativeField(`/input/document/${field}`);
        }
        if (!isSafeSubcircuitToken(subcircuit.name)) invalidNativeField(`/input/document/subcircuits/${index}/name`);
        if (document.subcircuits.filter(item => item.name.toUpperCase() === subcircuit.name.toUpperCase()).length !== 1) invalidNativeField(`/input/document/subcircuits/${index}/name`);
        if (!Array.isArray(subcircuit.ports) || subcircuit.ports.length === 0 || subcircuit.ports.some(port => !isSafeSubcircuitToken(port)) || new Set(subcircuit.ports.map(port => port.toUpperCase())).size !== subcircuit.ports.length) invalidNativeField(`/input/document/subcircuits/${index}/ports`);
        if (subcircuit.models !== undefined && (!Array.isArray(subcircuit.models) || subcircuit.models.length > 0)) invalidNativeField(`/input/document/subcircuits/${index}/models`);
        for (const [bodyIndex, body] of subcircuit.components.entries()) {
          const bodyPath = `/input/document/subcircuits/${index}/components/${bodyIndex}`;
          if (!isSafeSubcircuitToken(body.name) || body.name[0]!.toUpperCase() !== body.type.toUpperCase()) invalidNativeField(`${bodyPath}/name`);
          if (!Array.isArray(body.ports) || body.ports.some(port => !port || !isSafeSubcircuitToken(port.net))) invalidNativeField(`${bodyPath}/ports`);
          const bodyModel = body.model ?? body.params?.modelName;
          if (bodyModel !== undefined && !isSafeSubcircuitToken(bodyModel)) invalidNativeField(`${bodyPath}/model`);
        }
        validateNativeJFET(component, document, path);
        const modelName = (component.model ?? component.params.modelName) as string;
        const modelIndex = document.models.findIndex(candidate => candidate.name.toUpperCase() === modelName.toUpperCase());
        if (document.models.filter(candidate => candidate.name.toUpperCase() === modelName.toUpperCase()).length !== 1) invalidNativeField(`${path}/model`);
        const model = document.models[modelIndex]!;
        if (model.params.LEVEL !== undefined && model.params.LEVEL !== 1) invalidNativeField(`${path}/model`);
        for (const [key, value] of Object.entries(model.params)) {
          if (!NJF_LEVEL1_PARAMETERS.has(key as keyof JFETParams) || typeof value !== 'number' || !Number.isFinite(value)) invalidNativeField(`/input/document/models/${modelIndex}/params/${jsonPointerSegment(key)}`);
        }
        for (const field of ['id', 'name'] as const) {
          if (typeof component[field] !== 'string' || !/^\S+$/.test(component[field])) invalidNativeField(`${path}/${field}`);
        }
        if (!/^j/i.test(component.name)) invalidNativeField(`${path}/name`);
        for (const [analysisIndex, analysis] of document.analyses.entries()) {
          if (!['op', 'dc', 'tran'].includes(analysis.type)) invalidNativeField(`/input/document/analyses/${analysisIndex}/type`);
          if (analysis.type === 'tran') {
            const analysisPath = `/input/document/analyses/${analysisIndex}`;
            for (const field of ['timestep', 'stopTime', 'maxTimestep'] as const) {
              const value = analysis[field];
              if ((field !== 'maxTimestep' || value !== undefined)
                && (typeof value !== 'number' || !Number.isFinite(value) || value <= 0)) invalidNativeField(`${analysisPath}/${field}`);
            }
            if (analysis.startTime !== undefined && (typeof analysis.startTime !== 'number' || !Number.isFinite(analysis.startTime)
              || analysis.startTime < 0 || analysis.startTime >= analysis.stopTime)) invalidNativeField(`${analysisPath}/startTime`);
          }
        }
        if (document.noiseAnalyses?.length) invalidNativeField('/input/document/noiseAnalyses');
        if (document.poleZeroAnalyses?.length) invalidNativeField('/input/document/poleZeroAnalyses');
        if (component.params.ICVGS !== undefined && component.params.ICVDS === undefined) invalidNativeField(`${path}/params/ICVGS`);
      }
    }
    circuit.addSubcircuit(coreSubcircuit(subcircuit, index));
  }
  for (const [index, component] of document.circuit.components.entries()) {
    const componentPath = `/input/document/circuit/components/${index}`;
    validateNativeResistor(component, componentPath);
    validateNativeGeometry(component, componentPath);
    if (component.type.toUpperCase() === 'S') {
      for (const key of Object.keys(component)) if (!['type', 'id', 'name', 'ports', 'params', 'model'].includes(key)) invalidNativeField(`${componentPath}/${jsonPointerSegment(key)}`);
      if (!component.params || typeof component.params !== 'object' || Array.isArray(component.params)) invalidNativeField(`${componentPath}/params`);
      for (const [key, value] of Object.entries(component.params)) {
        if (key === 'initiallyOn') {
          if (typeof value !== 'boolean') invalidNativeField(`${componentPath}/params/${key}`);
        } else if (key === 'modelName') {
          if (typeof value !== 'string' || !/^\S+$/.test(value) || (component.model !== undefined && (typeof component.model !== 'string' || component.model.toUpperCase() !== value.toUpperCase()))) invalidNativeField(`${componentPath}/params/${key}`);
        } else invalidNativeField(`${componentPath}/params/${jsonPointerSegment(key)}`);
      }
      if (!Array.isArray(component.ports) || component.ports.length !== 4 || component.ports.some(port => !port || typeof port.net !== 'string' || !/^\S+$/.test(port.net) || Object.keys(port).some(key => key !== 'name' && key !== 'net')) || !['p', 'n', 'ctrlP', 'ctrlN'].every(name => component.ports.filter(port => port.name === name).length === 1)) invalidNativeField(`${componentPath}/ports`);
      const name = component.model ?? component.params.modelName;
      if (typeof name !== 'string' || !/^\S+$/.test(name)) invalidNativeField(`${componentPath}/model`);
      const matches = document.models.filter(model => model.name.toUpperCase() === name.toUpperCase());
      if (matches.length !== 1 || matches[0]!.type.toUpperCase() !== 'SW') invalidNativeField(`${componentPath}/model`);
      const model = matches[0]!;
      const modelPath = `/input/document/models/${document.models.indexOf(model)}/params`;
      for (const [key, value] of Object.entries(model.params)) {
        if (!['RON', 'ROFF', 'VT', 'VH'].includes(key) || typeof value !== 'number' || !Number.isFinite(value)) invalidNativeField(`${modelPath}/${jsonPointerSegment(key)}`);
      }
      if (document.analyses.length !== 1) invalidNativeField('/input/document/analyses');
      const analysis = document.analyses[0]!;
      if (!['op', 'dc'].includes(analysis.type)) invalidNativeField('/input/document/analyses/0/type');
      if (analysis.type === 'dc') {
        if (analysis.secondary !== undefined) invalidNativeField('/input/document/analyses/0/secondary');
        if (typeof analysis.source !== 'string' || !document.circuit.components.some(item => item.type.toUpperCase() === 'V' && item.name.toUpperCase() === analysis.source.toUpperCase())) invalidNativeField('/input/document/analyses/0/source');
        for (const field of ['start', 'stop', 'step'] as const) if (typeof analysis[field] !== 'number' || !Number.isFinite(analysis[field])) invalidNativeField(`/input/document/analyses/0/${field}`);
        if (analysis.step === 0 || (analysis.stop - analysis.start) * analysis.step < 0) invalidNativeField('/input/document/analyses/0/step');
      }
      if (document.noiseAnalyses?.length) invalidNativeField('/input/document/noiseAnalyses');
      if (document.poleZeroAnalyses?.length) invalidNativeField('/input/document/poleZeroAnalyses');
      if (document.temperatureSweep) invalidNativeField('/input/document/temperatureSweep');
      if (document.componentSweep) invalidNativeField('/input/document/componentSweep');
      if (document.sourceSweep) invalidNativeField('/input/document/sourceSweep');
    }
    if (jfetSubcircuitTransient) validateTransientSourcePorts(component, componentPath);
    if (jfet2Transient || jfetSubcircuitTransient) validateTransientSource(component, componentPath);
    if (currentSwitchSubcircuitTransient || jfetSubcircuitTransient) validateBoundedTransientSource(component, componentPath);
    if (component.type.toUpperCase() === 'X') {
      const name = component.subcircuit ?? component.params?.subcircuit;
      const def = typeof name === 'string' ? document.subcircuits.find(item => item.name.toUpperCase() === name.toUpperCase()) : undefined;
      if (def?.components.some(item => ['J', 'S', 'W'].includes(item.type.toUpperCase()))) {
        for (const key of Object.keys(component)) {
          if (!['type', 'id', 'name', 'ports', 'params', 'subcircuit'].includes(key)) invalidNativeField(`${componentPath}/${jsonPointerSegment(key)}`);
        }
        if (!Array.isArray(component.ports) || component.ports.length !== def.ports.length || component.ports.some(port => !port || typeof port.net !== 'string' || !/^\S+$/.test(port.net))) invalidNativeField(`${componentPath}/ports`);
        if (def.components.some(item => ['S', 'W'].includes(item.type.toUpperCase()))) {
          for (const field of ['id', 'name'] as const) if (!isSafeSubcircuitToken(component[field])) invalidNativeField(`${componentPath}/${field}`);
          if (!/^x/i.test(component.name)) invalidNativeField(`${componentPath}/name`);
          if (component.ports.some(port => !isSafeSubcircuitToken(port.net) || Object.keys(port).some(key => key !== 'name' && key !== 'net'))) invalidNativeField(`${componentPath}/ports`);
        }
        if (!component.params || typeof component.params !== 'object' || Array.isArray(component.params)) invalidNativeField(`${componentPath}/params`);
        for (const key of Object.keys(component.params)) {
          if (key !== 'subcircuit' || component.subcircuit !== undefined) invalidNativeField(`${componentPath}/params/${jsonPointerSegment(key)}`);
        }
      }
    }
    if (['V', 'I'].includes(component.type.toUpperCase()) && component.params.waveform === 'ac') {
      for (const field of ['dc', 'magnitude', 'phase']) {
        const value = component.params[field];
        if (value !== undefined && (typeof value !== 'number' || !Number.isFinite(value))) invalidNativeField(`${componentPath}/params/${field}`);
      }
    }
    if (component.type.toUpperCase() === 'K') {
      const path = `/input/document/circuit/components/${index}`;
      for (const key of Object.keys(component)) {
        if (!['type', 'id', 'name', 'ports', 'params'].includes(key)) invalidNativeField(`${path}/${jsonPointerSegment(key)}`);
      }
      for (const field of ['id', 'name'] as const) {
        if (typeof component[field] !== 'string' || !/^\S+$/.test(component[field])) invalidNativeField(`${path}/${field}`);
        if (document.circuit.components.filter(other => typeof other[field] === 'string' && other[field].toUpperCase() === component[field].toUpperCase()).length !== 1) invalidNativeField(`${path}/${field}`);
      }
      if (!Array.isArray(component.ports) || component.ports.length !== 0) invalidNativeField(`${path}/ports`);
      if (!component.params || typeof component.params !== 'object' || Array.isArray(component.params)) invalidNativeField(`${path}/params`);
      for (const key of Object.keys(component.params)) {
        if (!['inductorA', 'inductorB', 'coupling'].includes(key)) invalidNativeField(`${path}/params/${jsonPointerSegment(key)}`);
      }
      for (const field of ['inductorA', 'inductorB'] as const) {
        const ref = component.params[field];
        if (typeof ref !== 'string' || !/^\S+$/.test(ref)) invalidNativeField(`${path}/params/${field}`);
        const matches = document.circuit.components.filter(other => typeof other.name === 'string' && other.name.toUpperCase() === ref.toUpperCase());
        if (matches.length !== 1 || matches[0]!.type.toUpperCase() !== 'L') invalidNativeField(`${path}/params/${field}`);
      }
      if ((component.params.inductorA as string).toUpperCase() === (component.params.inductorB as string).toUpperCase()) invalidNativeField(`${path}/params/inductorB`);
      const k = component.params.coupling;
      if (typeof k !== 'number' || !Number.isFinite(k) || k < -1 || k > 1) invalidNativeField(`${path}/params/coupling`);
      if (!Array.isArray(document.analyses) || document.analyses.length === 0) invalidNativeField('/input/document/analyses');
      for (const [analysisIndex, analysis] of document.analyses.entries()) {
        // Reject malformed transient directives before the solver can run with unbounded times.
        if (analysis.type !== 'ac' && (analysis.type !== 'tran'
          || !Number.isFinite(analysis.timestep) || analysis.timestep <= 0
          || !Number.isFinite(analysis.stopTime) || analysis.stopTime <= 0)) invalidNativeField(`/input/document/analyses/${analysisIndex}/type`);
      }
      if (document.noiseAnalyses?.length) invalidNativeField('/input/document/noiseAnalyses');
      if (document.poleZeroAnalyses?.length) invalidNativeField('/input/document/poleZeroAnalyses');
      continue;
    }
    if (component.type.toUpperCase() === 'J') validateNativeJFET(component, document, componentPath);
    if (component.type.toUpperCase() === 'V') {
      for (const field of ['portnum', 'z0']) {
        const value = component.params[field];
        if (value !== undefined && (typeof value !== 'number' || !Number.isFinite(value) || value <= 0
          || field === 'portnum' && !Number.isInteger(value))) invalidNativeField(`/input/document/circuit/components/${index}/params/${field}`);
      }
    }
    addComponent(circuit, component, `/input/document/circuit/components/${index}`);
  }
  for (const component of document.circuit.components) {
    if (component.type.toUpperCase() !== 'K') continue;
    const resolve = (field: 'inductorA' | 'inductorB') => document.circuit.components.find(other => other.name.toUpperCase() === (component.params[field] as string).toUpperCase())!.name;
    circuit.addInductorCoupling(component.name, resolve('inductorA'), resolve('inductorB'), component.params.coupling as number);
  }
  let stateNodes: Set<string> | undefined;
  for (const field of ['initialConditions', 'nodesets'] as const) {
    const states = document[field];
    if (states === undefined) continue;
    const path = `/input/document/${field}`;
    if (typeof states !== 'object' || states === null || Array.isArray(states)) invalidNativeField(path);
    const nodes = stateNodes ??= new Set([...circuit.compile(guard).nodeIndexMap.keys()].map(node => node.toLowerCase()));
    for (const [node, value] of Object.entries(states)) {
      const ground = ['0', 'gnd'].includes(node.toLowerCase());
      if (typeof value !== 'number' || !Number.isFinite(value)
        || (ground ? value !== 0 : !nodes.has(node.toLowerCase()))) {
        invalidNativeField(`${path}/${node.replaceAll('~', '~0').replaceAll('/', '~1')}`);
      }
      circuit.addInitialState(field === 'initialConditions' ? 'ic' : 'nodeset', {
        node: ground ? '0' : node, value,
      });
    }
  }
  for (const [index, analysis] of document.analyses.entries()) {
    if (analysis.type === 'tran' && analysis.uic !== undefined && analysis.uic !== true) {
      invalidNativeField(`/input/document/analyses/${index}/uic`);
    }
    if (analysis.type === 'dc' && document.temperatureSweep) {
      const path = `/input/document/analyses/${index}`;
      if (typeof analysis.source !== 'string' || !/^[^\s]+$/.test(analysis.source)) invalidNativeField(`${path}/source`);
      for (const field of ['start', 'stop', 'step'] as const) {
        if (typeof analysis[field] !== 'number' || !Number.isFinite(analysis[field])) invalidNativeField(`${path}/${field}`);
      }
      if (analysis.step === 0 || (analysis.stop > analysis.start && analysis.step < 0)
        || (analysis.stop < analysis.start && analysis.step > 0)) invalidNativeField(`${path}/step`);
      const targets = circuit.compile(guard).devices.filter(device => (device instanceof VoltageSource || device instanceof CurrentSource || device instanceof Resistor) && device.name.toUpperCase() === analysis.source.toUpperCase());
      if (analysis.source.toUpperCase() !== 'TEMP' && targets.length !== 1) invalidNativeField(`${path}/source`);
    }
    if (analysis.type === 'dc' && analysis.secondary !== undefined) {
      const path = `/input/document/analyses/${index}/secondary`;
      const secondary = analysis.secondary;
      if (typeof secondary !== 'object' || secondary === null || Array.isArray(secondary)) invalidNativeField(path);
      if (typeof secondary.source !== 'string' || !/^[^\s]+$/.test(secondary.source)) invalidNativeField(`${path}/source`);
      for (const field of ['start', 'stop', 'step'] as const) {
        if (typeof secondary[field] !== 'number' || !Number.isFinite(secondary[field])) invalidNativeField(`${path}/${field}`);
      }
      if (secondary.step === 0 || (secondary.stop > secondary.start && secondary.step < 0)
        || (secondary.stop < secondary.start && secondary.step > 0)) invalidNativeField(`${path}/step`);
      for (const field of Object.keys(secondary)) {
        if (!['source', 'start', 'stop', 'step'].includes(field)) invalidNativeField(`${path}/${field.replaceAll('~', '~0').replaceAll('/', '~1')}`);
      }
      const name = secondary.source.toUpperCase();
      if (name === analysis.source.toUpperCase()) invalidNativeField(`${path}/source`);
      const targets = circuit.compile(guard).devices.filter(device => (device instanceof VoltageSource || device instanceof CurrentSource || device instanceof Resistor) && device.name.toUpperCase() === name);
      if (name !== 'TEMP' && targets.length !== 1) invalidNativeField(`${path}/source`);
    }
    if (analysis.type === 'sens') {
      const path = `/input/document/analyses/${index}`;
      if (analysis.mode !== 'dc' && analysis.mode !== 'ac') invalidNativeField(`${path}/mode`);
      if (analysis.mode === 'ac') {
        if (!['dec', 'oct', 'lin'].includes(analysis.variation)) invalidNativeField(`${path}/variation`);
        for (const field of ['points', 'startFreq', 'stopFreq'] as const) {
          const value = analysis[field];
          if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0
            || field === 'points' && !Number.isInteger(value)) invalidNativeField(`${path}/${field}`);
        }
        if (analysis.stopFreq < analysis.startFreq) invalidNativeField(`${path}/stopFreq`);
      }
      for (const field of ['outputNode', 'outputReferenceNode'] as const) {
        if (field === 'outputReferenceNode' && analysis[field] === undefined) continue;
        if (typeof analysis[field] !== 'string' || !analysis[field].trim()) invalidNativeField(`${path}/${field}`);
      }
      if (analysis.outputType !== undefined && !['voltage', 'current'].includes(analysis.outputType)) invalidNativeField(`${path}/outputType`);
      if (analysis.outputType === 'current' && analysis.outputReferenceNode !== undefined) invalidNativeField(`${path}/outputReferenceNode`);
      for (const field of Object.keys(analysis)) {
        if (!['type', 'mode', 'outputNode', 'outputReferenceNode', 'outputType',
          ...(analysis.mode === 'ac' ? ['variation', 'points', 'startFreq', 'stopFreq'] : [])].includes(field)) {
          invalidNativeField(`${path}/${field.replaceAll('~', '~0').replaceAll('/', '~1')}`);
        }
      }
      // Use expanded nodes/devices rather than potentially stale declared net labels.
      const compiled = circuit.compile(guard);
      if (analysis.outputType === 'current') {
        const source = compiled.devices.find(device => device.name.toLowerCase() === analysis.outputNode.toLowerCase());
        if (!(source instanceof VoltageSource)) invalidNativeField(`${path}/outputNode`);
      } else {
        for (const field of ['outputNode', 'outputReferenceNode'] as const) {
          const name = analysis[field]?.toLowerCase();
          if (name === undefined || name === '0' || name === 'gnd') continue;
          if (![...compiled.nodeIndexMap].some(([node, index]) => node.toLowerCase() === name && index >= 0)) invalidNativeField(`${path}/${field}`);
        }
      }
    }
    if (analysis.type === 'tf') {
      const path = `/input/document/analyses/${index}`;
      if (typeof analysis.source !== 'string' || !/^[^\s]+$/.test(analysis.source)) invalidNativeField(`${path}/source`);
      if (typeof analysis.output !== 'string') invalidNativeField(`${path}/output`);
      const voltage = /^v\(\s*([^\s(),]+)\s*(?:,\s*([^\s(),]+)\s*)?\)$/i.exec(analysis.output);
      const current = /^i\(\s*(v[^\s(),]*)\s*\)$/i.exec(analysis.output);
      if (!voltage && !current) invalidNativeField(`${path}/output`);
    }
    if (analysis.type === 'disto') {
      const path = `/input/document/analyses/${index}`;
      for (const field of ['points', 'startFreq', 'stopFreq'] as const) {
        const value = analysis[field];
        if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0
          || field === 'points' && !Number.isInteger(value)) invalidDistoField(`${path}/${field}`);
      }
      if (analysis.variation !== 'dec') invalidDistoField(`${path}/variation`);
      if (analysis.stopFreq < analysis.startFreq) invalidDistoField(`${path}/stopFreq`);
      const ratio = analysis.f2OverF1;
      if (ratio !== undefined && (typeof ratio !== 'number' || !Number.isFinite(ratio) || ratio <= 0 || ratio >= 1)) invalidDistoField(`${path}/f2OverF1`);
    }
    if (analysis.type === 'sp') {
      for (const field of ['points', 'startFreq', 'stopFreq'] as const) {
        const value = analysis[field];
        if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0
          || field === 'points' && !Number.isInteger(value)) invalidNativeField(`/input/document/analyses/${index}/${field}`);
      }
      if (!['dec', 'oct', 'lin'].includes(analysis.variation)) invalidNativeField(`/input/document/analyses/${index}/variation`);
    }
    addAnalysis(circuit, analysis);
  }
  if (document.noiseAnalyses !== undefined) {
    const analyses = document.noiseAnalyses;
    const base = '/input/document/noiseAnalyses';
    if (!Array.isArray(analyses)) invalidNativeField(base);
    for (const [index, analysis] of analyses.entries()) {
      const path = `${base}/${index}`;
      if (!analysis || typeof analysis !== 'object' || Array.isArray(analysis)) invalidNativeField(path);
      if (analysis.type !== 'noise') invalidNativeField(`${path}/type`);
      for (const field of ['outputNode', 'inputSource', 'outputReferenceNode'] as const) {
        if (field === 'outputReferenceNode' && analysis[field] === undefined) continue;
        if (typeof analysis[field] !== 'string' || !analysis[field].trim()) invalidNativeField(`${path}/${field}`);
      }
      if (!['dec', 'oct', 'lin'].includes(analysis.variation)) invalidNativeField(`${path}/variation`);
      for (const field of ['points', 'startFreq', 'stopFreq'] as const) {
        const value = analysis[field];
        if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0
          || field === 'points' && !Number.isInteger(value)) invalidNativeField(`${path}/${field}`);
      }
      if (analysis.stopFreq < analysis.startFreq) invalidNativeField(`${path}/stopFreq`);
      for (const field of Object.keys(analysis)) {
        if (!['type', 'outputNode', 'outputReferenceNode', 'inputSource', 'variation', 'points', 'startFreq', 'stopFreq'].includes(field)) {
          invalidNativeField(`${path}/${field.replaceAll('~', '~0').replaceAll('/', '~1')}`);
        }
      }
      circuit.addAnalysis('noise', analysis);
    }
  }
  if (document.poleZeroAnalyses !== undefined) {
    const analyses = document.poleZeroAnalyses;
    if (!Array.isArray(analyses) || analyses.some(a => !a || a.type !== 'pz'
      || !['inputPositive', 'inputNegative', 'outputPositive', 'outputNegative'].every(key => typeof a[key as keyof typeof a] === 'string')
      || !['cur', 'vol'].includes(a.inputType) || !['pol', 'zer', 'pz'].includes(a.mode))) {
      throw new ProtocolExecutionError({ code: 'INVALID_REQUEST', message: 'Invalid poleZeroAnalyses', phase: 'validation', retryable: false, details: {} });
    }
    for (const analysis of analyses) circuit.addAnalysis('pz', analysis);
  }
  return circuit;
}

/** Resolve native .tf voltage outputs only after hierarchical nodes are expanded. */
function validateNativeTfOutputs(request: SimulationRequestV1, compiled: CompiledCircuit): void {
  if (request.input.format !== 'spice-ts') return;
  if (!request.input.document.analyses.some(analysis => analysis.type === 'tf')) return;
  const nodes = new Set([...compiled.nodeIndexMap.keys()].map(node => node.toLowerCase()));
  for (const [index, analysis] of request.input.document.analyses.entries()) {
    if (analysis.type !== 'tf') continue;
    const voltage = /^v\(\s*([^\s(),]+)\s*(?:,\s*([^\s(),]+)\s*)?\)$/i.exec(analysis.output);
    if (voltage && [voltage[1], voltage[2]].some(node => node !== undefined
      && !['0', 'gnd'].includes(node.toLowerCase()) && !nodes.has(node.toLowerCase()))) {
      invalidNativeField(`/input/document/analyses/${index}/output`);
    }
  }
}

function coreModel(model: CircuitModelV1): { name: string; type: string; params: Record<string, number> } {
  return { name: model.name, type: model.type, params: numberParams(model.params) };
}

function validateNativeCurrentSwitch(component: CircuitComponentV1, document: SpiceTsCircuitDocumentV1, path: string, scope = document.circuit.components): void {
  for (const key of Object.keys(component)) if (!['type', 'id', 'name', 'ports', 'params', 'model'].includes(key)) invalidNativeField(`${path}/${jsonPointerSegment(key)}`);
  for (const field of ['id', 'name'] as const) {
    if (typeof component[field] !== 'string' || !/^\S+$/.test(component[field])) invalidNativeField(`${path}/${field}`);
    if (scope.filter(item => typeof item[field] === 'string' && item[field].toUpperCase() === component[field].toUpperCase()).length !== 1) invalidNativeField(`${path}/${field}`);
  }
  if (!/^w/i.test(component.name)) invalidNativeField(`${path}/name`);
  if (!Array.isArray(component.ports) || component.ports.length !== 2
    || !['p', 'n'].every(name => component.ports.filter(port => port?.name === name).length === 1)
    || component.ports.some(port => !port || typeof port.net !== 'string' || !/^\S+$/.test(port.net) || Object.keys(port).some(key => !['name', 'net'].includes(key)))) invalidNativeField(`${path}/ports`);
  if (!component.params || typeof component.params !== 'object' || Array.isArray(component.params)) invalidNativeField(`${path}/params`);
  for (const key of Object.keys(component.params)) if (!['controlSource', 'initiallyOn'].includes(key)) invalidNativeField(`${path}/params/${jsonPointerSegment(key)}`);
  const control = component.params.controlSource;
  if (typeof control !== 'string' || !/^\S+$/.test(control)) invalidNativeField(`${path}/params/controlSource`);
  const sources = scope.filter(item => typeof item.name === 'string' && item.name.toUpperCase() === control.toUpperCase());
  if (sources.length !== 1 || sources[0]!.type.toUpperCase() !== 'V') invalidNativeField(`${path}/params/controlSource`);
  if (component.params.initiallyOn !== undefined && typeof component.params.initiallyOn !== 'boolean') invalidNativeField(`${path}/params/initiallyOn`);
  if (typeof component.model !== 'string' || !/^\S+$/.test(component.model)) invalidNativeField(`${path}/model`);
  const models = document.models.filter(model => typeof model.name === 'string' && model.name.toUpperCase() === component.model!.toUpperCase());
  if (models.length !== 1 || typeof models[0]!.type !== 'string' || models[0]!.type.toUpperCase() !== 'CSW') invalidNativeField(`${path}/model`);
  const model = models[0]!; const modelPath = `/input/document/models/${document.models.indexOf(model)}/params`;
  if (!model.params || typeof model.params !== 'object' || Array.isArray(model.params)) invalidNativeField(modelPath);
  for (const [key, value] of Object.entries(model.params)) {
    if (!['RON', 'ROFF', 'IT', 'IH'].includes(key) || typeof value !== 'number' || !Number.isFinite(value) || (['RON', 'ROFF'].includes(key) && value <= 0)) invalidNativeField(`${modelPath}/${jsonPointerSegment(key)}`);
  }
  if (!Array.isArray(document.analyses) || document.analyses.length !== 1) invalidNativeField('/input/document/analyses');
  const analysis = document.analyses[0]!;
  if (!['op', 'dc', 'tran'].includes(analysis.type)) invalidNativeField('/input/document/analyses/0/type');
  if (analysis.type === 'tran') {
    const path = '/input/document/analyses/0';
    for (const field of ['timestep', 'stopTime', 'maxTimestep'] as const) {
      const value = analysis[field];
      if ((field !== 'maxTimestep' || value !== undefined)
        && (typeof value !== 'number' || !Number.isFinite(value) || value <= 0)) invalidNativeField(`${path}/${field}`);
    }
    if (analysis.startTime !== undefined && (typeof analysis.startTime !== 'number' || !Number.isFinite(analysis.startTime)
      || analysis.startTime < 0 || analysis.startTime >= analysis.stopTime)) invalidNativeField(`${path}/startTime`);
  }
  if (analysis.type === 'dc') {
    if (analysis.secondary !== undefined) invalidNativeField('/input/document/analyses/0/secondary');
    if (typeof analysis.source !== 'string' || !document.circuit.components.some(item => item.type.toUpperCase() === 'V' && item.name.toUpperCase() === analysis.source.toUpperCase())) invalidNativeField('/input/document/analyses/0/source');
  }
  for (const field of ['sourceSweep', 'componentSweep', 'temperatureSweep', 'noiseAnalyses', 'poleZeroAnalyses'] as const) {
    const value = document[field];
    if (value !== undefined && (!Array.isArray(value) || value.length > 0)) invalidNativeField(`/input/document/${field}`);
  }
}

function validateNativeJFET(component: CircuitComponentV1, document: SpiceTsCircuitDocumentV1, path: string): void {
  for (const key of Object.keys(component)) {
    if (!['type', 'id', 'name', 'ports', 'params', 'model'].includes(key)) invalidNativeField(`${path}/${jsonPointerSegment(key)}`);
  }
  if (!component.params || typeof component.params !== 'object' || Array.isArray(component.params)) invalidNativeField(`${path}/params`);
  const modelName = component.model ?? component.params?.modelName;
  if (typeof modelName !== 'string' || !/^\S+$/.test(modelName)) invalidNativeField(`${path}/model`);
  const model = document.models.find(candidate => candidate.name.toUpperCase() === modelName.toUpperCase());
  if (!model || !['NJF', 'PJF'].includes(model.type.toUpperCase()) || (model.params.LEVEL !== undefined && ![1, 2].includes(model.params.LEVEL as number))) invalidNativeField(`${path}/model`);
  if (model.params.LEVEL === 2) {
    for (const [analysisIndex, analysis] of document.analyses.entries()) {
      const analysisPath = `/input/document/analyses/${analysisIndex}`;
      if (!['op', 'dc', 'ac', 'tran'].includes(analysis.type)) invalidNativeField(`${analysisPath}/type`);
      if (analysis.type === 'tran') {
        for (const field of ['timestep', 'stopTime', 'maxTimestep'] as const) {
          const value = analysis[field];
          if ((field !== 'maxTimestep' || value !== undefined)
            && (typeof value !== 'number' || !Number.isFinite(value) || value <= 0)) invalidNativeField(`${analysisPath}/${field}`);
        }
        if (analysis.startTime !== undefined && (typeof analysis.startTime !== 'number' || !Number.isFinite(analysis.startTime)
          || analysis.startTime < 0 || analysis.startTime >= analysis.stopTime)) invalidNativeField(`${analysisPath}/startTime`);
      }
      if (analysis.type === 'ac') {
        if (!['lin', 'dec', 'oct'].includes(analysis.variation)) invalidNativeField(`${analysisPath}/variation`);
        for (const field of ['points', 'startFreq', 'stopFreq'] as const) {
          const value = analysis[field];
          if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0
            || field === 'points' && !Number.isInteger(value)) invalidNativeField(`${analysisPath}/${field}`);
        }
        if (analysis.stopFreq < analysis.startFreq) invalidNativeField(`${analysisPath}/stopFreq`);
      }
      if (analysis.type === 'dc') {
        const sources: [unknown, string][] = [[analysis.source, `${analysisPath}/source`]];
        if (analysis.secondary) sources.push([analysis.secondary.source, `${analysisPath}/secondary/source`]);
        for (const [source, sourcePath] of sources) {
          if (typeof source !== 'string' || !document.circuit.components.some(item => ['V', 'I'].includes(item.type.toUpperCase()) && item.name.toUpperCase() === source.toUpperCase())) invalidNativeField(sourcePath);
        }
      }
    }
    if (document.noiseAnalyses?.length) invalidNativeField('/input/document/noiseAnalyses');
    if (document.poleZeroAnalyses?.length) invalidNativeField('/input/document/poleZeroAnalyses');
  }
  if (!Array.isArray(component.ports) || component.ports.length !== 3) invalidNativeField(`${path}/ports`);
  const names = component.ports.map(port => port?.name);
  const namedPorts = ['drain', 'gate', 'source'];
  if (!(namedPorts.every(name => names.filter(value => value === name).length === 1)
    || ['0', '1', '2'].every(name => names.filter(value => value === name).length === 1))
    || component.ports.some(port => typeof port.net !== 'string' || !/^\S+$/.test(port.net)
      || Object.keys(port).some(key => key !== 'name' && key !== 'net'))) invalidNativeField(`${path}/ports`);
  for (const [field, value] of Object.entries(component.params)) {
    if (field === 'modelName') {
      if (typeof value !== 'string' || !/^\S+$/.test(value) || (component.model !== undefined && component.model.toUpperCase() !== value.toUpperCase())) invalidNativeField(`${path}/params/${field}`);
    } else if (field === 'OFF') {
      if (typeof value !== 'boolean') invalidNativeField(`${path}/params/${field}`);
    } else if (!['AREA', 'M', 'ICVDS', 'ICVGS'].includes(field) || typeof value !== 'number'
      || !Number.isFinite(value) || (['AREA', 'M'].includes(field) && value <= 0)) invalidNativeField(`${path}/params/${jsonPointerSegment(field)}`);
  }
}

// Serialized body identifiers must survive SPICE tokenization and comments unchanged.
function isSafeSubcircuitToken(value: unknown): value is string {
  return typeof value === 'string' && /^[^\s,()=;${}]+$/.test(value) && !value.includes('//');
}

function coreSubcircuit(subcircuit: SubcircuitV1, index: number): { name: string; ports: string[]; params: Record<string, number>; body: string[] } {
  return {
    name: subcircuit.name,
    ports: [...subcircuit.ports],
    params: {},
    body: [
      ...(subcircuit.models ?? []).map(modelLine),
      ...subcircuit.components.map((component, componentIndex) => componentLine(component, `/input/document/subcircuits/${index}/components/${componentIndex}`)),
    ],
  };
}

function validateTransientSourcePorts(component: CircuitComponentV1, path: string, serializedBody = false): void {
  if (!['V', 'I'].includes(component.type.toUpperCase())) return;
  if (!Array.isArray(component.ports) || component.ports.length !== 2
    || component.ports.some(port => !port || (serializedBody ? !isSafeSubcircuitToken(port.net) : typeof port.net !== 'string' || !/^\S+$/.test(port.net)))) invalidNativeField(`${path}/ports`);
}

function validateBoundedTransientSource(component: CircuitComponentV1, path: string): void {
  if (!['V', 'I'].includes(component.type.toUpperCase())) return;
  const params = component.params;
  if (!params || typeof params !== 'object' || Array.isArray(params)) invalidNativeField(`${path}/params`);
  if (params.waveform !== undefined && params.waveform !== 'pulse') invalidNativeField(`${path}/params/waveform`);
  const fields = params.waveform === 'pulse' ? ['v1', 'v2', 'delay', 'rise', 'fall', 'width', 'period'] : ['dc'];
  for (const key of Object.keys(params)) if (key !== 'waveform' && !fields.includes(key)) invalidNativeField(`${path}/params/${jsonPointerSegment(key)}`);
  for (const field of fields) {
    const value = params[field];
    if (typeof value !== 'number' || !Number.isFinite(value) || (['delay', 'rise', 'fall', 'width'].includes(field) && value < 0) || (field === 'period' && value <= 0)) invalidNativeField(`${path}/params/${field}`);
  }
}

function validateTransientSource(component: CircuitComponentV1, path: string): void {
  if (['V', 'I'].includes(component.type.toUpperCase())) {
    if (!component.params || typeof component.params !== 'object' || Array.isArray(component.params)) invalidNativeField(`${path}/params`);
    for (const [field, value] of Object.entries(component.params)) {
      if (typeof value === 'number' && !Number.isFinite(value)) invalidNativeField(`${path}/params/${jsonPointerSegment(field)}`);
    }
    if (component.params.waveform === 'pwl' && Array.isArray(component.params.points)) {
      for (const [pointIndex, point] of component.params.points.entries()) {
        if (point && typeof point === 'object' && !Array.isArray(point)) {
          for (const field of ['time', 'value'] as const) {
            const value = point[field];
            if (typeof value === 'number' && !Number.isFinite(value)) invalidNativeField(`${path}/params/points/${pointIndex}/${field}`);
          }
        }
      }
    }
  }
  if (['V', 'I'].includes(component.type.toUpperCase()) && component.params.waveform === 'pwl' && typeof component.params.points === 'string') {
    try { parseIrPwlPoints(component.params.points); } catch { invalidNativeField(`${path}/params/points`); }
  }
}

function validateNativeSubcircuitSwitch(component: CircuitComponentV1, subcircuit: SubcircuitV1, document: SpiceTsCircuitDocumentV1, index: number, path: string): void {
  const scope = `/input/document/subcircuits/${index}`;
  const current = component.type.toUpperCase() === 'W';
  for (const key of Object.keys(subcircuit)) if (!['name', 'ports', 'components', 'models'].includes(key)) invalidNativeField(`${scope}/${jsonPointerSegment(key)}`);
  if (!isSafeSubcircuitToken(subcircuit.name)) invalidNativeField(`${scope}/name`);
  if (document.subcircuits.filter(item => item.name.toUpperCase() === subcircuit.name.toUpperCase()).length !== 1) invalidNativeField(`${scope}/name`);
  if (!Array.isArray(subcircuit.ports) || !subcircuit.ports.length || subcircuit.ports.some(port => !isSafeSubcircuitToken(port)) || new Set(subcircuit.ports.map(port => port.toUpperCase())).size !== subcircuit.ports.length) invalidNativeField(`${scope}/ports`);
  if (subcircuit.models !== undefined && (!Array.isArray(subcircuit.models) || subcircuit.models.length)) invalidNativeField(`${scope}/models`);
  if (current && typeof component.params?.controlSource === 'string') {
    const control = component.params.controlSource.toUpperCase();
    if (subcircuit.components.filter(item => typeof item.name === 'string' && item.name.toUpperCase() === control).length > 1) invalidNativeField(`${path}/params/controlSource`);
  }
  for (const [i, body] of subcircuit.components.entries()) {
    const p = `${scope}/components/${i}`;
    if (!['R', 'I', 'V', current ? 'W' : 'S'].includes(body.type.toUpperCase())) invalidNativeField(`${p}/type`);
    if (!isSafeSubcircuitToken(body.name) || body.name[0]!.toUpperCase() !== body.type.toUpperCase()) invalidNativeField(`${p}/name`);
    if (!isSafeSubcircuitToken(body.id)) invalidNativeField(`${p}/id`);
    if (!Array.isArray(body.ports) || body.ports.some(port => !port || !isSafeSubcircuitToken(port.net) || Object.keys(port).some(key => key !== 'name' && key !== 'net'))) invalidNativeField(`${p}/ports`);
    if (subcircuit.components.filter(other => other.name.toUpperCase() === body.name.toUpperCase()).length !== 1) invalidNativeField(`${p}/name`);
    if (!['S', 'W'].includes(body.type.toUpperCase())) {
      for (const key of Object.keys(body)) if (!['id', 'name', 'type', 'ports', 'params'].includes(key)) invalidNativeField(`${p}/${jsonPointerSegment(key)}`);
      if (body.ports.length !== 2 || !['p', 'n'].every(name => body.ports.filter(port => port.name === name).length === 1)) invalidNativeField(`${p}/ports`);
      if (!body.params || typeof body.params !== 'object' || Array.isArray(body.params)) invalidNativeField(`${p}/params`);
      const allowed = body.type.toUpperCase() === 'R' ? ['resistance', 'TC1', 'TC2', 'M', 'SCALE'] : ['dc'];
      for (const [key, value] of Object.entries(body.params)) if (!allowed.includes(key) || typeof value !== 'number' || !Number.isFinite(value)) invalidNativeField(`${p}/params/${jsonPointerSegment(key)}`);
      const requiredField = body.type.toUpperCase() === 'R' ? 'resistance' : 'dc';
      if (typeof body.params[requiredField] !== 'number') invalidNativeField(`${p}/params/${requiredField}`);
    }
  }
  if (current) {
    validateNativeCurrentSwitch(component, document, path, subcircuit.components);
    if (!isSafeSubcircuitToken(component.params.controlSource)) invalidNativeField(`${path}/params/controlSource`);
    if (!isSafeSubcircuitToken(component.model)) invalidNativeField(`${path}/model`);
    if (document.analyses[0]?.type === 'dc') {
      const analysis = document.analyses[0];
      for (const field of ['start', 'stop', 'step'] as const) if (typeof analysis[field] !== 'number' || !Number.isFinite(analysis[field])) invalidNativeField(`/input/document/analyses/0/${field}`);
      if (analysis.step === 0 || (analysis.stop - analysis.start) * analysis.step < 0) invalidNativeField('/input/document/analyses/0/step');
    }
    return;
  }
  for (const key of Object.keys(component)) if (!['type', 'id', 'name', 'ports', 'params', 'model'].includes(key)) invalidNativeField(`${path}/${jsonPointerSegment(key)}`);
  if (!component.params || typeof component.params !== 'object' || Array.isArray(component.params)) invalidNativeField(`${path}/params`);
  for (const [key, value] of Object.entries(component.params)) {
    if (key === 'initiallyOn') { if (typeof value !== 'boolean') invalidNativeField(`${path}/params/${key}`); }
    else if (key === 'modelName') { if (!isSafeSubcircuitToken(value) || (component.model !== undefined && (!isSafeSubcircuitToken(component.model) || component.model.toUpperCase() !== value.toUpperCase()))) invalidNativeField(`${path}/params/${key}`); }
    else invalidNativeField(`${path}/params/${jsonPointerSegment(key)}`);
  }
  if (component.ports.length !== 4 || component.ports.some(port => Object.keys(port).some(key => key !== 'name' && key !== 'net')) || !['p', 'n', 'ctrlP', 'ctrlN'].every(name => component.ports.filter(port => port.name === name).length === 1)) invalidNativeField(`${path}/ports`);
  const name = component.model ?? component.params.modelName;
  if (!isSafeSubcircuitToken(name)) invalidNativeField(`${path}/model`);
  const matches = document.models.filter(model => model.name.toUpperCase() === name.toUpperCase());
  if (matches.length !== 1 || matches[0]!.type.toUpperCase() !== 'SW') invalidNativeField(`${path}/model`);
  for (const [key, value] of Object.entries(matches[0]!.params)) if (!['RON', 'ROFF', 'VT', 'VH'].includes(key) || typeof value !== 'number' || !Number.isFinite(value)) invalidNativeField(`/input/document/models/${document.models.indexOf(matches[0]!)}/params/${jsonPointerSegment(key)}`);
  if (document.analyses.length !== 1) invalidNativeField('/input/document/analyses');
  const analysis = document.analyses[0]!;
  if (!['op', 'dc', 'tran'].includes(analysis.type)) invalidNativeField('/input/document/analyses/0/type');
  if (analysis.type === 'tran') {
    const path = '/input/document/analyses/0';
    for (const field of ['timestep', 'stopTime', 'maxTimestep'] as const) {
      const value = analysis[field];
      if ((field !== 'maxTimestep' || value !== undefined)
        && (typeof value !== 'number' || !Number.isFinite(value) || value <= 0)) invalidNativeField(`${path}/${field}`);
    }
    if (analysis.startTime !== undefined && (typeof analysis.startTime !== 'number' || !Number.isFinite(analysis.startTime)
      || analysis.startTime < 0 || analysis.startTime >= analysis.stopTime)) invalidNativeField(`${path}/startTime`);
  }
  if (analysis.type === 'dc') {
    if (analysis.secondary !== undefined) invalidNativeField('/input/document/analyses/0/secondary');
    if (typeof analysis.source !== 'string' || !document.circuit.components.some(item => item.type.toUpperCase() === 'V' && item.name.toUpperCase() === analysis.source.toUpperCase())) invalidNativeField('/input/document/analyses/0/source');
    for (const field of ['start', 'stop', 'step'] as const) if (typeof analysis[field] !== 'number' || !Number.isFinite(analysis[field])) invalidNativeField(`/input/document/analyses/0/${field}`);
    if (analysis.step === 0 || (analysis.stop - analysis.start) * analysis.step < 0) invalidNativeField('/input/document/analyses/0/step');
  }
  for (const field of ['temperatureSweep', 'componentSweep', 'sourceSweep'] as const) if (document[field] !== undefined) invalidNativeField(`/input/document/${field}`);
  if (document.noiseAnalyses?.length) invalidNativeField('/input/document/noiseAnalyses');
  if (document.poleZeroAnalyses?.length) invalidNativeField('/input/document/poleZeroAnalyses');
}

function validateNativeResistor(component: CircuitComponentV1, path: string): void {
  if (component.type.toUpperCase() !== 'R') return;
  for (const field of ['TC1', 'TC2', 'M', 'SCALE']) {
    const value = component.params[field];
    if (value !== undefined && (typeof value !== 'number' || !Number.isFinite(value)
      || (['M', 'SCALE'].includes(field) && value <= 0))) invalidNativeField(`${path}/params/${field}`);
  }
}

function validateNativeGeometry(component: CircuitComponentV1, path: string): void {
  const type = component.type.toUpperCase();
  if (type !== 'D' && type !== 'Q') return;
  if (!Array.isArray(component.ports) || component.ports.length !== (type === 'D' ? 2 : 3)) invalidNativeField(`${path}/ports`);
  for (const [field, value] of Object.entries(component.params)) {
    if (field === 'modelName') {
      if (typeof value !== 'string') invalidNativeField(`${path}/params/modelName`);
    } else if (!['AREA', 'M'].includes(field) || typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
      invalidNativeField(`${path}/params/${jsonPointerSegment(field)}`);
    }
  }
}

function invalidNativeField(path: string): never {
  throw new ProtocolExecutionError({ code: 'INVALID_REQUEST', message: `Invalid native field at ${path}`, phase: 'validation', retryable: false, details: { path } });
}

function addAnalysis(circuit: Circuit, analysis: NativeAnalysisV1): void {
  switch (analysis.type) {
    case 'op': circuit.addAnalysis('op'); break;
    case 'dc': circuit.addAnalysis('dc', analysis); break;
    case 'tran': circuit.addAnalysis('tran', { ...analysis, useInitialConditions: analysis.uic }); break;
    case 'ac': circuit.addAnalysis('ac', analysis); break;
    case 'sp': circuit.addAnalysis('sp', analysis); break;
    case 'disto': circuit.addAnalysis('disto', analysis); break;
    case 'sens':
      if (analysis.mode === 'dc') circuit.addAnalysis('sens', analysis);
      else circuit.addAnalysis('sens', analysis);
      break;
    case 'tf': {
      const voltage = /^v\(\s*([^\s(),]+)\s*(?:,\s*([^\s(),]+)\s*)?\)$/i.exec(analysis.output);
      const current = /^i\(\s*(v[^\s(),]*)\s*\)$/i.exec(analysis.output);
      if (voltage) circuit.addAnalysis('tf', { outputNode: voltage[1], outputReferenceNode: voltage[2], inputSource: analysis.source });
      else if (current) circuit.addAnalysis('tf', { outputSource: current[1], inputSource: analysis.source });
      else invalidNativeField('/input/document/analyses/output');
      break;
    }

  }
}

/** Test whether the native conversion forwards a numeric field to the circuit builder. */
export function nativeNumericParameterIsMapped(component: CircuitComponentV1, keys: string[]): boolean {
  if (component.type.toUpperCase() === 'K') return keys.length === 1 && keys[0] === 'coupling';
  const copy = structuredClone(component);
  let parent: unknown = copy.params;
  for (const key of keys.slice(0, -1)) parent = (parent as Record<string, unknown>)[key];
  // Avoid mistaking an equal value elsewhere in the component for the marker.
  const contains = (value: unknown, marker: number): boolean => value === marker ||
    (value !== null && typeof value === 'object' && Object.values(value).some(item => contains(item, marker)));
  let marker = Number.MAX_VALUE;
  while (contains(copy, marker)) marker /= 2;
  (parent as Record<string, unknown>)[keys[keys.length - 1]] = marker;
  let mapped = false;
  const sink = new Proxy({}, { get: () => (...args: unknown[]) => { if (contains(args, marker)) mapped = true; } }) as Circuit;
  addComponent(sink, copy);
  return mapped;
}

function addComponent(circuit: Circuit, component: CircuitComponentV1, path?: string): void {
  if (component.type.toUpperCase() === 'B' && path) {
    if (!Array.isArray(component.ports) || component.ports.length !== 2
      || component.ports.some(port => !port || typeof port.net !== 'string' || !port.net.trim())) invalidNativeField(`${path}/ports`);
    if (!component.params || typeof component.params !== 'object' || Array.isArray(component.params)) invalidNativeField(`${path}/params`);
  }
  const p = component.params;
  if ((component.type.toUpperCase() === 'V' || component.type.toUpperCase() === 'I') && (p.waveform === 'sffm' || p.waveform === 'am')
    && (!Array.isArray(component.ports) || component.ports.length !== 2 || component.ports.some(port => !port || typeof port.net !== 'string' || port.net.trim() === ''))) {
    throw new InvalidCircuitError(`Native ${p.waveform.toUpperCase()} source '${component.name}' requires two valid ports`);
  }
  const nodes = component.ports.map(port => port.net);
  const named = (name: string, fallback: number): string => component.ports.find(port => port.name === name)?.net ?? nodes[fallback]!;
  const model = component.model ?? stringParam(p, 'modelName');
  switch (component.type.toUpperCase()) {
    case 'B': {
      for (const key of Object.keys(component)) {
        if (!['type', 'id', 'name', 'ports', 'params', 'model', 'subcircuit'].includes(key)) invalidNativeField(`${path}/${key.replaceAll('~', '~0').replaceAll('/', '~1')}`);
      }
      if (p.kind !== 'voltage' && p.kind !== 'current') invalidNativeField(`${path}/params/kind`);
      if (typeof p.expression !== 'string' || !p.expression.trim()) invalidNativeField(`${path}/params/expression`);
      for (const key of Object.keys(p)) {
        if (key !== 'kind' && key !== 'expression') invalidNativeField(`${path}/params/${key.replaceAll('~', '~0').replaceAll('/', '~1')}`);
      }
      if (component.model !== undefined) invalidNativeField(`${path}/model`);
      if (component.subcircuit !== undefined) invalidNativeField(`${path}/subcircuit`);
      let expression;
      try { expression = parseBehavioralExpression(p.expression); }
      catch { invalidNativeField(`${path}/params/expression`); }
      if (p.kind === 'voltage') circuit.addBehavioralVoltageSource(component.name, nodes[0]!, nodes[1]!, expression);
      else circuit.addBehavioralCurrentSource(component.name, nodes[0]!, nodes[1]!, expression);
      break;
    }
    case 'R': circuit.addResistor(component.name, named('p', 0), named('n', 1), numberParam(p, 'resistance'), numberParams({ TC1: p.TC1, TC2: p.TC2, M: p.M, SCALE: p.SCALE })); break;
    case 'C': circuit.addCapacitor(component.name, named('p', 0), named('n', 1), optionalNumber(p, 'capacitance'), model, numberParamsExcept(p, ['capacitance', 'modelName'])); break;
    case 'L': circuit.addInductor(component.name, named('p', 0), named('n', 1), optionalNumber(p, 'inductance'), model, numberParamsExcept(p, ['inductance', 'modelName'])); break;
    case 'V':
      // ngspice-47 vsrc has no `m` ("unknown parameter (m)"), as in the SPICE parser.
      if (p.m !== undefined) throw new InvalidCircuitError(VOLTAGE_SOURCE_MULTIPLIER_ERROR);
      circuit.addVoltageSource(component.name, named('p', 0), named('n', 1), waveform(p),
        p.portnum === undefined ? undefined : { number: numberParam(p, 'portnum'), z0: optionalNumber(p, 'z0') ?? 50 });
      break;
    case 'I': circuit.addCurrentSource(component.name, named('p', 0), named('n', 1), waveform(p), optionalNumber(p, 'm')); break;
    case 'D': circuit.addDiode(component.name, named('anode', 0), named('cathode', 1), model, numberParamsExcept(p, ['modelName'])); break;
    case 'S': circuit.addVoltageSwitch(component.name, named('p', 0), named('n', 1), named('ctrlP', 2), named('ctrlN', 3), required(model, 'model'), p.initiallyOn as boolean | undefined); break;
    case 'Q': circuit.addBJT(component.name, named('collector', 0), named('base', 1), named('emitter', 2), required(model, 'model'), undefined, undefined, numberParamsExcept(p, ['modelName'])); break;
    case 'J': {
      const params: JFETInstanceParams = {};
      for (const key of ['AREA', 'M', 'ICVDS', 'ICVGS'] as const) if (p[key] !== undefined) params[key] = p[key] as number;
      if (p.OFF !== undefined) params.OFF = p.OFF as boolean;
      const port = (name: string, index: string): string => component.ports.find(item => item.name === name || item.name === index)!.net;
      circuit.addJFET(component.name, port('drain', '0'), port('gate', '1'), port('source', '2'), required(model, 'model'), params);
      break;
    }
    case 'M': circuit.addMOSFET(component.name, named('drain', 0), named('gate', 1), named('source', 2), required(model, 'model'), numberParamsExcept(p, ['modelName', 'channelType']), component.ports.find(port => port.name === 'bulk')?.net); break;
    case 'E': circuit.addVCVS(component.name, named('outP', 2), named('outN', 3), named('ctrlP', 0), named('ctrlN', 1), numberParam(p, 'gain')); break;
    case 'G': circuit.addVCCS(component.name, named('outP', 2), named('outN', 3), named('ctrlP', 0), named('ctrlN', 1), numberParam(p, 'gm')); break;
    case 'H': circuit.addCCVS(component.name, named('outP', 0), named('outN', 1), required(stringParam(p, 'controlSource'), 'controlSource'), numberParam(p, 'gain')); break;
    case 'F': circuit.addCCCS(component.name, named('outP', 0), named('outN', 1), required(stringParam(p, 'controlSource'), 'controlSource'), numberParam(p, 'gain')); break;
    case 'W': circuit.addCurrentSwitch(component.name, named('p', 0), named('n', 1), p.controlSource as string, required(model, 'model'), (p.initiallyOn as boolean | undefined) ?? false); break;
    case 'X': circuit.addSubcircuitInstance(component.name, nodes, required(component.subcircuit ?? stringParam(p, 'subcircuit'), 'subcircuit'), numberParamsExcept(p, ['subcircuit'])); break;
    default: throw new InvalidCircuitError(`Unsupported native component type '${component.type}'`);
  }
}

function appendAnalysisResult(
  target: AnalysisResultV1[],
  result: SimulationResult,
  analysis: ProtocolCoreAnalysis,
  analysisIndex: number,
  nodeNames: string[],
  branchNames: string[],
  circuit: Circuit,
): void {
  if (result.steps) {
    result.steps.forEach((step, index) => target.push(serializeOne(step, analysis, analysisIndex, nodeNames, branchNames, circuit, {
      index, parameter: step.paramName, value: step.paramValue,
    })));
  } else {
    target.push(serializeOne(result, analysis, analysisIndex, nodeNames, branchNames, circuit));
  }
}

function serializeOne(
  result: SimulationResult | StepResult,
  analysis: ProtocolCoreAnalysis,
  analysisIndex: number,
  nodeNames: string[],
  branchNames: string[],
  circuit: Circuit,
  step?: StepCoordinateV1,
): AnalysisResultV1 {
  switch (analysis.type) {
    case 'op': return serializeOp(required(result.dc, 'operating-point result'), analysisIndex, nodeNames, branchNames, step);
    case 'dc': return serializeDc(required(result.dcSweep, 'DC-sweep result'), analysis, analysisIndex, nodeNames, branchNames, circuit, step);
    case 'tran': return serializeTransient(required(result.transient, 'transient result'), analysisIndex, nodeNames, branchNames, step);
    case 'ac': return serializeAc(required(result.ac, 'AC result'), analysisIndex, nodeNames, branchNames, step);
    case 'disto': {
      const distortion = required('distortion' in result ? result.distortion : undefined, 'distortion result');
      const harmonic = (order: 2 | 3) => ({
        voltagesV: sortedRecord([...distortion.voltageNames(order)], name => distortion.voltage(name, order)),
        currentsA: sortedRecord([...distortion.currentNames(order)], name => distortion.current(name, order)),
      });
      return { type: 'disto', analysisIndex, frequencyHz: [...distortion.frequencies], harmonics: { second: harmonic(2), third: harmonic(3) } };
    }
    case 'tf': {
      const tf = required(result.transferFunction, 'transfer-function result');
      return withStep({ type: 'tf', analysisIndex, transferFunction: tf.transfer, inputResistanceOhm: tf.inputResistance, outputResistanceOhm: tf.outputResistance }, step);
    }
  }
}

function serializeOp(result: DCResult, analysisIndex: number, nodes: string[], branches: string[], step?: StepCoordinateV1): AnalysisResultV1 {
  return withStep({
    type: 'op', analysisIndex,
    voltagesV: sortedRecord(nodes, name => result.voltage(name)),
    currentsA: sortedRecord(branches, name => result.current(name)),
  }, step);
}

function serializeDc(result: DCSweepResult, analysis: Extract<AnalysisCommand, { type: 'dc' }>, analysisIndex: number, nodes: string[], branches: string[], circuit: Circuit, step?: StepCoordinateV1): DcResultV1 {
  const components = circuit.toIR().components;
  const axis = (name: string, values: Float64Array): DcResultV1['axis'] => {
    const source = components.find(component => component.name.toUpperCase() === name.toUpperCase());
    return { name: source?.name ?? name, unit: source?.type === 'I' ? 'A' : 'V', values: Array.from(values) };
  };
  return withStep({
    type: 'dc', analysisIndex,
    axis: axis(analysis.source, result.sweepValues),
    ...(analysis.secondary && result.secondarySweepValues ? {
      secondaryAxis: axis(analysis.secondary.source, result.secondarySweepValues),
    } : {}),
    voltagesV: sortedRecord(nodes, name => Array.from(result.voltage(name))),
    currentsA: sortedRecord(branches, name => Array.from(result.current(name))),
    ...(result.deviceVectors.size ? { deviceVectors: sortedRecord([...result.deviceVectors.keys()], name => Array.from(result.deviceVectors.get(name)!)) } : {}),
  }, step);
}

function serializeTransient(result: TransientResult, analysisIndex: number, nodes: string[], branches: string[], step?: StepCoordinateV1): TransientResultV1 {
  return withStep({
    type: 'tran', analysisIndex, timeS: [...result.time],
    voltagesV: sortedRecord(nodes, name => [...result.voltage(name)]),
    currentsA: sortedRecord(branches, name => [...result.current(name)]),
    ...(result.deviceVectors.size ? { deviceVectors: sortedRecord([...result.deviceVectors.keys()], name => Array.from(result.deviceVectors.get(name)!)) } : {}),
    ...(result.fourier ? { fourier: result.fourier.map(serializeFourier) } : {}),
  }, step);
}

function serializeAc(result: ACResult, analysisIndex: number, nodes: string[], branches: string[], step?: StepCoordinateV1): AcResultV1 {
  const polar = (values: { magnitude: number; phase: number }[]): ComplexPolarV1[] => values.map(value => ({
    magnitude: value.magnitude, phaseDegrees: value.phase,
  }));
  return withStep({
    type: 'ac', analysisIndex, frequencyHz: [...result.frequencies],
    voltagePhasors: sortedRecord(nodes, name => polar(result.voltage(name))),
    currentPhasors: sortedRecord(branches, name => polar(result.current(name))),
  }, step);
}

function sortedRecord<T>(names: string[], value: (name: string) => T): Record<string, T> {
  const result: Record<string, T> = {};
  for (const name of [...names].sort(compareCodePoints)) result[name] = value(name);
  return result;
}

function compareCodePoints(left: string, right: string): number {
  const a = Array.from(left, character => character.codePointAt(0)!);
  const b = Array.from(right, character => character.codePointAt(0)!);
  for (let index = 0; index < Math.min(a.length, b.length); index++) {
    if (a[index] !== b[index]) return a[index]! - b[index]!;
  }
  return a.length - b.length;
}

function withStep<T extends AnalysisResultV1>(result: T, step?: StepCoordinateV1): T {
  return step ? { ...result, step } : result;
}

function convergenceDetails(error: ConvergenceError): JsonObject {
  const details: JsonObject = {
    kind: error.kind,
    oscillatingNodes: error.oscillatingNodes.slice(0, MAX_DETAIL_NAMES),
    solutionSummary: solutionSummary(error.lastSolution, error.prevSolution),
  };
  if (error.time !== undefined) details.time = error.time;
  if (error.dt !== undefined) details.dt = error.dt;
  if (error.gmin !== undefined) details.gmin = error.gmin;
  return details;
}

function solutionSummary(last: Float64Array, previous: Float64Array): JsonObject {
  const extrema = (values: Float64Array): [number | null, number | null] => values.length === 0
    ? [null, null]
    : [Math.min(...values), Math.max(...values)];
  const [lastMinimum, lastMaximum] = extrema(last);
  const [previousMinimum, previousMaximum] = extrema(previous);
  let changedCount = Math.abs(last.length - previous.length);
  for (let index = 0; index < Math.min(last.length, previous.length); index++) {
    if (last[index] !== previous[index]) changedCount++;
  }
  return { lastMinimum, lastMaximum, previousMinimum, previousMaximum, changedCount };
}

function apiError(code: SpiceApiErrorV1['code'], error: Error, phase: SpiceApiErrorV1['phase'], details: JsonObject): SpiceApiErrorV1 {
  return { code, message: wireMessage(error.message), retryable: false, phase, details: wireObject(details) };
}

function wireApiError(error: SpiceApiErrorV1): SpiceApiErrorV1 {
  return {
    code: error.code,
    message: typeof error.details.path === 'string' && error.details.path !== ''
      ? error.message.split(error.details.path).map(wireMessage).join(error.details.path)
      : wireMessage(error.message),
    retryable: error.retryable,
    phase: error.phase,
    details: wireObject(error.details),
  };
}

function isWireApiError(value: unknown): value is SpiceApiErrorV1 {
  if (!isRecord(value)) return false;
  return typeof value.code === 'string'
    && API_ERROR_CODES.has(value.code as SpiceApiErrorV1['code'])
    && typeof value.message === 'string'
    && typeof value.retryable === 'boolean'
    && typeof value.phase === 'string'
    && API_ERROR_PHASES.has(value.phase as SpiceApiErrorV1['phase'])
    && isJsonObject(value.details);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isJsonObject(value: unknown): value is JsonObject {
  return isRecord(value) && isJsonValue(value, new WeakSet<object>());
}

function isJsonValue(value: unknown, seen: WeakSet<object>): value is JsonValue {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value !== 'object') return false;
  if (seen.has(value)) return false;
  seen.add(value);
  if (Array.isArray(value)) {
    const valid = Object.keys(value).length === value.length
      && value.every(entry => isJsonValue(entry, seen));
    seen.delete(value);
    return valid;
  }
  const valid = Object.values(value).every(entry => isJsonValue(entry, seen));
  seen.delete(value);
  return valid;
}

function wireMessage(message: string): string {
  return message.replace(/\bspice-ts\b(?!-(?:js|wasm))/g, 'spice-ts-js');
}

function wireObject(value: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => key.toLowerCase() !== 'stack')
    .map(([key, entry]) => [key, key === 'path' && typeof entry === 'string' ? entry
      : key === 'sourcePaths' && Array.isArray(entry) ? entry.map(item => typeof item === 'string' ? item : wireValue(item))
        : wireValue(entry)]));
}

function wireValue(value: JsonValue): JsonValue {
  if (typeof value === 'string') return wireMessage(value);
  if (Array.isArray(value)) return value.map(wireValue);
  if (value !== null && typeof value === 'object') return wireObject(value);
  return value;
}

function numberParams(params: JsonObject): Record<string, number> {
  return numberParamsExcept(params, []);
}

function numberParamsExcept(params: JsonObject, excluded: string[]): Record<string, number> {
  const result: Record<string, number> = {};
  for (const [key, value] of Object.entries(params)) {
    if (!excluded.includes(key) && typeof value === 'number') result[key] = value;
  }
  return result;
}

function numberParam(params: JsonObject, name: string): number {
  const value = params[name];
  if (typeof value !== 'number') throw new InvalidCircuitError(`Native component parameter '${name}' must be a number`);
  return value;
}

function optionalNumber(params: JsonObject, name: string): number | undefined {
  const value = params[name];
  if (value === undefined) return undefined;
  if (typeof value !== 'number') throw new InvalidCircuitError(`Native component parameter '${name}' must be a number`);
  return value;
}

function stringParam(params: JsonObject, name: string): string | undefined {
  const value = params[name];
  return typeof value === 'string' ? value : undefined;
}

function required<T>(value: T | undefined, name: string): T {
  if (value === undefined) throw new InvalidCircuitError(`Missing ${name}`);
  return value;
}

function waveform(params: JsonObject): Partial<SourceWaveform> & { dc?: number } {
  const distortion: Partial<SourceWaveform> = {};
  for (const field of ['distortionF1', 'distortionF2'] as const) {
    const value = params[field];
    if (value !== undefined) {
      const path = `params/${field}`;
      if (value === null || typeof value !== 'object' || Array.isArray(value)) invalidDistoField(path);
      const excitation = value as JsonObject;
      for (const key of Object.keys(excitation)) {
        if (key !== 'magnitude' && key !== 'phase') invalidDistoField(`${path}/${key}`);
      }
      if (typeof excitation.magnitude !== 'number' || !Number.isFinite(excitation.magnitude)) invalidDistoField(`${path}/magnitude`);
      if (excitation.phase !== undefined && (typeof excitation.phase !== 'number' || !Number.isFinite(excitation.phase))) invalidDistoField(`${path}/phase`);
      distortion[field] = { magnitude: numberParam(excitation, 'magnitude'), phase: optionalNumber(excitation, 'phase') ?? 0 };
    }
  }
  return { ...sourceWaveform(params), ...distortion };
}

function invalidDistoField(path: string): never {
  throw new ProtocolExecutionError({ code: 'INVALID_INPUT', message: `Invalid native distortion field at ${path}`, phase: 'validation', retryable: false, details: { path } });
}

function hasDistortionDefaultDc(params: JsonObject): boolean {
  return params.dc === undefined && (params.distortionF1 !== undefined || params.distortionF2 !== undefined);
}

function sourceWaveform(params: JsonObject): Partial<SourceWaveform> & { dc?: number } {
  const kind = stringParam(params, 'waveform') ?? 'dc';
  switch (kind) {
    case 'dc': return { dc: hasDistortionDefaultDc(params) ? 0 : numberParam(params, 'dc') };
    case 'ac': return { type: 'ac', dc: optionalNumber(params, 'dc'), magnitude: optionalNumber(params, 'magnitude') ?? 1, phase: optionalNumber(params, 'phase') ?? 0 };
    case 'sin': return { type: 'sin', offset: numberParam(params, 'offset'), amplitude: numberParam(params, 'amplitude'), frequency: numberParam(params, 'frequency'), delay: optionalNumber(params, 'delay'), damping: optionalNumber(params, 'damping'), phase: optionalNumber(params, 'phase') };
    case 'pulse': return { type: 'pulse', v1: numberParam(params, 'v1'), v2: numberParam(params, 'v2'), delay: numberParam(params, 'delay'), rise: numberParam(params, 'rise'), fall: numberParam(params, 'fall'), width: numberParam(params, 'width'), period: numberParam(params, 'period') };
    case 'am': {
      const fields = ['offset', 'carrierAmplitude', 'modulationAmplitude', 'modulationFrequency', 'carrierFrequency', 'delay', 'modulationPhase', 'carrierPhase', 'dc'] as const;
      for (const field of fields) {
        const value = optionalNumber(params, field);
        if (value !== undefined && !Number.isFinite(value)) throw new InvalidCircuitError(`Native AM parameter '${field}' must be finite`);
      }
      return { type: 'am', offset: numberParam(params, 'offset'), carrierAmplitude: numberParam(params, 'carrierAmplitude'), modulationAmplitude: optionalNumber(params, 'modulationAmplitude'), modulationFrequency: optionalNumber(params, 'modulationFrequency'), carrierFrequency: optionalNumber(params, 'carrierFrequency'), delay: optionalNumber(params, 'delay'), modulationPhase: optionalNumber(params, 'modulationPhase'), carrierPhase: optionalNumber(params, 'carrierPhase'), dc: optionalNumber(params, 'dc') };
    }
    case 'sffm': {
      const fields = ['offset', 'amplitude', 'carrierFrequency', 'modulationIndex', 'signalFrequency', 'delay', 'signalPhase', 'carrierPhase', 'dc'] as const;
      for (const field of fields) {
        const value = optionalNumber(params, field);
        if (value !== undefined && !Number.isFinite(value)) throw new InvalidCircuitError(`Native SFFM parameter '${field}' must be finite`);
      }
      return { type: 'sffm', offset: numberParam(params, 'offset'), amplitude: numberParam(params, 'amplitude'), carrierFrequency: optionalNumber(params, 'carrierFrequency'), modulationIndex: optionalNumber(params, 'modulationIndex'), signalFrequency: optionalNumber(params, 'signalFrequency'), delay: optionalNumber(params, 'delay'), signalPhase: optionalNumber(params, 'signalPhase'), carrierPhase: optionalNumber(params, 'carrierPhase'), dc: optionalNumber(params, 'dc') };
    }
    case 'exp': {
      const fields = ['v1', 'v2', 'td1', 'tau1', 'td2', 'tau2'] as const;
      for (const field of fields) {
        const value = optionalNumber(params, field);
        if (value !== undefined && !Number.isFinite(value)) throw new InvalidCircuitError(`Native EXP parameter '${field}' must be finite`);
      }
      return { type: 'exp', dc: optionalNumber(params, 'dc'), v1: numberParam(params, 'v1'), v2: numberParam(params, 'v2'), td1: optionalNumber(params, 'td1'), tau1: optionalNumber(params, 'tau1'), td2: optionalNumber(params, 'td2'), tau2: optionalNumber(params, 'tau2') };
    }
    case 'pwl': {
      const points = params.points;
      const delay = optionalNumber(params, 'delay');
      const repeat = optionalNumber(params, 'repeat');
      const options = { ...(delay !== undefined ? { delay } : {}), ...(repeat !== undefined ? { repeat } : {}) };
      if (typeof points === 'string') return { type: 'pwl', points: parseIrPwlPoints(points), ...options };
      if (Array.isArray(points)) return { type: 'pwl', points: points.map((point, index) => {
        if (typeof point !== 'object' || point === null || Array.isArray(point)) throw new InvalidCircuitError(`Native PWL point ${index} is invalid`);
        const entry = point as JsonObject;
        return { time: numberParam(entry, 'time'), value: numberParam(entry, 'value') };
      }), ...options };
      throw new InvalidCircuitError("Native PWL parameter 'points' must be an array or CircuitIR string");
    }
    default: throw new InvalidCircuitError(`Unsupported native source waveform '${kind}'`);
  }
}

function parseIrPwlPoints(value: string): Array<{ time: number; value: number }> {
  if (value === '') return [];
  return value.split(',').map((point, index) => {
    const separator = point.indexOf(':');
    if (separator <= 0 || separator !== point.lastIndexOf(':')) {
      throw new InvalidCircuitError(`Native PWL point ${index} is invalid`);
    }
    const time = Number(point.slice(0, separator));
    const sample = Number(point.slice(separator + 1));
    if (!Number.isFinite(time) || !Number.isFinite(sample)) {
      throw new InvalidCircuitError(`Native PWL point ${index} is invalid`);
    }
    return { time, value: sample };
  });
}

function modelLine(model: CircuitModelV1): string {
  const params = Object.entries(numberParams(model.params)).map(([key, value]) => `${key}=${value}`).join(' ');
  return `.model ${model.name} ${model.type}${params ? ` (${params})` : ''}`;
}

function componentLine(component: CircuitComponentV1, path: string): string {
  const circuit = new Circuit();
  addComponent(circuit, component, path);
  return circuit.toNetlist().split('\n').find(line => line.startsWith(component.name + ' '))
    ?? (() => { throw new InvalidCircuitError(`Unable to serialize subcircuit component '${component.name}'`); })();
}
