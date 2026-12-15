import { ParseError } from '../errors.js';
import { parseInstanceParams } from './waveform-parser.js';
import { parseNumber } from './tokenizer.js';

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
  let firstParameter = true;
  for (let i = 5; i < tokens.length; i++) {
    const token = tokens[i];
    if (token === '(' || token === ')') continue;
    const isFirstParameter = firstParameter;
    firstParameter = false;
    const eq = token.indexOf('=');
    if (eq > 0) {
      const name = token.slice(0, eq).toUpperCase();
      if (!Z_INSTANCE_PARAMETERS.has(name)) {
        throw new ParseError(`Unsupported Z-card instance parameter: '${name}' on ${tokens[0]} (${token})`, lineNumber, context);
      }
      try {
        parseNumber(token.slice(eq + 1));
      } catch {
        throw new ParseError(`Invalid Z-card parameter '${token}' on ${tokens[0]}`, lineNumber, context);
      }
    } else {
      // ngspice accepts and ignores one leading positional number on Z cards.
      if (isFirstParameter) {
        try {
          // The value is ignored: remove an exponent before validating a following
          // scale, which parseNumber intentionally rejects for evaluated values.
          parseNumber(token.replace(/^([+-]?(?:\d+(?:\.\d*)?|\.\d+))[eE][+-]?\d+(?=[a-z\u0080-\uffff])/i, '$1'));
          continue;
        } catch { /* not a numeric positional argument */ }
      }
      throw new ParseError(`Z-card ${tokens[0]} has unsupported token '${token}'`, lineNumber, context);
    }
  }
  const params = parseInstanceParams(tokens, 5);
  return {
    nodes: [tokens[1], tokens[2], tokens[3]],
    modelName: tokens[4],
    params,
  };
}
