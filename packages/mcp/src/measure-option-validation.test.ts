import { describe, expect, it } from 'vitest';
import { measureResult } from './measure.js';

const result = { status: 'complete' as const, analyses: [{ type: 'dc' as const, analysisIndex: 0, axis: { name: 'V1', unit: 'V' as const, values: [0, 1, 2] }, voltagesV: { out: [0, 1, 2] }, currentsA: {} }] };

describe('measurement option validation', () => {
  it.each([
    { kind: 'min', at: 1 }, { kind: 'min', value: 1 }, { kind: 'min', edge: 'rising' },
    { kind: 'at', at: 1, value: 1 }, { kind: 'at', at: 1, edge: 'rising' },
  ])('rejects ignored options in $kind', spec => {
    expect(measureResult(result, [{ analysis: 0, signal: 'v(out)', ...spec }]).measurements[0]).toMatchObject({ error: { code: 'INVALID_MEASUREMENT' } });
  });
});
