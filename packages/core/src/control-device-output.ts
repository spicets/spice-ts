import type { CompiledCircuit } from './circuit.js';
import type { AnalysisDirective } from './types.js';
import type { SimulationResult } from './results.js';
import type { DeviceModel } from './devices/device.js';
import { Resistor } from './devices/resistor.js';
import { Capacitor } from './devices/capacitor.js';
import { Inductor } from './devices/inductor.js';
import { Diode } from './devices/diode.js';
import { VDMOS } from './devices/vdmos.js';
import { MOSFET } from './devices/mosfet.js';
import { MOS2 } from './devices/mos2.js';
import { JFET } from './devices/jfet.js';
import { MESA } from './devices/mesa.js';
import { HFET1 } from './devices/hfet1.js';
import { MES } from './devices/mes.js';
import { BJT } from './devices/bjt.js';
import { CurrentSource } from './devices/current-source.js';
import { VoltageSource } from './devices/voltage-source.js';
import { BehavioralCurrentSource, BehavioralVoltageSource } from './devices/behavioral-source.js';
import { InvalidCircuitError } from './errors.js';

/** Expand `.option savecurrents` at analysis start, retaining explicit saves.
 * Fail rather than return a partial set when a device has no current readout.
 */
export function savedCurrentVectors(
  compiled: Pick<CompiledCircuit, 'devices' | 'simulationOptions'>,
  explicit: readonly string[] = [],
  jfetDc = false,
  dcSweep = jfetDc,
): string[] {
  const names = new Set(explicit.map(name => name.toLowerCase()));
  if (!compiled.simulationOptions.savecurrents) return [...names];
  for (const device of compiled.devices) {
    if (dcSweep && device instanceof VoltageSource) continue;
    if (dcSweep && device instanceof MESA && device.model.LEVEL === 2) continue;
    if (jfetDc && device instanceof JFET && device.params.LEVEL === 1) {
      for (const parameter of ['id', 'ig', 'is', 'igd']) names.add(`@${device.name.toLowerCase()}[${parameter}]`);
      continue;
    }
    if (device instanceof BJT) {
      for (const parameter of ['ic', 'ib', 'ie']) names.add(`@${device.name.toLowerCase()}[${parameter}]`);
      continue;
    }
    const parameter = device instanceof CurrentSource ? 'current'
      : device instanceof Diode ? 'id'
        : device instanceof Resistor || device instanceof Inductor || device instanceof VoltageSource
          || device instanceof BehavioralCurrentSource || device instanceof BehavioralVoltageSource ? 'i'
          : undefined;
    if (parameter === undefined) {
      throw new InvalidCircuitError(`Unsupported .option savecurrents current readout for device '${device.name}' (${device.constructor.name})`);
    }
    names.add(`@${device.name.toLowerCase()}[${parameter}]`);
  }
  return [...names];
}

/**
 * The circuit's present state after the last control-script analysis: the
 * compiled devices that analysis loaded and its last solution (ngspice
 * CKTrhsOld). Only analyses whose last solution is a real operating state
 * (`op`, `dc`, `tran`) leave one.
 */
export interface ControlOperatingState {
  readonly devices: readonly DeviceModel[];
  /** Last solution: node voltages then branch currents, in MNA order. */
  readonly solution: Float64Array;
  readonly nodeCount: number;
  readonly deviceGmin?: number;
  readonly jfetDc?: boolean;
  readonly liveControlRead?: boolean;
  readonly diodeConductances?: ReadonlyMap<string, number | undefined>;
  readonly mesaSweepOutputs?: ReadonlyMap<string, ReadonlyMap<string, number>>;
  readonly inductorFlux?: ReadonlyMap<Inductor, number>;
}

/** The operating state left by one analysis, or undefined when it leaves none spice-ts can read. */
export function controlOperatingState(
  compiled: CompiledCircuit, directive: AnalysisDirective | { type: 'pz' }, result: SimulationResult,
  deviceGmin: number, diodeConductances?: ReadonlyMap<string, number | undefined>,
): ControlOperatingState | undefined {
  const { nodeNames, branchNames, nodeCount } = compiled;
  const solution = new Float64Array(nodeCount + branchNames.length);
  const fill = (voltage: (name: string) => number | undefined, current: (name: string) => number | undefined): boolean => {
    for (let i = 0; i < nodeNames.length; i++) {
      const value = voltage(nodeNames[i]);
      if (value === undefined) return false;
      solution[i] = value;
    }
    for (let i = 0; i < branchNames.length; i++) {
      const value = current(branchNames[i]);
      if (value === undefined) return false;
      solution[nodeCount + i] = value;
    }
    return true;
  };
  let filled = false;
  if (directive.type === 'op' && result.dc) {
    const { voltages, currents } = result.dc;
    filled = fill(name => voltages.get(name), name => currents.get(name));
  } else if (directive.type === 'dc' && result.dcSweep) {
    const { voltages, currents } = result.dcSweep;
    filled = fill(name => voltages.get(name)?.at(-1), name => currents.get(name)?.at(-1));
  } else if (directive.type === 'tran' && result.transient) {
    const { voltages, currents } = result.transient;
    filled = fill(name => voltages.get(name)?.at(-1), name => currents.get(name)?.at(-1));
  }
  return filled ? { devices: compiled.devices, solution, nodeCount, deviceGmin, diodeConductances,
    jfetDc: directive.type === 'op' || directive.type === 'dc', liveControlRead: true } : undefined;
}

/**
 * ngspice `@device[parameter]` readout of a device output quantity in the
 * circuit's present state, as a one-element vector, or undefined when spice-ts
 * does not read that quantity out. Follows ngspice-47:
 *
 * - R `i`: (V+ - V-) * RESconduct (res/resask.c RES_CURRENT);
 * - I `current`: ISRCcurrent, M * value at the last load (isrc/isrcload.c);
 * - B `i`: ASRCprev_value * M for I=, the branch current for V= (asrc/asrcask.c);
 * - V `i`: the branch current (vsrc/vsrcask.c VSRC_CURRENT).
 * - L `i`: the branch current (ind/indask.c IND_CURRENT).
 * - J `id`, `ig`, `is`: normalized CD, CG, -(CD+CG) (jfet/jfetask.c;
 *   jfet/jfetload.c defines CD as channel current minus gate-drain current).
 */
export function deviceOutputVector(
  state: ControlOperatingState | undefined, name: string, parameter: string,
): number[] | undefined {
  if (!state) return undefined;
  const wanted = name.toLowerCase();
  const device = state.devices.find(candidate => candidate.name.toLowerCase() === wanted)
    // Compiled subcircuit names are X1.M1; ngspice saves use M.X1.M1.
    ?? state.devices.find(candidate => (candidate instanceof MOSFET || candidate instanceof MOS2) && candidate.name.includes('.')
      && `m.${candidate.name}`.toLowerCase() === wanted)
    ?? state.devices.find(candidate => candidate instanceof BJT && candidate.name.includes('.')
      && `q.${candidate.name}`.toLowerCase() === wanted);
  if (!device) return undefined;
  const key = parameter.toLowerCase();
  const { solution, nodeCount } = state;
  const voltage = (node: number): number => (node >= 0 ? solution[node] : 0);
  const branch = (index: number): number => solution[nodeCount + index];
  if (device instanceof Capacitor && (key === 'cap' || key === 'capacitance')) return [device.capacitance];
  // IND_ASK returns the adjusted single-instance inductance, not L / m.
  if (device instanceof Inductor && key === 'inductance') return [device.inductance * device.multiplier];
  if (device instanceof Inductor && key === 'i') return [branch(device.branchIndex)];
  if (device instanceof Inductor && key === 'flux') {
    const flux = state.inductorFlux?.get(device);
    return flux === undefined ? undefined : [flux];
  }
  if (device instanceof Diode && (key === 'id' || key === 'i')) {
    return [device.noiseOperatingPoint(solution, state.deviceGmin).current];
  }
  if (device instanceof Diode && key === 'cd') return [device.outputCapacitance(solution, state.deviceGmin)];
  if (state.jfetDc && device instanceof Diode && key === 'gd') {
    const name = device.name.toLowerCase();
    const conductance = state.diodeConductances?.has(name)
      ? state.diodeConductances.get(name) : device.outputConductance(solution, state.deviceGmin);
    return conductance === undefined ? undefined : [conductance];
  }
  if (state.jfetDc && device instanceof JFET && (key === 'id' || key === 'ig' || key === 'is' || key === 'igd')) {
    const currents = device.outputCurrents(solution, state.deviceGmin);
    return currents === undefined ? undefined : [currents[key]];
  }
  if (state.jfetDc && device instanceof JFET && (key === 'gm' || key === 'gds')) {
    const derivatives = device.outputDerivatives(solution);
    return derivatives === undefined ? undefined : [derivatives[key]];
  }
  if (state.jfetDc && device instanceof MESA && device.model.LEVEL === 2 && (key === 'id' || key === 'ig' || key === 'is')) {
    const saved = state.mesaSweepOutputs?.get(wanted)?.get(key);
    if (saved !== undefined) return [saved];
    return [device.outputCurrents(solution, state.deviceGmin)[key]];
  }
  if (state.jfetDc && device instanceof MESA && device.model.LEVEL === 2 && (key === 'gm' || key === 'gds')) {
    const saved = state.mesaSweepOutputs?.get(wanted)?.get(key);
    if (saved !== undefined) return [saved];
    return [device.outputDerivatives(solution, state.deviceGmin)[key]];
  }
  if (state.jfetDc && device instanceof HFET1 && (key === 'id' || key === 'ig' || key === 'is')) {
    return [device.outputCurrents(solution, state.deviceGmin)[key]];
  }
  if (state.jfetDc && device instanceof HFET1 && (key === 'gm' || key === 'gds')) {
    return [device.outputDerivatives(solution, state.deviceGmin)[key]];
  }
  if (state.jfetDc && device instanceof MES && (key === 'cd' || key === 'cg' || key === 'is')) {
    return [device.outputCurrents(solution, state.deviceGmin)[key]];
  }
  if (state.jfetDc && device instanceof MES && (key === 'gm' || key === 'gds')) {
    return [device.outputDerivatives(solution)[key]];
  }
  if (device instanceof MOSFET && key === 'id') return [device.outputDrainCurrent()];
  if ((device instanceof MOSFET || device instanceof MOS2) && (key === 'gm' || key === 'gds' || key === 'gmbs')) return [device.outputDerivative(key)];
  if (device instanceof BJT && (key === 'ic' || key === 'ib' || key === 'ie')) {
    return [device.outputTerminalCurrents()[key]];
  }
  if (device instanceof VDMOS && (key === 'id' || key === 'cgd' || key === 'cgs' || key === 'cds')) {
    return [device.outputOperatingPoint(solution)[key]];
  }
  if (state.jfetDc && !state.liveControlRead && device instanceof VDMOS && !device.selfHeating && (key === 'gm' || key === 'gds')) {
    return [device.noiseOperatingPoint(solution)[key]];
  }
  if (device instanceof Resistor && (key === 'i' || key === 'p')) {
    const [positive, negative] = device.nodes;
    const drop = voltage(positive) - voltage(negative);
    const current = device.branchIndex !== undefined ? branch(device.branchIndex) : drop * device.conductance;
    return [key === 'p' ? drop * current : current];
  }
  if (device instanceof CurrentSource && key === 'current') {
    return device.lastCurrent === undefined ? undefined : [device.lastCurrent];
  }
  // ngspice-47 binds the first source terminal to ISRCnegNode (isrcdefs.h).
  if (device instanceof CurrentSource && key === 'v') {
    return [voltage(device.nodes[1]) - voltage(device.nodes[0])];
  }
  // ngspice-47 reports current-source power from the *unscaled DC parameter*,
  // not ISRCcurrent. In particular m and time-dependent loads do not affect it.
  if (device instanceof CurrentSource && key === 'p') {
    const dc = device.waveform.type === 'dc' ? device.waveform.value : device.waveform.dc ?? 0;
    const [positive, negative] = device.nodes;
    return [dc * (voltage(positive) - voltage(negative))];
  }
  if (device instanceof VoltageSource && key === 'p' && !device.port) {
    return [(voltage(device.nodes[0]) - voltage(device.nodes[1])) * branch(device.branchIndex)];
  }
  if (device instanceof BehavioralCurrentSource && key === 'i') return [device.lastValue * (device.params.m ?? 1)];
  if ((device instanceof BehavioralVoltageSource || device instanceof VoltageSource) && key === 'i') {
    return [branch(device.branches[0])];
  }
  return undefined;
}
