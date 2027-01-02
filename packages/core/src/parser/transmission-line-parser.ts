import { ParseError } from '../errors.js';
import { parseUrcParams } from '../devices/urc.js';
import type { ModelParams } from '../types.js';
import { accumulateDigits, parseNumber } from './tokenizer.js';
import type { TransmissionLineInitialConditions } from '../devices/transmission-line.js';

export interface ParsedTransmissionLine {
  impedance: number;
  delay: number;
  initialConditions?: TransmissionLineInitialConditions;
  relativeTolerance?: number;
  absoluteTolerance?: number;
}

export interface ParsedLossyTransmissionLine {
  modelName: string;
  initialConditions?: TransmissionLineInitialConditions;
}

const LTRA_NUMERIC_PARAMETERS = new Set([
  'R', 'L', 'G', 'C', 'LEN', 'REL', 'ABS', 'COMPACTREL', 'COMPACTABS',
]);
const LTRA_FLAG_PARAMETERS = new Set([
  'STEPLIMIT', 'NOSTEPLIMIT', 'NOCONTROL', 'NOPRINT', 'QUADINTERP',
  'LININTERP', 'MIXEDINTERP', 'TRUNCNR', 'TRUNCDONTCUT',
]);

/** Parse the bounded O-card: four nodes and one LTRA model name. */
export function parseLossyTransmissionLine(
  tokens: string[],
  lineNumber: number,
): ParsedLossyTransmissionLine {
  if (tokens.length < 6) {
    throw new ParseError(
      "Unsupported LTRA O-card; expected 'Oname p1+ p1- p2+ p2- model' without instance parameters",
      lineNumber,
      tokens.join(' '),
    );
  }

  if (tokens.length === 6) return { modelName: tokens[5] };
  for (let i = 6; i < tokens.length;) {
    if (!/^IC(?:=|$)/i.test(tokens[i])) {
      throw new ParseError(`Unsupported LTRA instance parameter '${tokens[i]}'`, lineNumber, tokens.join(' '));
    }
    i++;
    while (i < tokens.length && !/^IC(?:=|$)/i.test(tokens[i]) && !tokens[i].includes('=')) {
      if (/^(?:Z0|ZO|TD|F|NL|REL|ABS)$/i.test(tokens[i])) {
        throw new ParseError(`Unsupported LTRA instance parameter '${tokens[i]}'`, lineNumber, tokens.join(' '));
      }
      i++;
    }
  }
  try {
    const parsed = parseTransmissionLine([...tokens.slice(0, 5), 'Z0=1', 'TD=1', ...tokens.slice(6)], lineNumber);
    return { modelName: tokens[5], initialConditions: parsed.initialConditions };
  } catch {
    throw new ParseError('Invalid LTRA IC; expected one to four finite values', lineNumber, tokens.join(' '));
  }
}

/** Parse and validate the benchmark-bounded RLC LTRA model card. */
export function parseLtraModelCard(tokens: string[], lineNumber: number): ModelParams {
  const params: Record<string, number> = {};
  // LTRA model IF_REAL values use INPevaluate, not passive-value RKM.
  const modelNumber = (token: string): number => {
    const match = /^([+-]?)(\d*)(?:\.(\d*))?(?:[ed]([+-]?\d*))?(meg|mil|[tgkmunpfa])?/i.exec(token);
    if (!match || (!match[2] && !match[3]) || !/^[a-z0-9\u0080-\uffff]*$/i.test(token.slice(match[0].length))) {
      return parseNumber(token);
    }
    const [, sign, integer, fraction = '', exponent, scale] = match;
    if (exponent === '+' || exponent === '-') throw new Error('Invalid LTRA model exponent');
    let mantissa = accumulateDigits(accumulateDigits(0, integer), fraction);
    const scales: Record<string, number> = { t: 12, g: 9, meg: 6, k: 3, m: -3, u: -6, n: -9, p: -12, f: -15, a: -18, mil: -6 };
    const suffix = scale?.toLowerCase();
    if (suffix === 'mil') mantissa *= 25.4;
    const power = -fraction.length + (Number(exponent) || 0) + (suffix ? scales[suffix] : 0);
    return (sign === '-' ? -1 : 1) * mantissa * Number(`1e${power}`);
  };
  for (let i = 3; i < tokens.length; i++) {
    const token = tokens[i];
    if (token === '(' || token === ')') continue;
    const separator = token.indexOf('=');
    const key = (separator < 0 ? token : token.slice(0, separator)).toUpperCase();
    if (LTRA_FLAG_PARAMETERS.has(key)) {
      // ngspice ltrampar.c selectors act on presence, including flag=0.
      if (separator >= 0) {
        try {
          parseNumber(token.slice(separator + 1));
        } catch {
          throw new ParseError(`Invalid LTRA model selector value: '${token}'`, lineNumber, tokens.join(' '));
        }
      }
      const selectors = key === 'STEPLIMIT' || key === 'NOSTEPLIMIT'
        ? ['STEPLIMIT', 'NOSTEPLIMIT']
        : ['LININTERP', 'QUADINTERP', 'MIXEDINTERP'].includes(key)
          ? ['LININTERP', 'QUADINTERP', 'MIXEDINTERP'] : [];
      for (const selector of selectors) delete params[selector];
      params[key] = 1;
      continue;
    }
    if (!LTRA_NUMERIC_PARAMETERS.has(key)) {
      throw new ParseError(`Unsupported LTRA model parameter: '${token}'`, lineNumber, tokens.join(' '));
    }
    const value = separator < 0 ? tokens[++i] : token.slice(separator + 1);
    if (!value || value === '(' || value === ')') {
      throw new ParseError(`Missing value for LTRA model parameter: '${key}'`, lineNumber, tokens.join(' '));
    }
    try {
      const parsed = modelNumber(value);
      if (!Number.isFinite(parsed)) throw new Error('Nonfinite LTRA model parameter');
      if (key === 'ABS' && parsed < 0) throw new Error('Negative LTRA ABS');
      params[key] = parsed;
    } catch {
      throw new ParseError(`Invalid value '${value}' for LTRA model parameter: '${key}'`, lineNumber, tokens.join(' '));
    }
  }
  return { name: tokens[1], type: 'LTRA', params };
}

/** Parse lossless T-card delay as TD or electrical length NL/F. */
export function parseTransmissionLine(
  tokens: string[],
  lineNumber: number,
): ParsedTransmissionLine {
  if (tokens.length < 6) {
    throw new ParseError(
      "Unsupported lossless transmission line form; expected 'Tname p1+ p1- p2+ p2- Z0=value [TD=value | F=value NL=value]'",
      lineNumber,
      tokens.join(' '),
    );
  }

  // TRA instance values use INPevaluate, not the tokenizer's embedded RKM form.
  const parseValue = (text: string): number => {
    const match = /^([+-]?)(\d*)(?:\.(\d*))?(?:[ed]([+-]?\d*))?(meg|mil|[tgkmunpfa])?/i.exec(text);
    if (!match || (!match[2] && !match[3]) || !/^[a-z0-9\u0080-\uffff]*$/i.test(text.slice(match[0].length))) {
      return parseNumber(text);
    }
    const [, sign, integer, fraction = '', exponent, scale] = match;
    let mantissa = accumulateDigits(accumulateDigits(0, integer), fraction);
    const scales: Record<string, number> = { t: 12, g: 9, meg: 6, k: 3, m: -3, u: -6, n: -9, p: -12, f: -15, a: -18, mil: -6 };
    const suffix = scale?.toLowerCase();
    if (suffix === 'mil') mantissa *= 25.4;
    const power = -fraction.length + (Number(exponent) || 0) + (suffix ? scales[suffix] : 0);
    return (sign === '-' ? -1 : 1) * mantissa * Number(`1e${power}`);
  };
  const params = new Map<string, number>();
  let initialConditions: TransmissionLineInitialConditions | undefined;
  for (let index = 5; index < tokens.length; index++) {
    const token = tokens[index];
    const separator = token.indexOf('=');
    const spelling = (separator > 0 ? token.slice(0, separator) : token).toUpperCase();
    const key = spelling === 'ZO' ? 'Z0' : spelling;
    if (key === 'IC') {
      const values = separator > 0 ? [token.slice(separator + 1)] : [];
      while (index + 1 < tokens.length && !tokens[index + 1].includes('=')
        && !/^(?:Z0|ZO|TD|F|NL|IC|REL|ABS)$/i.test(tokens[index + 1])) values.push(tokens[++index]);
      if (values.length === 0 || values.length > 4 || values.some(value => value === '')) {
        throw new ParseError('Lossless transmission line IC requires one to four values V1,I1,V2,I2', lineNumber, tokens.join(' '));
      }
      const parsed = values.map(value => parseValue(value));
      if (parsed.some(value => !Number.isFinite(value))) {
        throw new ParseError('Lossless transmission line IC values must be finite', lineNumber, tokens.join(' '));
      }
      // ngspice updates only supplied components; omitted components retain prior values.
      initialConditions = [parsed[0], parsed[1] ?? initialConditions?.[1] ?? 0,
        parsed[2] ?? initialConditions?.[2] ?? 0, parsed[3] ?? initialConditions?.[3] ?? 0];
      continue;
    }
    // ngspice-47 applies each scalar assignment in order; the last value wins.
    if (!['Z0', 'TD', 'F', 'NL', 'REL', 'ABS'].includes(key)) {
      throw new ParseError(
        'Unsupported lossless transmission line parameter; only Z0/ZO, TD, F, NL, IC, REL and ABS are supported',
        lineNumber,
        tokens.join(' '),
      );
    }
    const valueText = separator > 0 ? token.slice(separator + 1) : tokens[++index];
    if (!valueText || /^(?:Z0|ZO|TD|F|NL|IC|REL|ABS)(?:=|$)/i.test(valueText)) {
      throw new ParseError(`Missing value for lossless transmission line parameter '${spelling}'`, lineNumber, tokens.join(' '));
    }
    let value: number;
    try {
      value = parseValue(valueText);
    } catch (error) {
      if (separator > 0) throw error;
      throw new ParseError(`Invalid value '${valueText}' for lossless transmission line parameter '${spelling}'`, lineNumber, tokens.join(' '));
    }
    if (!Number.isFinite(value)) {
      throw new ParseError('Lossless transmission line parameters must be finite', lineNumber, tokens.join(' '));
    }
    params.set(key, value);
  }

  const impedance = params.get('Z0');
  // ngspice-47 trasetup.c defaults F=1GHz and NL=.25; tratemp.c
  // computes NL/F only when TD was not explicitly given, regardless of order.
  const delay = params.get('TD') ?? (params.get('NL') ?? 0.25) / (params.get('F') ?? 1e9);
  if (
    impedance === undefined
    || delay === undefined
    || !Number.isFinite(impedance)
    || !Number.isFinite(delay)
    || impedance <= 0
    || delay <= 0
  ) {
    throw new ParseError(
      'Lossless transmission line requires positive Z0 and TD values',
      lineNumber,
      tokens.join(' '),
    );
  }

  return { impedance, delay, initialConditions, relativeTolerance: params.get('REL'), absoluteTolerance: params.get('ABS') };
}

/** A parsed Y-element (ngspice TXL single lossy line). */
export interface ParsedTxlLine {
  /** Signal nodes of the two ports; ngspice ignores the reference nodes. */
  input: string;
  output: string;
  modelName: string;
  /** Instance `len` override of the model length. */
  length?: number;
}

/** A parsed P-element (ngspice CPL coupled multiconductor lossy lines). */
export interface ParsedCplLines {
  /** Signal nodes of the input side, one per conductor. */
  inputs: string[];
  /** Signal nodes of the output side, one per conductor. */
  outputs: string[];
  modelName: string;
  /** Instance `len`/`length` override of the model length. */
  length?: number;
}

/** ngspice CPL keeps per-instance history in fixed arrays of this many lines (swec.h). */
export const MAX_CPL_LINES = 8;

function isLengthKeyword(token: string, keywords: readonly string[]): boolean {
  const lower = token.toLowerCase();
  return keywords.some(keyword => lower === keyword || lower.startsWith(`${keyword}=`));
}

// TXL/CPL instance lengths and CPL model values use INPevaluate, not RKM.
function parseSwecNumber(token: string): number {
  const match = /^([+-]?)(\d*)(?:\.(\d*))?(?:[ed]([+-]?\d+))?(meg|mil|[tgkmunpfa])?/i.exec(token);
  if (!match || (!match[2] && !match[3]) || !/^[a-z0-9\u0080-\uffff]*$/i.test(token.slice(match[0].length))) {
    return parseNumber(token);
  }
  const [, sign, integer, fraction = '', exponent, scale] = match;
  let mantissa = accumulateDigits(accumulateDigits(0, integer), fraction);
  const scales: Record<string, number> = { t: 12, g: 9, meg: 6, k: 3, m: -3, u: -6, n: -9, p: -12, f: -15, a: -18, mil: -6 };
  const suffix = scale?.toLowerCase();
  if (suffix === 'mil') mantissa *= 25.4;
  const power = -fraction.length + (Number(exponent) || 0) + (suffix ? scales[suffix] : 0);
  return (sign === '-' ? -1 : 1) * mantissa * Number(`1e${power}`);
}

/**
 * ngspice reads an instance length as `len value` or `len=value` directly
 * after the model name and ignores anything else on the card.
 */
function parseInstanceLength(
  tokens: string[],
  index: number,
  keywords: readonly string[],
  lineNumber: number,
): number | undefined {
  const token = tokens[index];
  if (token === undefined || !isLengthKeyword(token, keywords)) return undefined;
  const separator = token.indexOf('=');
  const text = separator >= 0 ? token.slice(separator + 1) : tokens[index + 1];
  if (text === undefined || text === '') {
    throw new ParseError('Transmission-line length keyword has no value', lineNumber, tokens.join(' '));
  }
  const value = parseSwecNumber(text);
  if (!Number.isFinite(value)) {
    throw new ParseError(`Transmission-line length must be finite, got '${text}'`, lineNumber, tokens.join(' '));
  }
  return value;
}

/**
 * Parse `Yname n1 ref1 n2 ref2 model [len=value]` (ngspice inp2y.c). As in
 * ngspice, both ports are referenced to ground and the reference node tokens
 * are not connected to the line.
 */
export function parseTxlLine(tokens: string[], lineNumber: number): ParsedTxlLine {
  if (tokens.length < 6) {
    throw new ParseError(
      "TXL Y-card requires 'Yname n1 ref1 n2 ref2 model [len=value]'",
      lineNumber,
      tokens.join(' '),
    );
  }
  return {
    input: tokens[1],
    output: tokens[3],
    modelName: tokens[5],
    length: parseInstanceLength(tokens, 6, ['len'], lineNumber),
  };
}

/**
 * Parse `Pname in1 .. inN ref1 out1 .. outN ref2 model [len=value]`
 * (ngspice inp2p.c): the conductor count follows from the tokens before an
 * optional `len`/`length` keyword. The reference nodes are not connected.
 */
export function parseCplLines(tokens: string[], lineNumber: number): ParsedCplLines {
  let count = 0;
  while (1 + count < tokens.length && !isLengthKeyword(tokens[1 + count], ['length', 'len'])) count++;
  const lines = Math.floor((count - 2) / 2);
  if (count < 5 || count % 2 === 0) {
    throw new ParseError(
      "CPL P-card requires 'Pname in1..inN ref1 out1..outN ref2 model [len=value]'",
      lineNumber,
      tokens.join(' '),
    );
  }
  if (lines > MAX_CPL_LINES) {
    throw new ParseError(
      `CPL P-card couples ${lines} lines; ngspice-47 supports at most ${MAX_CPL_LINES}`,
      lineNumber,
      tokens.join(' '),
    );
  }
  const inputs = tokens.slice(1, 1 + lines);
  const outputs = tokens.slice(2 + lines, 2 + 2 * lines);
  return {
    inputs,
    outputs,
    modelName: tokens[3 + 2 * lines],
    length: parseInstanceLength(tokens, 4 + 2 * lines, ['length', 'len'], lineNumber),
  };
}

const CPL_MATRIX_PARAMETERS = new Set(['R', 'L', 'G', 'C']);

/** Model-parameter key of element `index` of a CPL upper-triangular matrix. */
export function cplMatrixKey(name: string, index: number): string {
  return `${name}[${index}]`;
}

/**
 * Parse `.model name CPL R=r11 r12 .. rNN L=.. G=.. C=.. length=..`: each
 * matrix is given as its upper triangle, row by row (ngspice IF_REALVEC).
 * Element k of matrix X is stored as parameter `X[k]`.
 */
export function parseCplModelCard(tokens: string[], lineNumber: number): ModelParams {
  const params: Record<string, number> = {};
  const counts = new Map<string, number>();
  let current: string | undefined;
  const fields = tokens.slice(3).filter(token => token !== '(' && token !== ')');
  for (let i = 0; i < fields.length; i++) {
    const token = fields[i];
    const separator = token.indexOf('=');
    const key = (separator < 0 ? token : token.slice(0, separator)).toUpperCase();
    if (separator < 0 && !CPL_MATRIX_PARAMETERS.has(key) && key !== 'LENGTH') {
      if (current === undefined && (key === 'CPL' || key === 'TXL')) continue;
      if (current === undefined) {
        throw new ParseError(`Unsupported CPL model parameter: '${token}'`, lineNumber, tokens.join(' '));
      }
      const index = counts.get(current)!;
      params[cplMatrixKey(current, index)] = parseCplNumber(token, lineNumber, tokens);
      counts.set(current, index + 1);
      continue;
    }
    const value = separator < 0 ? fields[++i] ?? '' : token.slice(separator + 1);
    if (key === 'LENGTH') {
      params.LENGTH = parseCplNumber(value, lineNumber, tokens);
      current = undefined;
      continue;
    }
    if (!CPL_MATRIX_PARAMETERS.has(key)) {
      throw new ParseError(`Unsupported CPL model parameter: '${token}'`, lineNumber, tokens.join(' '));
    }
    for (const existing of Object.keys(params)) {
      if (existing.startsWith(`${key}[`)) delete params[existing];
    }
    current = key;
    counts.set(key, 0);
    if (value !== '' || separator < 0) {
      params[cplMatrixKey(key, 0)] = parseCplNumber(value, lineNumber, tokens);
      counts.set(key, 1);
    }
  }
  return { name: tokens[1], type: 'CPL', params };
}

function parseCplNumber(text: string, lineNumber: number, tokens: string[]): number {
  try {
    return parseSwecNumber(text);
  } catch {
    throw new ParseError(`Invalid CPL model value: '${text}'`, lineNumber, tokens.join(' '));
  }
}

/** Upper-triangular CPL matrix `name` from model parameters, or undefined if not given. */
export function cplMatrixValues(model: ModelParams, name: string): number[] | undefined {
  const values: number[] = [];
  while (model.params[cplMatrixKey(name, values.length)] !== undefined) {
    values.push(model.params[cplMatrixKey(name, values.length)]);
  }
  return values.length > 0 ? values : undefined;
}

/** Serialize a CPL model in the ngspice vector form accepted by {@link parseCplModelCard}. */
export function formatCplModelCard(model: ModelParams): string {
  const parts = [`.model ${model.name} CPL`];
  for (const name of ['R', 'L', 'G', 'C']) {
    const values = cplMatrixValues(model, name);
    if (values) parts.push(`${name}=${values.join(' ')}`);
  }
  if (model.params.LENGTH !== undefined) parts.push(`length=${model.params.LENGTH}`);
  return parts.join(' ');
}

/**
 * Model cards whose parameter syntax differs from the generic `key=value`
 * form: LTRA (validated subset) and CPL (vector parameters). Returns
 * undefined for every other model type.
 */
export function parseTransmissionLineModelCard(tokens: string[], lineNumber: number): ModelParams | undefined {
  const type = tokens[2]?.toUpperCase();
  if (type === 'URC') return { name: tokens[1], type, params: parseUrcParams(tokens.slice(3), lineNumber, true) };
  if (type === 'LTRA') return parseLtraModelCard(tokens, lineNumber);
  if (type === 'CPL') return parseCplModelCard(tokens, lineNumber);
  return undefined;
}
