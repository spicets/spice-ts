import type { CompiledCircuit } from '../circuit.js';
import { BJT } from '../devices/bjt.js';
import { Capacitor } from '../devices/capacitor.js';
import { CCCS } from '../devices/cccs.js';
import { CCVS } from '../devices/ccvs.js';
import { CurrentSource } from '../devices/current-source.js';
import { Diode } from '../devices/diode.js';
import type { DeviceModel } from '../devices/device.js';
import { Inductor } from '../devices/inductor.js';
import { JFET } from '../devices/jfet.js';
import { MES } from '../devices/mes.js';
import { Resistor } from '../devices/resistor.js';
import { VCCS } from '../devices/vccs.js';
import { VCVS } from '../devices/vcvs.js';
import { VoltageSource } from '../devices/voltage-source.js';
import { InvalidCircuitError } from '../errors.js';
import {
  SensitivityResult,
  type ComplexSensitivityValue,
  type SensitivityEntry,
} from '../results.js';
import type {
  ConvergenceTelemetry,
  ResolvedOptions,
  SensitivityAnalysis,
} from '../types.js';
import { buildACRHS, createLinearizedFrequencySystem } from './ac.js';
import { solveDCOperatingPoint } from './dc.js';
import { frequencyGrid } from './frequency-grid.js';

interface ParameterTarget {
  device: string;
  parameter: SensitivityEntry['parameter'];
  value: number;
  step?: number;
  set(value: number): void;
}

/**
 * Solve the bounded `.sens` slice (primary device values plus the instance
 * multiplier and scale of R, C, L and current sources, plus positive BJT
 * IS/BF/NF/VAF/BR/NR and instance m, ordinary diode IS/N and
 * ordinary level-1 JFET and intrinsic MES VTO/BETA in DC)
 * by symmetric perturbation.
 * With zero AC excitation, nonlinear devices may participate in the source
 * transfer calculation; their model/instance parameter vectors are not exposed.
 */
export function solveSensitivity(
  compiled: CompiledCircuit,
  analysis: SensitivityAnalysis,
  options: ResolvedOptions,
  convergence?: ConvergenceTelemetry,
): SensitivityResult {
  const outputIndex = analysis.outputType === 'current'
    ? findCurrentOutputIndex(compiled, analysis.outputNode)
    : findOutputIndex(compiled, analysis.outputNode);
  const referenceIndex = analysis.outputReferenceNode === undefined
    ? -1 : findOutputIndex(compiled, analysis.outputReferenceNode);
  const targets = collectTargets(compiled, analysis.mode);

  if (analysis.mode === 'ac') assertSingleACExcitation(compiled);

  if (analysis.mode === 'dc') {
    const entries = targets.map(target => ({
      device: target.device,
      parameter: target.parameter,
      value: target.value,
      dc: differentiateScalar(target, value => {
        target.set(value);
        const solution = solveDCOperatingPoint(compiled, options, undefined, convergence)
          .assembler.solution;
        return voltageDifference(solution, outputIndex, referenceIndex);
      }),
    }));
    return new SensitivityResult(analysis.outputNode, 'dc', [], entries, analysis.outputReferenceNode, analysis.outputType);
  }

  // ngspice `.sens ac` steps its own grid (cktsens.c), not the stretched `.ac` grid.
  const frequencies = frequencyGrid(analysis, options.reltol, 'sens');
  const entries = targets.map(target => ({
    device: target.device,
    parameter: target.parameter,
    value: target.value,
    ac: differentiateComplex(target, value => {
      target.set(value);
      return solveACAtOutput(compiled, frequencies, options, outputIndex, referenceIndex, convergence);
    }),
  }));
  return new SensitivityResult(analysis.outputNode, 'ac', frequencies, entries, analysis.outputReferenceNode, analysis.outputType);
}

function assertSingleACExcitation(compiled: CompiledCircuit): void {
  const acSources = compiled.devices
    .filter((device): device is VoltageSource | CurrentSource =>
      (device instanceof VoltageSource || device instanceof CurrentSource)
      && (device.waveform.type === 'ac' || device.waveform.ac !== undefined));
  const excitations = acSources
    .filter(device => (device.waveform.type === 'ac'
      ? device.waveform.magnitude : device.waveform.ac!.magnitude) !== 0)
    .map(device => device.name)
    .sort((left, right) => left.localeCompare(right, 'en', { sensitivity: 'base' }));
  if (excitations.length > 1) {
    throw new InvalidCircuitError(
      `.sens AC supports at most one non-zero AC excitation; found ${excitations.join(', ')}`,
    );
  }
  if (acSources.length > 1) {
    const names = acSources
      .map(device => device.name)
      .sort((left, right) => left.localeCompare(right, 'en', { sensitivity: 'base' }));
    const sourceKind = acSources.every(device => device instanceof VoltageSource)
      ? 'voltage source'
      : 'independent source';
    throw new InvalidCircuitError(
      `.sens AC supports only one AC-form ${sourceKind}; found ${names.join(', ')}`,
    );
  }
}

function collectTargets(compiled: CompiledCircuit, mode: 'dc' | 'ac'): ParameterTarget[] {
  const targets: ParameterTarget[] = [];
  const zeroACResponse = mode === 'ac' && compiled.devices.every(device => {
    if (!(device instanceof VoltageSource || device instanceof CurrentSource)) return true;
    const excitation = device.waveform.type === 'ac' ? device.waveform : device.waveform.ac;
    return (excitation?.magnitude ?? 0) === 0;
  });
  for (const device of compiled.devices) {
    // Compiler-expanded BJT series resistors belong to the transistor, not
    // independent netlist instances. Do not leak synthetic sensitivity vectors.
    if (device instanceof Resistor && compiled.devices.some(owner => owner instanceof BJT
      && ['RB', 'RC', 'RE'].some(suffix => device.name === `${owner.name}.${suffix}`))) continue;
    if (mode === 'dc' && device instanceof BJT) {
      targets.push(...bjtTargets(compiled, device));
      continue;
    }
    if (mode === 'dc' && device instanceof Diode) {
      targets.push(...diodeTargets(compiled, device));
      continue;
    }
    if (mode === 'dc' && device instanceof JFET) {
      targets.push(...jfetTargets(compiled, device));
      continue;
    }
    if (mode === 'dc' && device instanceof MES) {
      targets.push(...mesTargets(compiled, device));
      continue;
    }
    const target = parameterTarget(device, mode, zeroACResponse);
    if (target && (target.value !== 0 || target.parameter === 'acMagnitude')) targets.push(target);
    if (mode === 'ac' && device instanceof Resistor && device.acResistance !== undefined
      && Number.isFinite(device.acResistance) && device.acResistance !== 0) {
      targets.push(mutable(device, 'acResistance', device.acResistance, value => device.setAcResistance(value)));
    }
    targets.push(...scalingTargets(device));
  }
  // Stable sort: within a device the primary value and AC override precede `m` and `scale`.
  return targets.sort((left, right) =>
    left.device.localeCompare(right.device, 'en', { sensitivity: 'base' }),
  );
}

/** Perturb just one MES instance, leaving its shared model unchanged. */
function mesTargets(compiled: CompiledCircuit, device: MES): ParameterTarget[] {
  const model = device.model;
  if (model.LEVEL !== 1 || model.RD !== 0 || model.RS !== 0 || device.nodes.length !== 3) {
    throw unsupported(device, 'only intrinsic level-1 MES devices without series resistance are supported');
  }
  const index = compiled.devices.indexOf(device);
  return ([['VTO', 'mes:vto'], ['BETA', 'mes:beta']] as const).map(([key, parameter]) => {
    const value = model[key];
    if (!Number.isFinite(value) || (key === 'BETA' && !(value > 0))) {
      throw unsupported(device, `${key} must be finite${key === 'BETA' ? ' and positive' : ''}`);
    }
    return {
      device: device.name, parameter, value,
      step: key === 'BETA' ? value * 1e-3 : Math.max(Math.abs(value) * 1e-3, 1e-6),
      set: (next: number) => {
        compiled.devices[index] = next === value ? device : new MES(
          device.name, device.nodes, { ...model, [key]: next }, device.instance, device.junctionGmin,
        );
      },
    };
  });
}

/** Perturb a single ordinary level-1 JFET instance, not its shared model. */
function jfetTargets(compiled: CompiledCircuit, device: JFET): ParameterTarget[] {
  const p = device.sensitivityModel();
  // ngspice-47 sensitivity and independently re-solved OP derivatives diverge
  // for nonzero temperature coefficients. Keep those extensions unsupported.
  if (device.params.LEVEL !== 1 || device.params.RD !== 0 || device.params.RS !== 0
      || device.params.B !== 1 || device.nodes.length !== 3
      || ['TCV', 'VTOTC', 'BEX', 'BETATCE'].some(key => (p[key] ?? 0) !== 0)) {
    throw unsupported(device, 'only ordinary level-1 JFETs without series resistance, doping or temperature-coefficient extensions are supported');
  }
  const index = compiled.devices.indexOf(device);
  return ([['VTO', 'jfet:vto', p.VTO ?? -2], ['BETA', 'jfet:beta', p.BETA ?? 1e-4]] as const)
    .map(([key, parameter, value]) => {
      if (!Number.isFinite(value) || (key === 'BETA' && !(value > 0))) {
        throw unsupported(device, `${key} must be finite${key === 'BETA' ? ' and positive' : ''}`);
      }
      return {
        device: device.name, parameter, value,
        step: key === 'BETA' ? value * 1e-3 : Math.max(Math.abs(value) * 1e-3, 1e-6),
        set: (next: number) => {
          compiled.devices[index] = next === value ? device : device.withSensitivityParameter(key, next);
        },
      };
    });
}

/** Perturb a single instance stamp, matching ngspice's sensitivity generator. */
function diodeTargets(compiled: CompiledCircuit, device: Diode): ParameterTarget[] {
  const p = device.suppliedParams;
  const permitted = new Set(['IS', 'N', 'TNOM', 'EG', 'XTI', 'RS', 'LEVEL', 'CJO', 'VJ', 'M', 'FC', 'TT']);
  // Charge parameters do not affect DC transport, but must describe a valid junction.
  for (const [key, min, max] of [
    ['CJO', 0, Infinity], ['TT', 0, Infinity], ['VJ', Number.MIN_VALUE, Infinity],
    ['M', 0, 1], ['FC', 0, 1],
  ] as const) {
    const value = p[key];
    if (value !== undefined && (!Number.isFinite(value) || value < min || value >= max)) {
      throw unsupported(device, `invalid diode ${key}`);
    }
  }
  const instance = device.instanceParams;
  const permittedInstance = new Set(['AREA', 'M', 'TEMP', 'DTEMP']);
  if (Object.entries(instance).some(([key, value]) => !permittedInstance.has(key)
      || !Number.isFinite(value) || (['AREA', 'M'].includes(key) && !(value! > 0)))) {
    throw unsupported(device, 'invalid or unsupported diode instance parameter');
  }
  if (Object.keys(p).some(key => !permitted.has(key)) || device.nodes.length !== 2
      || device.params.RS !== 0
      || (p.LEVEL !== undefined && p.LEVEL !== 1)) {
    throw unsupported(device, 'only ordinary level-1 junctions without extensions are supported');
  }
  const index = compiled.devices.indexOf(device);
  return ([['IS', 'diode:is', p.IS ?? 1e-14], ['N', 'diode:n', p.N ?? 1]] as const).map(
    ([key, parameter, value]) => {
      if (!(value > 0) || !Number.isFinite(value)) throw unsupported(device, `${key} must be finite and positive`);
      return {
        device: device.name, parameter, value, step: value * 1e-3,
        set: (next: number) => {
          compiled.devices[index] = next === value ? device : device.withSensitivityParameter(key, next);
        },
      };
    },
  );
}

/** Bounded DC transport derivatives of one BJT instance's stamp. */
function bjtTargets(compiled: CompiledCircuit, device: BJT): ParameterTarget[] {
  const index = compiled.devices.indexOf(device);
  const model = device.sensitivityModelParameters();
  const seriesResistors = compiled.devices.filter((candidate): candidate is Resistor =>
    candidate instanceof Resistor
    && ['RB', 'RC', 'RE'].some(suffix => candidate.name === `${device.name}.${suffix}`),
  ).map(resistor => ({ resistor, value: resistor.getParameter() }));
  const targets: ParameterTarget[] = [];
  // Positive transport parameters in ngspice-47's BJT model-table order.
  // Full enumeration (including zero/default-disabled parameters) is deferred.
  for (const [key, parameter] of [
    ['IS', 'bjt:is'], ['BF', 'bjt:bf'], ['NF', 'bjt:nf'],
    ['VAF', 'bjt:vaf'], ['BR', 'bjt:br'], ['NR', 'bjt:nr'],
    ['M', 'multiplier'],
  ] as const) {
    const value = key === 'M' ? device.sensitivityMultiplier : model[key];
    if (!(value > 0) || !Number.isFinite(value)) continue;
    targets.push({
      device: device.name, parameter, value,
      // Tiny saturation currents must not inherit the ordinary 1e-12 floor.
      step: value * 1e-3,
      set: next => {
        if (key === 'M') {
          for (const series of seriesResistors) series.resistor.setParameter(series.value * value / next);
        }
        compiled.devices[index] = next === value ? device : device.withSensitivityParameter(key, next);
      },
    });
  }
  return targets;
}

/** Additional instance scaling parameters, including zero-response C/L in DC. */
function scalingTargets(device: DeviceModel): ParameterTarget[] {
  if (device instanceof Resistor) {
    return [
      mutable(device, 'multiplier', device.multiplier, value => device.setMultiplier(value)),
      mutable(device, 'scale', device.scale, value => device.setScale(value)),
    ];
  }
  if (device instanceof Capacitor) {
    const capacitance = device.capacitance;
    const { multiplier, scale } = device;
    return [
      mutable(device, 'multiplier', multiplier, value => device.setParameter(
        rescaled(capacitance, value, multiplier),
      )),
      mutable(device, 'scale', scale, value => device.setParameter(rescaled(capacitance, value, scale))),
    ];
  }
  if (device instanceof Inductor) {
    const inductance = device.inductance;
    const { multiplier, scale } = device;
    return [
      mutable(device, 'multiplier', multiplier, value => device.setParameter(
        rescaled(inductance, multiplier, value),
      )),
      mutable(device, 'scale', scale, value => device.setParameter(rescaled(inductance, value, scale))),
    ];
  }
  if (device instanceof CurrentSource) {
    return [mutable(device, 'multiplier', device.multiplier, value => {
      device.multiplier = value;
    })];
  }
  return [];
}

/** `base * numerator / denominator`, exactly `base` when the ratio is one. */
function rescaled(base: number, numerator: number, denominator: number): number {
  return numerator === denominator ? base : base * numerator / denominator;
}

function parameterTarget(device: DeviceModel, mode: 'dc' | 'ac', zeroACResponse: boolean): ParameterTarget | null {
  if (device instanceof Resistor) {
    // The primary target is the nominal resistance. With an explicit ac=
    // value it leaves the small-signal stamp unchanged, matching ngspice v(r1).
    // A non-finite AC stamp would otherwise propagate NaNs through every vector.
    if (mode === 'ac' && device.hasAcResistance && !Number.isFinite(device.acConductance)) {
      throw unsupported(device, 'AC resistance produces non-finite conductance');
    }
    return mutable(device, 'resistance', device.getParameter(), value => device.setParameter(value));
  }
  if (device instanceof Capacitor) {
    if (mode === 'dc') return null;
    return mutable(device, 'capacitance', device.capacitance, value => device.setParameter(value));
  }
  if (device instanceof Inductor) {
    if (mode === 'dc') return null;
    return mutable(device, 'inductance', device.inductance, value => device.setParameter(value));
  }
  if (device instanceof VoltageSource || device instanceof CurrentSource) {
    const waveform = device.waveform;
    if (mode === 'ac') {
      const excitation = waveform.type === 'ac' ? waveform : waveform.ac;
      if (!excitation) {
        // Absent AC means zero, not an unavailable source parameter. Perturb only
        // small-signal magnitude; preserve the original DC/transient waveform.
        return mutable(device, 'acMagnitude', 0, value => {
          if (value === 0) delete waveform.ac;
          else waveform.ac = { magnitude: value, phase: 0 };
        });
      }
      return mutable(
        device, 'acMagnitude', excitation.magnitude,
        value => { excitation.magnitude = value; },
      );
    }
    if (waveform.type === 'ac' || (waveform.type !== 'dc' && waveform.dc !== undefined)) {
      // Perturb the operating-point value, never the transient waveform's initial value.
      return mutable(
        device, 'dc', waveform.dc ?? 0,
        value => { waveform.dc = value; },
      );
    }
    if (waveform.type !== 'dc') {
      const reason = device instanceof VoltageSource
        ? 'DC sensitivity requires a DC-capable voltage source'
        : 'DC current-source sensitivity requires a DC waveform';
      throw unsupported(device, reason);
    }
    return mutable(
      device, 'dc', waveform.value,
      value => { waveform.value = value; },
    );
  }
  if (
    device instanceof VCCS || device instanceof VCVS
    || device instanceof CCCS || device instanceof CCVS
  ) {
    const controlled = device as typeof device & { gain?: number; gm?: number };
    const key = device instanceof VCCS ? 'gm' : 'gain';
    const value = controlled[key];
    if (value === undefined) throw unsupported(device, 'controlled-source gain is unavailable');
    return mutable(device, 'gain', value, next => {
      controlled[key] = next;
    });
  }
  // With a zero RHS, device/model parameter derivatives are identically zero:
  // d(A^-1 b)/dp = -A^-1 (dA/dp) A^-1 b = 0. The bounded result still
  // exposes only its documented parameter slice, but nonlinear devices may
  // participate in the linearized source-magnitude transfer calculation.
  if (zeroACResponse) return null;
  throw unsupported(device, `device type ${device.constructor.name} is outside the bounded slice`);
}

function mutable(
  device: DeviceModel,
  parameter: SensitivityEntry['parameter'],
  value: number,
  set: (value: number) => void,
): ParameterTarget {
  if (!Number.isFinite(value)) throw unsupported(device, `${parameter} must be finite`);
  return { device: device.name, parameter, value, set };
}

function unsupported(device: DeviceModel, detail: string): InvalidCircuitError {
  return new InvalidCircuitError(`.sens does not support '${device.name}': ${detail}`);
}

function differentiateScalar(
  target: ParameterTarget,
  evaluate: (value: number) => number,
): number {
  const step = target.step ?? perturbation(target.value);
  try {
    const high = evaluate(target.value + step);
    const low = evaluate(target.value - step);
    const coarse = (high - low) / (2 * step);
    if (target.step === undefined) return coarse;
    // Larger relative nonlinear-device steps avoid cancellation in weak derivatives;
    // Richardson extrapolation removes their leading truncation error.
    const halfHigh = evaluate(target.value + step / 2);
    const halfLow = evaluate(target.value - step / 2);
    let fine = (halfHigh - halfLow) / step;
    if (target.parameter === 'jfet:vto') {
      // A fixed VTO perturbation can straddle cutoff. Refine until successive
      // central differences agree, or roundoff dominates the output difference.
      let previous = coarse;
      let width = step / 2;
      let magnitude = Math.max(Math.abs(halfHigh), Math.abs(halfLow));
      for (let i = 0; i < 16; i++) {
        const noise = 32 * Number.EPSILON * magnitude / width;
        if (Math.abs(fine - previous) <= Math.max(noise, Math.abs(fine) * 1e-6)) break;
        previous = fine;
        width /= 2;
        const high = evaluate(target.value + width);
        const low = evaluate(target.value - width);
        magnitude = Math.max(Math.abs(high), Math.abs(low));
        fine = (high - low) / (2 * width);
      }
      return (4 * fine - previous) / 3;
    }
    return (4 * fine - coarse) / 3;
  } finally {
    target.set(target.value);
  }
}

function differentiateComplex(
  target: ParameterTarget,
  evaluate: (value: number) => ComplexSensitivityValue[],
): ComplexSensitivityValue[] {
  // AC resistance must not be perturbed through zero: its stamp uses 1/R.
  const step = target.parameter === 'acResistance'
    ? Math.max(Math.abs(target.value) * 1e-5, Number.MIN_VALUE)
    : perturbation(target.value);
  try {
    const high = evaluate(target.value + step);
    const low = evaluate(target.value - step);
    return high.map((value, index) => ({
      real: (value.real - low[index].real) / (2 * step),
      imaginary: (value.imaginary - low[index].imaginary) / (2 * step),
    }));
  } finally {
    target.set(target.value);
  }
}

function perturbation(value: number): number {
  return Math.max(Math.abs(value) * 1e-5, 1e-12);
}

function solveACAtOutput(
  compiled: CompiledCircuit,
  frequencies: readonly number[],
  options: ResolvedOptions,
  outputIndex: number,
  referenceIndex: number,
  convergence?: ConvergenceTelemetry,
): ComplexSensitivityValue[] {
  const dc = solveDCOperatingPoint(compiled, options, undefined, convergence).assembler.solution;
  const system = createLinearizedFrequencySystem(compiled, options, dc);
  const rhs = buildACRHS(compiled);
  return frequencies.map(frequency => {
    const { real, imaginary } = system.solve(2 * Math.PI * frequency, rhs);
    return {
      real: voltageDifference(real, outputIndex, referenceIndex),
      imaginary: voltageDifference(imaginary, outputIndex, referenceIndex),
    };
  });
}

function voltageDifference(solution: Float64Array, positive: number, negative: number): number {
  return (positive < 0 ? 0 : solution[positive]) - (negative < 0 ? 0 : solution[negative]);
}

function findOutputIndex(compiled: CompiledCircuit, name: string): number {
  if (name === '0' || name.toLowerCase() === 'gnd') return -1;
  for (const [nodeName, index] of compiled.nodeIndexMap) {
    if (nodeName.toLowerCase() === name.toLowerCase() && index >= 0) return index;
  }
  throw new InvalidCircuitError(`.sens output node '${name}' does not exist`);
}

function findCurrentOutputIndex(compiled: CompiledCircuit, name: string): number {
  const source = compiled.devices.find(device => device.name.toLowerCase() === name.toLowerCase());
  if (!(source instanceof VoltageSource)) {
    throw new InvalidCircuitError(`.sens current output '${name}' must name an independent voltage source`);
  }
  return compiled.nodeCount + source.branchIndex;
}
