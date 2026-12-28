import { formatNumber } from '../netlist-number.js';
import { parseControlledGain } from './controlled-gain.js';
import { validateBehavioralExpressionSyntax } from './behavioral-expression.js';

/**
 * The polynomial of a SPICE2 `POLY(n)` controlled source, as ngspice-47
 * evaluates it in the XSPICE spice2poly code model
 * (src/xspice/icm/spice2poly/icm_spice2poly/cfunc.mod).
 */

/**
 * Advance `pwrseq` to the exponents of the next product term: a literal port
 * of SPICE 2G6 NXTPWR as spice2poly/cfunc.mod carries it. It orders the terms
 * of a 2-D polynomial a, b, a^2, ab, b^2, a^3, ... and of a 3-D one
 * a, b, c, a^2, ab, ac, b^2, bc, c^2, a^3, ...
 */
export function nextPowers(pwrseq: Int32Array): void {
  const pdim = pwrseq.length;
  const at = (index: number) => pwrseq[index - 1];
  const set = (index: number, value: number) => { pwrseq[index - 1] = value; };
  if (pdim === 1) {
    set(1, at(1) + 1);
    return;
  }
  let k = pdim;
  while (at(k) === 0) {
    k--;
    if (k === 0) {
      set(1, at(1) + 1);
      return;
    }
  }
  if (k !== pdim) {
    set(k, at(k) - 1);
    set(k + 1, at(k + 1) + 1);
    return;
  }
  let lowerNonZero = false;
  for (let i = 1; i <= k - 1; i++) {
    if (at(i) !== 0) {
      lowerNonZero = true;
      break;
    }
  }
  if (!lowerNonZero) {
    set(1, at(pdim) + 1);
    set(pdim, 0);
    return;
  }
  let psum = 1;
  k = pdim;
  while (at(k - 1) < 1) {
    psum += at(k);
    set(k, 0);
    k--;
  }
  set(k, at(k) + psum);
  set(k - 1, at(k - 1) - 1);
}

export function polyMultiplier(multiplier: string | undefined, fail: (message: string) => never): string | undefined {
  if (multiplier === '') return fail('empty multiplier');
  if (multiplier === undefined || !/^[+-]?(?:\d|\.\d)/.test(multiplier)) return multiplier;
  const numeric = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?[a-z]*/i.exec(multiplier)?.[0] ?? '';
  const signedDNative = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)d[+-]\d+[a-z]*$/i.test(multiplier);
  if (!signedDNative && /^[+*/^?<>=!&|~-]/.test(multiplier.slice(numeric.length))) {
    if (/\{[^{}]+\}|'[^']+'/.test(multiplier)) return multiplier;
    try {
      validateBehavioralExpressionSyntax(multiplier);
      return multiplier;
    } catch { /* Native numeric tails can contain ignored punctuation. */ }
  }
  const nativeText = multiplier.replace(/^([+-]?(?:\d+(?:\.\d*)?|\.\d+))d(?=[+-])/i, '$1');
  const value = parseControlledGain(nativeText);
  if (!Number.isFinite(value)) return fail(`invalid multiplier '${multiplier}'`);
  return formatNumber(value);
}

const MAX_POLY_EXPRESSION_LENGTH = 100_000;
// Compact expressions can repeat long control names without increasing evaluation work.
const MAX_COMPACT_POLY_EXPRESSION_LENGTH = 1_000_000;
const MAX_POLY_MULTIPLICATIONS = 1_700_000;

/**
 * The B-source expression of `coef[0] + sum coef[i] * prod inputs[j]**e_ij`
 * with the exponents from {@link nextPowers}, scaled by `multiplier` when
 * given. It keeps spice2poly's evaluation order: each product multiplies the
 * inputs' powers left to right, each power by repeated multiplication
 * (`(x*x)*(y*y)`, as evterm), multiplied by its
 * coefficient, and added to the running sum left to right. Terms beyond the
 * given coefficients are absent (zero), as in spice2poly. Returns undefined
 * before constructing a term that would exceed the expression length limit.
 */
export function polyExpression(inputs: readonly string[], coefficients: readonly string[], multiplier?: string): string | undefined {
  const exponents = new Int32Array(inputs.length);
  let sum = `(${coefficients[0]})`;
  const overhead = multiplier === undefined ? 0 : multiplier.length + 5;
  if (sum.length + overhead > MAX_POLY_EXPRESSION_LENGTH) return undefined;
  for (let i = 1; i < coefficients.length; i++) {
    nextPowers(exponents);
    let termLength = coefficients[i].length + 4;
    let factors = 0;
    exponents.forEach((exponent, j) => {
      if (exponent > 0) {
        termLength += exponent * inputs[j].length + 3 * (exponent - 1);
        factors++;
      }
    });
    termLength += 3 * (factors - 1);
    if (sum.length + termLength + overhead > MAX_POLY_EXPRESSION_LENGTH) return undefined;
    const powers: string[] = [];
    exponents.forEach((exponent, j) => {
      if (exponent > 0) powers.push(Array(exponent).fill(inputs[j]).reduce((left, x) => `(${left}*${x})`));
    });
    const product = powers.reduce((left, power) => `(${left}*${power})`);
    sum += `+(${coefficients[i]})*${product}`;
  }
  return multiplier === undefined ? sum : `(${sum})*(${multiplier})`;
}

/** Compact fallback retaining repeated-multiplication evaluation order. */
export function compactPolyExpression(inputs: readonly string[], coefficients: readonly string[], multiplier?: string): string | undefined {
  const exponents = new Int32Array(inputs.length);
  const terms = [`(${coefficients[0]})`];
  let length = terms[0].length + (multiplier === undefined ? 0 : multiplier.length + 5);
  if (length > MAX_COMPACT_POLY_EXPRESSION_LENGTH) return undefined;
  let operations = 0;
  for (let i = 1; i < coefficients.length; i++) {
    nextPowers(exponents);
    let termLength = coefficients[i].length + 4;
    let factors = 0;
    exponents.forEach((exponent, j) => {
      operations += exponent;
      if (exponent > 0) {
        factors++;
        termLength += inputs[j].length;
        if (exponent > 1) termLength += 'spice2poly_repeat(,)'.length + String(exponent).length;
      }
    });
    termLength += 3 * (factors - 1);
    length += termLength;
    if (operations > MAX_POLY_MULTIPLICATIONS || length > MAX_COMPACT_POLY_EXPRESSION_LENGTH) return undefined;
    const powers: string[] = [];
    exponents.forEach((exponent, j) => {
      if (exponent === 1) powers.push(inputs[j]);
      else if (exponent > 1) powers.push(`spice2poly_repeat(${inputs[j]},${exponent})`);
    });
    const product = powers.reduce((left, power) => `(${left}*${power})`);
    const term = `+(${coefficients[i]})*${product}`;
    terms.push(term);
  }
  const sum = terms.join('');
  return multiplier === undefined ? sum : `(${sum})*(${multiplier})`;
}
