import type {
  ChargeIntegration, ChargeTruncation, ConvergenceTolerances, DeviceModel, StampContext,
} from './device.js';
import { stampChargeBranch, stampChargeCurrent, TransientChargeState } from './charge-state.js';
import {
  evaluateMES,
  mesGateCharge,
  MES_JUNCTION_GMIN,
  validateMESScales,
  type MESInstanceParams,
  type MESModel,
} from './mes-model.js';
import { stampCapacitance, stampChannel, stampJunction } from './mesa.js';

/**
 * Intrinsic ngspice MES (`NMF` level 1, Statz) MESFET between drain', gate and
 * source'. RD/RS (divided by AREA) are expanded to series resistors at
 * compile time.
 */
export class MES implements DeviceModel {
  readonly branches: number[] = [];
  readonly isNonlinear = true;
  readonly initializesOperatingPoint = true;
  /** {@link truncateTransientStep} is the complete ngspice-47 step bound (MEStrunc: qgs, qgd). */
  readonly truncationCoversCharges = true;
  /** qgs/qgd advanced with the four-point qggnew difference of MESload. */
  readonly integratesTransientCharge = true;
  private readonly charges = new TransientChargeState(2);
  /** Gate voltages at the last accepted timepoint (ngspice CKTstate1 vgs/vgd). */
  private acceptedVgs: number | undefined;
  private acceptedVgd: number | undefined;
  private truncating = false;
  // MESload's current predictions include the transient companion. Voltage
  // convergence alone can accept a gate-current solution one iteration early.
  private lastLoad = { vgs: 0, vgd: 0, cg: 0, cd: 0, ggs: 0, ggd: 0, gm: 0, gds: 0 };

  constructor(
    readonly name: string,
    readonly nodes: number[],
    readonly model: MESModel,
    readonly instance: MESInstanceParams,
    readonly junctionGmin = MES_JUNCTION_GMIN,
  ) {
    validateMESScales(model, instance);
  }

  private voltages(ctx: StampContext): { vgs: number; vgd: number } {
    const [drain, gate, source] = this.nodes;
    const vG = voltage(ctx, gate);
    return { vgs: vG - voltage(ctx, source), vgd: vG - voltage(ctx, drain) };
  }

  outputCurrents(solution: Float64Array, gmin = this.junctionGmin): { cd: number; cg: number; is: number } {
    const voltage = (node: number): number => node < 0 ? 0 : solution[node];
    const [drain, gate, source] = this.nodes.map(voltage);
    // MESask exposes the normalized MESload state, not the physical PMF terminal signs.
    const p = this.model.polarity;
    const point = evaluateMES(p * (gate - source), p * (gate - drain), this.model, this.instance, gmin);
    const cd = point.drainCurrent - point.gateDrainCurrent;
    const cg = point.gateSourceCurrent + point.gateDrainCurrent;
    return { cd, cg, is: -cd - cg };
  }

  outputDerivatives(solution: Float64Array): { gm: number; gds: number } {
    const voltage = (node: number): number => node < 0 ? 0 : solution[node];
    const [drain, gate, source] = this.nodes.map(voltage);
    const p = this.model.polarity;
    const { gm, gds } = evaluateMES(p * (gate - source), p * (gate - drain), this.model, this.instance);
    return { gm, gds };
  }

  stamp(ctx: StampContext): void {
    const [drain, gate, source] = this.nodes;
    const initializing = ctx.operatingPointPhase === 'junction'
      || (ctx.operatingPointPhase === 'fixed' && this.instance.OFF);
    const p = this.model.polarity;
    const { vgs, vgd } = initializing
      ? { vgs: this.instance.OFF ? 0 : -p, vgd: this.instance.OFF ? 0 : -p }
      : this.voltages(ctx);
    const point = evaluateMES(p * vgs, p * vgd, this.model, this.instance, ctx.gmin ?? this.junctionGmin);
    this.lastLoad = { vgs, vgd, cg: p * (point.gateSourceCurrent + point.gateDrainCurrent),
      cd: p * (point.drainCurrent - point.gateDrainCurrent), ggs: point.gateSourceConductance,
      ggd: point.gateDrainConductance, gm: point.gm, gds: point.gds };
    const vds = vgs - vgd;
    stampChannel(ctx, drain, gate, source, point.gm, point.gds,
      p * point.drainCurrent - point.gm * vgs - point.gds * vds);
    stampJunction(ctx, gate, source, point.gateSourceConductance,
      p * point.gateSourceCurrent - point.gateSourceConductance * vgs);
    stampJunction(ctx, gate, drain, point.gateDrainConductance,
      p * point.gateDrainCurrent - point.gateDrainConductance * vgd);
  }

  /** MESacLoad: capacitances qggnew returns at the operating point. */
  stampDynamic(ctx: StampContext): void {
    const [drain, gate, source] = this.nodes;
    const { vgs, vgd } = this.voltages(ctx);
    const p = this.model.polarity;
    const { capGS, capGD } = mesGateCharge(p * vgs, p * vgd, this.model, this.instance);
    stampCapacitance(ctx, gate, source, capGS);
    stampCapacitance(ctx, gate, drain, capGD);
  }

  /**
   * MESload charges: qgs(n+1) = qgs(n) + (qa - qb + qc - qd) / 2 and
   * qgd(n+1) = qgd(n) + (qa - qc + qb - qd) / 2 with qa..qd = qggnew at
   * (vgs, vgd), (vgs1, vgd), (vgs, vgd1), (vgs1, vgd1).
   */
  private chargeIncrements(vgs: number, vgd: number) {
    const vgs1 = this.acceptedVgs ?? vgs;
    const vgd1 = this.acceptedVgd ?? vgd;
    const a = mesGateCharge(vgs, vgd, this.model, this.instance);
    const qb = mesGateCharge(vgs1, vgd, this.model, this.instance).charge;
    const qc = mesGateCharge(vgs, vgd1, this.model, this.instance).charge;
    const qd = mesGateCharge(vgs1, vgd1, this.model, this.instance).charge;
    return {
      gateSource: 0.5 * (a.charge - qb + qc - qd),
      gateDrain: 0.5 * (a.charge - qc + qb - qd),
      capGS: a.capGS,
      capGD: a.capGD,
    };
  }

  /**
   * Charge `index` advanced by `increment` from the accepted charge. The
   * accepted voltage of every MES charge is recorded as 0, so
   * incrementalCharge(index, increment, 1) is q(n) + increment.
   */
  private advancedCharge(index: number, increment: number): number {
    return this.charges.incrementalCharge(index, increment, 1);
  }

  stampTransientCharge(ctx: StampContext, integration: ChargeIntegration): void {
    const [drain, gate, source] = this.nodes;
    const { vgs, vgd } = this.voltages(ctx);
    const step = this.chargeIncrements(vgs, vgd);
    const charges = this.charges;
    charges.begin(integration);
    const qgs = this.advancedCharge(GATE_SOURCE, step.gateSource);
    const qgd = this.advancedCharge(GATE_DRAIN, step.gateDrain);
    const igs = charges.current(GATE_SOURCE, qgs), igd = charges.current(GATE_DRAIN, qgd);
    const ggs = charges.factor * step.capGS, ggd = charges.factor * step.capGD;
    this.lastLoad.cg += igs + igd;
    this.lastLoad.cd -= igd;
    this.lastLoad.ggs += ggs;
    this.lastLoad.ggd += ggd;
    stampChargeBranch(ctx, gate, source, igs, ggs, vgs);
    stampChargeBranch(ctx, gate, drain, igd, ggd, vgd);
  }

  /** MESload cghat/cdhat current checks, including integrated charge currents. */
  convergenceTest(solution: Float64Array, { reltol, abstol }: ConvergenceTolerances): boolean {
    const [drain, gate, source] = this.nodes;
    const value = (node: number) => node < 0 ? 0 : solution[node];
    const l = this.lastLoad;
    const dgs = value(gate) - value(source) - l.vgs;
    const dgd = value(gate) - value(drain) - l.vgd;
    const cg = l.cg + l.ggs * dgs + l.ggd * dgd;
    const cd = l.cd + l.gm * dgs + l.gds * (dgs - dgd) - l.ggd * dgd;
    return Math.abs(cg - l.cg) < reltol * Math.max(Math.abs(cg), Math.abs(l.cg)) + abstol
      && Math.abs(cd - l.cd) <= reltol * Math.max(Math.abs(cd), Math.abs(l.cd)) + abstol;
  }

  stampAcceptedChargeCurrent(ctx: StampContext): void {
    const [drain, gate, source] = this.nodes;
    stampChargeCurrent(ctx, gate, source, this.charges.acceptedChargeCurrent(GATE_SOURCE));
    stampChargeCurrent(ctx, gate, drain, this.charges.acceptedChargeCurrent(GATE_DRAIN));
  }

  acceptTransientStep(ctx: StampContext): void {
    const { vgs, vgd } = this.voltages(ctx);
    const step = this.chargeIncrements(vgs, vgd);
    const charges = this.charges;
    charges.accept(GATE_SOURCE, this.advancedCharge(GATE_SOURCE, step.gateSource), 0, step.capGS);
    charges.accept(GATE_DRAIN, this.advancedCharge(GATE_DRAIN, step.gateDrain), 0, step.capGD);
    charges.commit();
    if (!this.truncating) {
      this.acceptedVgs = vgs;
      this.acceptedVgd = vgd;
    }
  }

  resetTransient(): void {
    this.charges.reset();
    this.acceptedVgs = undefined;
    this.acceptedVgd = undefined;
  }

  /** ngspice MEStrunc: qgs and qgd. */
  truncateTransientStep(ctx: StampContext, truncation: ChargeTruncation): number {
    this.truncating = true;
    try {
      return this.charges.truncationTimestep(truncation, () => this.acceptTransientStep(ctx));
    } finally {
      this.truncating = false;
    }
  }
}

const GATE_SOURCE = 0;
const GATE_DRAIN = 1;

function voltage(ctx: StampContext, node: number): number {
  return node >= 0 ? ctx.getVoltage(node) : 0;
}
