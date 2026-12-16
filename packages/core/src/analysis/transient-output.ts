import { TransientResult } from '../results.js';
import type { TransientAnalysis } from '../types.js';

interface OutputPoint { time: number; fraction: number }

/** Output-only state. Never feeds the accepted-point driver or its breakpoints. */
class OutputGridState {
  private next: number;
  private previous = 0;
  time = 0;
  fraction = 0;

  constructor(private readonly analysis: TransientAnalysis) {
    this.next = (analysis.startTime ?? 0) + analysis.timestep;
  }

  evaluate(time: number): boolean {
    // ngspice-47 src/frontend/outitf.c:1506-1544,1653-1699:
    // origin = TSTART + TSTEP; retain exact TSTART/TSTOP, not breakpoints.
    // Emit at most ONE grid point per accepted point, even with TMAX > TSTEP.
    // Repeated addition (not index*TSTEP) preserves the oracle's roundoff.
    let emitted = true;
    if (time === (this.analysis.startTime ?? 0) || time >= this.analysis.stopTime) {
      this.time = time;
      this.fraction = 1;
    } else if (time >= this.next) {
      this.time = this.next;
      this.fraction = time === this.next ? 1 : (this.next - this.previous) / (time - this.previous);
      this.next += this.analysis.timestep;
    } else {
      emitted = false;
    }
    // outitf.c:1731-1746,1776 keeps the last ACCEPTED value/time, even
    // when that point was discarded; never interpolate from a saved grid value.
    this.previous = time;
    return emitted;
  }
}

export class TransientOutputGrid {
  private readonly state: OutputGridState;

  constructor(analysis: TransientAnalysis) {
    this.state = new OutputGridState(analysis);
  }

  accept(time: number): OutputPoint | undefined {
    return this.state.evaluate(time) ? { time: this.state.time, fraction: this.state.fraction } : undefined;
  }
}

export function interpolateOutputValue(previous: number, current: number, fraction: number): number {
  return fraction === 1 ? current : previous + fraction * (current - previous);
}

/** Both raw-file and in-memory plots use INTERP (outitf.c:664-677), so
 * callers must transform before exposing vectors to .meas or .control. */
export function interpolateTransientOutput(result: TransientResult, analysis: TransientAnalysis): TransientResult {
  const grid = new OutputGridState(analysis);
  const indices: number[] = [];
  const times: number[] = [];
  const fractions: number[] = [];
  result.time.forEach((time, index) => {
    if (grid.evaluate(time)) {
      indices.push(index);
      times.push(grid.time);
      fractions.push(grid.fraction);
    }
  });
  const resample = (values: ArrayLike<number>): number[] => indices.map((index, i) =>
    interpolateOutputValue(index === 0 ? 0 : values[index - 1], values[index], fractions[i]));
  return new TransientResult(
    // Detach the retained output from the writable planning buffer.
    times.map(time => time),
    new Map([...result.voltages].map(([name, values]) => [name, resample(values)])),
    new Map([...result.currents].map(([name, values]) => [name, resample(values)])),
    result.digitalNodes,
    new Map([...result.deviceVectors].map(([name, values]) => {
      const output = new Float64Array(indices.length);
      for (let i = 0; i < indices.length; i++) {
        const index = indices[i];
        output[i] = interpolateOutputValue(index === 0 ? 0 : values[index - 1], values[index], fractions[i]);
      }
      return [name, output];
    })),
  );
}