import { InvalidCircuitError, UnsupportedModelParameterError } from '../errors.js';
import type {
  ChargeIntegration, ChargeTruncation, DeviceModel, StampContext,
} from './device.js';
import { DEVICE_GMIN } from './device.js';
import type { JFETInstanceParams } from '../parser/jfet-parser.js';
import { stampChargeBranch, stampChargeCurrent, TransientChargeState } from './charge-state.js';

export interface JFETParams {
  TNOM: number;
  N: number;
  EG: number;
  XTI: number;
  TCV: number;
  VTOTC: number;
  BEX: number;
  BETATCE: number;
  /** Nominal Sydney coefficient (not recomputed from temperature-adjusted PB/VTO). */
  bFactor?: number;
  LEVEL: number;
  VTO: number;
  BETA: number;
  LAMBDA: number;
  RD: number;
  RS: number;
  CGS: number;
  CGD: number;
  CDS: number;
  PB: number;
  IS: number;
  B: number;
  FC: number;
  KF: number;
  AF: number;
  DELTA: number;
  XI: number;
  Z: number;
  XC: number;
  ACGAM: number;
  VST: number;
  /** ngspice-47 warns that THETA is unrecognized and ignores it. */
  THETA: number;
}

export const NJF_LEVEL1_PARAMETERS = new Set<keyof JFETParams>([
  'LEVEL', 'VTO', 'BETA', 'LAMBDA', 'RD', 'RS', 'CGS', 'CGD',
  'PB', 'IS', 'B', 'FC', 'KF', 'AF', 'TNOM', 'N', 'EG', 'XTI', 'TCV', 'VTOTC', 'BEX', 'BETATCE',
]);

export const NJF_LEVEL2_PARAMETERS = new Set<keyof JFETParams>([
  'LEVEL', 'VTO', 'BETA', 'LAMBDA', 'DELTA', 'THETA', 'RD', 'RS',
  'CGS', 'CGD', 'CDS', 'PB', 'IS', 'FC', 'KF', 'AF', 'TNOM', 'N', 'XI', 'Z', 'XC', 'ACGAM', 'VST',
]);

const K_OVER_Q = 1.38064852e-23 / 1.6021766208e-19;
const REFERENCE_K = 300.15;

export interface JFETTemperatureEnvironment {
  temperatureC?: number;
  nominalTemperatureC?: number;
}

/** ngspice a80f6e3e95d51534905b1f23410a951802666656
 * jfettemp.c:JFETtemp; jfet2temp.c:JFET2temp; psmodel.h:NVT/VBI.
 * Resolve once per instance, before AREA/M. RD/RS remain nominal.
 */
function applyTemperature(p: JFETParams, card: Record<string, number>, temperatureC: number): void {
  const temperature = temperatureC + 273.15;
  const nominal = p.TNOM + 273.15;
  if (!Number.isFinite(temperature) || temperature <= 0 || !Number.isFinite(nominal) || nominal <= 0) {
    throw new Error('JFET TEMP and TNOM must be finite and above absolute zero');
  }
  if (p.LEVEL === 1) p.bFactor = (1 - p.B) / (p.PB - p.VTO);
  p.FC = Math.min(p.FC, 0.95);
  const correction = (kelvin: number): number => {
    const gap = 1.16 - 7.02e-4 * kelvin * kelvin / (kelvin + 1108);
    return -2 * K_OVER_Q * kelvin * (1.5 * Math.log(kelvin / REFERENCE_K)
      + (-gap / (2 * kelvin) + 1.1150877 / (2 * REFERENCE_K)) / K_OVER_Q);
  };
  const pbo = (p.PB - correction(nominal)) / (nominal / REFERENCE_K);
  const oldGamma = (p.PB - pbo) / pbo;
  p.PB = temperature / REFERENCE_K * pbo + correction(temperature);
  const newGamma = (p.PB - pbo) / pbo;
  const capFactor = (1 + 0.5 * (4e-4 * (temperature - REFERENCE_K) - newGamma))
    / (1 + 0.5 * (4e-4 * (nominal - REFERENCE_K) - oldGamma));
  p.CGS *= capFactor;
  p.CGD *= capFactor;
  const ratio = temperature / nominal;
  p.IS *= Math.exp((ratio - 1) * (p.LEVEL === 1 ? p.EG / p.N : 1.11) / (temperature * K_OVER_Q));
  if (p.LEVEL === 1) {
    // XTI's setup default is 3, but ngspice applies it only when explicitly given.
    if (card.XTI !== undefined) p.IS *= Math.pow(ratio, p.XTI);
    p.VTO += (card.VTOTC !== undefined ? p.VTOTC : -p.TCV) * (temperature - nominal);
    p.BETA *= card.BETATCE !== undefined
      ? Math.pow(1.01, p.BETATCE * (temperature - nominal)) : Math.pow(ratio, p.BEX);
  }
}

export function resolveNJFETParams(params: Record<string, number>, instanceName?: string): JFETParams {
  const level = params.LEVEL ?? 1;
  for (const [parameter, value] of Object.entries(params)) {
    if (!Number.isFinite(value)) {
      throw new InvalidCircuitError(`Invalid NJF level-${level} model parameter value${instanceName ? ` for ${instanceName}` : ''}: ${parameter}=${value}`);
    }
  }
  if (level !== 1 && level !== 2) throw new Error(`Unsupported NJF model level: ${level}`);

  const supported = level === 1 ? NJF_LEVEL1_PARAMETERS : NJF_LEVEL2_PARAMETERS;
  for (const name of Object.keys(params)) {
    if (!supported.has(name as keyof JFETParams)) {
      throw new UnsupportedModelParameterError('', name,
        `Unsupported NJF level-${level} model parameter: '${name}'`, { model: `JFET${level}` });
    }
  }

  const resolved: JFETParams = {
    TNOM: params.TNOM ?? 27,
    N: params.N ?? 1,
    EG: params.EG ?? 1.11,
    XTI: params.XTI ?? 3,
    TCV: params.TCV ?? 0,
    VTOTC: params.VTOTC ?? 0,
    BEX: params.BEX ?? 0,
    BETATCE: params.BETATCE ?? 0,
    LEVEL: level,
    VTO: params.VTO ?? -2,
    BETA: params.BETA ?? 1e-4,
    LAMBDA: params.LAMBDA ?? 0,
    RD: params.RD ?? 0,
    RS: params.RS ?? 0,
    CGS: params.CGS ?? 0,
    CGD: params.CGD ?? 0,
    CDS: params.CDS ?? 0,
    PB: params.PB ?? 1,
    IS: params.IS ?? 1e-14,
    B: params.B ?? 1,
    FC: params.FC ?? 0.5,
    KF: params.KF ?? 0,
    AF: params.AF ?? 1,
    DELTA: params.DELTA ?? 0,
    XI: params.XI ?? 1000,
    Z: params.Z ?? 1,
    XC: params.XC ?? 0,
    ACGAM: params.ACGAM ?? 0,
    VST: params.VST ?? 0,
    THETA: params.THETA ?? 0,
  };

  const invalid = [
    ['BETA', resolved.BETA < 0], ['RD', resolved.RD < 0], ['RS', resolved.RS < 0],
    ['CGS', resolved.CGS < 0], ['CGD', resolved.CGD < 0], ['CDS', resolved.CDS < 0], ['PB', resolved.PB <= 0],
    ['IS', resolved.IS <= 0], ['FC', resolved.FC <= 0 || resolved.FC >= 1],
    ['DELTA', resolved.DELTA < 0], ['N', !Number.isFinite(resolved.N) || resolved.N <= 0],
    ['XI', !Number.isFinite(resolved.XI) || resolved.XI === 0 || resolved.XI === -1],
    ['XC', !Number.isFinite(resolved.XC)], ['ACGAM', !Number.isFinite(resolved.ACGAM)],
    ['VST', !Number.isFinite(resolved.VST) || resolved.VST < 0],
  ] as const;
  for (const [parameter, isInvalid] of invalid) {
    if (isInvalid) {
      throw new InvalidCircuitError(`Invalid NJF level-${level} model parameter value${instanceName ? ` for ${instanceName}` : ''}: ${parameter}=${resolved[parameter]}`);
    }
  }
  return resolved;
}

export class JFET implements DeviceModel {
  readonly branches: number[] = [];
  readonly isNonlinear = true;
  readonly initializesOperatingPoint = true;
  /** {@link truncateTransientStep} is the complete ngspice-47 step bound (JFETtrunc: qgs, qgd). */
  readonly truncationCoversCharges = true;
  readonly params: JFETParams;
  private readonly sensitivityCard: Record<string, number>;
  private readonly sensitivityEnvironment: JFETTemperatureEnvironment;
  private readonly multiplicity: number;
  private readonly thermalVoltage: number;
  private readonly temperatureC: number;
  /** Gate charges qgd/qgs integrated as ngspice jfetload.c (NIintegrate) when CGD or CGS is set. */
  readonly integratesTransientCharge: boolean;
  readonly storesCharge: boolean;
  private readonly charges = new TransientChargeState(3);
  private readonly junction = { charge: 0, capacitance: 0 };
  private psInitialized = false;

  /**
   * @param polarity - +1 for NJF, -1 for PJF. As in ngspice jfetload.c and
   *   jfet2load.c (`type`), every branch voltage is multiplied by the polarity
   *   before the n-channel equations and every current/charge by it after.
   */
  constructor(
    readonly name: string,
    readonly nodes: number[],
    params: Record<string, number>,
    readonly polarity: 1 | -1 = 1,
    private readonly instance: JFETInstanceParams = {},
    environment: JFETTemperatureEnvironment = {},
  ) {
    this.sensitivityCard = { ...params };
    this.sensitivityEnvironment = { ...environment };
    this.params = resolveNJFETParams(params, name);
    this.params.TNOM = params.TNOM ?? environment.nominalTemperatureC ?? 27;
    const temperatureC = instance.TEMP ?? ((environment.temperatureC ?? 27) + (instance.DTEMP ?? 0));
    this.temperatureC = temperatureC;
    if (!Number.isFinite(temperatureC) || temperatureC <= -273.15
      || !Number.isFinite(this.params.TNOM) || this.params.TNOM <= -273.15) {
      throw new InvalidCircuitError(`JFET ${name}: TEMP and TNOM must be finite and above absolute zero`);
    }
    applyTemperature(this.params, params, temperatureC);
    this.thermalVoltage = (temperatureC + 273.15) * K_OVER_Q * this.params.N;
    for (const [parameter, value] of Object.entries({ ...this.params, thermalVoltage: this.thermalVoltage })) {
      if (!Number.isFinite(value)) {
        throw new InvalidCircuitError(`JFET ${name}: temperature-adjusted ${parameter} is not finite`);
      }
    }
    const area = instance.AREA ?? 1;
    this.multiplicity = instance.M ?? 1;
    if (!Number.isFinite(area) || area <= 0
      || !Number.isFinite(this.multiplicity) || this.multiplicity <= 0) {
      throw new InvalidCircuitError(`JFET ${name}: AREA and M must be finite and positive`);
    }
    // ngspice jfetload/jfet2load: AREA scales intrinsic currents/charges;
    // M multiplies the complete device stamp, including junction gmin.
    const scale = area * this.multiplicity;
    if (!Number.isFinite(scale) || scale === 0) {
      throw new InvalidCircuitError(`JFET ${name}: AREA*M is outside the finite numeric range`);
    }
    for (const key of ['BETA', 'IS', 'CGS', 'CGD', 'CDS'] as const) {
      this.params[key] *= scale;
      if (!Number.isFinite(this.params[key])) {
        throw new InvalidCircuitError(`JFET ${name}: scaled ${key} is not finite`);
      }
    }
    // PSids uses DELTA / AREA; applying M to BETA also requires undoing it
    // in the heating coefficient so independent parallel copies stay independent.
    this.params.DELTA /= scale;
    if (!Number.isFinite(this.params.DELTA)) {
      throw new InvalidCircuitError(`JFET ${name}: scaled DELTA is not finite`);
    }
    this.storesCharge = this.params.CGS !== 0 || this.params.CGD !== 0 || this.params.CDS !== 0;
    this.integratesTransientCharge = this.storesCharge;
  }

  /** ngspice-47 jfetask.c returns normalized load currents, including for PJF. */
  outputCurrents(solution: Float64Array, gmin = DEVICE_GMIN): { id: number; ig: number; is: number; igd: number } | undefined {
    if (this.params.LEVEL !== 1) return undefined;
    const voltage = (node: number): number => node >= 0 ? this.polarity * solution[node] : 0;
    const [d, g, s] = this.nodes.map(voltage);
    const vgs = g - s;
    const vgd = g - d;
    const gd = this.gateJunction(vgd, gmin).current;
    const ig = this.gateJunction(vgs, gmin).current + gd;
    const vds = d - s;
    const channel = vds >= 0
      ? channelCurrent(vgs, vds, this.params).current
      : -channelCurrent(vgd, -vds, this.params).current;
    const id = channel - gd;
    return { id, ig, is: -id - ig, igd: gd };
  }

  /** ngspice-47 jfetload/jfetask channel derivatives, including AREA and M. */
  outputDerivatives(solution: Float64Array): { gm: number; gds: number } | undefined {
    if (this.params.LEVEL !== 1 && this.params.LEVEL !== 2) return undefined;
    const voltage = (node: number): number => node >= 0 ? this.polarity * solution[node] : 0;
    const [d, g, s] = this.nodes.map(voltage);
    const vds = d - s;
    const channel = channelCurrent(vds < 0 ? g - d : g - s, Math.abs(vds), this.params);
    return vds < 0 ? { gm: -channel.gm, gds: channel.gds + channel.gm }
      : { gm: channel.gm, gds: channel.gds };
  }

  /** Reconstruct one instance from its nominal model and original environment. */
  sensitivityModel(): Readonly<Record<string, number>> {
    return { ...this.sensitivityCard };
  }

  withSensitivityParameter(parameter: 'VTO' | 'BETA', value: number): JFET {
    return new JFET(this.name, this.nodes, { ...this.sensitivityCard, [parameter]: value },
      this.polarity, this.instance, this.sensitivityEnvironment);
  }

  /** Read-only ngspice jfetload operating point, before the parallel multiplier. */
  noiseOperatingPoint(solution: Float64Array, gmin: number): {
    gm: number; cd: number; multiplier: number; temperatureC: number;
  } {
    const [d, g, s] = this.nodes;
    const voltage = (node: number): number => node >= 0 ? this.polarity * solution[node] : 0;
    const vgs = voltage(g) - voltage(s);
    const vgd = voltage(g) - voltage(d);
    const vds = vgs - vgd;
    const channel = channelCurrent(vds < 0 ? vgd : vgs, Math.abs(vds), this.params);
    const csat = this.params.IS / this.multiplicity;
    const junction = vgd <= -3 * this.thermalVoltage
      ? -csat * (1 + Math.pow(3 * this.thermalVoltage / (vgd * Math.E), 3)) + gmin * vgd
      : csat * (this.params.LEVEL === 2 && vgd / this.thermalVoltage > 40
        ? Math.exp(40) * (vgd / this.thermalVoltage - 39) - 1
        : Math.exp(vgd / this.thermalVoltage) - 1) + gmin * vgd;
    return {
      gm: channel.gm,
      cd: (vds < 0 ? -channel.current : channel.current) / this.multiplicity - junction,
      multiplier: this.multiplicity,
      temperatureC: this.temperatureC,
    };
  }

  stamp(ctx: StampContext): void {
    let nD = this.nodes[0];
    const nG = this.nodes[1];
    let nS = this.nodes[2];
    const p = this.polarity;
    // ngspice-47 jfetload/jfet2load MODEINITJCT/MODEINITFIX: a
    // device-local bias, not a global node seed. IC is ignored for DC.
    const initializing = ctx.operatingPointPhase === 'junction'
      || (ctx.operatingPointPhase === 'fixed' && this.instance.OFF);
    const vD = initializing ? 0 : p * (nD >= 0 ? ctx.getVoltage(nD) : 0);
    const vG = initializing ? (this.instance.OFF ? 0 : -1) : p * (nG >= 0 ? ctx.getVoltage(nG) : 0);
    const vS = initializing ? 0 : p * (nS >= 0 ? ctx.getVoltage(nS) : 0);

    this.stampGateJunction(ctx, nG, this.nodes[0], vG - vD);
    this.stampGateJunction(ctx, nG, this.nodes[2], vG - vS);

    let vGS = vG - vS;
    let vDS = vD - vS;
    if (vDS < 0) {
      [nD, nS] = [nS, nD];
      vGS -= vDS;
      vDS = -vDS;
    }

    const { current, gm, gds } = channelCurrent(vGS, vDS, this.params);
    const ieq = p * (current - gm * vGS - gds * vDS);

    if (nD >= 0) {
      if (nG >= 0) ctx.stampG(nD, nG, gm);
      ctx.stampG(nD, nD, gds);
      if (nS >= 0) ctx.stampG(nD, nS, -(gm + gds));
      ctx.stampB(nD, -ieq);
    }
    if (nS >= 0) {
      if (nG >= 0) ctx.stampG(nS, nG, -gm);
      if (nD >= 0) ctx.stampG(nS, nD, -gds);
      ctx.stampG(nS, nS, gm + gds);
      ctx.stampB(nS, ieq);
    }
  }

  stampDynamic(ctx: StampContext): void {
    const [nD, nG, nS] = this.nodes;
    const p = this.polarity;
    const vD = p * (nD >= 0 ? ctx.getVoltage(nD) : 0);
    const vG = p * (nG >= 0 ? ctx.getVoltage(nG) : 0);
    const vS = p * (nS >= 0 ? ctx.getVoltage(nS) : 0);
    if (this.params.LEVEL === 2) {
      const q = this.psCharge(vG - vS, vG - vD, false);
      stampCapacitance(ctx, nG, nD, q.cgd);
      stampCapacitance(ctx, nG, nS, q.cgs);
      if (this.params.CDS !== 0) stampCapacitance(ctx, nD, nS, this.params.CDS);
      return;
    }
    this.stampJunctionCapacitance(ctx, nG, nD, vG - vD, this.params.CGD);
    this.stampJunctionCapacitance(ctx, nG, nS, vG - vS, this.params.CGS);
  }

  stampTransientCharge(ctx: StampContext, integration: ChargeIntegration): void {
    const [nD, nG, nS] = this.nodes;
    const charges = this.charges;
    charges.begin(integration);
    if (this.params.LEVEL === 2) {
      const vg = nG >= 0 ? ctx.getVoltage(nG) : 0;
      const vgs = vg - (nS >= 0 ? ctx.getVoltage(nS) : 0);
      const vgd = vg - (nD >= 0 ? ctx.getVoltage(nD) : 0);
      const q = this.psCharge(this.polarity * vgs, this.polarity * vgd, true);
      stampChargeBranch(ctx, nG, nD, charges.current(GATE_DRAIN, q.qgd), charges.factor * q.cgd, vgd);
      stampChargeBranch(ctx, nG, nS, charges.current(GATE_SOURCE, q.qgs), charges.factor * q.cgs, vgs);
      if (this.params.CDS !== 0) {
        const vds = vgs - vgd;
        stampChargeBranch(ctx, nD, nS, charges.current(DRAIN_SOURCE, this.params.CDS * vds), charges.factor * this.params.CDS, vds);
      }
      return;
    }
    this.stampGateCharge(ctx, GATE_DRAIN, nG, nD, this.params.CGD);
    this.stampGateCharge(ctx, GATE_SOURCE, nG, nS, this.params.CGS);
  }

  stampAcceptedChargeCurrent(ctx: StampContext): void {
    const [nD, nG, nS] = this.nodes;
    stampChargeCurrent(ctx, nG, nD, this.charges.acceptedChargeCurrent(GATE_DRAIN));
    stampChargeCurrent(ctx, nG, nS, this.charges.acceptedChargeCurrent(GATE_SOURCE));
    if (this.params.CDS !== 0) stampChargeCurrent(ctx, nD, nS, this.charges.acceptedChargeCurrent(DRAIN_SOURCE));
  }

  acceptTransientStep(ctx: StampContext): void {
    if (!this.integratesTransientCharge) return;
    const [nD, nG, nS] = this.nodes;
    const vG = nG >= 0 ? ctx.getVoltage(nG) : 0;
    // jfetic/jfet2ic fill unspecified ICs from external nodes. With UIC,
    // jfetload/jfet2load initialize qgs/qgd from those local voltages.
    const vDS = ctx.initialUIC && this.instance.ICVDS !== undefined
      ? this.instance.ICVDS
      : (nD >= 0 ? ctx.getVoltage(nD) : 0) - (nS >= 0 ? ctx.getVoltage(nS) : 0);
    const vGS = ctx.initialUIC && this.instance.ICVGS !== undefined
      ? this.instance.ICVGS : vG - (nS >= 0 ? ctx.getVoltage(nS) : 0);
    const vGD = vGS - vDS;
    if (this.params.LEVEL === 2) {
      const q = this.psCharge(this.polarity * vGS, this.polarity * vGD, this.psInitialized);
      this.charges.accept(GATE_DRAIN, q.qgd, this.polarity * vGD);
      this.charges.accept(GATE_SOURCE, q.qgs, this.polarity * vGS);
      if (this.params.CDS !== 0) this.charges.accept(DRAIN_SOURCE, this.params.CDS * vDS);
      this.charges.commit();
      this.psInitialized = true;
      return;
    }
    this.circuitJunctionCharge(vGD, this.params.CGD);
    this.charges.accept(GATE_DRAIN, this.junction.charge);
    this.circuitJunctionCharge(vGS, this.params.CGS);
    this.charges.accept(GATE_SOURCE, this.junction.charge);
    this.charges.commit();
  }

  resetTransient(): void {
    this.charges.reset();
    this.psInitialized = false;
  }

  /** ngspice JFETtrunc: qgs and qgd. */
  truncateTransientStep(ctx: StampContext, truncation: ChargeTruncation): number {
    return this.charges.truncationTimestep(truncation, () => this.acceptTransientStep(ctx), [GATE_DRAIN, GATE_SOURCE]);
  }

  /** ngspice-47 PScharge: partition Qgg changes along both rectangular paths.
   * Voltages are n-channel frame; histories and returned charges circuit frame.
   * Only accepted voltages/charges participate, including during LTE trials.
   */
  private psCharge(vgs: number, vgd: number, transient: boolean): {
    qgs: number; qgd: number; cgs: number; cgd: number;
  } {
    const a = this.psTotalGateCharge(vgs, vgd);
    const p = this.polarity;
    if (!transient) return { qgs: p * a.q, qgd: p * a.q, cgs: a.cgs, cgd: a.cgd };
    const vgs1 = this.charges.acceptedBranchVoltage(GATE_SOURCE);
    const vgd1 = this.charges.acceptedBranchVoltage(GATE_DRAIN);
    const b = this.psTotalGateCharge(vgs1, vgd);
    const c = this.psTotalGateCharge(vgs, vgd1);
    const d = this.psTotalGateCharge(vgs1, vgd1);
    return {
      qgs: this.charges.incrementalCharge(GATE_SOURCE, 0, 0) + p * 0.5 * (a.q - b.q + c.q - d.q),
      qgd: this.charges.incrementalCharge(GATE_DRAIN, 0, 0) + p * 0.5 * (a.q - c.q + b.q - d.q),
      cgs: 0.5 * (a.cgs + c.cgs),
      cgd: 0.5 * (a.cgd + b.cgd),
    };
  }

  /** Statz Qgg as used by PScharge. CGS/CGD and PB
   * already carry instance temperature, AREA and M corrections.
   */
  private psTotalGateCharge(vgs: number, vgd: number): { q: number; cgs: number; cgd: number } {
    const { PB, VTO, FC, CGS, CGD, XI, XC, ACGAM } = this.params;
    const alpha = (XI * (PB - VTO) / (XI + 1) / 2) ** 2;
    const vds = vgs - vgd;
    const vert = Math.sqrt(vds * vds + alpha);
    const veff = 0.5 * (vgs + vgd + vert) + ACGAM * vds;
    const vnr = (1 - XC) * (veff - VTO);
    const vnrt = Math.sqrt(vnr * vnr + 0.04);
    const vnew = veff + 0.5 * (vnrt - vnr);
    const vmax = FC * PB;
    let ext = 0;
    let par = 1;
    const qrt = Math.sqrt(1 - Math.min(vnew, vmax) / PB);
    if (vnew >= vmax) {
      const vx = 0.5 * (vnew - vmax);
      par += vx / (PB - vmax);
      ext = vx * (1 + par) / qrt;
    }
    const cgso = 0.5 * CGS / qrt * (1 + XC + (1 - XC) * vnr / vnrt) * par;
    const cpm = vds / vert;
    const cplus = 0.5 * (1 + cpm);
    const cminus = cplus - cpm;
    const result = {
      q: CGS * (2 * PB * (1 - qrt) + ext) + CGD * (veff - vert),
      cgs: cgso * (cplus + ACGAM) + CGD * (cminus + ACGAM),
      cgd: cgso * (cminus - ACGAM) + CGD * (cplus - ACGAM),
    };
    if (XI < 0 && (!Number.isFinite(result.q) || !Number.isFinite(result.cgs) || !Number.isFinite(result.cgd))) {
      throw new InvalidCircuitError('JFET2 negative XI gate charge exceeds finite numeric domain');
    }
    return result;
  }

  private stampGateCharge(
    ctx: StampContext,
    index: number,
    gate: number,
    terminal: number,
    zeroBiasCapacitance: number,
  ): void {
    if (zeroBiasCapacitance === 0) return;
    const voltage = (gate >= 0 ? ctx.getVoltage(gate) : 0)
      - (terminal >= 0 ? ctx.getVoltage(terminal) : 0);
    const { charge, capacitance } = this.circuitJunctionCharge(voltage, zeroBiasCapacitance);
    const charges = this.charges;
    stampChargeBranch(
      ctx, gate, terminal, charges.current(index, charge), charges.factor * capacitance, voltage,
    );
  }

  /**
   * Gate charge and capacitance at circuit-frame branch voltage `voltage`:
   * the n-channel charge at `polarity * voltage`, signed by the polarity
   * (ngspice jfetload.c `type`); the capacitance is polarity-independent.
   */
  private circuitJunctionCharge(
    voltage: number,
    zeroBiasCapacitance: number,
  ): { charge: number; capacitance: number } {
    const result = this.gateJunctionCharge(this.polarity * voltage, zeroBiasCapacitance);
    result.charge *= this.polarity;
    return result;
  }

  /**
   * ngspice jfetload.c gate depletion charge and capacitance (grading 1/2,
   * linear capacitance above FC*PB), written to a reused result object.
   */
  private gateJunctionCharge(
    voltage: number,
    zeroBiasCapacitance: number,
  ): { charge: number; capacitance: number } {
    const result = this.junction;
    if (zeroBiasCapacitance === 0) {
      result.charge = 0;
      result.capacitance = 0;
      return result;
    }
    const { PB, FC } = this.params;
    const corner = FC * PB;
    if (voltage < corner) {
      const sarg = Math.sqrt(1 - voltage / PB);
      result.charge = 2 * PB * zeroBiasCapacitance * (1 - sarg);
      result.capacitance = zeroBiasCapacitance / sarg;
      return result;
    }
    const f1 = 2 * PB * (1 - Math.sqrt(1 - FC));
    const f2 = Math.pow(1 - FC, 1.5);
    const f3 = 1 - 1.5 * FC;
    const scaled = zeroBiasCapacitance / f2;
    result.charge = zeroBiasCapacitance * f1
      + scaled * (f3 * (voltage - corner) + (voltage * voltage - corner * corner) / (4 * PB));
    result.capacitance = scaled * (f3 + voltage / (2 * PB));
    return result;
  }

  // ngspice-47 jfetload.c uses a cubic reverse-bias approximation for LEVEL=1:
  // https://github.com/ngspice/ngspice/blob/ngspice-47/src/spicelib/devices/jfet/jfetload.c
  private gateJunction(voltage: number, deviceGmin: number): { current: number; conductance: number } {
    const gmin = deviceGmin * this.multiplicity;
    if (this.params.LEVEL === 1 && voltage < -3 * this.thermalVoltage) {
      const arg = (3 * this.thermalVoltage / (voltage * Math.E)) ** 3;
      return { current: -this.params.IS * (1 + arg) + gmin * voltage,
        conductance: this.params.IS * 3 * arg / voltage + gmin };
    }
    const arg = voltage / this.thermalVoltage;
    const exponential = Math.exp(this.params.LEVEL === 1 ? arg : Math.min(arg, 40));
    return { current: this.params.IS * (this.params.LEVEL === 2 && arg > 40
      ? exponential * (arg - 39) - 1 : exponential - 1) + gmin * voltage,
      conductance: this.params.IS * exponential / this.thermalVoltage + gmin };
  }

  private stampGateJunction(
    ctx: StampContext,
    anode: number,
    cathode: number,
    voltage: number,
  ): void {
    const { current, conductance } = this.gateJunction(voltage, ctx.gmin ?? DEVICE_GMIN);
    const ieq = this.polarity * (current - conductance * voltage);
    if (!Number.isFinite(conductance) || !Number.isFinite(ieq)) {
      throw new InvalidCircuitError('JFET gate junction exceeds finite numeric range');
    }
    stampTwoTerminal(ctx, anode, cathode, conductance, ieq);
  }

  private stampJunctionCapacitance(
    ctx: StampContext,
    anode: number,
    cathode: number,
    voltage: number,
    zeroBiasCapacitance: number,
  ): void {
    if (zeroBiasCapacitance === 0) return;
    const { capacitance } = this.gateJunctionCharge(voltage, zeroBiasCapacitance);
    stampCapacitance(ctx, anode, cathode, capacitance);
  }
}

const GATE_DRAIN = 0;
const GATE_SOURCE = 1;
const DRAIN_SOURCE = 2;

function channelCurrent(
  vGS: number,
  vDS: number,
  params: JFETParams,
): { current: number; gm: number; gds: number } {
  if (params.LEVEL === 2) return parkerSkellernCurrent(vGS, vDS, params);

  const overdrive = vGS - params.VTO;
  if (overdrive <= 0) return { current: 0, gm: 0, gds: 0 };

  const betaPrime = params.BETA * (1 + params.LAMBDA * vDS);
  const bFactor = params.bFactor ?? (1 - params.B) / (params.PB - params.VTO);

  if (overdrive >= vDS) {
    const aPart = 2 * params.B + 3 * bFactor * (overdrive - vDS);
    const cPart = vDS * (
      vDS * (bFactor * vDS - params.B) + overdrive * aPart
    );
    return {
      current: betaPrime * cPart,
      gm: betaPrime * vDS * (aPart + 3 * bFactor * overdrive),
      gds: betaPrime * (overdrive - vDS) * aPart
        + params.BETA * params.LAMBDA * cPart,
    };
  }

  const scaledBFactor = overdrive * bFactor;
  const cPart = overdrive * overdrive * (params.B + scaledBFactor);
  return {
    current: betaPrime * cPart,
    gm: betaPrime * overdrive * (2 * params.B + 3 * scaledBFactor),
    gds: params.LAMBDA * params.BETA * cPart,
  };
}

/**
 * Bounded DC subset of the Parker-Skellern model used by ngspice JFET2.
 *
 * This is the PSids Q-law path with the ngspice-47 defaults P=Q=2,
 * MXI=MVST=LFGAM=HFETA=HFGAM=0, followed by LAMBDA/BETA
 * scaling and DELTA self-heating reduction. THETA is deliberately absent:
 * ngspice-47 reports it as unrecognized and ignores it.
 *
 * Source: ngspice src/spicelib/devices/jfet2/psmodel.c, PSids().
 */
function parkerSkellernCurrent(
  vGS: number,
  vDS: number,
  params: JFETParams,
): { current: number; gm: number; gds: number } {
  const vGST = vGS - params.VTO;
  if (vGST <= -10 * params.VST) return { current: 0, gm: 0, gds: 0 };
  let vGT = vGST;
  let subthresholdSlope = 1;
  if (params.VST > 0 && vGST <= 40 * params.VST) {
    const subfac = 1 + Math.exp(vGST / params.VST);
    vGT = params.VST * Math.log(subfac);
    subthresholdSlope = 1 - 1 / subfac;
  }

  const xi = params.XI;
  const z = params.Z;
  const xiWoo = xi * (params.PB - params.VTO);
  const za = Math.sqrt(1 + z) / 2;
  const vSatFactor = vGT / xiWoo;
  const vSat = vGT / (1 + vSatFactor);
  if (xi < 0 && (!Number.isFinite(vSatFactor) || !Number.isFinite(vSat))) {
    throw new InvalidCircuitError('JFET2 negative XI channel exceeds finite numeric domain');
  }
  const aa = za * vDS + vSat / 2;
  const saturationTerm = vSat * vSat * z / 4;
  const rootPositive = Math.sqrt(aa * aa + saturationTerm);
  const rootNegative = Math.sqrt((aa - vSat) ** 2 + saturationTerm);
  const vDT = rootPositive - rootNegative;
  const dvdtDvds = za * (aa / rootPositive - (aa - vSat) / rootNegative);
  // PSids uses (1 + MXI * vSatFactor²); this bounded subset fixes MXI=0.
  const dvdtDvgt = (vDT - vDS * dvdtDvds)
    / (1 + vSatFactor) / vGT;

  const remaining = vGT - vDT;
  let gds = 2 * remaining;
  let current = vDT * remaining + vGT * vDT;
  let gm = 2 * vDT;
  gm += gds * dvdtDvgt;
  gds *= dvdtDvds;
  gm *= subthresholdSlope;

  const betaScale = params.BETA * (1 + params.LAMBDA * vDS);
  gm *= betaScale;
  gds = params.BETA * params.LAMBDA * current + gds * betaScale;
  current *= betaScale;

  const powerFactor = 1 + params.DELTA * vDS * current;
  current /= powerFactor;
  const derivativeScale = 1 / (powerFactor * powerFactor);
  gm *= derivativeScale;
  gds = gds * derivativeScale - params.DELTA * current * current;

  if (xi < 0 && (!Number.isFinite(current) || !Number.isFinite(gm) || !Number.isFinite(gds))) {
    throw new InvalidCircuitError('JFET2 negative XI channel exceeds finite numeric domain');
  }
  return { current, gm, gds };
}

function stampTwoTerminal(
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
