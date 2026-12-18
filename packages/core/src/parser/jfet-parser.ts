import { ParseError } from '../errors.js';
import { accumulateDigits } from './tokenizer.js';

// JFET values use INPevaluate, not the RKM variant used for passive values.
// INPevaluate consumes the numeric prefix and scale, then ignores the token tail.
function parseJFETNumber(token: string): number {
  const match = /^([+-]?)(\d*)(?:\.(\d*))?(?:[ed]([+-]?\d*))?(meg|mil|[tgkmunpfa])?/i.exec(token);
  if (!match || (!match[2] && !match[3])) return NaN;
  const [, sign, integer, fraction = '', exponent, scale] = match;
  let mantissa = accumulateDigits(accumulateDigits(0, integer), fraction);
  const scales: Record<string, number> = { t: 12, g: 9, meg: 6, k: 3, m: -3, u: -6, n: -9, p: -12, f: -15, a: -18, mil: -6 };
  const suffix = scale?.toLowerCase();
  if (suffix === 'mil') mantissa *= 25.4;
  const power = -fraction.length + (Number(exponent) || 0) + (suffix ? scales[suffix] : 0);
  return (sign === '-' ? -1 : 1) * mantissa * Number(`1e${power}`);
}

/** Per-instance JFET parameters spice-ts accepts. */
export interface JFETInstanceParams {
  AREA?: number;
  M?: number;
  OFF?: boolean;
  ICVDS?: number;
  ICVGS?: number;
  /** Instance temperature in degrees Celsius (ngspice jfet/jfet2 `temp`). */
  TEMP?: number;
  /** Offset from circuit temperature, ignored when TEMP is given. */
  DTEMP?: number;
}

export interface ParsedJFETInstance {
  drain: string;
  gate: string;
  source: string;
  modelName: string;
  /** Instance parameters; absent when the card has none. */
  params?: JFETInstanceParams;
}

/** Device descriptors store numeric parameters (including boolean flags). */
export function jfetInstanceDescriptorParams(params: JFETInstanceParams): Record<string, number> {
  const { OFF, ...numeric } = params;
  return { ...numeric, ...(OFF === undefined ? {} : { OFF: Number(OFF) }) };
}

/**
 * Parse `Jname d g s model [area] [AREA=val] [M=val] [OFF] [IC=vds,vgs] [TEMP=val] [DTEMP=val]`.
 * AREA, M, TEMP, DTEMP and the two-value IC also accept whitespace in place of `=`.
 *
 * `TEMP` overrides circuit temperature for ngspice-47 JFET/JFET2 laws.
 * Otherwise `DTEMP` adds to circuit temperature. Unknown keywords are rejected.
 */
export function parseJFETInstance(tokens: string[], lineNumber: number): ParsedJFETInstance {
  const line = tokens.join(' ');
  const unsupported = (): never => {
    throw new ParseError(
      `Unsupported JFET instance parameter: '${tokens.slice(5).join(' ')}'`, lineNumber, line,
    );
  };
  if (tokens.length < 5) {
    throw new ParseError(`JFET card needs drain, gate, source and model: '${line}'`, lineNumber, line);
  }
  const params: JFETInstanceParams = {};
  let positionalArea: number | undefined;
  for (let index = 5; index < tokens.length; index++) {
    const token = tokens[index];
    if (token.toUpperCase() === 'OFF') {
      if (params.OFF !== undefined) unsupported();
      params.OFF = true;
      continue;
    }
    if (/^IC(?:=|$)/i.test(token)) {
      if (params.ICVDS !== undefined) unsupported();
      // The shared tokenizer separates commas, so consume the second value
      // here; any third value is rejected as an unknown token below.
      const first = token.length === 2 ? tokens[++index] : token.slice(3);
      if (first === undefined || index + 1 >= tokens.length) unsupported();
      const vds = parseJFETNumber(first);
      const vgs = parseJFETNumber(tokens[++index]);
      if (!Number.isFinite(vds) || !Number.isFinite(vgs)) unsupported();
      params.ICVDS = vds;
      params.ICVGS = vgs;
      continue;
    }
    const match = /^(TEMP|DTEMP|AREA|M)(?:=(.+))?$/i.exec(token);
    const positional = index === 5 && !token.includes('=');
    if (!match && !positional) unsupported();
    const key = (match ? match[1].toUpperCase() : 'AREA') as 'TEMP' | 'DTEMP' | 'AREA' | 'M';
    const valueToken = match ? (match[2] ?? tokens[++index]) : token;
    if (valueToken === undefined) unsupported();
    const value = parseJFETNumber(valueToken);
    if (!Number.isFinite(value) || ((key === 'AREA' || key === 'M') && value <= 0)) unsupported();
    if (positional && !match) positionalArea = value;
    params[key] = value;
  }
  if (positionalArea !== undefined) params.AREA = positionalArea;
  return {
    drain: tokens[1],
    gate: tokens[2],
    source: tokens[3],
    modelName: tokens[4],
    ...(Object.keys(params).length === 0 ? {} : { params }),
  };
}
