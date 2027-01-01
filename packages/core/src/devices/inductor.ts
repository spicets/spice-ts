import { InvalidCircuitError } from '../errors.js';
import type { DeviceModel, StampContext } from './device.js';

export class Inductor implements DeviceModel {
  readonly branches: number[];
  readonly isNonlinear = false;
  private _inductance!: number;

  constructor(
    readonly name: string,
    readonly nodes: number[],
    readonly branchIndex: number,
    inductance: number,
    readonly ic?: number,
    /** One element's inductance before the instance m (ngspice INDinduct). */
    readonly unitInductance: number = inductance,
    /** Instance parallel multiplier `m` (ngspice INDm), already folded into `inductance`. */
    readonly multiplier: number = 1,
    /** Instance `SCALE` factor (ngspice INDscale), already folded into both values. */
    readonly scale: number = 1,
  ) {
    if (ic !== undefined && !Number.isFinite(ic)) {
      throw new InvalidCircuitError(`Inductor '${name}' initial condition must be finite (got ${ic})`);
    }
    this.inductance = inductance;
    this.branches = [branchIndex];
  }

  get inductance(): number {
    return this._inductance;
  }

  set inductance(value: number) {
    if (!Number.isFinite(value)) {
      throw new InvalidCircuitError(`Inductor '${this.name}' inductance must be finite (got ${value})`);
    }
    this._inductance = value;
  }

  setParameter(value: number): void {
    this.inductance = value;
  }

  getParameter(): number {
    return this.inductance;
  }

  stamp(ctx: StampContext): void {
    const [nPlus, nMinus] = this.nodes;
    const bi = ctx.numNodes + this.branchIndex;

    // KCL: branch current enters positive node, leaves negative
    if (nPlus >= 0) ctx.stampG(nPlus, bi, 1);
    if (nMinus >= 0) ctx.stampG(nMinus, bi, -1);

    // Branch equation: V(+) - V(-) = L * dI/dt
    // For DC (static stamp): V(+) - V(-) = 0 (short circuit)
    if (nPlus >= 0) ctx.stampG(bi, nPlus, 1);
    if (nMinus >= 0) ctx.stampG(bi, nMinus, -1);
  }

  stampDynamic(ctx: StampContext): void {
    const bi = ctx.numNodes + this.branchIndex;
    // Branch equation dynamic part: -L * dI/dt term
    ctx.stampC(bi, bi, -this.inductance);
  }
}
