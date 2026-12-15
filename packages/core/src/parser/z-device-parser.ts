import { ParseError } from '../errors.js';
import { parseNumber } from './tokenizer.js';
import { parseInstanceParams } from './waveform-parser.js';

export interface ParsedZInstance {
  nodes: [string, string, string];
  modelName: string;
  params: Record<string, number>;
}

/**
 * Z-card instance parameters of the supported families: L/W (HFET1, MESA),
 * TEMP/DTEMP (HFET1), TS/TD/DTEMP (MESA) and AREA/M (MES). Each model
 * family rejects the ones it does not define when the circuit is compiled.
 */
const Z_INSTANCE_PARAMETERS = new Set(['L', 'W', 'AREA', 'M', 'TS', 'TD', 'TEMP', 'DTEMP']);
/** Parse-only provenance stays outside the numeric instance parameter record. */
export const zInstanceSources = new WeakMap<Record<string, number>, { line: number; context: string }>();

/** Parse `Zname drain gate source model [name=value ...]`. */
export function parseZInstance(
  tokens: string[],
  lineNumber: number,
  context: string,
): ParsedZInstance {
  if (tokens.length < 5) {
    throw new ParseError('Z-card requires drain, gate, source, and model', lineNumber, context);
  }
  if (tokens.slice(5).filter(token => /^m=/i.test(token)).length > 1) {
    throw new ParseError('Duplicate Z-card instance parameter: M', lineNumber, context);
  }
  const multiplicity = tokens.slice(5).find(token => /^m=/i.test(token));
  if (multiplicity) {
    let m: number;
    try { m = parseNumber(multiplicity.slice(2)); } catch {
      throw new ParseError('Z-card instance M must be finite and positive', lineNumber, context);
    }
    if (!Number.isFinite(m) || m <= 0) {
      throw new ParseError('Z-card instance M must be finite and positive', lineNumber, context);
    }
  }
  const params = parseInstanceParams(tokens, 5);
  zInstanceSources.set(params, { line: lineNumber, context });
  for (const name of Object.keys(params)) {
    if (!Z_INSTANCE_PARAMETERS.has(name)) {
      throw new ParseError(`Unsupported Z-card instance parameter: '${name}'`, lineNumber, context);
    }
  }
  return {
    nodes: [tokens[1], tokens[2], tokens[3]],
    modelName: tokens[4],
    params,
  };
}
