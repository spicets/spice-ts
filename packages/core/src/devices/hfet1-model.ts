import type { ModelParams } from '../types.js';
import { InvalidCircuitError, UnsupportedModelParameterError } from '../errors.js';
import { DEVICE_GMIN } from './device.js';

export interface HFET1InstanceParams {
  L: number;
  W: number;
  M?: number;
  TEMP?: number;
  DTEMP?: number;
  thermalVoltage?: number;
  effectiveMobility?: number;
  effectiveThreshold?: number;
  effectiveLambda?: number;
}

export interface HFET1Model {
  LEVEL: 5;
  RD: number;
  RS: number;
  /** Intrinsic drain/source resistances inside the channel equations (hfetload.c RDI/RSI). */
  RDI: number;
  RSI: number;
  M: number;
  LAMBDA: number;
  KLAMBDA: number;
  VS: number;
  MU: number;
  KMU: number;
  VTO: number;
  KVTO: number;
  ETA: number;
  EPSI: number;
  DI: number;
  DELTAD: number;
  DELTA: number;
  SIGMA0: number;
  VSIGMA: number;
  VSIGMAT: number;
  JS1S: number;
  JS1D: number;
  JS2S: number;
  JS2D: number;
  M1S: number;
  M1D: number;
  NMAX: number;
}

export interface HFET1Evaluation {
  drainCurrent: number;
  gm: number;
  gds: number;
  gateSourceCurrent: number;
  gateSourceConductance: number;
  gateDrainCurrent: number;
  gateDrainConductance: number;
  capGS: number;
  capGD: number;
}

const MODEL_PARAMETERS = new Set([
  'LEVEL', 'RD', 'RS', 'RDI', 'RSI', 'M', 'LAMBDA', 'VS', 'MU', 'VT0', 'VTO', 'ETA',
  'SIGMA0', 'VSIGMA', 'VSIGMAT', 'JS1S', 'JS1D', 'JS2S', 'JS2D', 'M1S', 'M1D', 'NMAX', 'KMU', 'KVTO', 'KLAMBDA', 'DI', 'DELTAD', 'DELTA', 'EPSI',
]);
const BOLTZMANN = 1.380649e-23;
const CHARGE = 1.602176634e-19;
const EPSILON = 12.244 * 8.85418e-12;
const TEMPERATURE = 300.15;
const THERMAL_VOLTAGE = BOLTZMANN * TEMPERATURE / CHARGE;

export function resolveHFET1Model(model: ModelParams): HFET1Model {
  if (model.type !== 'NHFET') throw new Error(`Unsupported Z-card model type: '${model.type}'`);
  const level = model.params.LEVEL ?? 1;
  if (level !== 5) throw new Error(`Unsupported NHFET model level: ${level}`);
  for (const name of Object.keys(model.params)) {
    if (!MODEL_PARAMETERS.has(name)) {
      throw new UnsupportedModelParameterError('', name,
        `Unsupported NHFET level-5 model parameter: '${name}'; hfettemp.c:71-73,89-91 temperature laws are not ported`,
        { modelName: model.name, model: 'HFET1' });
    }
    if (!Number.isFinite(model.params[name])) {
      throw new InvalidCircuitError(`NHFET level-5 model ${model.name}: ${name} must be finite`);
    }
  }
  if (model.params.VT0 !== undefined && model.params.VTO !== undefined) {
    throw new Error("NHFET level-5 model may specify only one of 'VT0' and 'VTO'");
  }
  const resolved: HFET1Model = {
    LEVEL: 5,
    RD: model.params.RD ?? 0,
    RS: model.params.RS ?? 0,
    RDI: model.params.RDI ?? 0,
    RSI: model.params.RSI ?? 0,
    M: model.params.M ?? 3,
    LAMBDA: model.params.LAMBDA ?? 0.15,
    KLAMBDA: model.params.KLAMBDA ?? 0,
    VS: model.params.VS ?? 1.5e5,
    MU: model.params.MU ?? 0.4,
    KMU: model.params.KMU ?? 0,
    VTO: model.params.VT0 ?? model.params.VTO ?? 0.15,
    KVTO: model.params.KVTO ?? 0,
    ETA: model.params.ETA ?? 1.28,
    EPSI: model.params.EPSI ?? EPSILON,
    DI: model.params.DI ?? 0.04e-6,
    DELTAD: model.params.DELTAD ?? 4.5e-9,
    DELTA: model.params.DELTA ?? 3,
    SIGMA0: model.params.SIGMA0 ?? 0.057,
    VSIGMA: model.params.VSIGMA ?? 0.1,
    VSIGMAT: model.params.VSIGMAT ?? 0.3,
    JS1S: model.params.JS1S ?? 1,
    JS1D: model.params.JS1D ?? 1,
    JS2S: model.params.JS2S ?? 1.15e6,
    JS2D: model.params.JS2D ?? 1.15e6,
    M1S: model.params.M1S ?? 1.32,
    M1D: model.params.M1D ?? 1.32,
    NMAX: model.params.NMAX ?? 2e16,
  };
  if (resolved.JS2S < 0 || resolved.JS2D < 0) {
    throw new InvalidCircuitError('NHFET level-5 JS2S and JS2D must be nonnegative');
  }
  if (resolved.RD < 0 || resolved.RS < 0 || resolved.RDI < 0 || resolved.RSI < 0 || resolved.M <= 0
    || resolved.VS <= 0 || resolved.MU <= 0 || resolved.ETA <= 0
    || resolved.VSIGMA <= 0 || resolved.JS1S < 0 || resolved.JS1D < 0
    || resolved.NMAX <= 0 || resolved.DI < 0) {
    throw new Error('Invalid NHFET level-5 model parameter value');
  }
  if (resolved.EPSI <= 0) {
    throw new InvalidCircuitError('NHFET level-5 EPSI must be positive');
  }
  if (!Number.isFinite(resolved.DI + resolved.DELTAD) || resolved.DI + resolved.DELTAD <= 0
    || !Number.isFinite(CHARGE * resolved.NMAX * resolved.DI / resolved.EPSI)) {
    throw new InvalidCircuitError('NHFET level-5 channel depth derived state must be finite');
  }
  if (resolved.DELTA <= 0 || !Number.isFinite(resolved.DELTA * resolved.DELTA)
    || resolved.DELTA * resolved.DELTA === 0) {
    throw new InvalidCircuitError('NHFET level-5 DELTA squared must be positive and finite');
  }
  return resolved;
}

export function resolveHFET1Instance(params: Record<string, number> = {}): HFET1InstanceParams {
  for (const name of Object.keys(params)) {
    if (name !== 'L' && name !== 'W' && name !== 'M' && name !== 'TEMP' && name !== 'DTEMP') {
      throw new Error(`Unsupported NHFET level-5 instance parameter: '${name}'`);
    }
  }
  const instance = { L: params.L ?? 1e-6, W: params.W ?? 20e-6, M: params.M,
    TEMP: params.TEMP, DTEMP: params.DTEMP };
  if (instance.M !== undefined && (!Number.isFinite(instance.M) || instance.M <= 0)) {
    throw new InvalidCircuitError('NHFET level-5 instance M must be finite and positive');
  }
  if (!Number.isFinite(instance.L) || !Number.isFinite(instance.W) || instance.L <= 0 || instance.W <= 0) {
    throw new InvalidCircuitError('NHFET level-5 instance L and W must be finite and positive');
  }
  if (!Number.isFinite(instance.L * instance.W)) {
    throw new InvalidCircuitError('NHFET level-5 instance L * W must be finite');
  }
  return instance;
}

interface IntrinsicResult {
  drainCurrent: number;
  capGS: number;
  capGD: number;
}

export function hfet1ConductanceScale(instance: HFET1InstanceParams, mobility: number): number {
  const { W, L } = instance;
  const chargeWidth = CHARGE * W;
  const numerator = chargeWidth * mobility;
  const usual = numerator / L;
  if (chargeWidth >= 2 ** -1022 && numerator >= 2 ** -1022 && Number.isFinite(usual) && usual !== 0) return usual;

  const values = [CHARGE, W, mobility, L];
  const exponents = values.map(value => Math.min(1023, Math.floor(Math.log2(value))));
  const mantissas = values.map((value, i) => value / 2 ** exponents[i]);
  let m = mantissas[0] * mantissas[1] * mantissas[2] / mantissas[3];
  let e = exponents[0] + exponents[1] + exponents[2] - exponents[3];
  while (m >= 2) { m /= 2; e++; }
  while (m < 1) { m *= 2; e--; }
  if (e > 1023) return (m * 2 ** 1023) * 2 ** (e - 1023);
  if (e < -1022) return (m * 2 ** -1022) * 2 ** (e + 1022);
  return m * 2 ** e;
}

export function hfet1SaturationScale(model: HFET1Model, instance: HFET1InstanceParams): number {
  const { NMAX, VS } = model;
  const { W } = instance;
  const usual = CHARGE * NMAX * VS * W;
  if (Number.isFinite(usual)) return usual;
  for (const [a, b, c] of [[NMAX, W, VS], [VS, NMAX, W], [VS, W, NMAX], [W, NMAX, VS], [W, VS, NMAX]]) {
    const result = CHARGE * a * b * c;
    if (Number.isFinite(result) && result !== 0) return result;
  }
  return usual;
}

function intrinsic(vGS: number, vDS: number, model: HFET1Model, instance: HFET1InstanceParams): IntrinsicResult {
  if (vDS < 0) {
    // ngspice-47 hfetload.c negates vds for inverse operation and then calls
    // hfeta(..., vds>0 ? vgs : vgd, vds, ...). The condition is evaluated
    // after the negation, so the channel is still evaluated at the external
    // VGS (not VGD) with |VDS|. Reproduce that exactly: only the current sign
    // and the Cgs/Cgd assignment are mirrored.
    const reverse = intrinsic(vGS, -vDS, model, instance);
    return { drainCurrent: -reverse.drainCurrent, capGS: reverse.capGD, capGD: reverse.capGS };
  }

  const { L, W } = instance;
  const vt = instance.thermalVoltage ?? THERMAL_VOLTAGE;
  const di = model.DI;
  const deltad = model.DELTAD;
  const delta = model.DELTA;
  const gamma = 3;
  const rsi = model.RSI;
  const rdi = model.RDI;
  const cf = 0.5 * model.EPSI * W;
  const n0 = model.EPSI * model.ETA * vt / (2 * CHARGE * (di + deltad));
  const mobility = instance.effectiveMobility ?? model.MU;
  const gchi0 = hfet1ConductanceScale(instance, mobility);
  const imax = hfet1SaturationScale(model, instance);
  const vl = model.VS / mobility * L;

  const vgt0 = vGS - (instance.effectiveThreshold ?? model.VTO);
  const sigmaShape = Math.exp(Math.max(-80, Math.min(80, (vgt0 - model.VSIGMAT) / model.VSIGMA)));
  const sigma = model.SIGMA0 / (1 + sigmaShape);
  const vgt = vgt0 + sigma * vDS;
  const u = 0.5 * vgt / vt - 1;
  const t = Math.sqrt(delta * delta + u * u);
  const vgte = vt * (2 + u + t);
  const exponential = Math.exp(Math.max(-80, Math.min(80, vgt / (model.ETA * vt))));
  const nsm = 2 * n0 * Math.log1p(0.5 * exponential);
  if (nsm < 1e-38) return { drainCurrent: 0, capGS: cf, capGD: cf };

  const compression = (nsm / model.NMAX) ** gamma;
  if (!Number.isFinite(compression)) {
    throw new InvalidCircuitError('NHFET level-5 channel carrier compression must be finite');
  }
  const ns = nsm / (1 + compression) ** (1 / gamma);
  const gchi = gchi0 * ns;
  const gch = gchi / (1 + gchi * (rsi + rdi));
  const gchim = gchi0 * nsm;
  const h = Math.sqrt(1 + 2 * gchim * rsi + vgte * vgte / (vl * vl));
  const p = 1 + gchim * rsi + h;
  const isatm = gchim * vgte / p;
  const currentCompression = (isatm / imax) ** gamma;
  const isat = isatm / (1 + currentCompression) ** (1 / gamma);
  const vsate = isat / gch;
  const normalizedDrain = (vDS / vsate) ** model.M;
  const knee = (1 + normalizedDrain) ** (1 / model.M);
  const drainCurrent = gch * vDS * (1 + (instance.effectiveLambda ?? model.LAMBDA) * vDS) / knee;

  const dnsmDvgt = n0 / (model.ETA * vt) / (1 / exponential + 0.5);
  const dnsDnsm = ns / nsm * (1 - compression / (1 + compression));

  const eta1 = 2;
  const d1 = 0.03e-6;
  const vt1 = model.VTO + CHARGE * model.NMAX * di / model.EPSI;
  const cgi = 1 / (d1 / model.EPSI + eta1 * vt * Math.exp(-(vGS - vt1) / (eta1 * vt)));
  const cgc = W * L * (CHARGE * dnsDnsm * dnsmDvgt * (1 - vDS * model.SIGMA0 / model.VSIGMA
    * sigmaShape / ((1 + sigmaShape) ** 2)) + cgi);
  const mcDrain = 3;
  const vdse = vDS * (1 + (vDS / vsate) ** mcDrain) ** (-1 / mcDrain);
  let partition = (vsate - vdse) / (2 * vsate - vdse);
  partition *= partition;
  const twoThirds = 2 / 3;
  const weighting = 1;
  const capGS = cf + 2 * twoThirds * cgc * (1 - partition) / (1 + weighting);
  partition = vsate / (2 * vsate - vdse);
  partition *= partition;
  const capGD = cf + 2 * weighting * twoThirds * cgc * (1 - partition) / (1 + weighting);
  return { drainCurrent, capGS, capGD };
}

export function hfet1LeakageScale(density: number, instance: HFET1InstanceParams): number {
  const value = density * instance.W * instance.L / 2;
  if (Number.isFinite(value)) return value;
  const area = instance.W * instance.L;
  return area === 0
    ? (density * Math.min(instance.W, instance.L)) * (Math.max(instance.W, instance.L) / 2)
    : area < 1 ? density * area / 2 : density * (area / 2);
}

function leakage(voltage: number, density: number, density2: number, m1: number, instance: HFET1InstanceParams, gmin: number): { current: number; conductance: number } {
  const is1 = hfet1LeakageScale(density, instance);
  const is2 = is1 === 0 ? 0 : hfet1LeakageScale(density2, instance);
  const m2 = 6.9;
  const vt1 = (instance.thermalVoltage ?? THERMAL_VOLTAGE) * m1;
  const vt2 = (instance.thermalVoltage ?? THERMAL_VOLTAGE) * m2;
  let current: number;
  let conductance: number;
  if (is1 === 0 || is2 === 0) {
    current = 0;
    conductance = 0;
  } else if (voltage <= -10 * vt1) {
    current = gmin * voltage - is1;
    conductance = gmin;
  } else {
    const resistance = 90;
    const effectiveVoltage = vt1 + vt2;
    const effectiveSaturation = is2 * (is1 / is2) ** (m1 / (m1 + m2));
    const firstArgument = (voltage + resistance * is1) / vt1
      + Math.log(resistance * is1 / vt1);
    const secondArgument = (voltage + resistance * effectiveSaturation) / effectiveVoltage
      + Math.log(resistance * effectiveSaturation / effectiveVoltage);
    const firstApproximation = vt1 * diode(firstArgument) / resistance - is1;
    const secondApproximation = effectiveVoltage * diode(secondArgument) / resistance
      - effectiveSaturation;
    const approximation = firstApproximation * secondApproximation !== 0
      ? 1 / (1 / firstApproximation + 1 / secondApproximation)
      : 0.5 * (firstApproximation + secondApproximation);
    const initialSlope = resistance + vt1 / (approximation + is1)
      + vt2 / (approximation + is2);
    const initialVoltage = resistance * approximation
      + vt1 * Math.log(approximation / is1 + 1)
      + vt2 * Math.log(approximation / is2 + 1);
    current = Math.max(-is1, approximation + (voltage - initialVoltage) / initialSlope) * 0.99999;
    conductance = 1 / (resistance + vt1 / (current + is1) + vt2 / (current + is2));
  }
  const argument = -voltage * 0.04 / (instance.thermalVoltage ?? THERMAL_VOLTAGE);
  const exponential = Math.exp(Math.min(argument, 80));
  const gateResistanceLeakage = 40 * instance.L * instance.W / 2;
  current += gateResistanceLeakage * voltage * exponential;
  conductance += gateResistanceLeakage * exponential * (1 - argument);
  if (!Number.isFinite(current) || !Number.isFinite(conductance)) {
    throw new InvalidCircuitError('NHFET level-5 gate leakage state must be finite');
  }
  return { current, conductance };
}

function diode(value: number): number {
  const exponential = Math.exp(Math.min(value, 80));
  let iterate: number;
  if (value <= -2.303) {
    iterate = exponential * (1 - exponential);
  } else {
    const b = 0.5 * (value + 2.303);
    iterate = value + 2.221 * Math.exp((-2.303 - value) / 6.804)
      - Math.log(b + Math.sqrt(b * b + 0.25 * 1.685 * 1.685));
  }
  const transformed = iterate + Math.log(iterate);
  const residual = value - transformed;
  const denominator = 1 + iterate;
  return iterate * (1 + residual / denominator
    + 0.5 * residual * residual / (denominator ** 3));
}

export function evaluateHFET1(
  vGS: number,
  vDS: number,
  model: HFET1Model,
  instance: HFET1InstanceParams,
  gmin = DEVICE_GMIN,
): HFET1Evaluation {
  const result = intrinsic(vGS, vDS, model, instance);
  const evaluationVGS = vGS;
  const evaluationVDS = Math.abs(vDS);
  const hGS = 1e-6 * Math.max(1, Math.abs(evaluationVGS));
  const hDS = 1e-6 * Math.max(1, evaluationVDS);
  // HFET1 retains the forward-mode gm/gds values after swapping drain and
  // source for inverse operation. Reproduce that model contract rather than
  // differentiating the externally signed current.
  const gm = (intrinsic(evaluationVGS + hGS, evaluationVDS, model, instance).drainCurrent
    - intrinsic(evaluationVGS - hGS, evaluationVDS, model, instance).drainCurrent) / (2 * hGS);
  const gds = (intrinsic(evaluationVGS, evaluationVDS + hDS, model, instance).drainCurrent
    - intrinsic(evaluationVGS, evaluationVDS - hDS, model, instance).drainCurrent) / (2 * hDS);
  const gateSource = leakage(vGS, model.JS1S, model.JS2S, model.M1S, instance, gmin);
  const gateDrain = leakage(vGS - vDS, model.JS1D, model.JS2D, model.M1D, instance, gmin);
  const evaluation = {
    ...result,
    gm,
    gds,
    gateSourceCurrent: gateSource.current,
    gateSourceConductance: gateSource.conductance,
    gateDrainCurrent: gateDrain.current,
    gateDrainConductance: gateDrain.conductance,
  };
  if (!Number.isFinite(result.drainCurrent) || !Number.isFinite(result.capGS) || !Number.isFinite(result.capGD)
    || !Number.isFinite(gm) || !Number.isFinite(gds)
    || !Number.isFinite(gateSource.current) || !Number.isFinite(gateSource.conductance)
    || !Number.isFinite(gateDrain.current) || !Number.isFinite(gateDrain.conductance)) {
    throw new InvalidCircuitError('NHFET level-5 evaluation must be finite');
  }
  return evaluation;
}
