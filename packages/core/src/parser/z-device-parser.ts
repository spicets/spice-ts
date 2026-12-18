import { ParseError } from '../errors.js';
import { parseMOSInstanceParams } from './mos-instance-parser.js';

export interface ParsedZInstance {
  nodes: [string, string, string];
  modelName: string;
  params: Record<string, number>;
}

/**
 * Z-card instance parameters of the supported families: L/W (HFET1, MESA),
 * TEMP/DTEMP (HFET1), TS/TD/DTEMP (MESA) and AREA (MES). Each model
 * family rejects the ones it does not define when the circuit is compiled.
 */
const Z_INSTANCE_PARAMETERS = new Set(['L', 'W', 'AREA', 'TS', 'TD', 'TEMP', 'DTEMP']);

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
  for (let index = 5; index < tokens.length; index++) {
    if (tokens[index].toUpperCase() !== 'AREA') {
      normalized.push(tokens[index]);
      continue;
    }
    const value = tokens[++index];
    if (value === undefined || value.includes('=')) {
      throw new ParseError(`Missing AREA value on '${tokens[0]}'`, lineNumber, context);
    }
    const assignment = `AREA=${value}`;
    try {
      parseMOSInstanceParams([tokens[0], '', '', '', '', assignment], 5);
    } catch {
      throw new ParseError(`Invalid AREA value '${value}' on '${tokens[0]}'`, lineNumber, context);
    }
    normalized.push(assignment);
  }
  const params = parseMOSInstanceParams(normalized, 5);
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
