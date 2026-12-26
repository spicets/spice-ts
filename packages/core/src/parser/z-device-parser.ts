import { ParseError } from '../errors.js';
import { parseMOSInstanceParams } from './mos-instance-parser.js';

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
const Z_PAIRED_PARAMETERS = new Set(['L', 'W', 'AREA', 'M', 'TS', 'TD', 'TEMP', 'DTEMP']);

/** Parse `Zname drain gate source model [name=value ...]`. */
export function parseZInstance(
  tokens: string[],
  lineNumber: number,
  context: string,
): ParsedZInstance {
  if (tokens.length < 5) {
    throw new ParseError('Z-card requires drain, gate, source, and model', lineNumber, context);
  }
  const normalized = tokens.slice(0, 5);
  let off = false;
  let firstParameter = true;
  for (let index = 5; index < tokens.length; index++) {
    const token = tokens[index];
    if (token === '(' || token === ')') continue;
    const isFirstParameter = firstParameter;
    firstParameter = false;
    const name = token.toUpperCase();
    if (name === 'OFF') {
      off = true;
    } else if (Z_PAIRED_PARAMETERS.has(name)) {
      const value = tokens[++index];
      if (value === undefined || value.includes('=') || Z_INSTANCE_PARAMETERS.has(value.toUpperCase()) || value.toUpperCase() === 'OFF') {
        throw new ParseError(`Missing ${name} value on '${tokens[0]}'`, lineNumber, context);
      }
      const assignment = `${name}=${value}`;
      try {
        parseMOSInstanceParams([tokens[0], '', '', '', '', assignment], 5);
      } catch {
        throw new ParseError(`Invalid ${name} value '${value}' on '${tokens[0]}'`, lineNumber, context);
      }
      normalized.push(assignment);
    } else if (token.includes('=') || (isFirstParameter && /^[+-]?(?:\d|\.\d)/.test(token))) {
      normalized.push(token);
    } else {
      throw new ParseError(`Z-card ${tokens[0]} has unsupported token '${token}'`, lineNumber, context);
    }
  }
  let params: Record<string, number>;
  if (normalized.slice(5).filter(token => /^m=/i.test(token)).length > 1) {
    throw new ParseError('Duplicate Z-card instance parameter: M', lineNumber, context);
  }
  try {
    params = parseMOSInstanceParams(normalized, 5);
  } catch (error) {
    throw new ParseError(error instanceof Error ? error.message : String(error), lineNumber, context);
  }
  if (params.M !== undefined && (!Number.isFinite(params.M) || params.M <= 0)) {
    throw new ParseError('Z-card instance M must be finite and positive', lineNumber, context);
  }

  for (const name of Object.keys(params)) {
    if (!Z_INSTANCE_PARAMETERS.has(name)) {
      throw new ParseError(`Unsupported Z-card instance parameter: '${name}'`, lineNumber, context);
    }
  }
  if (off) params.OFF = 1;
  return {
    nodes: [tokens[1], tokens[2], tokens[3]],
    modelName: tokens[4],
    params,
  };
}
