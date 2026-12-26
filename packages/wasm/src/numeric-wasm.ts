import { addDcMeasurements, addMeasurements, parseWasmMeasurement, type WasmMeasurement } from './measurement.js';
import { addFourierCard, takeFourierOptions, fourierWork } from './fourier-cards.js';
import { ACResult, evaluateMeasureCards, measureCard, measurePlot, CCCS, CCVS, circuitFromDocument, createTransientSim, frequencyGrid, frequencyPointCount, parseTitleless, preflightTopology, VCCS, VCVS, type Circuit, type CompiledCircuit, type SparseSolver, type StampContext, type TransientStep } from '@spice-ts/core';
import { addFourier } from './fourier.js';
import type {
  JsonObject,
  SimulationRequestV1,
  SimulationResultV1,
  SpiceApiErrorV1,
} from '@spice-ts/core/protocol';
import {
  assertNumericWasmAbi,
  NUMERIC_WASM_LIMITS,
  type NumericWasmExports,
} from './numeric-abi.js';

export interface NumericValidationResultV1 {
  status: 'valid';
  nodeCount: number;
  branchCount: number;
  analysisCount: number;
}

export class NumericBackendError extends Error {
  constructor(readonly error: SpiceApiErrorV1) {
    super(error.message);
    this.name = 'NumericBackendError';
  }
}

interface PreparedNumericBase {
  compiled: CompiledCircuit;
  order: number;
}

interface PreparedLinearOp extends PreparedNumericBase {
  analysis: 'op';
  selection?: { nodes: Set<string>; branches: Set<string> };
}

interface SweepableSource {
  name: string;
  waveform: { type: string; [key: string]: unknown };
}

interface PreparedLinearDc extends PreparedNumericBase {
  analysis: 'dc';
  selection?: PreparedLinearOp['selection'];
  measurements: WasmMeasurement[];
  sweep: Extract<CompiledCircuit['analyses'][number], { type: 'dc' }>;
  source: SweepableSource;
  secondarySource?: SweepableSource;
  innerPointCount: number;
  pointCount: number;
}

interface PreparedPassiveAc extends PreparedNumericBase {
  analysis: 'ac';
  frequenciesHz: number[];
  selection?: PreparedLinearOp['selection'];
}

interface PreparedPassiveTran extends PreparedNumericBase {
  analysis: 'tran';
  selection?: PreparedLinearOp['selection'];
  fourierCircuit: Circuit;
  measurements: WasmMeasurement[];
  hierarchical: boolean;
  transient: Extract<CompiledCircuit['analyses'][number], { type: 'tran' }>;
  normalizedSource: string;
  nativeCircuit?: Circuit;
}

type PreparedNumeric = PreparedLinearOp | PreparedLinearDc | PreparedPassiveAc | PreparedPassiveTran;

export function validateLinearOpWasmV1(request: SimulationRequestV1): NumericValidationResultV1 {
  const { compiled } = prepare(request);
  return {
    status: 'valid',
    nodeCount: compiled.nodeCount,
    branchCount: compiled.branchCount,
    analysisCount: compiled.analyses.length,
  };
}

export async function simulateLinearOpWasmV1(
  request: SimulationRequestV1,
  wasmBytes: Uint8Array,
  maxPoints: number = NUMERIC_WASM_LIMITS.maxResultPoints,
): Promise<SimulationResultV1> {
  const prepared = prepare(request);
  const instantiated = await WebAssembly.instantiate(wasmBytes.slice().buffer as ArrayBuffer);
  const exports = instantiated.instance.exports as NumericWasmExports;
  assertNumericWasmAbi(exports);

  if (prepared.analysis === 'op') return simulateOp(prepared, request, exports);
  if (prepared.analysis === 'dc') return simulateDc(prepared, request, exports);
  if (prepared.analysis === 'tran') {
    if (request.options?.trtol !== undefined || (['reltol', 'abstol', 'vntol'] as const).some(key => request.options?.[key] !== undefined)
      && prepared.compiled.devices.every(device => ['R', 'C', 'L', 'I', 'V'].includes(deviceType(device.name) ?? ''))
      || request.options?.integrationMethod === 'euler' || prepared.transient.startTime !== undefined || prepared.transient.maxTimestep !== undefined
      || request.options?.maxTimestep !== undefined || prepared.transient.useInitialConditions
      || prepared.hierarchical || prepared.compiled.devices.some(device => {
      const waveform = (device as unknown as Partial<SweepableSource>).waveform;
      // Switches reuse core's Newton state-memory and timestep/breakpoint driver.
      return (prepared.nativeCircuit !== undefined && device instanceof VCVS)
        || device.isNonlinear || deviceType(device.name) === 'K'
        || (['C', 'L'].includes(deviceType(device.name) ?? '')
          && (device as { ic?: number }).ic !== undefined)
        || waveform?.type === 'sin' || waveform?.type === 'pwl'
        || waveform?.type === 'exp' || waveform?.type === 'sffm' || waveform?.type === 'am';
    })) {
      const result = await simulateAdaptiveTransient(prepared, request, exports, maxPoints);
      const transientResult = result.analyses[0];
      if (transientResult?.type === 'tran') {
        addFourier(transientResult, prepared.fourierCircuit);
        applyMeasurements(transientResult, prepared.measurements);
        enforceSerializedResultLimit(result, request);
      }
      return result;
    }
    const result = simulateTransient(prepared, request, exports, maxPoints);
    const transientResult = result.analyses[0];
    if (transientResult?.type === 'tran') {
      addFourier(transientResult, prepared.fourierCircuit);
      applyMeasurements(transientResult, prepared.measurements);
      enforceSerializedResultLimit(result, request);
    }
    return result;
  }
  return simulateAc(prepared, request, exports);
}

function applyMeasurements(result: import('@spice-ts/core/protocol').TransientResultV1, measurements: WasmMeasurement[]): void {
  const work = result.timeS.length * measurements.length;
  if (work > 1_000_000) throw resourceLimit('maxMeasurementWork', 1_000_000, work);
  addMeasurements(result, measurements);
}

function simulateDc(
  { compiled, order, sweep, source, secondarySource, innerPointCount, pointCount, measurements, selection }: PreparedLinearDc,
  request: SimulationRequestV1,
  exports: NumericWasmExports,
): SimulationResultV1 {
  const work = pointCount * measurements.length;
  if (work > 1_000_000) throw resourceLimit('maxMeasurementWork', 1_000_000, work);
  const values: number[] = [];
  const voltagesV = Object.fromEntries(compiled.nodeNames.map(name => [name, [] as number[]]));
  const currentsA = Object.fromEntries(compiled.branchNames.map(name => [name, [] as number[]]));
  const originalWaveform = source.waveform;
  const originalSecondaryWaveform = secondarySource?.waveform;
  const nonlinear = compiled.devices.some(device => device.isNonlinear);
  let previous: Float64Array | undefined;
  let value = sweep.start;
  let outerValue = sweep.secondary?.start ?? 0;
  try {
    for (let point = 0; point < pointCount; point++) {
      if (point % innerPointCount === 0) {
        value = sweep.start;
        if (point > 0) outerValue += sweep.secondary!.step;
        if (secondarySource) secondarySource.waveform = { type: 'dc', value: outerValue };
      }
      values.push(value);
      source.waveform = { type: 'dc', value };
      value += sweep.step;
      if (nonlinear) {
        const solution = solveNonlinearOp(compiled, order, request, exports, previous);
        previous = solution;
        compiled.nodeNames.forEach((name, index) => voltagesV[name]!.push(solution[index]!));
        compiled.branchNames.forEach((name, index) => currentsA[name]!.push(solution[compiled.nodeCount + index]!));
        continue;
      }
      const matrix = new Float64Array(order * order);
      const rhs = new Float64Array(order);
      const zero = new Float64Array(order);
      const context: StampContext = {
        stampG(row, column, stamped) { matrix[row * order + column] += stamped; },
        stampB(row, stamped) { rhs[row] += stamped; },
        stampC() {},
        getVoltage(node) { return node < 0 ? 0 : zero[node]!; },
        getCurrent(branch) { return zero[compiled.nodeCount + branch]!; },
        time: 0,
        dt: 0,
        numNodes: compiled.nodeCount,
        sourceScale: 1,
        useDcSourceValue: true,
      };
      for (const device of compiled.devices) device.stamp(context);
      addGmin(matrix, compiled.nodeCount, order, request.options?.gmin ?? 0);
      const solution = solveReal(exports, order, matrix, rhs);
      compiled.nodeNames.forEach((name, index) => voltagesV[name]!.push(solution[index]!));
      compiled.branchNames.forEach((name, index) => currentsA[name]!.push(solution[compiled.nodeCount + index]!));
    }
  } finally {
    source.waveform = originalWaveform;
    if (secondarySource && originalSecondaryWaveform) secondarySource.waveform = originalSecondaryWaveform;
  }

  const result: SimulationResultV1 = {
    status: 'complete',
    analyses: [{
      type: 'dc', analysisIndex: 0,
      axis: { name: source.name, unit: deviceType(source.name) === 'I' ? 'A' : 'V', values },
      voltagesV, currentsA,
    }],
  };
  const dcResult = result.analyses[0];
  if (dcResult?.type === 'dc') {
    addDcMeasurements(dcResult, measurements, sweep);
    if (selection) {
      dcResult.voltagesV = Object.fromEntries(Object.entries(dcResult.voltagesV).filter(([name]) => selection.nodes.has(name)));
      dcResult.currentsA = Object.fromEntries(Object.entries(dcResult.currentsA).filter(([name]) => selection.branches.has(name)));
    }
    if (request.input.format === 'spice-ts' && request.input.document.analyses[0]?.type === 'dc' && request.input.document.analyses[0].measurements !== undefined) {
      dcResult.measurements = (dcResult.measurements ?? []).map(measurement => {
        const { unit: _unit, ...nativeMeasurement } = measurement as typeof measurement & { unit?: string };
        return nativeMeasurement;
      });
    }
  }
  enforceSerializedResultLimit(result, request);
  return result;
}

function simulateOp(
  { compiled, order, selection }: PreparedLinearOp,
  request: SimulationRequestV1,
  exports: NumericWasmExports,
): SimulationResultV1 {
  if (compiled.devices.some(device => ['D', 'Q', 'M', 'J', 'S', 'W'].includes(deviceType(device.name) ?? ''))) {
    return opResult(compiled, solveNonlinearOp(compiled, order, request, exports), request, selection);
  }
  const matrix = new Float64Array(order * order);
  const rhs = new Float64Array(order);
  const zero = new Float64Array(order);
  const context: StampContext = {
    stampG(row, column, value) { matrix[row * order + column] += value; },
    stampB(row, value) { rhs[row] += value; },
    stampC() {},
    getVoltage(node) { return node < 0 ? 0 : zero[node]!; },
    getCurrent(branch) { return zero[compiled.nodeCount + branch]!; },
    time: 0,
    dt: 0,
    numNodes: compiled.nodeCount,
    sourceScale: 1,
    useDcSourceValue: true,
  };
  for (const device of compiled.devices) {
    if (!(device instanceof VCCS) && !(device instanceof CCCS)
      && !(device instanceof VCVS) && !(device instanceof CCVS)) device.stamp(context);
  }
  const gmin = request.options?.gmin ?? 0;
  for (let node = 0; node < compiled.nodeCount; node++) matrix[node * order + node] += gmin;

  const heapBase = Number(exports.__heap_base.value);
  const matrixPointer = align8(heapBase);
  const rhsPointer = matrixPointer + matrix.byteLength;
  if (rhsPointer + rhs.byteLength > exports.memory.buffer.byteLength) {
    throw resourceLimit('numericWasmMemoryBytes', exports.memory.buffer.byteLength, rhsPointer + rhs.byteLength);
  }
  new Float64Array(exports.memory.buffer, matrixPointer, matrix.length).set(matrix);
  new Float64Array(exports.memory.buffer, rhsPointer, rhs.length).set(rhs);
  for (const device of compiled.devices) {
    let stampStatus: number;
    if (device instanceof VCCS) {
      const [outputPositive, outputNegative, controlPositive, controlNegative] = device.nodes;
      stampStatus = exports.stamp_vccs_f64(
        order,
        matrixPointer,
        outputPositive!,
        outputNegative!,
        controlPositive!,
        controlNegative!,
        device.gm,
      );
    } else if (device instanceof CCCS) {
      const [outputPositive, outputNegative] = device.nodes;
      stampStatus = exports.stamp_cccs_f64(
        order,
        matrixPointer,
        outputPositive!,
        outputNegative!,
        compiled.nodeCount + device.controlBranchIndex,
        device.gain,
      );
    } else if (device instanceof VCVS) {
      const [outputPositive, outputNegative, controlPositive, controlNegative] = device.nodes;
      stampStatus = exports.stamp_vcvs_f64(
        order,
        matrixPointer,
        outputPositive!,
        outputNegative!,
        controlPositive!,
        controlNegative!,
        compiled.nodeCount + device.branchIndex,
        device.gain,
      );
    } else if (device instanceof CCVS) {
      const [outputPositive, outputNegative] = device.nodes;
      stampStatus = exports.stamp_ccvs_f64(
        order,
        matrixPointer,
        outputPositive!,
        outputNegative!,
        compiled.nodeCount + device.controlBranchIndex,
        compiled.nodeCount + device.branchIndex,
        device.gain,
      );
    } else {
      continue;
    }
    if (stampStatus !== 0) {
      throw numericError('INVALID_CIRCUIT', 'The bounded WebAssembly controlled-source stamp rejected numeric data', 'solve', {
        device: device.name, order, status: stampStatus,
      });
    }
  }
  const status = exports.solve_f64(order, matrixPointer, rhsPointer);
  if (status === 1) {
    throw numericError('SINGULAR_MATRIX', 'The bounded WebAssembly matrix is singular', 'solve', { order });
  }
  if (status !== 0) {
    throw numericError('INVALID_CIRCUIT', 'The bounded WebAssembly solver rejected non-finite numeric data', 'solve', { order, status });
  }
  const solution = new Float64Array(exports.memory.buffer, rhsPointer, order).slice();
  return opResult(compiled, solution, request, selection);
}

function solveNonlinearOp(
  compiled: CompiledCircuit, order: number, request: SimulationRequestV1, exports: NumericWasmExports,
  initial?: Float64Array,
  // OP/DC avoids leakage cancellation; AC bias keeps its established rounding.
  dcOrdering = true,
): Float64Array {
  let previous: Float64Array = initial ?? new Float64Array(order);
  const matrix = new Float64Array(order * order);
  const rhs = new Float64Array(order);
  // Core tolerances, with bounded caller-controlled work and no fallback solver.
  const maxIterations = Math.min(request.options?.maxIterations ?? 100, 1000);
  const reltol = request.options?.reltol ?? DEFAULT_RELTOL;
  const context: StampContext = {
    stampG(row, column, value) { matrix[row * order + column] += value; },
    stampB(row, value) { rhs[row] += value; },
    stampC() {},
    getVoltage(node) { return node < 0 ? 0 : previous[node]!; },
    getCurrent(branch) { return previous[compiled.nodeCount + branch]!; },
    time: 0, dt: 0, numNodes: compiled.nodeCount, sourceScale: 1, useDcSourceValue: true,
  };
  for (let iteration = 0; iteration < maxIterations; iteration++) {
    matrix.fill(0);
    rhs.fill(0);
    // Reuse core's nonlinear companion models; the linear solve stays in WASM.
    for (const device of compiled.devices) device.stamp(context);
    addGmin(matrix, compiled.nodeCount, order, request.options?.gmin ?? 0);
    if (!matrix.every(Number.isFinite) || !rhs.every(Number.isFinite)) break;
    const solution = solveReal(exports, order, matrix, rhs, dcOrdering);
    let stepScale = 1;
    for (const device of compiled.devices) {
      stepScale = Math.min(stepScale, device.limitNewtonStep?.(previous, solution) ?? 1);
    }
    if (stepScale < 1) {
      for (let index = 0; index < order; index++) {
        solution[index] = previous[index]! + stepScale * (solution[index]! - previous[index]!);
      }
    }
    const converged = solution.every((value, index) => Math.abs(value - previous[index]!)
      <= (index < compiled.nodeCount ? request.options?.vntol ?? 1e-6 : request.options?.abstol ?? 1e-12)
        + reltol * Math.abs(value))
      && stepScale === 1 && !compiled.devices.some(device => device.limitedLastStamp?.())
      && compiled.devices.every(device => device.convergenceTest?.(solution, {
        reltol, abstol: request.options?.abstol ?? 1e-12, vntol: request.options?.vntol ?? 1e-6,
      }) ?? true);
    // Only the first point has initial/fixed-junction iterations. Later DC
    // points retain device state and may converge immediately, like core.
    if ((initial !== undefined || iteration >= 2) && converged) return solution;
    previous = solution;
  }
  const deviceKind = compiled.devices.some(device => deviceType(device.name) === 'M') ? 'MOS1'
    : compiled.devices.some(device => deviceType(device.name) === 'Q') ? 'BJT' : 'diode';
  throw numericError('CONVERGENCE_FAILED', `The bounded WebAssembly ${deviceKind} operating point did not converge`, 'solve', {
    maxIterations,
  });
}

function opResult(compiled: CompiledCircuit, solution: Float64Array, request: SimulationRequestV1, selection?: PreparedLinearOp['selection']): SimulationResultV1 {
  const result: SimulationResultV1 = {
    status: 'complete',
    analyses: [{
      type: 'op',
      analysisIndex: 0,
      voltagesV: Object.fromEntries(compiled.nodeNames.map((name, index) => [name, solution[index]!] as const).filter(([name]) => !selection || selection.nodes.has(name))),
      currentsA: Object.fromEntries(compiled.branchNames.map((name, index) => [
        name,
        solution[compiled.nodeCount + index]!,
      ] as const).filter(([name]) => !selection || selection.branches.has(name))),
    }],
  };
  enforceSerializedResultLimit(result, request);
  return result;
}

function simulateTransient(
  { compiled, order, transient, selection }: PreparedPassiveTran,
  request: SimulationRequestV1,
  exports: NumericWasmExports,
  maxPoints: number,
): SimulationResultV1 {
  const pointCount = transientPointCount(transient.stopTime, transient.timestep);
  const pointLimit = Math.min(
    NUMERIC_WASM_LIMITS.maxResultPoints,
    request.options?.limits?.maxResultPoints ?? Infinity,
  );
  if (pointCount > pointLimit) throw resourceLimit('maxResultPoints', pointLimit, pointCount);
  if (pointCount > maxPoints) throw resourceLimit('maxPoints', maxPoints, pointCount);

  for (const device of compiled.devices) device.setTransientTimestep?.(transient.timestep);
  const gmin = request.options?.gmin ?? 0;
  const initial = stampTransientSystem(compiled, order, 0, true, new Float64Array(order));
  addGmin(initial.conductance, compiled.nodeCount, order, gmin);
  let solution = solveReal(exports, order, initial.conductance, initial.rhs);
  let previousRhs = initial.rhs;
  let previousTime = 0;
  const timeS = [0];
  const voltagesV = Object.fromEntries(compiled.nodeNames.map((name, index) => [name, [solution[index]!] as number[]] as const).filter(([name]) => !selection || selection.nodes.has(name)));
  const currentsA = Object.fromEntries(compiled.branchNames.map((name, index) => [
    name,
    [solution[compiled.nodeCount + index]!] as number[],
  ] as const).filter(([name]) => !selection || selection.branches.has(name)));

  for (let point = 1; point < pointCount; point++) {
    const time = Math.min(point * transient.timestep, transient.stopTime);
    const dt = time - previousTime;
    const stamped = stampTransientSystem(compiled, order, time, false, solution);
    addGmin(stamped.conductance, compiled.nodeCount, order, gmin);
    const matrix = new Float64Array(stamped.conductance.length);
    const rhs = new Float64Array(order);
    const dynamicScale = 2 / dt;
    for (let row = 0; row < order; row++) {
      let history = 0;
      for (let column = 0; column < order; column++) {
        const index = row * order + column;
        matrix[index] = stamped.conductance[index]! + dynamicScale * stamped.dynamic[index]!;
        history += (dynamicScale * stamped.dynamic[index]! - stamped.conductance[index]!) * solution[column]!;
      }
      rhs[row] = stamped.rhs[row]! + previousRhs[row]! + history;
    }
    solution = solveReal(exports, order, matrix, rhs);
    previousRhs = stamped.rhs;
    previousTime = time;
    timeS.push(time);
    compiled.nodeNames.forEach((name, index) => voltagesV[name]?.push(solution[index]!));
    compiled.branchNames.forEach((name, index) => currentsA[name]?.push(solution[compiled.nodeCount + index]!));
  }

  const result: SimulationResultV1 = {
    status: 'complete',
    analyses: [{ type: 'tran', analysisIndex: 0, timeS, voltagesV, currentsA }],
  };
  enforceSerializedResultLimit(result, request);
  return result;
}

/** Shared adaptive driver and device models; every DC/Newton solve stays in WASM. */
async function simulateAdaptiveTransient(
  { compiled, transient, normalizedSource, nativeCircuit, selection }: PreparedPassiveTran,
  request: SimulationRequestV1,
  exports: NumericWasmExports,
  maxPoints: number,
): Promise<SimulationResultV1> {
  const options = request.options;
  const sim = await createTransientSim(nativeCircuit ?? parseTitleless(normalizedSource), {
    abstol: options?.abstol, vntol: options?.vntol, reltol: options?.reltol,
    maxIterations: options?.maxIterations, maxTransientIterations: options?.maxTransientIterations,
    gmin: options?.gmin, trtol: options?.trtol, maxTimestep: options?.maxTimestep,
    integrationMethod: options?.integrationMethod,
    solverFactory: (): SparseSolver => {
      let analyzed = false;
      let matrix = new Float64Array(0);
      let order = 0;
      return {
        analyzePattern() { analyzed = true; },
        isPatternAnalyzed() { return analyzed; },
        factorize(csc) {
          order = csc.size;
          matrix = new Float64Array(order * order);
          for (let column = 0; column < order; column++) {
            for (let i = csc.colPtr[column]!; i < csc.colPtr[column + 1]!; i++) {
              matrix[csc.rowIdx[i]! * order + column] = csc.values[i]!;
            }
          }
        },
        solve(rhs) { rhs.set(solveReal(exports, order, matrix, rhs)); return rhs; },
      };
    },
  });
  const timeS: number[] = [];
  const voltagesV = Object.fromEntries(compiled.nodeNames.filter(name => !selection || selection.nodes.has(name)).map(name => [name, [] as number[]]));
  const currentsA = Object.fromEntries(compiled.branchNames.filter(name => !selection || selection.branches.has(name)).map(name => [name, [] as number[]]));
  const resultLimit = Math.min(NUMERIC_WASM_LIMITS.maxResultPoints, options?.limits?.maxResultPoints ?? Infinity);
  const append = (step: TransientStep): void => {
    if (step.time < (transient.startTime ?? 0)) return;
    const observed = timeS.length + 1;
    if (observed > resultLimit) throw resourceLimit('maxResultPoints', resultLimit, observed);
    if (observed > maxPoints) throw resourceLimit('maxPoints', maxPoints, observed);
    timeS.push(step.time);
    for (const [name, value] of step.voltages) voltagesV[name]?.push(value);
    for (const [name, value] of step.currents) currentsA[name]?.push(value);
  };
  try {
    // UIC's t=0 state is an IC seed, not a solved output point (#856).
    if (!transient.useInitialConditions) append(sim.peekInitialStep());
    while (!sim.isDone) append(sim.advance());
  } finally { sim.dispose(); }
  const result: SimulationResultV1 = { status: 'complete', analyses: [{ type: 'tran', analysisIndex: 0, timeS, voltagesV, currentsA }] };
  enforceSerializedResultLimit(result, request);
  return result;
}

function transientPointCount(stopTime: number, timestep: number): number {
  const intervalCount = stopTime / timestep;
  const nearestInteger = Math.round(intervalCount);
  const tolerance = Number.EPSILON * Math.max(1, Math.abs(intervalCount)) * 2;
  return (Math.abs(intervalCount - nearestInteger) <= tolerance
    ? nearestInteger
    : Math.ceil(intervalCount)) + 1;
}

function stampTransientSystem(
  compiled: CompiledCircuit,
  order: number,
  time: number,
  useDcSourceValue: boolean,
  solution: Float64Array,
): { conductance: Float64Array; dynamic: Float64Array; rhs: Float64Array } {
  const conductance = new Float64Array(order * order);
  const dynamic = new Float64Array(order * order);
  const rhs = new Float64Array(order);
  const context: StampContext = {
    stampG(row, column, value) { conductance[row * order + column] += value; },
    stampB(row, value) { rhs[row] += value; },
    stampC(row, column, value) { dynamic[row * order + column] += value; },
    getVoltage(node) { return node < 0 ? 0 : solution[node]!; },
    getCurrent(branch) { return solution[compiled.nodeCount + branch]!; },
    time,
    dt: 0,
    numNodes: compiled.nodeCount,
    sourceScale: 1,
    useDcSourceValue,
  };
  for (const device of compiled.devices) {
    device.stamp(context);
    device.stampDynamic?.(context);
  }
  return { conductance, dynamic, rhs };
}

function solveReal(
  exports: NumericWasmExports,
  order: number,
  matrix: Float64Array,
  rhs: Float64Array,
  dcOrdering = false,
): Float64Array {
  const matrixPointer = align8(Number(exports.__heap_base.value));
  const rhsPointer = matrixPointer + matrix.byteLength;
  if (rhsPointer + rhs.byteLength > exports.memory.buffer.byteLength) {
    throw resourceLimit('numericWasmMemoryBytes', exports.memory.buffer.byteLength, rhsPointer + rhs.byteLength);
  }
  new Float64Array(exports.memory.buffer, matrixPointer, matrix.length).set(matrix);
  new Float64Array(exports.memory.buffer, rhsPointer, rhs.length).set(rhs);
  const status = dcOrdering
    ? exports.solve_dc_f64(order, matrixPointer, rhsPointer)
    : exports.solve_f64(order, matrixPointer, rhsPointer);
  if (status === 1) {
    throw numericError('SINGULAR_MATRIX', 'The bounded WebAssembly matrix is singular', 'solve', { order });
  }
  if (status !== 0) {
    throw numericError('INVALID_CIRCUIT', 'The bounded WebAssembly solver rejected non-finite numeric data', 'solve', { order, status });
  }
  return new Float64Array(exports.memory.buffer, rhsPointer, order).slice();
}

function addGmin(matrix: Float64Array, nodeCount: number, order: number, gmin: number): void {
  for (let node = 0; node < nodeCount; node++) matrix[node * order + node] += gmin;
}

function simulateAc(
  { compiled, order, frequenciesHz, selection }: PreparedPassiveAc,
  request: SimulationRequestV1,
  exports: NumericWasmExports,
): SimulationResultV1 {
  const conductance = new Float64Array(order * order);
  const dynamic = new Float64Array(order * order);
  const rhsReal = new Float64Array(order);
  const rhsImaginary = new Float64Array(order);
  const operatingPoint = compiled.devices.some(device => ['D', 'Q', 'M', 'J', 'S', 'W'].includes(deviceType(device.name) ?? ''))
    ? solveNonlinearOp(compiled, order, request, exports, undefined, false)
    : new Float64Array(order);
  const context: StampContext = {
    stampG(row, column, value) { conductance[row * order + column] += value; },
    stampB() {},
    stampC(row, column, value) { dynamic[row * order + column] += value; },
    getVoltage(node) { return node < 0 ? 0 : operatingPoint[node]!; },
    getCurrent(branch) { return operatingPoint[compiled.nodeCount + branch]!; },
    time: 0,
    dt: 0,
    numNodes: compiled.nodeCount,
    sourceScale: 1,
    useDcSourceValue: true,
  };
  for (const device of compiled.devices) {
    if (device.stampSmallSignal) device.stampSmallSignal(context);
    else device.stamp(context);
  }
  for (const device of compiled.devices) device.stampDynamic?.(context);
  const gmin = request.options?.gmin ?? 0;
  for (let node = 0; node < compiled.nodeCount; node++) {
    conductance[node * order + node] += gmin;
  }
  for (const device of compiled.devices) {
    const contribution = device.getACExcitation?.();
    if (!contribution) continue;
    const phase = contribution.phase * Math.PI / 180;
    const real = contribution.magnitude * Math.cos(phase);
    const imaginary = contribution.magnitude * Math.sin(phase);
    if (contribution.kind === 'branch') {
      const row = compiled.nodeCount + contribution.branch;
      rhsReal[row] += real;
      rhsImaginary[row] += imaginary;
    } else {
      if (contribution.positiveNode >= 0) {
        rhsReal[contribution.positiveNode] -= real;
        rhsImaginary[contribution.positiveNode] -= imaginary;
      }
      if (contribution.negativeNode >= 0) {
        rhsReal[contribution.negativeNode] += real;
        rhsImaginary[contribution.negativeNode] += imaginary;
      }
    }
  }

  const heapBase = align8(Number(exports.__heap_base.value));
  const matrixRealPointer = heapBase;
  const matrixImaginaryPointer = matrixRealPointer + conductance.byteLength;
  const rhsRealPointer = matrixImaginaryPointer + dynamic.byteLength;
  const rhsImaginaryPointer = rhsRealPointer + rhsReal.byteLength;
  const requiredBytes = rhsImaginaryPointer + rhsImaginary.byteLength;
  if (requiredBytes > exports.memory.buffer.byteLength) {
    throw resourceLimit('numericWasmMemoryBytes', exports.memory.buffer.byteLength, requiredBytes);
  }

  const voltagePhasors = Object.fromEntries([...compiled.nodeNames].sort().map(name => [name, []])) as
    Record<string, Array<{ magnitude: number; phaseDegrees: number }>>;
  const currentPhasors = Object.fromEntries([...compiled.branchNames].sort().map(name => [name, []])) as
    Record<string, Array<{ magnitude: number; phaseDegrees: number }>>;
  for (const [pointIndex, frequencyHz] of frequenciesHz.entries()) {
    const matrixImaginary = new Float64Array(dynamic.length);
    const omega = 2 * Math.PI * frequencyHz;
    for (let index = 0; index < dynamic.length; index++) {
      matrixImaginary[index] = dynamic[index]! * omega;
    }
    new Float64Array(exports.memory.buffer, matrixRealPointer, conductance.length).set(conductance);
    new Float64Array(exports.memory.buffer, matrixImaginaryPointer, matrixImaginary.length).set(matrixImaginary);
    new Float64Array(exports.memory.buffer, rhsRealPointer, rhsReal.length).set(rhsReal);
    new Float64Array(exports.memory.buffer, rhsImaginaryPointer, rhsImaginary.length).set(rhsImaginary);
    const status = exports.solve_complex_f64(
      order, matrixRealPointer, matrixImaginaryPointer, rhsRealPointer, rhsImaginaryPointer,
    );
    if (status === 1) {
      throw numericError('SINGULAR_MATRIX', 'The bounded WebAssembly complex matrix is singular', 'solve', {
        order, analysis: 'ac', pointIndex, frequencyHz,
      });
    }
    if (status !== 0) {
      throw numericError('INVALID_CIRCUIT', 'The bounded WebAssembly complex solver rejected numeric data', 'solve', {
        order, analysis: 'ac', pointIndex, frequencyHz, status,
      });
    }
    const solutionReal = new Float64Array(exports.memory.buffer, rhsRealPointer, order);
    const solutionImaginary = new Float64Array(exports.memory.buffer, rhsImaginaryPointer, order);
    compiled.nodeNames.forEach((name, index) => {
      voltagePhasors[name]!.push(polar(solutionReal[index]!, solutionImaginary[index]!));
    });
    compiled.branchNames.forEach((name, index) => {
      const solutionIndex = compiled.nodeCount + index;
      currentPhasors[name]!.push(polar(solutionReal[solutionIndex]!, solutionImaginary[solutionIndex]!));
    });
  }

  const result: SimulationResultV1 = {
    status: 'complete',
    analyses: [{
      type: 'ac', analysisIndex: 0, frequencyHz: frequenciesHz,
      voltagePhasors, currentPhasors,
    }],
  };
  if (request.input.format === 'spice-ts') {
    const analysis = request.input.document.analyses[0];
    const ac = result.analyses[0];
    if (analysis?.type === 'ac' && analysis.measurements && ac?.type === 'ac') {
      const work = frequenciesHz.length * analysis.measurements.length;
      if (work > 1_000_000) throw resourceLimit('maxMeasurementWork', 1_000_000, work);
      const convert = (vectors: typeof voltagePhasors) => new Map(Object.entries(vectors).map(([name, samples]) => [name, samples.map(sample => ({ magnitude: sample.magnitude, phase: sample.phaseDegrees }))]));
      const directive = compiled.analyses[0];
      if (directive?.type !== 'ac') throw new Error('AC directive unavailable');
      const plot = measurePlot(directive, { ac: new ACResult(frequenciesHz, convert(voltagePhasors), convert(currentPhasors)), warnings: [] });
      if (!plot) throw new Error('AC plot unavailable');
      const values = new Map<string, number>();
      ac.measurements = analysis.measurements.map((measurement, index) => {
        if (measurement.kind !== 'find') throw new Error('Unsupported measurement');
        const when = measurement.when;
        const clause = measurement.at !== undefined ? `at=${measurement.at}` : when
          ? `when ${when.vector}=${when.value}${when.rise !== undefined ? ` rise=${when.rise}` : ''}${when.fall !== undefined ? ` fall=${when.fall}` : ''}${when.cross !== undefined ? ` cross=${when.cross}` : ''}${when.td !== undefined ? ` td=${when.td}` : ''}`
          : '';
        const card = measureCard(`.meas ac ${measurement.name} find ${measurement.vector} ${clause}`, index + 1, 0);
        const measured = evaluateMeasureCards([card], 'ac', plot, values)[0]!;
        return measured.status === 'ok' && measured.value !== undefined && Number.isFinite(measured.value)
          ? { name: measured.name, value: measured.value }
          : { name: measured.name, diagnostic: { code: 'MEASUREMENT_FAILED', message: measured.error ?? 'Measurement failed' } };
      });
    }
  }
  if (selection) {
    const ac = result.analyses[0];
    if (ac?.type === 'ac') {
      ac.voltagePhasors = Object.fromEntries(Object.entries(voltagePhasors).filter(([name]) => selection.nodes.has(name)));
      ac.currentPhasors = Object.fromEntries(Object.entries(currentPhasors).filter(([name]) => selection.branches.has(name)));
    }
  }
  enforceSerializedResultLimit(result, request);
  return result;
}

function enforceSerializedResultLimit(result: SimulationResultV1, request: SimulationRequestV1): void {
  const configured = request.options?.limits?.maxSerializedResultBytes;
  if (configured === undefined) return;
  const observed = new TextEncoder().encode(JSON.stringify(result)).byteLength;
  if (observed > configured) {
    throw numericError('RESOURCE_LIMIT', "Resource limit 'maxSerializedResultBytes' exceeded", 'serialize', {
      limit: 'maxSerializedResultBytes', configured, observed,
    });
  }
}

function polar(real: number, imaginary: number): { magnitude: number; phaseDegrees: number } {
  return {
    magnitude: Math.hypot(real, imaginary),
    phaseDegrees: Math.atan2(imaginary, real) * 180 / Math.PI,
  };
}

function prepareDc(compiled: CompiledCircuit, order: number, request: SimulationRequestV1, measurements: WasmMeasurement[]): PreparedLinearDc {
  const compiledAnalysis = compiled.analyses[0];
  if (compiledAnalysis?.type !== 'dc') unsupported('analysis', 'Exactly one .dc analysis is supported');
  const innerPointCount = dcPointCount(compiledAnalysis.start, compiledAnalysis.stop, compiledAnalysis.step);
  const secondary = compiledAnalysis.secondary;
  if (secondary && measurements.length) unsupported('measurement', 'DC measurements require a single sweep');
  const pointCount = innerPointCount * (secondary ? dcPointCount(secondary.start, secondary.stop, secondary.step) : 1);
  const pointLimit = Math.min(
    NUMERIC_WASM_LIMITS.maxResultPoints,
    request.options?.limits?.maxResultPoints ?? Infinity,
  );
  if (pointCount > pointLimit) throw resourceLimit('maxResultPoints', pointLimit, pointCount);
  const resolveSource = (name: string): SweepableSource => {
    const normalized = name.toUpperCase();
    const sources = compiled.devices.filter(device => {
      const candidate = device as unknown as Partial<SweepableSource>;
      return candidate.name?.toUpperCase() === normalized && candidate.waveform !== undefined
        && ['V', 'I'].includes(deviceType(candidate.name) ?? '');
    }) as unknown as SweepableSource[];
    if (sources.length !== 1) {
      throw numericError('INVALID_CIRCUIT', `DC sweep source '${name}' must identify one independent source`, 'validation', {
        feature: 'dc-source', source: name, matches: sources.length,
      });
    }
    if (!['dc', 'ac'].includes(sources[0]!.waveform.type)) {
      unsupported('source-waveform', 'DC sweep sources must use a constant or DC value');
    }
    return sources[0]!;
  };
  if (secondary?.source.toUpperCase() === compiledAnalysis.source.toUpperCase()) {
    throw numericError('INVALID_CIRCUIT', 'DC sweep sources must be distinct', 'validation', { feature: 'dc-source' });
  }
  return {
    analysis: 'dc', compiled, order, measurements, sweep: compiledAnalysis, source: resolveSource(compiledAnalysis.source),
    secondarySource: secondary ? resolveSource(secondary.source) : undefined, innerPointCount, pointCount,
  };
}

function prepareNativeOp(request: SimulationRequestV1 & { input: Extract<SimulationRequestV1['input'], { format: 'spice-ts' }> }): PreparedLinearOp | PreparedLinearDc | PreparedPassiveAc | PreparedPassiveTran {
  const document = request.input.document;
  const sourceBytes = new TextEncoder().encode(JSON.stringify(request.input)).byteLength;
  const sourceLimit = Math.min(NUMERIC_WASM_LIMITS.maxSourceBytes, request.options?.limits?.maxSourceBytes ?? Infinity);
  if (sourceBytes > sourceLimit) throw resourceLimit('maxSourceBytes', sourceLimit, sourceBytes);
  const components = document.circuit.components;
  const componentLimit = Math.min(NUMERIC_WASM_LIMITS.maxComponents, request.options?.limits?.maxComponents ?? Infinity);
  if (components.length > componentLimit) throw resourceLimit('maxComponents', componentLimit, components.length);
  const analysisLimit = Math.min(1, request.options?.limits?.maxAnalyses ?? Infinity);
  if (document.analyses.length > analysisLimit) throw resourceLimit('maxAnalyses', analysisLimit, document.analyses.length);
  const nativeAnalysis = document.analyses[0];
  if (document.analyses.length !== 1 || (nativeAnalysis?.type !== 'op' && nativeAnalysis?.type !== 'dc' && nativeAnalysis?.type !== 'ac' && nativeAnalysis?.type !== 'tran')) unsupported('analysis', 'Exactly one .op, .dc, .ac or .tran analysis is supported');
  if (request.options?.trtol !== undefined && nativeAnalysis.type !== 'tran') unsupported('trtol', 'Transient LTE control requires a transient analysis');
  const nativeDcMeasurements: WasmMeasurement[] = [];
  if (nativeAnalysis.type === 'dc') {
    if (components.some(component => !['R', 'C', 'L', 'I', 'V', 'D', 'Q', 'J', 'M'].includes(component.type.toUpperCase()))) unsupported('device', 'Native DC sweeps support R, C, L, I, V, D, Q, J and M devices only');
    if (nativeAnalysis.secondary !== undefined) unsupported('dc-nested-sweep', 'Native nested DC sweeps are not supported');
    if (nativeAnalysis.measurements !== undefined) {
      const entries = nativeAnalysis.measurements;
      const root = '/input/document/analyses/0/measurements';
      const invalid = (path: string): never => { throw numericError('INVALID_REQUEST', `Invalid native measurement at ${path}`, 'validation', { path }); };
      if (!Array.isArray(entries) || entries.length > 100) invalid(root);
      if (entries.length && components.some(component => !['R', 'I', 'V'].includes(component.type.toUpperCase()))) unsupported('measurement', 'Native DC measurements require a flat R/I/V circuit');
      const names = new Set<string>();
      for (const [index, entry] of entries.entries()) {
        const path = `${root}/${index}`;
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) invalid(path);
        const value = entry as unknown as Record<string, unknown>;
        if (typeof value.name !== 'string' || !/^[a-z][a-z0-9_]*$/i.test(value.name) || names.has(value.name.toLowerCase())) invalid(`${path}/name`);
        names.add((value.name as string).toLowerCase());
        if (value.kind !== 'find') unsupported('measurement', 'Only native DC FIND AT measurements are supported');
        for (const key of Object.keys(value)) if (!['name', 'kind', 'vector', 'at', 'when'].includes(key)) invalid(`${path}/${key.replaceAll('~', '~0').replaceAll('/', '~1')}`);
        if (typeof value.vector !== 'string' || !/^(?:v|i)\([^\s(),]+\)$/i.test(value.vector)) invalid(`${path}/vector`);
        if ((value.at === undefined) === (value.when === undefined)) invalid(path);
        if (value.when !== undefined) unsupported('measurement', 'Only native DC FIND AT measurements are supported');
        if (typeof value.at !== 'number' || !Number.isFinite(value.at)) invalid(`${path}/at`);
        nativeDcMeasurements.push({ card: measureCard(`.meas dc ${value.name} find ${value.vector} at=${value.at}`, index + 1, 0), unit: (value.vector as string)[0]!.toLowerCase() === 'v' ? 'V' : 'A' });
      }
    }
    if (Object.keys(nativeAnalysis).some(key => !['type', 'source', 'start', 'stop', 'step', 'measurements'].includes(key))) unsupported('dc-options', 'Additional native DC options are not supported');
  }
  if (nativeAnalysis.type === 'ac' && nativeAnalysis.measurements !== undefined) {
    const entries = nativeAnalysis.measurements;
    const root = '/input/document/analyses/0/measurements';
    const invalid = (path: string): never => { throw numericError('INVALID_REQUEST', `Invalid native measurement at ${path}`, 'validation', { path }); };
    if (!Array.isArray(entries) || entries.length > 100) invalid(root);
    const names = new Set<string>();
    for (const [index, entry] of entries.entries()) {
      const path = `${root}/${index}`;
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) invalid(path);
      const value = entry as unknown as Record<string, unknown>;
      if (typeof value.name !== 'string' || !/^[a-z][a-z0-9_]*$/i.test(value.name) || names.has(value.name.toLowerCase())) invalid(`${path}/name`);
      names.add((value.name as string).toLowerCase());
      if (value.kind !== 'find') unsupported('measurement', 'Only native AC FIND measurements are supported');
      if (value.when !== undefined && value.at !== undefined) invalid(path);
      for (const key of Object.keys(value)) if (!['name', 'kind', 'vector', 'at', 'when'].includes(key)) invalid(`${path}/${key.replaceAll('~', '~0').replaceAll('/', '~1')}`);
      if (typeof value.vector !== 'string' || !/^v(?:m|db|p)\([^\s(),]+\)$/i.test(value.vector)) invalid(`${path}/vector`);
      if (value.at === undefined && value.when === undefined) invalid(path);
      if (value.at !== undefined && (typeof value.at !== 'number' || !Number.isFinite(value.at) || value.at < 0)) invalid(`${path}/at`);
      if (value.when !== undefined) {
        const at = `${path}/when`;
        if (!value.when || typeof value.when !== 'object' || Array.isArray(value.when)) invalid(at);
        const when = value.when as Record<string, unknown>;
        for (const key of Object.keys(when)) if (!['vector', 'value', 'rise', 'fall', 'cross', 'td'].includes(key)) invalid(`${at}/${key.replaceAll('~', '~0').replaceAll('/', '~1')}`);
        if (typeof when.vector !== 'string' || !/^v(?:m|db|p)\([^\s(),]+\)$/i.test(when.vector)) invalid(`${at}/vector`);
        if (typeof when.value !== 'number' || !Number.isFinite(when.value)) invalid(`${at}/value`);
        if (['rise', 'fall', 'cross'].filter(key => when[key] !== undefined).length > 1) invalid(at);
        for (const key of ['rise', 'fall', 'cross']) if (when[key] !== undefined && !(Number.isInteger(when[key]) && (when[key] as number) > 0) && when[key] !== 'last') invalid(`${at}/${key}`);
        if (when.td !== undefined && (typeof when.td !== 'number' || !Number.isFinite(when.td))) invalid(`${at}/td`);
      }
    }
  }
  if (document.subcircuits.length || Object.keys(document).some(key =>
    !['format', 'schemaVersion', 'circuit', 'analyses', 'models', 'subcircuits'].includes(key))) {
    unsupported('native-document', 'Only flat native circuits without additional directives are supported');
  }
  const hasDiode = components.some(component => component.type.toUpperCase() === 'D');
  const hasBjt = components.some(component => component.type.toUpperCase() === 'Q');
  const hasJfet = components.some(component => component.type.toUpperCase() === 'J');
  const hasMos = components.some(component => component.type.toUpperCase() === 'M');
  if (hasMos) {
    if (request.options && Object.keys(request.options).some(key => !['limits', 'gmin', 'reltol', 'vntol', 'abstol', 'maxIterations'].includes(key))) {
      unsupported('native-mos-options', 'Only operating point solver controls and resource limits are supported');
    }
    if (!['op', 'dc'].includes(nativeAnalysis.type) || (nativeAnalysis.type === 'op' && Object.keys(nativeAnalysis).some(key => key !== 'type')) ||
      Object.keys(document.circuit).some(key => !['nets', 'components'].includes(key)) ||
      components.some(component => !['R', 'I', 'V', 'M'].includes(component.type.toUpperCase()))) {
      unsupported('native-mos-analysis', 'Native MOS1 supports flat R/I/V/M operating points and DC sweeps only');
    }
    const models = new Set<string>();
    for (const model of document.models) {
      if (!['NMOS', 'PMOS'].includes(model.type.toUpperCase()) || Object.keys(model).some(key => !['name', 'type', 'params'].includes(key))) unsupported('native-model', 'Only NMOS and PMOS models are supported');
      if (!model.name || models.has(model.name.toUpperCase())) throw numericError('INVALID_CIRCUIT', 'MOS model names must be unique', 'validation');
      models.add(model.name.toUpperCase());
      const names = new Set<string>();
      for (const [key, value] of Object.entries(model.params)) {
        const name = key.toUpperCase();
        if (names.has(name)) throw numericError('INVALID_CIRCUIT', `Duplicate MOS model parameter ${key}`, 'validation');
        names.add(name);
        if (!['LEVEL', 'VTO', 'KP', 'LAMBDA', 'GAMMA', 'PHI', 'RD', 'RS', 'RSH'].includes(name)) unsupported('mosfet-model-parameter', `Unsupported MOS model parameter ${key}`);
        if (typeof value !== 'number' || !Number.isFinite(value) || (name === 'PHI' && value <= 0) || (['KP', 'RD', 'RS', 'RSH'].includes(name) && value < 0)) throw numericError('INVALID_CIRCUIT', `Invalid MOS model parameter ${key}`, 'validation');
        if (name === 'LEVEL' && value !== 1) unsupported('mosfet-model-parameter', 'Only MOSFET LEVEL=1 is supported');
      }
    }
  } else if (hasJfet) {
    if (request.options && Object.keys(request.options).some(key => !(key === 'integrationMethod' && nativeAnalysis.type === 'tran') && !['limits', 'gmin', 'reltol', 'vntol', 'abstol', 'maxIterations'].includes(key))) {
      unsupported('native-jfet-options', 'Only operating point solver controls and resource limits are supported');
    }
    if (!['op', 'dc', 'ac', 'tran'].includes(nativeAnalysis.type) || (nativeAnalysis.type === 'op' && Object.keys(nativeAnalysis).some(key => key !== 'type')) ||
      (nativeAnalysis.type === 'ac' && Object.keys(nativeAnalysis).some(key => !['type', 'variation', 'points', 'startFreq', 'stopFreq', 'measurements'].includes(key))) ||
      Object.keys(document.circuit).some(key => !['nets', 'components'].includes(key)) ||
      components.some(component => !(['ac', 'tran'].includes(nativeAnalysis.type) ? ['R', 'C', 'I', 'V', 'J'] : ['R', 'I', 'V', 'J']).includes(component.type.toUpperCase())) ||
      components.filter(component => component.type.toUpperCase() === 'J').length !== 1) {
      unsupported('native-jfet-analysis', 'Native JFET supports one transistor in a flat R/I/V/J operating point or DC sweep, or R/C/I/V/J AC or transient analysis only');
    }
    if (nativeAnalysis.type === 'tran' && components.some(component => ['I', 'V'].includes(component.type.toUpperCase()) && component.params.waveform !== undefined && (!['dc', 'pulse', 'sin', 'pwl', 'exp', 'sffm', 'am'].includes(String(component.params.waveform)) ||
      (component.params.waveform === 'pwl' && (component.params.delay !== undefined || component.params.repeat !== undefined)) ||
      (component.params.waveform === 'exp' && (['td1', 'tau1', 'td2', 'tau2'].some(key => typeof component.params[key] === 'number' && component.params[key] < 0) ||
        (typeof component.params.td2 === 'number' && component.params.td2 !== 0 && component.params.td2 < ((typeof component.params.td1 === 'number' && component.params.td1 !== 0) ? component.params.td1 : nativeAnalysis.timestep))))))) {
      unsupported('device-parameters', 'Native JFET transients support DC, PULSE, SIN, PWL, EXP, SFFM and AM sources; PWL delay and repeat are unsupported and EXP timing must be nonnegative and ordered');
    }
    if (nativeAnalysis.type === 'ac' && (!['lin', 'dec', 'oct'].includes(nativeAnalysis.variation) ||
      !Number.isInteger(nativeAnalysis.points) || nativeAnalysis.points <= 0 ||
      !Number.isFinite(nativeAnalysis.startFreq) || nativeAnalysis.startFreq <= 0 ||
      !Number.isFinite(nativeAnalysis.stopFreq) || nativeAnalysis.stopFreq < nativeAnalysis.startFreq)) {
      throw numericError('INVALID_REQUEST', 'Invalid native AC frequency range', 'validation');
    }
    if (document.models.length > 1) unsupported('native-model', 'Native JFET supports only one model');
    for (const model of document.models) {
      if (!['NJF', 'PJF'].includes(model.type.toUpperCase()) || Object.keys(model).some(key => !['name', 'type', 'params'].includes(key))) unsupported('native-model', 'Only NJF and PJF models are supported');
      const names = new Set<string>();
      for (const [key, value] of Object.entries(model.params)) {
        const name = key.toUpperCase();
        if (names.has(name)) throw numericError('INVALID_CIRCUIT', `Duplicate JFET model parameter ${key}`, 'validation');
        names.add(name);
        if (!['LEVEL', 'VTO', 'BETA', 'LAMBDA', 'IS', 'N', 'RD', 'RS', 'CGS', 'CGD', 'PB', 'FC'].includes(name)) unsupported('jfet-model-parameter', `Unsupported JFET model parameter ${key}`);
        if (typeof value !== 'number' || !Number.isFinite(value)) throw numericError('INVALID_CIRCUIT', `Invalid JFET model parameter ${key}`, 'validation');
        if (name === 'LEVEL' && value !== 1) unsupported('jfet-model-parameter', 'Only JFET LEVEL=1 is supported');
        if ((['BETA', 'RD', 'RS', 'CGS', 'CGD'].includes(name) && value < 0) ||
          (['IS', 'N', 'PB', 'FC'].includes(name) && value <= 0) || (name === 'FC' && value >= 1)) {
          throw numericError('INVALID_CIRCUIT', `Invalid JFET model parameter ${key}`, 'validation');
        }
      }
    }
  } else if (hasBjt) {
    if (!['op', 'dc', 'ac', 'tran'].includes(nativeAnalysis.type) || (nativeAnalysis.type === 'op' && Object.keys(nativeAnalysis).some(key => key !== 'type')) ||
      (nativeAnalysis.type === 'ac' && Object.keys(nativeAnalysis).some(key => !['type', 'variation', 'points', 'startFreq', 'stopFreq', 'measurements'].includes(key))) ||
      Object.keys(document.circuit).some(key => !['nets', 'components'].includes(key)) ||
      components.some(component => !(nativeAnalysis.type === 'tran' ? ['R', 'C', 'I', 'V', 'Q'] : ['R', 'I', 'V', 'Q']).includes(component.type.toUpperCase())) ||
      components.filter(component => component.type.toUpperCase() === 'Q').length !== 1) {
      unsupported('native-bjt-analysis', 'Native BJT supports one transistor in a flat R/I/V/Q operating point, DC sweep or AC, or R/C/I/V/Q transient analysis only');
    }
    if (nativeAnalysis.type === 'tran' && components.some(component => ['I', 'V'].includes(component.type.toUpperCase()) && component.params.waveform !== undefined && (!['dc', 'pulse', 'sin', 'pwl', 'exp', 'sffm', 'am'].includes(String(component.params.waveform)) ||
      (component.params.waveform === 'exp' && (['td1', 'tau1', 'td2', 'tau2'].some(key => typeof component.params[key] === 'number' && component.params[key] < 0) ||
        (typeof component.params.td2 === 'number' && component.params.td2 !== 0 && component.params.td2 < ((typeof component.params.td1 === 'number' && component.params.td1 !== 0) ? component.params.td1 : nativeAnalysis.timestep))))))) {
      unsupported('device-parameters', 'Native BJT transients support DC, PULSE, SIN, PWL, EXP, SFFM and AM sources; EXP timing must be nonnegative and ordered');
    }
    if (nativeAnalysis.type === 'ac' && (!['lin', 'dec', 'oct'].includes(nativeAnalysis.variation) ||
      !Number.isInteger(nativeAnalysis.points) || nativeAnalysis.points <= 0 ||
      !Number.isFinite(nativeAnalysis.startFreq) || nativeAnalysis.startFreq <= 0 ||
      !Number.isFinite(nativeAnalysis.stopFreq) || nativeAnalysis.stopFreq < nativeAnalysis.startFreq)) {
      throw numericError('INVALID_REQUEST', 'Invalid native AC frequency range', 'validation');
    }
    const names = new Set<string>();
    for (const model of document.models) {
      if (!['NPN', 'PNP'].includes(model.type.toUpperCase())) unsupported('native-model', 'Only NPN and PNP models are supported');
      if (Object.keys(model).some(key => !['name', 'type', 'params'].includes(key))) unsupported('native-model', 'Additional model fields are not supported');
      if (!model.name || names.has(model.name.toUpperCase())) throw numericError('INVALID_CIRCUIT', 'BJT model names must be unique', 'validation');
      names.add(model.name.toUpperCase());
      const parameters = new Set<string>();
      for (const [key, value] of Object.entries(model.params)) {
        const name = key.toUpperCase();
        if (parameters.has(name)) throw numericError('INVALID_CIRCUIT', `Duplicate BJT model parameter ${key}`, 'validation');
        parameters.add(name);
        if (!['IS', 'BF'].includes(name)) unsupported('bjt-model-parameter', `Unsupported BJT model parameter ${key}`);
        if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) throw numericError('INVALID_CIRCUIT', `Invalid BJT model parameter ${key}`, 'validation');
      }
    }
    if (document.models.length > 1) unsupported('native-model', 'Native BJT supports only one model');
  } else if (document.models.length || hasDiode) {
    const diodeDevices = nativeAnalysis.type === 'tran' ? ['R', 'C', 'I', 'V', 'D'] : ['R', 'I', 'V', 'D'];
    const analysisFields = nativeAnalysis.type === 'ac' ? ['type', 'variation', 'points', 'startFreq', 'stopFreq', 'measurements'] : nativeAnalysis.type === 'tran' ? ['type', 'timestep', 'stopTime', 'startTime', 'maxTimestep'] : nativeAnalysis.type === 'dc' ? ['type', 'source', 'start', 'stop', 'step'] : ['type'];
    if (!['op', 'ac', 'tran', 'dc'].includes(nativeAnalysis.type) || (nativeAnalysis.type === 'dc' && !hasDiode) || components.some(component => !diodeDevices.includes(component.type.toUpperCase())) || Object.keys(document.circuit).some(key => !['nets', 'components'].includes(key)) || Object.keys(nativeAnalysis).some(key => !analysisFields.includes(key))) {
      unsupported('native-diode-analysis', 'Native diode models require a flat R/C/I/V/D operating point, DC, AC or transient analysis');
    }
    if (nativeAnalysis.type === 'tran' && components.some(component => ['I', 'V'].includes(component.type.toUpperCase()) && component.params.waveform !== undefined && (!['dc', 'pulse', 'sin', 'pwl', 'am'].includes(String(component.params.waveform)) ||
      (component.params.waveform === 'pwl' && (component.params.delay !== undefined || component.params.repeat !== undefined))))) {
      unsupported('device-parameters', 'Native diode transients support DC, PULSE, SIN, PWL and AM sources; PWL delay and repeat are unsupported');
    }
    if (nativeAnalysis.type === 'ac' && (!['lin', 'dec', 'oct'].includes(nativeAnalysis.variation) ||
      !Number.isInteger(nativeAnalysis.points) || nativeAnalysis.points <= 0 ||
      !Number.isFinite(nativeAnalysis.startFreq) || nativeAnalysis.startFreq <= 0 ||
      !Number.isFinite(nativeAnalysis.stopFreq) || nativeAnalysis.stopFreq < nativeAnalysis.startFreq)) {
      throw numericError('INVALID_REQUEST', 'Invalid native AC frequency range', 'validation');
    }
    const names = new Set<string>();
    for (const model of document.models) {
      if (model.type.toUpperCase() !== 'D') unsupported('native-model', 'Only diode models are supported');
      if (!model.name || names.has(model.name.toUpperCase())) throw numericError('INVALID_CIRCUIT', 'Diode model names must be unique', 'validation');
      names.add(model.name.toUpperCase());
      const parameters = new Set<string>();
      for (const [key, value] of Object.entries(model.params)) {
        const name = key.toUpperCase();
        if (parameters.has(name)) throw numericError('INVALID_CIRCUIT', `Duplicate diode model parameter ${key}`, 'validation');
        parameters.add(name);
        if (!['IS', 'N', 'RS', 'CJO', 'CJ0', 'VJ', 'M', 'FC', 'TT', 'BV', 'IBV'].includes(name)) unsupported('diode-model-parameter', `Unsupported diode model parameter ${key}`);
        if (typeof value !== 'number' || !Number.isFinite(value) || (['IS', 'N', 'VJ', 'BV', 'IBV'].includes(name) && value <= 0) || (name === 'RS' && value < 0)) {
          throw numericError('INVALID_CIRCUIT', `Invalid diode model parameter ${key}`, 'validation');
        }
      }
    }
  }
  if (nativeAnalysis.type === 'tran') {
    if (Object.keys(nativeAnalysis).some(key => !['type', 'timestep', 'stopTime', 'startTime', 'maxTimestep'].includes(key)) ||
      Object.keys(document.circuit).some(key => !['nets', 'components'].includes(key)) ||
      components.some(component => Object.keys(component).some(key => !['type', 'name', 'id', 'ports', 'params', ...(['D', 'J', 'Q'].includes(component.type.toUpperCase()) ? ['model'] : [])].includes(key)))) {
      unsupported('native-transient-feature', 'Native transient directives are not supported');
    }
    const { timestep, stopTime, startTime = 0, maxTimestep } = nativeAnalysis;
    if (![timestep, stopTime, startTime].every(Number.isFinite) || timestep <= 0 || stopTime <= 0 || startTime < 0 || startTime >= stopTime ||
      (maxTimestep !== undefined && (!Number.isFinite(maxTimestep) || maxTimestep <= 0))) {
      throw numericError('INVALID_CIRCUIT', 'Invalid transient controls', 'validation');
    }
    if (request.options && Object.keys(request.options).some(key => key !== 'limits' && key !== 'integrationMethod' && !(['trtol', 'reltol', 'abstol', 'vntol'].includes(key) && components.every(component => ['R', 'C', 'L', 'I', 'V'].includes(component.type.toUpperCase()))))) unsupported('native-transient-options', 'Unsupported native transient option');
    validateTrtol(request);
    validateIntegrationMethod(request);
  }
  const nets = new Set(document.circuit.nets.map(net => net.toLowerCase()));
  const hasCoupling = components.some(component => component.type.toUpperCase() === 'K');
  for (const component of components) {
    const type = component.type.toUpperCase();
    if (type === 'K' && (nativeAnalysis.type === 'ac' || nativeAnalysis.type === 'tran') && component.model === undefined && component.subcircuit === undefined) continue;
    if ((hasCoupling && !['R', 'C', 'L', 'I', 'V'].includes(type)) || !['R', 'C', 'L', 'I', 'V', 'E', 'G', 'F', 'H', 'D', 'Q', 'J', 'M'].includes(type) || (!['D', 'Q', 'J', 'M'].includes(type) && component.model !== undefined) || component.subcircuit !== undefined) {
      unsupported('device', 'Only R, C, L, I, V, VCVS, VCCS, CCCS and CCVS devices are supported');
    }
    if (hasBjt || hasJfet || hasMos) {
      if (Object.keys(component).some(key => !['type', 'id', 'name', 'ports', 'params', ...(['Q', 'J', 'M'].includes(type) ? ['model'] : [])].includes(key))) unsupported('device-form', 'Additional device fields are not supported');
      const names = type === 'Q' ? ['collector', 'base', 'emitter'] : type === 'J' ? ['drain', 'gate', 'source'] : type === 'M' ? ['drain', 'gate', 'source', 'bulk'] : ['p', 'n'];
      const ports = component.ports;
      const named = ports.filter(port => names.includes(port.name)).length;
      if (ports.length !== names.length || new Set(ports.map(port => port.name)).size !== names.length || (named !== 0 && named !== names.length) || ports.some(port => typeof port.net !== 'string' || !port.net || (!['0', 'gnd'].includes(port.net.toLowerCase()) && !nets.has(port.net.toLowerCase())))) {
        throw numericError('INVALID_CIRCUIT', `${component.name} requires valid device ports`, 'validation');
      }
      if (type === 'Q' && (typeof component.model !== 'string' || !document.models.some(model => model.name.toUpperCase() === component.model!.toUpperCase()))) throw numericError('INVALID_CIRCUIT', `${component.name} requires a known BJT model`, 'validation');
      if (type === 'J' && (typeof component.model !== 'string' || !document.models.some(model => model.name.toUpperCase() === component.model!.toUpperCase()))) throw numericError('INVALID_CIRCUIT', `${component.name} requires a known JFET model`, 'validation');
      if (type === 'M' && (typeof component.model !== 'string' || !document.models.some(model => model.name.toUpperCase() === component.model!.toUpperCase()))) throw numericError('INVALID_CIRCUIT', `${component.name} requires a known MOS model`, 'validation');
      if (type === 'M' && named !== names.length) throw numericError('INVALID_CIRCUIT', `${component.name} requires named MOS ports`, 'validation');
      if (type === 'J' && named === 0 && !['0', '1', '2'].every(name => ports.some(port => port.name === name))) throw numericError('INVALID_CIRCUIT', `${component.name} requires valid device ports`, 'validation');
      if (type === 'R' && (typeof component.params.resistance !== 'number' || !Number.isFinite(component.params.resistance) || component.params.resistance <= 0)) throw numericError('INVALID_CIRCUIT', `${component.name} requires a positive finite resistance`, 'validation');
    }
    if (type === 'D') {
      if (Object.keys(component).some(key => !['type', 'id', 'name', 'ports', 'params', 'model'].includes(key))) unsupported('diode-form', 'Only default two-terminal diode instances are supported');
      if (typeof component.model !== 'string' || !document.models.some(model => model.name.toUpperCase() === component.model!.toUpperCase())) {
        throw numericError('INVALID_CIRCUIT', `${component.name} requires a known diode model`, 'validation');
      }
      const ports = component.ports;
      const named = ports.filter(port => ['anode', 'cathode'].includes(port.name)).length;
      if (ports.length !== 2 || new Set(ports.map(port => port.name)).size !== 2 || (named !== 0 && named !== 2) || ports.some(port => typeof port.net !== 'string' || !port.net || (!['0', 'gnd'].includes(port.net.toLowerCase()) && !nets.has(port.net.toLowerCase())))) {
        throw numericError('INVALID_CIRCUIT', `${component.name} requires valid diode ports`, 'validation');
      }
    }
    if (type === 'E' || type === 'G' || type === 'F' || type === 'H') {
      const names = type === 'F' || type === 'H' ? ['outP', 'outN'] : ['outP', 'outN', 'ctrlP', 'ctrlN'];
      const ports = component.ports;
      const namedCount = ports.filter(port => names.includes(port.name)).length;
      if (ports.length !== names.length || new Set(ports.map(port => port.name)).size !== names.length || (namedCount !== 0 && namedCount !== names.length) ||
        ports.some(port => typeof port.net !== 'string' || !port.net || (!['0', 'gnd'].includes(port.net.toLowerCase()) && !nets.has(port.net.toLowerCase())))) {
        throw numericError('INVALID_CIRCUIT', `${component.name} requires valid ${type === 'E' ? 'VCVS' : type === 'G' ? 'VCCS' : type === 'F' ? 'CCCS' : 'CCVS'} ports`, 'validation');
      }
      if (type === 'F' || type === 'H') {
        const control = component.params.controlSource;
        if (typeof control !== 'string' || !control.trim() || !components.some(candidate => candidate.type.toUpperCase() === 'V' && candidate.name.toLowerCase() === control.toLowerCase())) {
          throw numericError('INVALID_CIRCUIT', `${component.name} requires a voltage control source`, 'validation');
        }
      }
      const key = type === 'G' ? 'gm' : 'gain';
      if (typeof component.params[key] !== 'number' || !Number.isFinite(component.params[key])) {
        throw numericError('INVALID_CIRCUIT', `${component.name} requires a finite numeric ${key}`, 'validation');
      }
    }
    if (type === 'C' || type === 'L') {
      const key = type === 'C' ? 'capacitance' : 'inductance';
      const value = component.params[key];
      if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
        throw numericError('INVALID_CIRCUIT', `${component.name} requires a positive finite ${key}`, 'validation');
      }
      if (component.ports.some(port => !['0', 'gnd'].includes(port.net.toLowerCase()) && !nets.has(port.net.toLowerCase()))) {
        throw numericError('INVALID_CIRCUIT', `${component.name} references an unknown net`, 'validation');
      }
    }
    const allowed = type === 'M' ? ['W', 'L', 'M', 'NRD', 'NRS'] : type === 'D' || type === 'Q' || type === 'J' ? [] : type === 'R' ? ['resistance'] : type === 'C' ? ['capacitance'] : type === 'L' ? ['inductance'] : type === 'E' ? ['gain'] : type === 'F' || type === 'H' ? ['gain', 'controlSource'] : type === 'G' ? ['gm'] : nativeAnalysis.type === 'ac' ? ['dc', 'waveform', 'magnitude', 'phase'] : nativeAnalysis.type === 'tran' ? ['dc', 'waveform', 'v1', 'v2', 'delay', 'rise', 'fall', 'width', 'period', 'offset', 'amplitude', 'frequency', 'damping', 'phase', 'points', 'repeat', 'td1', 'tau1', 'td2', 'tau2', 'carrierFrequency', 'modulationIndex', 'signalFrequency', 'signalPhase', 'carrierPhase', ...(hasJfet || hasBjt || hasDiode ? ['carrierAmplitude', 'modulationAmplitude', 'modulationFrequency', 'modulationPhase'] : [])] : ['dc', 'waveform'];
    if (type === 'M' && Object.values(component.params).some(value => typeof value !== 'number' || !Number.isFinite(value))) throw numericError('INVALID_CIRCUIT', `${component.name} requires finite MOS parameters`, 'validation');
    if (type === 'M' && component.params.M !== undefined && component.params.M !== 1) unsupported('mosfet-multiplicity', 'Only unit MOS multiplicity is supported');
    if (type === 'M' && Object.entries(component.params).some(([key, value]) => typeof value === 'number' && (['W', 'L'].includes(key) ? value <= 0 : value < 0))) throw numericError('INVALID_CIRCUIT', `${component.name} requires finite positive geometry and nonnegative squares`, 'validation');
    if (Object.keys(component.params).some(key => !allowed.includes(key)) ||
      (component.params.waveform !== undefined && component.params.waveform !== 'dc' && !(nativeAnalysis.type === 'ac' && component.params.waveform === 'ac') && !(nativeAnalysis.type === 'tran' && (component.params.waveform === 'pulse' || component.params.waveform === 'sin' || component.params.waveform === 'pwl' || component.params.waveform === 'exp' || component.params.waveform === 'sffm' || ((hasJfet || hasBjt || hasDiode) && component.params.waveform === 'am')))) ||
      (component.params.waveform !== 'ac' && component.params.magnitude !== undefined) ||
      (component.params.waveform !== 'ac' && !(nativeAnalysis.type === 'tran' && component.params.waveform === 'sin') && component.params.phase !== undefined)) {
      unsupported('device-parameters', 'Only numeric passive values and DC sources are supported');
    }
    if (nativeAnalysis.type === 'tran' && (type === 'I' || type === 'V')) {
      if (hasCoupling && component.params.waveform !== undefined && !['dc', 'pulse', 'sin', 'pwl', 'exp', 'sffm'].includes(String(component.params.waveform))) {
        unsupported('device-parameters', 'Coupled transients support DC, PULSE, SIN, PWL, EXP and SFFM sources only');
      }
      const pulseFields = ['v1', 'v2', 'delay', 'rise', 'fall', 'width', 'period'];
      const sinFields = ['offset', 'amplitude', 'frequency', 'delay', 'damping', 'phase'];
      const expFields = ['v1', 'v2', 'td1', 'tau1', 'td2', 'tau2'];
      const sffmOnlyFields = ['carrierFrequency', 'modulationIndex', 'signalFrequency', 'signalPhase', 'carrierPhase'];
      const amFields = ['offset', 'carrierAmplitude', 'modulationAmplitude', 'modulationFrequency', 'carrierFrequency', 'delay', 'modulationPhase', 'carrierPhase', 'dc'];
      if (component.params.waveform === 'am') {
        if (component.ports.length !== 2 || new Set(component.ports.map(port => port.name)).size !== 2 || component.ports.some(port => typeof port.net !== 'string' || !port.net ||
          (!['0', 'gnd'].includes(port.net.toLowerCase()) && !nets.has(port.net.toLowerCase())))) {
          throw numericError('INVALID_CIRCUIT', `${component.name} requires two valid source ports`, 'validation');
        }
        if (Object.keys(component.params).some(key => key !== 'waveform' && !amFields.includes(key))) unsupported('device-parameters', 'AM parameters cannot be mixed with other waveforms');
        if (amFields.some((key, index) => (index < 2 || component.params[key] !== undefined) &&
          (typeof component.params[key] !== 'number' || !Number.isFinite(component.params[key])))) {
          throw numericError('INVALID_CIRCUIT', `${component.name} requires finite AM parameters`, 'validation');
        }
        if (hasDiode && component.params.delay !== undefined && (component.params.delay as number) < 0) {
          throw numericError('INVALID_CIRCUIT', `${component.name} requires nonnegative AM delay`, 'validation');
        }
        if (['carrierFrequency', 'modulationFrequency'].some(key => component.params[key] !== undefined && (component.params[key] as number) <= 0)) {
          throw numericError('INVALID_CIRCUIT', `${component.name} requires positive AM frequencies`, 'validation');
        }
      } else if (['carrierAmplitude', 'modulationAmplitude', 'modulationFrequency', 'modulationPhase'].some(key => component.params[key] !== undefined)) {
        unsupported('device-parameters', 'AM parameters require an AM source');
      } else if (component.params.waveform === 'sffm') {
        if (component.ports.length !== 2 || new Set(component.ports.map(port => port.name)).size !== 2 || component.ports.some(port => typeof port.net !== 'string' || !port.net ||
          (!['0', 'gnd'].includes(port.net.toLowerCase()) && !nets.has(port.net.toLowerCase())))) {
          throw numericError('INVALID_CIRCUIT', `${component.name} requires two valid source ports`, 'validation');
        }
        if (['points', 'repeat', ...pulseFields.filter(key => key !== 'delay'), 'frequency', 'damping', 'phase', ...expFields].some(key => component.params[key] !== undefined)) {
          unsupported('device-parameters', 'SFFM parameters cannot be mixed with other waveforms');
        }
        if (['offset', 'amplitude', ...sffmOnlyFields, 'delay', 'dc'].some((key, index) => (index < 2 || component.params[key] !== undefined) &&
          (typeof component.params[key] !== 'number' || !Number.isFinite(component.params[key])))) {
          throw numericError('INVALID_CIRCUIT', `${component.name} requires finite SFFM parameters`, 'validation');
        }
      } else if (sffmOnlyFields.some(key => component.params[key] !== undefined)) {
        unsupported('device-parameters', 'SFFM parameters require an SFFM source');
      } else if (component.params.waveform === 'exp') {
        if (component.ports.length !== 2 || new Set(component.ports.map(port => port.name)).size !== 2 || component.ports.some(port => typeof port.net !== 'string' || !port.net ||
          (!['0', 'gnd'].includes(port.net.toLowerCase()) && !nets.has(port.net.toLowerCase())))) {
          throw numericError('INVALID_CIRCUIT', `${component.name} requires two valid source ports`, 'validation');
        }
        if (['dc', 'points', 'repeat', ...pulseFields.filter(key => key !== 'v1' && key !== 'v2'), ...sinFields].some(key => component.params[key] !== undefined)) {
          unsupported('device-parameters', 'EXP parameters cannot be mixed with other waveforms');
        }
        if (expFields.some((key, index) => (index < 2 || component.params[key] !== undefined) &&
          (typeof component.params[key] !== 'number' || !Number.isFinite(component.params[key])))) {
          throw numericError('INVALID_CIRCUIT', `${component.name} requires finite EXP parameters`, 'validation');
        }
      } else if (expFields.slice(2).some(key => component.params[key] !== undefined)) {
        unsupported('device-parameters', 'EXP parameters require an EXP source');
      } else if (component.params.waveform === 'pwl') {
        if (component.ports.length !== 2 || new Set(component.ports.map(port => port.name)).size !== 2 || component.ports.some(port => typeof port.net !== 'string' || !port.net ||
          (!['0', 'gnd'].includes(port.net.toLowerCase()) && !nets.has(port.net.toLowerCase())))) {
          throw numericError('INVALID_CIRCUIT', `${component.name} requires two valid source ports`, 'validation');
        }
        if (typeof component.params.points === 'string') {
          unsupported('pwl-options', 'PWL string points are not supported');
        }
        if (['dc', ...pulseFields, ...sinFields].filter(key => key !== 'delay').some(key => component.params[key] !== undefined)) {
          unsupported('device-parameters', 'PWL parameters cannot be mixed with other waveforms');
        }
        if (component.params.delay !== undefined && (typeof component.params.delay !== 'number' || !Number.isFinite(component.params.delay) || component.params.delay < 0)) {
          throw numericError('INVALID_CIRCUIT', `${component.name} requires a finite nonnegative PWL delay`, 'validation');
        }
        const points = component.params.points;
        if (!Array.isArray(points) || points.length === 0 || points.length > 1024) {
          throw numericError('INVALID_CIRCUIT', `${component.name} requires 1 to 1024 PWL points`, 'validation');
        }
        let previous = 0;
        let previousTimeDefined = false;
        for (const point of points) {
          if (!point || typeof point !== 'object' || Array.isArray(point) || Object.keys(point).some(key => key !== 'time' && key !== 'value') ||
            typeof point.time !== 'number' || !Number.isFinite(point.time) || point.time < previous || (hasJfet && previousTimeDefined && point.time === previous) ||
            typeof point.value !== 'number' || !Number.isFinite(point.value)) {
            throw numericError('INVALID_CIRCUIT', `${component.name} requires finite PWL points in nondecreasing nonnegative time order`, 'validation');
          }
          previous = point.time;
          previousTimeDefined = true;
        }
        const repeat = component.params.repeat;
        if (repeat !== undefined) {
          if (typeof repeat !== 'number' || !Number.isFinite(repeat) || repeat < 0) {
            throw numericError('INVALID_CIRCUIT', `${component.name} requires a finite nonnegative PWL repeat time`, 'validation');
          }
          if (repeat >= previous) {
            unsupported('pwl-options', 'PWL repeat must precede the final point');
          }
        }
      } else if (component.params.points !== undefined || component.params.repeat !== undefined) {
        unsupported('device-parameters', 'PWL parameters require a PWL source');
      } else if (component.params.waveform === 'sin') {
        if (component.ports.length !== 2 || new Set(component.ports.map(port => port.name)).size !== 2 || component.ports.some(port => typeof port.net !== 'string' || !port.net ||
          (!['0', 'gnd'].includes(port.net.toLowerCase()) && !nets.has(port.net.toLowerCase())))) {
          throw numericError('INVALID_CIRCUIT', `${component.name} requires two valid source ports`, 'validation');
        }
        if (component.params.dc !== undefined || pulseFields.filter(key => key !== 'delay').some(key => component.params[key] !== undefined)) {
          unsupported('device-parameters', 'SIN parameters cannot be mixed with other waveforms');
        }
        if (sinFields.some((key, index) => (index < 3 || component.params[key] !== undefined) &&
          (typeof component.params[key] !== 'number' || !Number.isFinite(component.params[key])))) {
          throw numericError('INVALID_CIRCUIT', `${component.name} requires finite SIN parameters`, 'validation');
        }
        if (hasJfet && (Number(component.params.frequency) < 0 || (component.params.damping !== undefined && Number(component.params.damping) < 0))) {
          throw numericError('INVALID_CIRCUIT', `${component.name} requires nonnegative SIN frequency and damping`, 'validation');
        }
      } else if (sinFields.filter(key => key !== 'delay').some(key => component.params[key] !== undefined)) {
        unsupported('device-parameters', 'SIN parameters require a SIN source');
      } else if (component.params.waveform === 'pulse') {
        if (component.params.dc !== undefined || pulseFields.some(key => typeof component.params[key] !== 'number' || !Number.isFinite(component.params[key]))) {
          throw numericError('INVALID_CIRCUIT', `${component.name} requires finite pulse parameters`, 'validation');
        }
      } else if (pulseFields.some(key => component.params[key] !== undefined)) {
        unsupported('device-parameters', 'Pulse parameters require a pulse source');
      }
    }
    if ((type === 'I' || type === 'V') && ['dc', 'magnitude', 'phase'].some(key => component.params[key] !== undefined && (typeof component.params[key] !== 'number' || !Number.isFinite(component.params[key])))) {
      throw numericError('INVALID_CIRCUIT', `${component.name} requires finite numeric source parameters`, 'validation');
    }
  }
  // Reuse core's native schema/compiler semantics, but perform the solve in WASM.
  // Core's native adapter preserves model spelling; normalize it without mutating the request.
  const compileDocument = hasDiode || hasBjt || hasJfet || hasMos ? {
    ...document,
    models: document.models.map(model => ({ ...model, params: Object.fromEntries(Object.entries(model.params).map(([key, value]) => [key.toUpperCase(), value])) })),
    circuit: { ...document.circuit, components: components.map(component => ['D', 'Q', 'J', 'M'].includes(component.type.toUpperCase())
      ? { ...component, model: document.models.find(model => model.name.toUpperCase() === component.model!.toUpperCase())!.name }
      : component) },
  } : document;
  const nativeCircuit = circuitFromDocument(compileDocument);
  const compiled = nativeCircuit.compile();
  if (compiled.devices.length > componentLimit) throw resourceLimit('maxComponents', componentLimit, compiled.devices.length);
  const order = compiled.nodeCount + compiled.branchCount;
  if (order < 1) throw numericError('INVALID_CIRCUIT', 'The circuit has no numeric unknowns', 'compile');
  if (order > NUMERIC_WASM_LIMITS.maxSystemOrder) throw resourceLimit('maxSystemOrder', NUMERIC_WASM_LIMITS.maxSystemOrder, order);
  if ((nativeAnalysis.type === 'op' || nativeAnalysis.type === 'ac') && components.some(component => component.type.toUpperCase() === 'C')) {
    const paths = new Map(components.map((component, index) => [component.name.toUpperCase(), `/input/document/circuit/components/${index}`]));
    preflightTopology(compiled, name => paths.get(name.toUpperCase()) ?? `/compiled/devices/${name.replaceAll('~', '~0').replaceAll('/', '~1')}`);
  }
  if (nativeAnalysis.type === 'dc') return { ...prepareDc(compiled, order, request, nativeDcMeasurements), selection: selectNativeOpOutputs(request.outputs, compiled) };
  if (nativeAnalysis.type === 'op') return { analysis: 'op', compiled, order, selection: selectNativeOpOutputs(request.outputs, compiled) };
  const compiledAnalysis = compiled.analyses[0];
  if (nativeAnalysis.type === 'tran') {
    if (compiledAnalysis?.type !== 'tran') unsupported('analysis', 'Exactly one .tran analysis is supported');
    return { analysis: 'tran', compiled, order, transient: compiledAnalysis, selection: selectNativeOpOutputs(request.outputs, compiled), fourierCircuit: nativeCircuit, nativeCircuit, measurements: [], normalizedSource: '', hierarchical: false };
  }
  if (compiledAnalysis?.type !== 'ac') unsupported('analysis', 'Exactly one .ac analysis is supported');
  const reltol = request.options?.reltol ?? DEFAULT_RELTOL;
  const pointCount = frequencyPointCount(compiledAnalysis, reltol, 'ac');
  const pointLimit = Math.min(NUMERIC_WASM_LIMITS.maxAcPoints, request.options?.limits?.maxResultPoints ?? Infinity);
  if (pointCount > pointLimit) throw resourceLimit('maxResultPoints', pointLimit, pointCount);
  const frequenciesHz = frequencyGrid(compiledAnalysis, reltol, 'ac');
  if (frequenciesHz.length === 0 || frequenciesHz.some(frequency => !Number.isFinite(frequency))) {
    throw numericError('INVALID_REQUEST', 'AC frequency grid is not representable', 'validation');
  }
  return { analysis: 'ac', compiled, order, frequenciesHz, selection: selectNativeOpOutputs(request.outputs, compiled) };
}

function selectNativeOpOutputs(outputs: SimulationRequestV1['outputs'], compiled: CompiledCircuit): PreparedLinearOp['selection'] {
  if (outputs === undefined) return undefined;
  const invalid = (path: string): never => { throw numericError('INVALID_REQUEST', `Invalid native field at ${path}`, 'validation', { path }); };
  if (!Array.isArray(outputs) || outputs.length < 1 || outputs.length > 64) invalid('/outputs');
  const selection = { nodes: new Set<string>(), branches: new Set<string>() };
  for (const [index, output] of outputs.entries()) {
    const match = typeof output === 'string' && output.length <= 512 && [...output].length <= 256 ? /^([vi])\(([^\s(),]+)\)(?![\s\S])/i.exec(output) : null;
    if (!match) invalid(`/outputs/${index}`);
    const voltage = match![1]!.toLowerCase() === 'v';
    const names = voltage ? compiled.nodeNames : compiled.branchNames;
    const name = names.find(candidate => candidate === match![2]) ?? names.find(candidate => candidate.toLowerCase() === match![2]!.toLowerCase());
    if (name === undefined) invalid(`/outputs/${index}`);
    (voltage ? selection.nodes : selection.branches).add(name!);
  }
  return selection;
}

function prepare(request: SimulationRequestV1): PreparedNumeric {
  if (request.input.format === 'spice-ts') return prepareNativeOp(request as SimulationRequestV1 & { input: Extract<SimulationRequestV1['input'], { format: 'spice-ts' }> });
  if (request.input.format !== 'spice') unsupported('input-format', 'Only SPICE text input is supported');
  if (request.input.virtualFiles && Object.keys(request.input.virtualFiles).length > 0) {
    unsupported('virtual-files', 'Virtual files are not supported');
  }
  const source = request.input.source;
  const sourceBytes = new TextEncoder().encode(source).byteLength;
  const sourceLimit = Math.min(NUMERIC_WASM_LIMITS.maxSourceBytes, request.options?.limits?.maxSourceBytes ?? Infinity);
  if (sourceBytes > sourceLimit) throw resourceLimit('maxSourceBytes', sourceLimit, sourceBytes);

  const cards = source.split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith('*'));
  const components = cards.filter(line => !line.startsWith('.'));
  const componentLimit = Math.min(NUMERIC_WASM_LIMITS.maxComponents, request.options?.limits?.maxComponents ?? Infinity);
  if (components.length > componentLimit) throw resourceLimit('maxComponents', componentLimit, components.length);
  const analyses = cards.filter(line => /^\.(op|dc|tran|ac)\b/i.test(line));
  const analysisLimit = Math.min(1, request.options?.limits?.maxAnalyses ?? Infinity);
  if (analyses.length > analysisLimit) throw resourceLimit('maxAnalyses', analysisLimit, analyses.length);
  if (analyses.length !== 1) unsupported('analysis', 'Exactly one .op, .dc, .tran, or .ac analysis is supported');
  const analysis = /^\.op(?:\s|$)/i.test(analyses[0]!)
    ? 'op'
    : /^\.dc(?:\s|$)/i.test(analyses[0]!)
      ? 'dc'
    : /^\.tran(?:\s|$)/i.test(analyses[0]!)
      ? 'tran'
    : /^\.ac(?:\s|$)/i.test(analyses[0]!)
      ? 'ac'
      : unsupported('analysis', 'Exactly one .op, .dc, .tran, or .ac analysis is supported');

  if (request.options?.trtol !== undefined && analysis !== 'tran') unsupported('trtol', 'Transient LTE control requires a transient analysis');
  if (analysis === 'dc') validateDcControls(analyses[0]!);
  if (analysis === 'tran') validateTransientControls(analyses[0]!, request);
  const measurements: WasmMeasurement[] = [];
  const simulationCards = cards.filter((card, index) => {
    if (!/^\.(?:meas|measure)\b/i.test(card)) return true;
    if (analysis !== 'tran' && analysis !== 'dc') unsupported('measurement', 'Only transient and DC measurements are supported');
    const parsed = parseWasmMeasurement(card, index + 1, analysis);
    if (!parsed) unsupported('measurement', `Unsupported ${analysis} measurement form`);
    measurements.push(parsed);
    if (measurements.length > 128) throw resourceLimit('maxMeasurements', 128, measurements.length);
    return false;
  });
  if (measurements.length && (components.some(card => !(analysis === 'dc' ? /^[RIV]/i : /^[RCIV]/i).test(card)) || cards.some(card => /^\.(?:subckt|ends)\b/i.test(card)))) {
    unsupported('measurement', `${analysis === 'dc' ? 'DC' : 'Transient'} measurements support flat ${analysis === 'dc' ? 'R/I/V' : 'R/C/I/V'} circuits only`);
  }
  const normalizedCards = validateHierarchyCards(simulationCards, analysis);
  let compiled: CompiledCircuit;
  let circuit: Circuit;
  try {
    // Core owns expansion, lexical model scope and hierarchical node/branch names.
    // Only compilation is shared: numeric solves continue to use the WASM kernel.
    circuit = parseTitleless(normalizedCards.join('\n'));
    compiled = circuit.compile();
  } catch (error) {
    if (error instanceof NumericBackendError) throw error;
    throw numericError('INVALID_CIRCUIT', error instanceof Error ? error.message : String(error), 'compile');
  }
  // Populate the WASM-local Fourier registry independently of core's private registry.
  if (analysis === 'tran') {
    for (const [index, card] of normalizedCards.entries()) {
      if (/^\.(?:four|fourier)(?:\s|$)/i.test(card)) addFourierCard(circuit, card, index + 1);
      else if (/^\.(?:options|option|opt)\b/i.test(card)) {
        const options = card.match(/\b(?:nfreqs|fourgridsize)\s*=\s*[^\s,]+/gi) ?? [];
        takeFourierOptions(circuit, options.map(option => option.replace(/\s/g, '')));
      }
    }
  }
  const maxFourierWork = 1_000_000;
  const requestedFourierWork = fourierWork(circuit);
  if (requestedFourierWork > maxFourierWork) throw resourceLimit('maxFourierWork', maxFourierWork, requestedFourierWork);
  for (const device of compiled.devices) {
    const waveform = (device as unknown as Partial<SweepableSource>).waveform;
    // Validate core-resolved numbers so suffix/exponent overflow is rejected too.
    if (waveform?.type === 'am' && Object.values(waveform).some(value =>
      typeof value === 'number' && !Number.isFinite(value))) {
      unsupported('source-waveform', 'AM coefficients must resolve to finite numbers');
    }
  }
  if (compiled.devices.length > componentLimit) {
    throw resourceLimit('maxComponents', componentLimit, compiled.devices.length);
  }
  if (compiled.steps.length > 0 || compiled.poleZeroAnalyses.length > 0
    || compiled.analyses.length !== 1 || compiled.analyses[0]?.type !== analysis) {
    unsupported('analysis', `Exactly one unstepped .${analysis} analysis is supported`);
  }
  const devices = ['R', 'C', 'L', 'K', 'I', 'V', 'G', 'F', 'E', 'H', 'D', 'Q', 'M', 'J', 'S', 'W'];
  if (compiled.devices.some(device => !devices.includes(deviceType(device.name) ?? ''))) {
    unsupported('device', `Only ${devices.join(', ')} devices are supported for .${analysis}`);
  }
  if (request.options?.trtol !== undefined && compiled.devices.some(device => !['R', 'C', 'L', 'I', 'V'].includes(deviceType(device.name) ?? ''))) {
    unsupported('trtol', 'Transient LTE control supports passive R/C/L circuits only');
  }
  // Newly supported DC capacitors must follow core's topology policy, including
  // rejecting capacitor-only nodes before optional numerical gmin is applied.
  if ((analysis === 'op' || analysis === 'dc')
    && compiled.devices.some(device => deviceType(device.name) === 'C')) {
    // Match core protocol locations using original lines, not normalized cards.
    const paths = new Map<string, string>();
    source.split(/\r?\n/).forEach((line, index) => {
      const trimmed = line.trim();
      if (trimmed === '' || trimmed.startsWith('*') || trimmed.startsWith('.')) return;
      const name = trimmed.split(/\s+/, 1)[0];
      if (name) paths.set(name.toUpperCase(), `/input/source/lines/${index}`);
    });
    preflightTopology(compiled, deviceName => {
      const rootName = deviceName.split('.', 1)[0]!.toUpperCase();
      return paths.get(deviceName.toUpperCase())
        ?? paths.get(rootName)
        ?? `/compiled/devices/${deviceName.replaceAll('~', '~0').replaceAll('/', '~1')}`;
    });
  }
  validateControlledSourceValues(compiled);
  validateSwitchValues(compiled);
  if (analysis !== 'op') validatePassiveValues(compiled);
  const order = compiled.nodeCount + compiled.branchCount;
  if (order < 1) throw numericError('INVALID_CIRCUIT', 'The circuit has no numeric unknowns', 'compile');
  if (order > NUMERIC_WASM_LIMITS.maxSystemOrder) {
    throw resourceLimit('maxSystemOrder', NUMERIC_WASM_LIMITS.maxSystemOrder, order);
  }
  if (analysis === 'op') return { analysis, compiled, order };

  const compiledAnalysis = compiled.analyses[0];
  if (analysis === 'dc') return prepareDc(compiled, order, request, measurements);
  if (analysis === 'tran') {
    if (compiledAnalysis?.type !== 'tran') unsupported('analysis', 'Exactly one .tran analysis is supported');
    const { timestep, stopTime, startTime = 0, maxTimestep } = compiledAnalysis;
    const optionMaxTimestep = request.options?.maxTimestep;
    if (![timestep, stopTime, startTime].every(Number.isFinite)
      || timestep <= 0 || stopTime <= 0 || startTime < 0 || startTime >= stopTime
      || (maxTimestep !== undefined && (!Number.isFinite(maxTimestep) || maxTimestep <= 0))
      || (optionMaxTimestep !== undefined && (!Number.isFinite(optionMaxTimestep) || optionMaxTimestep <= 0))) {
      throw numericError('INVALID_CIRCUIT', 'Transient controls must be finite, with positive TSTEP/TSTOP/TMAX and 0 <= TSTART < TSTOP', 'validation', {
        backend: 'spice-ts-wasm', feature: 'tran-controls',
      });
    }
    return { analysis, compiled, order, transient: compiledAnalysis, fourierCircuit: circuit, measurements, normalizedSource: normalizedCards.join('\n'), hierarchical: cards.some(card => /^X/i.test(card)) };
  }
  if (compiledAnalysis?.type !== 'ac') unsupported('analysis', 'Exactly one .ac analysis is supported');
  const reltol = request.options?.reltol ?? DEFAULT_RELTOL;
  const pointCount = frequencyPointCount(compiledAnalysis, reltol, 'ac');
  const pointLimit = Math.min(
    NUMERIC_WASM_LIMITS.maxAcPoints,
    request.options?.limits?.maxResultPoints ?? Infinity,
  );
  // Check before materialising the grid: an oversized sweep must not allocate it first.
  if (pointCount > pointLimit) throw resourceLimit('maxResultPoints', pointLimit, pointCount);
  return { analysis, compiled, order, frequenciesHz: frequencyGrid(compiledAnalysis, reltol, 'ac') };
}

/** Validate raw device/model forms before core expands hierarchy and parameters. */
function validateHierarchyCards(cards: string[], analysis: 'op' | 'dc' | 'tran' | 'ac'): string[] {
  const normalized = [...cards];
  const scopes: number[][] = [[]];
  const stack = [scopes[0]!];
  for (const [index, card] of cards.entries()) {
    const definition = /^\.subckt\b/i.test(card);
    const instance = /^X/i.test(card);
    if (definition) {
      const scope: number[] = [];
      scopes.push(scope);
      stack.push(scope);
    } else if (/^\.ends\b/i.test(card)) {
      if (stack.length === 1) throw numericError('INVALID_CIRCUIT', 'Unmatched .ends', 'validation');
      stack.pop();
    } else if (!instance) {
      stack[stack.length - 1]!.push(index);
    }
  }
  if (stack.length !== 1) throw numericError('INVALID_CIRCUIT', 'Unclosed .subckt definition', 'validation');
  for (const indices of scopes) {
    const scopeCards = indices.map(index => cards[index]!);
    validateCards(scopeCards, analysis, cards.some(card => /^\.(?:temp|options|option|opt)\b/i.test(card)));
    const scoped = normalizeAndValidateCurrentControlledSources(scopeCards);
    indices.forEach((index, offset) => { normalized[index] = scoped[offset]!; });
  }
  return normalized;
}

function validateCards(cards: string[], analysis: 'op' | 'dc' | 'tran' | 'ac', temperatureEnabled: boolean): void {
  const allowedDevices = ['R', 'C', 'L', 'K', 'I', 'V', 'G', 'F', 'E', 'H', 'D', 'Q', 'M', 'J', 'S', 'W'];
  for (const card of cards) {
    if (analysis === 'tran' && /^\.(?:four|fourier)(?:\s|$)/i.test(card)) continue;
    if (/^\.options\b/i.test(card) || (analysis === 'tran' && /^\.(?:opt|option)\b/i.test(card))) {
      const options = card.replace(/^\.(?:options|option|opt)\s*/i, '');
      const option = new RegExp(`\\b(?:TEMP|TNOM)\\s*=\\s*${SPICE_NUMBER.source.slice(1, -1)}(?:\\s+|$)`, 'gi');
      const fourierOption = /\b(?:nfreqs|fourgridsize)\s*=\s*[^\s,]+(?=\s|,|$)/gi;
      const remaining = analysis === 'tran' ? options.replace(fourierOption, '').replace(/,/g, ' ') : options;
      if (!options || remaining.replace(option, '').trim()) {
        unsupported('circuit-temperature', 'Only numeric .options TEMP/TNOM are supported');
      }
      continue;
    }
    if (/^\.temp\b/i.test(card)) {
      if (!new RegExp(`^\\.temp\\s+${SPICE_NUMBER.source.slice(1, -1)}\\s*$`, 'i').test(card)) {
        unsupported('circuit-temperature', 'Only one numeric circuit temperature is supported');
      }
      continue;
    }
    if (/^\.param\b/i.test(card)) continue;
    if (new RegExp(`^\\.(?:${analysis}|end)(?:\\s|$)`, 'i').test(card)) continue;
    if (/^\.model\b/i.test(card)) {
      const model = /^\.model\s+\S+\s+(D|R|RES|C|L|NPN|PNP|NMOS|PMOS|NJF|PJF|SW|CSW)(?:\s*\((.*)\)|\s+(.*))?\s*$/i.exec(card);
      if (!model) unsupported('nonlinear-model', 'Only bounded diode, BJT, MOS1, JFET, SW and CSW models are supported');
      const mos = /MOS$/i.test(model[1]!);
      const bjt = /^(NPN|PNP)$/i.test(model[1]!);
      const jfet = /^(NJF|PJF)$/i.test(model[1]!);
      const parameters = (model[2] ?? model[3] ?? '').trim();
      if (/^(SW|CSW)$/i.test(model[1]!)) {
        const names = /^CSW$/i.test(model[1]!) ? 'IT|IH|RON|ROFF' : 'VT|VH|RON|ROFF';
        const parameter = new RegExp(`\\b(?:${names})\\s*=\\s*(${SPICE_NUMBER.source.slice(1, -1)})(?:\\s+|,\\s*|$)`, 'gi');
        let finite = true;
        const remaining = parameters.replace(parameter, (_match, value: string) => {
          finite &&= Number.isFinite(parseFloat(value));
          return '';
        }).trim();
        if (remaining || !finite) {
          unsupported('switch-model-parameter', `Only finite numeric ${model[1]} model parameters ${names.replaceAll('|', ', ')} are supported`);
        }
        continue;
      }
      const mosNames = 'LEVEL|VTO|KP|LAMBDA|GAMMA|PHI|RD|RS|RSH'
        + (analysis === 'tran' || analysis === 'ac' ? '|TOX|CGSO|CGDO|CGBO|CBD|CBS|CJ|CJSW|PB|MJ|MJSW|FC' : '');
      const diodeNames = 'IS|N|RS|CJO|CJ0|VJ|M|FC|TT|BV|IBV'
        + (temperatureEnabled ? '|EG|XTI|TNOM|TBV1' : '');
      // The core device supplies the charge Jacobian and accepted/rejected-step
      // history, including temperature-adjusted junction capacitances/potentials;
      // the nonlinear transient and AC paths solve it through WASM.
      const bjtNames = 'IS|BF|BR|NF|NR|VAF|RB|RC|RE|CJE|VJE|MJE|CJC|VJC|MJC|FC|TF|TR'
        + (temperatureEnabled ? '|XTI|EG|XTB' : '');
      const jfetNames = 'LEVEL|VTO|BETA|LAMBDA|IS|N|RD|RS|CGS|CGD|PB|FC'
        + (temperatureEnabled ? '|TNOM|EG|XTI|TCV|VTOTC|BEX|BETATCE' : '');
      const resistor = /^(R|RES)$/i.test(model[1]!);
      const cl = /^(C|L)$/i.test(model[1]!);
      if (cl && analysis !== 'tran' && analysis !== 'ac') unsupported('nonlinear-model', 'C/L models require transient or AC analysis');
      const names = resistor || cl ? 'TC1|TC2|TNOM' : jfet ? jfetNames : mos ? mosNames : bjt ? bjtNames : diodeNames;
      // Check every LEVEL occurrence, not just the final duplicate consumed by core.
      if (mos && [...parameters.matchAll(/\bLEVEL\s*=\s*([^\s,]+)/gi)].some(match => Number(match[1]) !== 1)) {
        unsupported('mosfet-model-parameter', 'Only MOSFET LEVEL=1 is supported');
      }
      if (jfet && [...parameters.matchAll(/\bLEVEL\s*=\s*([^\s,]+)/gi)].some(match => Number(match[1]) !== 1)) {
        unsupported('jfet-model-parameter', 'Only JFET LEVEL=1 is supported');
      }
      const parameter = new RegExp(`\\b(?:${names})\\s*=\\s*${SPICE_NUMBER.source.slice(1, -1)}(?:\\s+|,\\s*|$)`, 'gi');

      const remaining = parameters.replace(parameter, '').trim();
      if (remaining) {
        if (cl) unsupported('passive-form', 'C/L models support numeric TC1, TC2 and TNOM only');
        if (resistor) unsupported('resistor-model-parameter', 'Only resistor TC1, TC2 and TNOM are supported');
        if (jfet) unsupported('jfet-model-parameter', `Only JFET model parameters ${jfetNames.replaceAll('|', ', ')} are supported (LEVEL=1 only)`);
        if (mos) unsupported('mosfet-model-parameter', `Only MOS1 model parameters ${mosNames.replaceAll('|', ', ')} are supported (LEVEL=1 only)`);
        if (bjt) unsupported('bjt-model-parameter', `Only BJT model parameters ${bjtNames.replaceAll('|', ', ')} are supported`);
        const name = /^[a-z][a-z0-9_]*/i.exec(remaining)?.[0]?.toUpperCase();
        unsupported(name ? `diode-model-parameter:${name}` : 'diode-model-parameter',
          `Only diode model parameters ${diodeNames.replaceAll('|', ', ')} are supported`);
      }
      continue;
    }
    const tokens = card.split(/\s+/);
    const type = tokens[0]?.[0]?.toUpperCase() ?? '';
    if (type === 'K') {
      if (tokens.length !== 4 || !SPICE_NUMBER.test(tokens[3]!)) {
        unsupported('inductor-coupling', 'Couplings must use name inductor1 inductor2 constant-k');
      }
      continue;
    }
    if (!allowedDevices.includes(type)) {
      unsupported('device-or-directive', `Unsupported linear .${analysis} card '${tokens[0] ?? ''}'`);
    }
    if (type === 'S' || type === 'W') {
      const length = type === 'S' ? 6 : 5;
      if ((tokens.length !== length && tokens.length !== length + 1)
        || (tokens.length === length + 1 && !/^(ON|OFF)$/i.test(tokens[length]!))) {
        unsupported('switch-form', type === 'S'
          ? 'Switches must use name positive negative control-positive control-negative model with optional ON/OFF'
          : 'Current switches must use name positive negative controlling-voltage-source model with optional ON/OFF');

      }
    } else if (type === 'J') {
      const area = tokens[5];
      if ((tokens.length !== 5 && tokens.length !== 6)
        || (area !== undefined && (!SPICE_NUMBER.test(area) || !Number.isFinite(parseFloat(area)) || parseFloat(area) <= 0))) {
        unsupported('jfet-form', 'JFETs must use name drain gate source model with optional positive numeric positional area');
      }
    } else if (type === 'D') {
      if (tokens.length !== 4) unsupported('diode-form', 'Diodes must use name anode cathode model');
    } else if (type === 'Q') {
      if (tokens.length !== 5) unsupported('bjt-form', 'BJTs must use name collector base emitter model');
    } else if (type === 'M') {
      const instance = /^\S+\s+\S+\s+\S+\s+\S+\s+\S+\s+\S+(.*)$/.exec(card);
      const instanceNames = 'W|L|NRD|NRS'
        + (analysis === 'tran' || analysis === 'ac' ? '|AD|AS|PD|PS' : '');
      const dimensions = new RegExp(`(?:${instanceNames})\\s*=\\s*${SPICE_NUMBER.source.slice(1, -1)}(?:\\s+|$)`, 'gi');
      if (!instance || instance[1]!.trim().replace(dimensions, '').trim()) {
        unsupported('mosfet-form', `MOSFETs must use name drain gate source bulk model with optional numeric ${instanceNames.replaceAll('|', ', ')} only`);
      }
    } else if (type === 'L' && analysis !== 'tran' && analysis !== 'ac') {
      const withoutIC = card.replace(new RegExp(`\\s+IC\\s*=\\s*${SPICE_NUMBER.source.slice(1, -1)}\\s*$`, 'i'), '').split(/\s+/);
      if (withoutIC.length !== 4 || !SPICE_NUMBER.test(withoutIC[3]!)) {
        unsupported('inductor-form', 'Inductors must use name positive negative constant-inductance');
      }
    } else if (type === 'R') {
      // Preserve the existing four-token expression/parameter form unchanged.
      if (tokens.length === 4) continue;
      const instance = /^\S+\s+\S+\s+\S+\s+(\S+)(?:\s+([^=\s]+))?(.*)$/.exec(card);
      const number = SPICE_NUMBER.source.slice(1, -1);
      const parameters = new RegExp(`\\b(?:TC1|TC2|TNOM)\\s*=\\s*${number}(?:\\s+|$)`, 'gi');
      // A model may precede an explicit resistance, as in core's resistor parser.
      const tail = card.split(/\s+/).slice(4).join(' ');
      const numericValue = SPICE_NUMBER.test(tokens[3] ?? '');
      const remainder = numericValue ? tail : tail.replace(new RegExp(`^${number}(?:\\s+|$)`, 'i'), '');
      if (!instance || (!numericValue && !SPICE_NUMBER.test(tokens[4] ?? ''))
        || remainder.replace(parameters, '').trim()) {
        unsupported('passive-form', 'Resistors require a resistance, optional model, and numeric TC1/TC2/TNOM only');
      }
    } else if (type === 'C' || type === 'L') {
      const number = SPICE_NUMBER.source.slice(1, -1);
      const parameters = new RegExp(`\\b(?:TC1|TC2|IC)\\s*=\\s*${number}(?:\\s+|$)`, 'gi');
      let tail = tokens.slice(4).join(' ');
      // Optional model follows the explicit value; core resolves lexical scope.
      if (tokens[4] && !tokens[4].includes('=') && !/^(?:TC1|TC2|IC)$/i.test(tokens[4])) {
        tail = tokens.slice(5).join(' ');
      }
      const remainder = tail.replace(parameters, '').trim();
      if (type === 'L' && !SPICE_NUMBER.test(tokens[3] ?? '')) {
        unsupported('inductor-form', 'Inductors must use name positive negative constant-inductance');
      }
      // Core compilation applies the temperature law once; WASM stamps those values.
      if (tokens.length < 4 || remainder) {
        unsupported('passive-form', 'C/L devices require a value, optional model, and numeric TC1/TC2/IC only');
      }
    } else if (type === 'G') {
      if (tokens.length !== 6 || !SPICE_NUMBER.test(tokens[5]!)) {
        unsupported('vccs-form', 'VCCS devices must use name out+ out- control+ control- transconductance');
      }
    } else if (type === 'F') {
      if (tokens.length !== 5 || !SPICE_NUMBER.test(tokens[4]!)) {
        unsupported('cccs-form', 'CCCS devices must use name out+ out- controlling-voltage-source current-gain');
      }
    } else if (type === 'E') {
      const behavioral = /^\S+\s+\S+\s+\S+\s+VALUE\s*=/i.test(card);
      if (tokens.length !== 6 || behavioral || !SPICE_NUMBER.test(tokens[5]!)) {
        unsupported('vcvs-form', 'VCVS devices must use name out+ out- control+ control- voltage-gain');
      }
    } else if (type === 'H') {
      if (tokens.length !== 5 || !SPICE_NUMBER.test(tokens[4]!)) {
        unsupported('ccvs-form', 'CCVS devices must use name out+ out- controlling-voltage-source transresistance');
      }
    } else if (analysis === 'op' || analysis === 'dc') {
      const dc = tokens.length === 5 && tokens[3]?.toUpperCase() === 'DC';
      if (tokens.length !== 4 && !dc) {
        unsupported('source-waveform', `${analysis.toUpperCase()} sources must use a constant or DC value`);
      }
    } else if (analysis === 'tran') {
      const dc = tokens.length === 5 && tokens[3]?.toUpperCase() === 'DC';
      const pulse = /^\S+\s+\S+\s+\S+\s+PULSE\s*\([^)]*\)\s*$/i.test(card);
      const sin = /^\S+\s+\S+\s+\S+\s+SIN\s*\([^)]*\)\s*$/i.test(card);
      const pwl = /^\S+\s+\S+\s+\S+\s+PWL\s*\([^)]*\)\s*$/i.test(card);
      const exp = /^\S+\s+\S+\s+\S+\s+EXP\s*\([^)]*\)\s*$/i.test(card);
      const sffm = /^\S+\s+\S+\s+\S+\s+SFFM\s*\([^)]*\)\s*$/i.test(card);
      const am = /^\S+\s+\S+\s+\S+\s+AM\s*\(([^)]*)\)\s*$/i.exec(card);
      if (/^AM\b/i.test(tokens[3] ?? '')) {
        const args = am?.[1]?.trim().split(/[\s,]+/) ?? [];
        if (!am || args.length < 2 || args.length > 8 || args.some(value => !SPICE_NUMBER.test(value))) {
          unsupported('source-waveform', 'AM sources require 2 to 8 numeric coefficients in parentheses');
        }
      }
      if (tokens.length !== 4 && !dc && !pulse && !sin && !pwl && !exp && !sffm && !am) {
        unsupported('source-waveform', 'Transient sources must use a constant, DC, PULSE, SIN, PWL, EXP, SFFM, or AM value');
      }
    } else if (!validAcSourceTokens(tokens)) {
      unsupported('source-waveform', 'AC sources must use constant, DC, AC, or DC plus AC values');
    }
  }
}

/** Default protocol reltol, matching the resolved options reported by the facade (index.ts). */
const DEFAULT_RELTOL = 1e-3;
const SPICE_NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?[a-z]*$/i;

function normalizeAndValidateCurrentControlledSources(cards: string[]): string[] {
  const normalizedCards = [...cards];
  const devices = cards
    .map((card, cardIndex) => ({ card, cardIndex }))
    .filter(({ card }) => !card.startsWith('.'))
    .map(({ card, cardIndex }) => {
      const tokens = card.split(/\s+/);
      return {
        cardIndex,
        name: tokens[0]!,
        normalizedName: tokens[0]!.toUpperCase(),
        type: tokens[0]![0]!.toUpperCase(),
        controlSource: tokens[3],
        normalizedControlSource: tokens[3]?.toUpperCase(),
        tokens,
      };
    });

  for (const device of devices) {
    if (device.type === 'K') {
      const references = device.tokens.slice(1, 3).map(name => devices.filter(candidate =>
        candidate.normalizedName === name.toUpperCase() && candidate.type === 'L'));
      if (references.some(matches => matches.length !== 1 || matches[0]!.cardIndex >= device.cardIndex)
        || device.tokens[1]!.toUpperCase() === device.tokens[2]!.toUpperCase()) {
        throw numericError('INVALID_CIRCUIT', 'Couplings require two distinct previously declared inductors', 'validation', { feature: 'inductor-coupling' });
      }
      device.tokens[1] = references[0]![0]!.name;
      device.tokens[2] = references[1]![0]!.name;
      normalizedCards[device.cardIndex] = device.tokens.join(' ');
      continue;
    }
    if (device.type !== 'F' && device.type !== 'H') continue;
    const controllingVoltageSource = devices.find(candidate =>
      candidate.normalizedName === device.normalizedControlSource && candidate.type === 'V');
    const referencedDevice = devices.find(candidate =>
      candidate.normalizedName === device.normalizedControlSource);
    const reason = controllingVoltageSource && controllingVoltageSource.cardIndex > device.cardIndex
      ? 'forward-reference'
      : referencedDevice
        ? 'branchless'
        : 'missing';
    if (controllingVoltageSource && controllingVoltageSource.cardIndex < device.cardIndex) {
      device.tokens[3] = controllingVoltageSource.name;
      normalizedCards[device.cardIndex] = device.tokens.join(' ');
      continue;
    }
    const label = device.type === 'F' ? 'CCCS' : 'CCVS';
    const feature = device.type === 'F' ? 'cccs-control-source' : 'ccvs-control-source';
    throw numericError(
      'INVALID_CIRCUIT',
      `${label} device '${device.name}' must reference a preceding voltage-source branch`,
      'validation',
      {
        backend: 'spice-ts-wasm',
        feature,
        device: device.name,
        controlSource: device.controlSource!,
        reason,
      },
    );
  }
  return normalizedCards;
}

function validateDcControls(card: string): void {
  const tokens = card.trim().split(/\s+/);
  if (tokens.length > 5 && (tokens.length !== 9 || !/^[VI]/i.test(tokens[5]!)
    || tokens.slice(6).some(token => !SPICE_NUMBER.test(token)))) {
    unsupported('dc-nested-sweep', 'Only two independent-source linear DC sweeps are supported');
  }
  if (tokens.length !== 5 && tokens.length !== 9) {
    throw numericError('INVALID_CIRCUIT', 'DC sweep must use .dc source start stop step', 'validation', {
      feature: 'dc-grid',
    });
  }
}

function dcPointCount(start: number, stop: number, step: number): number {
  if (![start, stop, step].every(Number.isFinite) || step === 0
    || (stop > start && step < 0) || (stop < start && step > 0)) {
    throw numericError('INVALID_CIRCUIT', 'DC sweep grid must be finite with a nonzero step toward stop', 'validation', {
      feature: 'dc-grid', start, stop, step,
    });
  }
  // Mirror core/ngspice's accumulated DC grid, including its absolute endpoint
  // tolerance. Stop counting once rejection is inevitable; never allocate a grid.
  let count = 0;
  for (let value = start; Math.sign(step) * (value - stop) <= Number.EPSILON * 1e3;) {
    count++;
    if (count > NUMERIC_WASM_LIMITS.maxResultPoints) return count;
    const next = value + step;
    if (next === value) break;
    value = next;
  }
  return count;
}

function validateTransientControls(card: string, request: SimulationRequestV1): void {
  const tokens = card.trim().split(/\s+/).slice(1);
  if (tokens.at(-1)?.toUpperCase() === 'UIC') tokens.pop();
  if (tokens.length > 4 || (tokens.length === 4 && !SPICE_NUMBER.test(tokens[3]!))) {
    unsupported('tran-max-timestep', 'Transient maximum timestep is not supported');
  }
  if (tokens.length >= 3 && !SPICE_NUMBER.test(tokens[2]!)) {
    unsupported('tran-start-time', 'Transient start time is not supported');
  }

  validateIntegrationMethod(request);

  validateTrtol(request);
}

function validateTrtol(request: SimulationRequestV1): void {
  const trtol = request.options?.trtol;
  if (trtol !== undefined && (typeof trtol !== 'number' || !Number.isFinite(trtol) || trtol <= 0)) {
    throw numericError('INVALID_REQUEST', 'Transient LTE tolerance must be finite and positive', 'validation');
  }
}

function validateIntegrationMethod(request: SimulationRequestV1): void {
  const method = request.options?.integrationMethod;
  if (method !== undefined && method !== 'trapezoidal' && method !== 'euler') {
    unsupported('integration-method', 'Only trapezoidal and backward Euler transient integration are supported');
  }
}

function validAcSourceTokens(tokens: string[]): boolean {
  const first = tokens[3]?.toUpperCase();
  if (tokens.length === 4) return true;
  if (first === 'DC') {
    return tokens.length === 5
      || ((tokens.length === 7 || tokens.length === 8) && tokens[5]?.toUpperCase() === 'AC');
  }
  return first === 'AC' && (tokens.length === 5 || tokens.length === 6);
}

function validateSwitchValues(compiled: CompiledCircuit): void {
  for (const device of compiled.devices) {
    if (!['S', 'W'].includes(deviceType(device.name) ?? '')) continue;
    // Validate core-resolved values, including SPICE suffix scaling and defaults.
    // Both states must be stampable, regardless of the initial control voltage.
    const { model } = device as unknown as {
      model: { onConductance: number; offConductance: number };
    };
    if ([model.onConductance, model.offConductance].some(conductance =>
      conductance === 0 || !Number.isFinite(conductance) || !Number.isFinite(1 / conductance))) {
      unsupported('switch-model-parameter', 'SW and CSW model RON and ROFF must resolve to nonzero finite resistances and conductances');
    }
  }
}

function validateControlledSourceValues(compiled: CompiledCircuit): void {
  for (const device of compiled.devices) {
    if (device instanceof VCCS && !Number.isFinite(device.gm)) {
      throw numericError('INVALID_CIRCUIT', `VCCS device '${device.name}' must have a finite transconductance`, 'compile');
    }
    if (device instanceof CCCS && !Number.isFinite(device.gain)) {
      throw numericError('INVALID_CIRCUIT', `CCCS device '${device.name}' must have a finite current gain`, 'compile');
    }
    if (device instanceof VCVS && !Number.isFinite(device.gain)) {
      throw numericError('INVALID_CIRCUIT', `VCVS device '${device.name}' must have a finite voltage gain`, 'compile');
    }
    if (device instanceof CCVS && !Number.isFinite(device.gain)) {
      throw numericError('INVALID_CIRCUIT', `CCVS device '${device.name}' must have a finite transresistance`, 'compile');
    }
  }
}

// Core prefixes expanded device names with their X-instance path.
function deviceType(name: string): string | undefined {
  return name.replace(/^(?:X[^.]*\.)+/i, '')[0]?.toUpperCase();
}

function validatePassiveValues(compiled: CompiledCircuit): void {
  for (const device of compiled.devices) {
    const type = deviceType(device.name);
    const passive = device as unknown as {
      resistance?: number;
      capacitance?: number;
      inductance?: number;
    };
    const value = type === 'R' ? passive.resistance
      : type === 'C' ? passive.capacitance
        : type === 'L' ? passive.inductance
          : undefined;
    if (value !== undefined && (!Number.isFinite(value) || value <= 0)) {
      throw numericError('INVALID_CIRCUIT', `Passive device '${device.name}' must have a positive finite value`, 'compile');
    }
  }
}

function align8(value: number): number {
  return (value + 7) & ~7;
}

function unsupported(feature: string, message: string): never {
  throw numericError('UNSUPPORTED_FEATURE', message, 'validation', { backend: 'spice-ts-wasm', feature });
}

function resourceLimit(limit: string, configured: number, observed: number): NumericBackendError {
  return numericError('RESOURCE_LIMIT', `Resource limit '${limit}' exceeded`, 'validation', {
    limit, configured, observed,
  });
}

function numericError(
  code: SpiceApiErrorV1['code'],
  message: string,
  phase: SpiceApiErrorV1['phase'],
  details: JsonObject = {},
): NumericBackendError {
  return new NumericBackendError({ code, message, retryable: false, phase, details });
}
