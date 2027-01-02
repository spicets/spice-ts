import { describe, expect, it } from 'vitest';
import { computeCplCoefficients, CplSetup, cplMatricesFromUpperTriangles, type CplMatrices } from './cpl.js';

const valid = (): CplMatrices => ({
  R: [[0.5, 0.0001], [0.0001, 0.5]],
  L: [[247.3e-9, 31.65e-9], [31.65e-9, 247.3e-9]],
  G: [[0, 0], [0, 0]],
  C: [[31.4e-12, -2.45e-12], [-2.45e-12, 31.4e-12]],
});

const routes = [
  ['constructor', (m: CplMatrices, length: number) => new CplSetup(m, length)],
  ['coefficients', (m: CplMatrices, length: number) => computeCplCoefficients(m, length)],
] as const;

function rejects(run: () => unknown): void {
  expect(run).toThrow(expect.objectContaining({ code: 'INVALID_CIRCUIT' }));
}

describe.each(routes)('CPL %s input validation', (_name, run) => {
  it('rejects empty matrices', () => {
    rejects(() => run({ R: [], L: [], G: [], C: [] }, 1));
  });

  it.each(['R', 'L', 'G', 'C'] as const)('rejects malformed %s dimensions', name => {
    for (const matrix of [[], [[1]], [[1, 2]], [[1, 2], [3]], [[1, 2], undefined]]) {
      rejects(() => run({ ...valid(), [name]: matrix } as CplMatrices, 1));
    }
  });

  it.each(['R', 'L', 'G', 'C'] as const)('rejects nonfinite %s cells', name => {
    for (const value of [NaN, Infinity, -Infinity]) {
      const matrices = valid();
      const matrix = matrices[name].map(row => [...row]);
      matrix[1][0] = value;
      rejects(() => run({ ...matrices, [name]: matrix }, 1));
    }
  });

  it('rejects missing matrix rows and cells', () => {
    const missingRow = Array(2) as number[][];
    missingRow[0] = [1, 2];
    const missingCell = [[1, 2], new Array<number>(2)];
    for (const matrix of [missingRow, missingCell]) {
      rejects(() => run({ ...valid(), L: matrix }, 1));
    }
  });

  it.each([NaN, Infinity, -Infinity])('rejects nonfinite length %s', length => {
    rejects(() => run(valid(), length));
  });
});

describe('CPL upper triangle dimensions', () => {
  it.each([0, -1, 0.5, NaN, Infinity, -Infinity])('rejects line count %s', lines => {
    rejects(() => cplMatricesFromUpperTriangles(lines, { R: [], L: [], G: [], C: [] }));
  });
});
