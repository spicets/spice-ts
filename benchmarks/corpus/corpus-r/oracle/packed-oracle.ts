import type { PackedExecution } from '../../corpus-f/packed.js';

type EncodedAnalysis = Omit<PackedExecution['analyses'][number], 'grid' | 'secondaryGrid' | 'signals'> & {
  grid: number[];
  secondaryGrid?: number[];
  signals: Record<string, { re: number[]; im?: number[] }>;
};
export type EncodedExecution = Omit<PackedExecution, 'analyses'> & { analyses: EncodedAnalysis[] };

export function encodeExecution(execution: PackedExecution): EncodedExecution {
  return { ...execution, analyses: execution.analyses.map(({ grid, secondaryGrid, signals, ...a }) => ({
    ...a, grid: Array.from(grid),
    ...(secondaryGrid ? { secondaryGrid: Array.from(secondaryGrid) } : {}),
    signals: Object.fromEntries(Object.entries(signals).map(([name, signal]) => [name, {
      re: Array.from(signal.re), ...(signal.im ? { im: Array.from(signal.im) } : {}),
    }])),
  })) };
}

export function decodeExecution(execution: EncodedExecution): PackedExecution {
  return { ...execution, analyses: execution.analyses.map(({ grid, secondaryGrid, signals, ...a }) => ({
    ...a, grid: Float64Array.from(grid),
    ...(secondaryGrid ? { secondaryGrid: Float64Array.from(secondaryGrid) } : {}),
    signals: Object.fromEntries(Object.entries(signals).map(([name, signal]) => [name, {
      re: Float64Array.from(signal.re), ...(signal.im ? { im: Float64Array.from(signal.im) } : {}),
    }])),
  })) };
}
