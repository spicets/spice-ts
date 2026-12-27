import type { PackedExecution } from '../../corpus-f/packed.js';

type EncodedAnalysis = Omit<PackedExecution['analyses'][number], 'grid' | 'secondaryGrid' | 'signals'> & {
  grid: number[];
  secondaryGrid?: number[];
  signals: Record<string, { re: number[]; im?: number[] }>;
};
export type EncodedExecution = Omit<PackedExecution, 'analyses'> & { analyses: EncodedAnalysis[] };

export function encodeExecution(execution: PackedExecution): EncodedExecution {
  return { ...execution, analyses: execution.analyses.map(a => ({
    ...a, grid: Array.from(a.grid),
    ...(a.secondaryGrid ? { secondaryGrid: Array.from(a.secondaryGrid) } : {}),
    signals: Object.fromEntries(Object.entries(a.signals).map(([name, signal]) => [name, {
      re: Array.from(signal.re), ...(signal.im ? { im: Array.from(signal.im) } : {}),
    }])),
  })) };
}

export function decodeExecution(execution: EncodedExecution): PackedExecution {
  return { ...execution, analyses: execution.analyses.map(a => ({
    ...a, grid: Float64Array.from(a.grid),
    ...(a.secondaryGrid ? { secondaryGrid: Float64Array.from(a.secondaryGrid) } : {}),
    signals: Object.fromEntries(Object.entries(a.signals).map(([name, signal]) => [name, {
      re: Float64Array.from(signal.re), ...(signal.im ? { im: Float64Array.from(signal.im) } : {}),
    }])),
  })) };
}
