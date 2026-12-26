import { accumulateDigits, parseNumber } from './tokenizer.js';
import { ParseError } from '../errors.js';

// INPdevParse uses INPevaluate for instance fields, not passive-value RKM.
function parsePassiveInstanceNumber(token: string): number {
  const match = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?(?:(meg|mil|[tgkmunpfa])(?:\d+[a-z]*|[a-z\u0080-\uffff]*)|[a-z\u0080-\uffff]*)$/i.exec(token);
  if (!match || (!match[2] && !match[3])) return parseNumber(token);
  const [, sign, integer, fraction = '', exponent, scale] = match;
  let mantissa = accumulateDigits(accumulateDigits(0, integer), fraction);
  const scales: Record<string, number> = { t: 12, g: 9, meg: 6, k: 3, m: -3, u: -6, n: -9, p: -12, f: -15, a: -18, mil: -6 };
  const suffix = scale?.toLowerCase();
  if (suffix === 'mil') mantissa *= 25.4;
  const power = -fraction.length + (Number(exponent) || 0) + (suffix ? scales[suffix] : 0);
  return (sign === '-' ? -1 : 1) * mantissa * Number(`1e${power}`);
}

export interface ParsedPassiveElement {
  value?: number;
  modelName?: string;
  params: Record<string, number>;
}

const PREFIX_FACTORS: Record<string, number> = {
  T: 1e12, t: 1e12,
  G: 1e9, g: 1e9,
  K: 1e3, k: 1e3,
  M: 1e6,
  m: 1e-3,
  U: 1e-6, u: 1e-6,
  N: 1e-9, n: 1e-9,
  P: 1e-12, p: 1e-12,
  F: 1e-15, f: 1e-15,
};

function unitFactor(token: string, kind: 'C' | 'L'): number | undefined {
  const expectedUnit = kind === 'C' ? 'F' : 'H';
  const match = token.match(/^([TtGgKkMmUuNnPpFf]?)([FfHh])$/);
  if (!match || match[2].toUpperCase() !== expectedUnit) return undefined;
  const prefix = match[1];
  return prefix ? PREFIX_FACTORS[prefix] : 1;
}

function parsePassiveNumber(token: string, kind: 'C' | 'L'): number | undefined {
  try {
    return parseNumber(token);
  } catch {
    // Accept engineering unit suffixes that include the physical unit, e.g. 1uF or 10nH.
    const expectedUnit = kind === 'C' ? 'F' : 'H';
    const match = token.match(/^([+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?)([TtGgKkMmUuNnPpFf]?)([FfHh])$/);
    if (!match || match[5].toUpperCase() !== expectedUnit) return undefined;
    const prefix = match[4];
    const factor = prefix ? PREFIX_FACTORS[prefix] : 1;
    return Number(match[1]) * factor;
  }
}

function parsePassiveNumberWithUnit(
  tokens: string[],
  index: number,
  kind: 'C' | 'L',
): { value: number; consumed: number } | undefined {
  const value = parsePassiveNumber(tokens[index], kind);
  if (value === undefined) return undefined;

  const separatedUnitFactor = tokens[index + 1] ? unitFactor(tokens[index + 1], kind) : undefined;
  if (separatedUnitFactor !== undefined) {
    return { value: value * separatedUnitFactor, consumed: 2 };
  }

  return { value, consumed: 1 };
}

function parsePassiveValueAssignment(token: string, kind: 'C' | 'L'): number | undefined {
  const eqIdx = token.indexOf('=');
  if (eqIdx <= 0) return undefined;

  const key = token.slice(0, eqIdx).toUpperCase();
  const valueToken = token.slice(eqIdx + 1);
  const isValueKey = kind === 'C'
    ? key === 'C' || key === 'CAP' || key === 'CAPACITANCE'
    : key === 'L' || key === 'INDUCTANCE';
  if (!isValueKey) return undefined;

  try {
    return parsePassiveInstanceNumber(valueToken);
  } catch {
    return undefined;
  }
}

/**
 * ngspice-47 inp2l.c / inp2c.c: an L or C card whose line ends at (or before)
 * the second node is "not a valid inductor|capacitor instance line" and is
 * ignored with a warning; no instance or node is created. Any token after the
 * nodes (value, `L=`/`C=`, model name, parameter) keeps the card.
 *
 * Returns the warning text for a card to drop, or `undefined` to keep it.
 */
export function invalidPassiveInstanceLine(
  tokens: readonly string[],
  kind: 'C' | 'L',
): string | undefined {
  if (tokens.length > 3) return undefined;
  const device = kind === 'C' ? 'capacitor' : 'inductor';
  return `'${tokens.join(' ')}' is not a valid ${device} instance line, ignored!`;
}

export function parsePassiveElement(
  tokens: string[],
  startIdx: number,
  kind: 'C' | 'L',
  lineNumber?: number,
  raw?: string,
  hasModel?: (name: string) => boolean,
): ParsedPassiveElement {
  let idx = startIdx;
  let value: number | undefined;
  let modelName: string | undefined;
  let modelFirstCapacitorLead = false;
  const whitespaceParams = kind === 'C'
    ? ['M', 'IC', 'TEMP', 'DTEMP', 'TC1', 'TC2', 'SCALE', 'L', 'W']
    : ['M', 'IC', 'TEMP', 'DTEMP', 'TC1', 'TC2', 'SCALE', 'NT'];

  const first = tokens[idx];
  if (first === undefined) {
    return { params: {} };
  }

  const assignmentValue = parsePassiveValueAssignment(first, kind);
  if (assignmentValue !== undefined) {
    value = assignmentValue;
    idx++;
  } else {
    const numeric = parsePassiveNumberWithUnit(tokens, idx, kind);
    if (numeric) {
      value = numeric.value;
      idx += numeric.consumed;
      if (tokens[idx] && !tokens[idx].includes('=') &&
          (hasModel?.(tokens[idx]) || !(tokens[idx + 1] !== undefined && !tokens[idx + 1].includes('=') && whitespaceParams.includes(tokens[idx].toUpperCase())))) {
        modelName = tokens[idx++];
        if (hasModel?.(modelName) && tokens[idx] !== undefined && parsePassiveNumber(tokens[idx], kind) !== undefined) idx++;
      }
    } else if (!first.includes('=')) {
      modelName = first;
      idx++;
      // inp2c.c/inp2l.c: INPdevParse reports an unlabeled number right after
      // the model name ("waslead") and ngspice takes it as the capacitance or
      // inductance, so `C1 a b CMOD 1pf` is a 1 pF capacitor (#719).
      const lead = tokens[idx] !== undefined && !tokens[idx].includes('=')
        ? parsePassiveNumberWithUnit(tokens, idx, kind)
        : undefined;
      if (lead) {
        value = lead.value;
        modelFirstCapacitorLead = kind === 'C';
        idx += lead.consumed;
      }
    }
  }

  const params: Record<string, number> = {};
  // Preserve instance extensions consumed by passive-model.ts as well as native fields.
  const commonParams = ['M', 'IC', 'SCALE', 'TEMP', 'DTEMP', 'TC1', 'TC2', 'TNOM',
    'FREQ', 'F', 'QFREQ', 'Q', 'ESR', 'RSER', 'RS', 'RPAR', 'RP', 'GPAR'];
  const supportedParams = kind === 'C'
    ? [...commonParams, 'C', 'CAP', 'CAPACITANCE', 'L', 'W', 'BV_MAX',
      'DEFL', 'DEFW', 'SHORT', 'NARROW', 'THICK', 'DI', 'CJ', 'CJSW',
      'DF', 'D', 'TAND', 'TANDELTA', 'ESL', 'LSER', 'LS', 'RSHUNT', 'RLEAK', 'LEAKR', 'RLEAKAGE', 'LEAK', 'GLEAK']
    : [...commonParams, 'L', 'INDUCTANCE', 'NT', 'LENGTH', 'MU', 'DIA', 'CSECT',
      'R', 'DCR', 'RDC', 'RCORE', 'RLOSS', 'GCORE', 'GLOSS', 'CPAR', 'CP', 'CAP', 'CSELF', 'CW', 'C', 'SRF', 'FR', 'FSELF'];
  for (; idx < tokens.length; idx++) {
    let token = tokens[idx];
    if (token === '(' || token === ')') continue;
    if (whitespaceParams.includes(token.toUpperCase())) {
      const next = tokens[++idx];
      if (next === undefined || next.includes('=') || next === '(' || next === ')') {
        throw new ParseError(`Missing ${kind} parameter value for '${token}' on ${tokens[0]}`, lineNumber ?? 0, raw ?? tokens.join(' '));
      }
      token += `=${next}`;
    }
    const eq = token.indexOf('=');
    if (eq <= 0) {
      if (lineNumber !== undefined) {
        throw new ParseError(`Unknown ${kind} parameter '${token}' on ${tokens[0]}`, lineNumber, raw ?? tokens.join(' '));
      }
      continue;
    }
    const key = token.slice(0, eq).toUpperCase();
    const rawValue = token.slice(eq + 1);
    if (!supportedParams.includes(key)) {
      throw new ParseError(`Unknown ${kind} parameter '${key}' on ${tokens[0]}`, lineNumber ?? 0, raw ?? tokens.join(' '));
    }
    try {
      const assignedValue = parsePassiveValueAssignment(token, kind);
      if (assignedValue !== undefined) {
        if (!modelFirstCapacitorLead) value = assignedValue;
        continue;
      }
      params[key] = ['M', 'IC', 'TEMP', 'DTEMP', 'TC1', 'TC2', 'SCALE'].includes(key)
        ? parsePassiveInstanceNumber(rawValue)
        : parseNumber(rawValue);
    } catch (error) {
      if (lineNumber === undefined || !(error instanceof Error)) throw error;
      throw new ParseError(error.message, lineNumber, raw ?? tokens.join(' '));
    }
  }
  return { value, modelName, params };
}
