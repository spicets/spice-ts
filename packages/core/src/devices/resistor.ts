import { InvalidCircuitError } from '../errors.js';
import type { DeviceModel, StampContext } from './device.js';
import { resolvedGeometryResistance, type ResolvedResistor } from './resistor-model.js';

function validateFinite(name: string, label: string, value: number): void {
  if (!Number.isFinite(value)) {
    throw new InvalidCircuitError(`Resistor '${name}' ${label} must be finite`);
  }
}

/** ngspice-47 resistor instance parameters beyond the nominal resistance. */
export interface ResistorParameters {
  /** First-order temperature coefficient (1/°C). */
  tc1?: number;
  /** Second-order temperature coefficient (1/°C²). */
  tc2?: number;
  /** Exponential temperature coefficient; when given the factor is `1.01^(tce*dT)`. */
  tce?: number;
  /** Nominal temperature in °C (default 27). */
  tnom?: number;
  /** Instance temperature `TEMP` in °C; replaces the circuit temperature and ignores `DTEMP`. */
  temperature?: number;
  /** Instance `DTEMP` in °C, added to the circuit temperature when no `TEMP` is given. */
  deltaTemperature?: number;
  /** Parallel multiplier `M` (default 1). */
  multiplier?: number;
  /** Instance `SCALE` factor (default 1). */
  scale?: number;
  /** Nominal AC resistance (`ac=`), used by AC, noise and pole-zero analyses. */
  acResistance?: number;
  /** `noisy=0` makes the resistor noiseless in `.noise` (default true). */
  noisy?: boolean;
  /** `.model R` flicker-noise coefficient KF. */
  flickerCoefficient?: number;
  /** Current exponent AF and frequency exponent EF (both default 1). */
  flickerExponent?: number;
  flickerFrequencyExponent?: number;
  /** RESsetup effective noise area; 1 unless instance L or W was given. */
  effectiveNoiseArea?: number;
  /** ngspice-47 warnings from resolving the resistance, surfaced as `'model'` warnings. */
  warnings?: readonly string[];
}

/**
 * Bumped on every write of any {@link Resistor.conductance} (issue #890).
 * Stamp programs cache conductances in typed arrays and refill them only when
 * this changes, so the per-iteration kernel never chases device objects.
 */
let conductanceRevision = 0;

/** Current {@link conductanceRevision}: unchanged means no resistor conductance was written. */
export function resistorConductanceRevision(): number {
  return conductanceRevision;
}

export class Resistor implements DeviceModel {
  readonly branches: number[];
  readonly isNonlinear = false;
  /** Effective DC resistance after temperature, `SCALE` and `M`. */
  resistance = 0;
  private conductanceValue = 0;
  /** Effective AC conductance (ngspice RESacConduct) when `ac=` is given. */
  acConductance: number | undefined;
  private nominalResistance: number;
  private temperature = 27;
  readonly modelWarnings?: readonly string[];

  private readonly parameters: ResistorParameters;

  constructor(
    readonly name: string,
    readonly nodes: number[],
    resistance: number | ResolvedResistor,
    readonly branchIndex?: number,
    parameters: ResistorParameters = {},
  ) {
    const nominal = typeof resistance === 'number' ? resistance : resolvedGeometryResistance(resistance);
    if (nominal === undefined || (typeof resistance === 'number' && !Number.isFinite(nominal))) {
      throw new InvalidCircuitError(`Resistor '${name}' resistance must be finite`);
    }
    // Own copy: `.sens` perturbs the instance M and SCALE in place.
    this.parameters = { ...parameters };
    this.branches = branchIndex === undefined ? [] : [branchIndex];
    this.nominalResistance = nominal;
    if (parameters.warnings?.length) this.modelWarnings = parameters.warnings;
    validateFinite(this.name, 'multiplier', parameters.multiplier ?? 1);
    validateFinite(this.name, 'scale', parameters.scale ?? 1);
    if (parameters.acResistance !== undefined) validateFinite(this.name, 'AC resistance', parameters.acResistance);
    validateFinite(this.name, 'nominal temperature', parameters.tnom ?? 27);
    validateFinite(this.name, 'effective temperature', this.getTemperature());
    this.applyTemperature();
  }

  /** Effective DC conductance, ngspice RESconduct = M / (R * factor * SCALE). */
  get conductance(): number {
    return this.conductanceValue;
  }

  set conductance(value: number) {
    validateFinite(this.name, 'conductance', value);
    this.conductanceValue = value;
    conductanceRevision++;
  }

  /** False when the instance sets `noisy=0`. */
  get noisy(): boolean {
    return this.parameters.noisy ?? true;
  }

  get flickerCoefficient(): number {
    return this.parameters.flickerCoefficient ?? 0;
  }

  get flickerExponent(): number {
    return this.parameters.flickerExponent ?? 1;
  }

  get flickerFrequencyExponent(): number {
    return this.parameters.flickerFrequencyExponent ?? 1;
  }

  get effectiveNoiseArea(): number {
    return this.parameters.effectiveNoiseArea ?? 1;
  }

  get hasAcResistance(): boolean {
    return this.parameters.acResistance !== undefined;
  }

  get acResistance(): number | undefined {
    return this.parameters.acResistance;
  }

  setAcResistance(value: number): void {
    validateFinite(this.name, 'AC resistance', value);
    this.parameters.acResistance = value;
    this.applyTemperature();
  }

  setParameter(value: number): void {
    validateFinite(this.name, 'resistance', value);
    this.nominalResistance = value;
    this.applyTemperature();
  }

  getParameter(): number {
    return this.nominalResistance;
  }

  /** Capture the accepted nominal value, including geometry-derived infinity. */
  captureParameterState(): () => void {
    const nominal = this.nominalResistance;
    return () => {
      this.nominalResistance = nominal;
      this.applyTemperature();
    };
  }

  /** Instance parallel multiplier `M` (ngspice RESm). */
  get multiplier(): number {
    return this.parameters.multiplier ?? 1;
  }

  setMultiplier(value: number): void {
    validateFinite(this.name, 'multiplier', value);
    this.parameters.multiplier = value;
    this.applyTemperature();
  }

  /** Instance `SCALE` factor (ngspice RESscale). */
  get scale(): number {
    return this.parameters.scale ?? 1;
  }

  setScale(value: number): void {
    validateFinite(this.name, 'scale', value);
    this.parameters.scale = value;
    this.applyTemperature();
  }

  /** Set the circuit temperature (°C); an instance `TEMP` still overrides it. */
  setTemperature(value: number): void {
    const effective = this.parameters.temperature ?? value + (this.parameters.deltaTemperature ?? 0);
    validateFinite(this.name, 'effective temperature', effective);
    this.temperature = value;
    this.applyTemperature();
  }

  /** The circuit temperature (ngspice CKTtemp) in °C, ignoring instance `TEMP`/`DTEMP`. */
  getCircuitTemperature(): number {
    return this.temperature;
  }

  /**
   * Instance temperature in °C (ngspice REStemp + RESdtemp, restemp.c): the
   * instance `TEMP` if given, else the circuit temperature plus `DTEMP`. It
   * sets both the TC1/TC2/TCE resistance and the thermal noise (resnoise.c).
   */
  getTemperature(): number {
    const { temperature, deltaTemperature = 0 } = this.parameters;
    return temperature ?? this.temperature + deltaTemperature;
  }

  // ngspice-47 restemp.c RESupdate_conduct.
  private applyTemperature(): void {
    const { tc1 = 0, tc2 = 0, tce, tnom = 27, multiplier = 1, scale = 1, acResistance } = this.parameters;
    const delta = this.getTemperature() - tnom;
    const factor = tce !== undefined
      ? Math.pow(1.01, tce * delta)
      : ((tc2 * delta) + tc1) * delta + 1;
    this.resistance = this.nominalResistance * factor * scale / multiplier;
    this.conductanceValue = multiplier / (this.nominalResistance * factor * scale);
    conductanceRevision++;
    this.acConductance = acResistance === undefined
      ? undefined
      : multiplier / (acResistance * factor * scale);
  }

  stamp(ctx: StampContext): void {
    this.stampWith(ctx, this.resistance, this.conductance);
  }

  /** AC, noise and pole-zero stamp: ngspice RESacload/RESpzLoad use the AC conductance. */
  stampSmallSignal(ctx: StampContext): void {
    if (this.acConductance === undefined) {
      this.stamp(ctx);
      return;
    }
    this.stampWith(ctx, 1 / this.acConductance, this.acConductance);
  }

  private stampWith(ctx: StampContext, resistance: number, g: number): void {
    const [n1, n2] = this.nodes;

    if (this.branchIndex !== undefined) {
      const bi = ctx.numNodes + this.branchIndex;

      // Branch form: KCL includes I, while V(1) - V(2) = R * I.
      // Unlike a conductance stamp, this remains finite and exact at R = 0.
      if (n1 >= 0) ctx.stampG(n1, bi, 1);
      if (n2 >= 0) ctx.stampG(n2, bi, -1);
      if (n1 >= 0) ctx.stampG(bi, n1, 1);
      if (n2 >= 0) ctx.stampG(bi, n2, -1);
      ctx.stampG(bi, bi, -resistance);
      return;
    }

    if (n1 >= 0) ctx.stampG(n1, n1, g);
    if (n2 >= 0) ctx.stampG(n2, n2, g);
    if (n1 >= 0 && n2 >= 0) {
      ctx.stampG(n1, n2, -g);
      ctx.stampG(n2, n1, -g);
    }
  }
}
