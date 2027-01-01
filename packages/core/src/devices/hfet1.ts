import {
  DEVICE_GMIN, type ChargeIntegration, type ChargeTruncation, type DeviceModel, type StampContext,
} from './device.js';
import { stampChargeBranch, stampChargeCurrent, TransientChargeState } from './charge-state.js';
import {
  evaluateHFET1,
  hfet1ConductanceScale,
  hfet1LeakageScale,
  hfet1SaturationScale,
  type HFET1InstanceParams,
  type HFET1Model,
} from './hfet1-model.js';
import { InvalidCircuitError, UnsupportedModelParameterError } from '../errors.js';

export class HFET1 implements DeviceModel {
  readonly branches: number[] = [];
  readonly isNonlinear = true;
  /** {@link truncateTransientStep} is the complete ngspice-47 step bound (HFETAtrunc: qgs, qgd). */
  readonly truncationCoversCharges = true;
  /**
   * Transient gate charges qgs and qgd, advanced as ngspice hfetload.c does:
   * q = q(n) + C(v) * (v - v(n)) and integrated with NIintegrate.
   */
  readonly integratesTransientCharge = true;
  private readonly charges = new TransientChargeState(2);
  private circuitTemperature = 27;

  constructor(
    readonly name: string,
    readonly nodes: number[],
    readonly model: HFET1Model,
    readonly instance: HFET1InstanceParams,
    circuitTemperature = 27,
  ) {
    for (const [density, density2] of [[model.JS1S, model.JS2S], [model.JS1D, model.JS2D]]) {
      const primary = hfet1LeakageScale(density, instance);
      if (!Number.isFinite(primary) || (primary !== 0 && !Number.isFinite(hfet1LeakageScale(density2, instance)))) {
        throw new InvalidCircuitError(`${name}: HFET1 active leakage scale must be finite`);
      }
    }
    if (!Number.isFinite(hfet1SaturationScale(model, instance))) {
      throw new InvalidCircuitError(`${name}: HFET1 channel saturation scale must be finite`);
    }
    this.setTemperature(circuitTemperature);
  }

  /** ngspice-47 hfettemp.c:62-74: absolute TEMP overrides circuit TEMP + DTEMP. */
  setTemperature(celsius: number): void {
    const kelvin = (this.instance.TEMP ?? (celsius + (this.instance.DTEMP ?? 0))) + 273.15;
    if (!Number.isFinite(kelvin) || kelvin <= 0) {
      throw new InvalidCircuitError(`${this.name}: HFET1 temperature must be finite and above absolute zero`);
    }
    const mobility = this.model.MU - this.model.KMU * (kelvin - 300.15);
    if (!Number.isFinite(mobility) || mobility <= 0) {
      throw new InvalidCircuitError(`${this.name}: HFET1 effective mobility must be finite and positive`);
    }
    if (!Number.isFinite(hfet1ConductanceScale(this.instance, mobility))) {
      throw new InvalidCircuitError(`${this.name}: HFET1 channel conductance scale must be finite`);
    }
    const threshold = this.model.VTO - this.model.KVTO * (kelvin - 300.15);
    const lambda = this.model.LAMBDA + this.model.KLAMBDA * (kelvin - 300.15);
    if (!Number.isFinite(threshold) || !Number.isFinite(lambda)) {
      throw new InvalidCircuitError(`${this.name}: HFET1 effective threshold and lambda must be finite`);
    }
    this.instance.thermalVoltage = 1.380649e-23 * kelvin / 1.602176634e-19;
    const n0 = this.model.EPSI * this.model.ETA * this.instance.thermalVoltage
      / (2 * 1.602176634e-19 * (this.model.DI + this.model.DELTAD));
    if (!Number.isFinite(n0) || n0 <= 0) {
      throw new InvalidCircuitError(`${this.name}: HFET1 channel depth produces invalid carrier density`);
    }
    this.instance.effectiveMobility = mobility;
    this.instance.effectiveThreshold = threshold;
    this.instance.effectiveLambda = lambda;
    this.circuitTemperature = celsius;
  }

  getTemperature(): number {
    return this.instance.TEMP ?? (this.circuitTemperature + (this.instance.DTEMP ?? 0));
  }

  getCircuitTemperature(): number {
    return this.circuitTemperature;
  }

  outputCurrents(solution: Float64Array, gmin = DEVICE_GMIN): { id: number; ig: number; is: number } {
    const [drain, gate, source] = this.nodes;
    const v = (node: number): number => node >= 0 ? solution[node] : 0;
    const point = evaluateHFET1(v(gate) - v(source), v(drain) - v(source), this.model, this.instance, gmin);
    const multiplier = this.instance.M ?? 1;
    const id = multiplier * (point.drainCurrent - point.gateDrainCurrent);
    const ig = multiplier * (point.gateSourceCurrent + point.gateDrainCurrent);
    return { id, ig, is: -id - ig };
  }

  outputDerivatives(solution: Float64Array, gmin = DEVICE_GMIN): { gm: number; gds: number } {
    const [drain, gate, source] = this.nodes;
    const v = (node: number): number => node >= 0 ? solution[node] : 0;
    const { gm, gds } = evaluateHFET1(v(gate) - v(source), v(drain) - v(source), this.model, this.instance, gmin);
    const multiplier = this.instance.M ?? 1;
    return { gm: multiplier * gm, gds: multiplier * gds };
  }

  stamp(ctx: StampContext): void {
    const [drain, gate, source] = this.nodes;
    const vD = voltage(ctx, drain);
    const vG = voltage(ctx, gate);
    const vS = voltage(ctx, source);
    const vGS = vG - vS;
    const vDS = vD - vS;
    const evaluated = evaluateHFET1(vGS, vDS, this.model, this.instance, ctx.gmin ?? DEVICE_GMIN);
    const multiplier = this.instance.M ?? 1;
    const equivalentDrainCurrent = evaluated.drainCurrent
      - evaluated.gm * vGS - evaluated.gds * vDS;

    stampControlledChannel(
      ctx,
      drain,
      gate,
      source,
      multiplier * evaluated.gm,
      multiplier * evaluated.gds,
      multiplier * equivalentDrainCurrent,
    );
    stampJunction(
      ctx,
      gate,
      source,
      multiplier * evaluated.gateSourceConductance,
      multiplier * (evaluated.gateSourceCurrent - evaluated.gateSourceConductance * vGS),
    );
    const vGD = vGS - vDS;
    stampJunction(
      ctx,
      gate,
      drain,
      multiplier * evaluated.gateDrainConductance,
      multiplier * (evaluated.gateDrainCurrent - evaluated.gateDrainConductance * vGD),
    );
  }

  stampDynamic(ctx: StampContext): void {
    this.assertDefaultDepthForDynamics();
    const [drain, gate, source] = this.nodes;
    const evaluated = evaluateHFET1(
      voltage(ctx, gate) - voltage(ctx, source),
      voltage(ctx, drain) - voltage(ctx, source),
      this.model,
      this.instance,
      ctx.gmin ?? DEVICE_GMIN,
    );
    const multiplier = this.instance.M ?? 1;
    stampCapacitance(ctx, gate, source, multiplier * evaluated.capGS);
    stampCapacitance(ctx, gate, drain, multiplier * evaluated.capGD);
  }

  stampAC(ctx: StampContext, _omega: number): void {
    this.stampDynamic(ctx);
  }

  stampTransientCharge(ctx: StampContext, integration: ChargeIntegration): void {
    if ((this.instance.M ?? 1) !== 1) {
      throw new UnsupportedModelParameterError(this.name, 'M', 'HFETA instance multiplicity is supported only for OP/DC/AC', { model: 'HFET1' });
    }
    this.assertDefaultDepthForDynamics();
    const [drain, gate, source] = this.nodes;
    const vGS = voltage(ctx, gate) - voltage(ctx, source);
    const vGD = voltage(ctx, gate) - voltage(ctx, drain);
    const { capGS, capGD } = evaluateHFET1(vGS, vGS - vGD, this.model, this.instance, ctx.gmin ?? DEVICE_GMIN);
    const charges = this.charges;
    charges.begin(integration);
    const qGS = charges.incrementalCharge(GATE_SOURCE, vGS, capGS);
    const qGD = charges.incrementalCharge(GATE_DRAIN, vGD, capGD);
    stampChargeBranch(ctx, gate, source, charges.current(GATE_SOURCE, qGS), charges.factor * capGS, vGS);
    stampChargeBranch(ctx, gate, drain, charges.current(GATE_DRAIN, qGD), charges.factor * capGD, vGD);
  }

  stampAcceptedChargeCurrent(ctx: StampContext): void {
    const [drain, gate, source] = this.nodes;
    stampChargeCurrent(ctx, gate, source, this.charges.acceptedChargeCurrent(GATE_SOURCE));
    stampChargeCurrent(ctx, gate, drain, this.charges.acceptedChargeCurrent(GATE_DRAIN));
  }

  acceptTransientStep(ctx: StampContext): void {
    const [drain, gate, source] = this.nodes;
    const vGS = voltage(ctx, gate) - voltage(ctx, source);
    const vGD = voltage(ctx, gate) - voltage(ctx, drain);
    const { capGS, capGD } = evaluateHFET1(vGS, vGS - vGD, this.model, this.instance, ctx.gmin ?? DEVICE_GMIN);
    const charges = this.charges;
    charges.accept(GATE_SOURCE, charges.incrementalCharge(GATE_SOURCE, vGS, capGS), vGS, capGS);
    charges.accept(GATE_DRAIN, charges.incrementalCharge(GATE_DRAIN, vGD, capGD), vGD, capGD);
    charges.commit();
  }

  resetTransient(): void {
    this.charges.reset();
  }

  private assertDefaultDepthForDynamics(): void {
    // The SPICE numeric parser rounds the decimal spelling of the default up one ULP.
    if (this.model.EPSI !== 12.244 * 8.85418e-12 && this.model.EPSI !== 1.0841057992e-10) {
      throw new UnsupportedModelParameterError(this.name, 'EPSI', 'Non-default HFETA permittivity is supported only for OP/DC', { model: 'HFET1' });
    }
    if (this.model.DI !== 0.04e-6 || this.model.DELTAD !== 4.5e-9) {
      throw new UnsupportedModelParameterError(this.name, 'DI/DELTAD', 'Non-default HFETA channel depth is supported only for OP/DC', { model: 'HFET1' });
    }
  }

  /** ngspice HFETAtrunc: qgs and qgd. */
  truncateTransientStep(ctx: StampContext, truncation: ChargeTruncation): number {
    return this.charges.truncationTimestep(truncation, () => this.acceptTransientStep(ctx));
  }
}

const GATE_SOURCE = 0;
const GATE_DRAIN = 1;

function voltage(ctx: StampContext, node: number): number {
  return node >= 0 ? ctx.getVoltage(node) : 0;
}

function stampControlledChannel(
  ctx: StampContext,
  drain: number,
  gate: number,
  source: number,
  gm: number,
  gds: number,
  equivalentCurrent: number,
): void {
  if (drain >= 0) {
    if (gate >= 0) ctx.stampG(drain, gate, gm);
    ctx.stampG(drain, drain, gds);
    if (source >= 0) ctx.stampG(drain, source, -(gm + gds));
    ctx.stampB(drain, -equivalentCurrent);
  }
  if (source >= 0) {
    if (gate >= 0) ctx.stampG(source, gate, -gm);
    if (drain >= 0) ctx.stampG(source, drain, -gds);
    ctx.stampG(source, source, gm + gds);
    ctx.stampB(source, equivalentCurrent);
  }
}

function stampJunction(
  ctx: StampContext,
  positive: number,
  negative: number,
  conductance: number,
  equivalentCurrent: number,
): void {
  if (positive >= 0) {
    ctx.stampG(positive, positive, conductance);
    ctx.stampB(positive, -equivalentCurrent);
  }
  if (negative >= 0) {
    ctx.stampG(negative, negative, conductance);
    ctx.stampB(negative, equivalentCurrent);
  }
  if (positive >= 0 && negative >= 0) {
    ctx.stampG(positive, negative, -conductance);
    ctx.stampG(negative, positive, -conductance);
  }
}

function stampCapacitance(
  ctx: StampContext,
  positive: number,
  negative: number,
  capacitance: number,
): void {
  if (positive >= 0) ctx.stampC(positive, positive, capacitance);
  if (negative >= 0) ctx.stampC(negative, negative, capacitance);
  if (positive >= 0 && negative >= 0) {
    ctx.stampC(positive, negative, -capacitance);
    ctx.stampC(negative, positive, -capacitance);
  }
}
