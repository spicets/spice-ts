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
const Z_PAIRED_PARAMETERS = new Set(['L', 'W', 'AREA', 'TS', 'TD', 'TEMP', 'DTEMP']);

/** Parse `Zname drain gate source model [name=value ...]`. */
export function parseZInstance(
  tokens: string[],
  lineNumber: number,
  context: string,
): ParsedZInstance {
  if (tokens.length < 5) {
    throw new ParseError('Z-card requires drain, gate, source, and model', lineNumber, context);
  }
  const instanceContext = context.replace(/^\s*[^\s(),]+(?:[\s,]+[^\s(),]+){4}/, '');
  const fields = instanceContext.match(/[^\s,()=]+|[,()=]/g) ?? [];
  const invalidIC = () => new ParseError(`Invalid IC vector on '${tokens[0]}'`, lineNumber, context);
  for (let i = 0; i < fields.length; i++) {
    if (fields[i].toUpperCase() !== 'IC') continue;
    if (fields[i + 1] === '=') i++;
    const parenthesized = fields[i + 1] === '(';
    if (parenthesized) i++;
    const first = fields[++i];
    if (!first || /^[,()=]$/.test(first)) throw invalidIC();
    if (fields[i + 1] === ',') {
      i++;
      if (!fields[i + 1] || !/^[+-]?(?:\d|\.\d)/.test(fields[i + 1])) throw invalidIC();
      i++;
    } else if (/^[+-]?(?:\d|\.\d)/.test(fields[i + 1] ?? '')) {
      i++;
    }
    if (parenthesized && fields[++i] !== ')') throw invalidIC();
    if (fields[i + 1] === ',' || fields[i + 1] === ')') throw invalidIC();
  }
  const normalized = tokens.slice(0, 5);
  let off = false;
  let ic: { ICVDS: number; ICVGS?: number } | undefined;
  for (let index = 5; index < tokens.length; index++) {
    const token = tokens[index];
    const name = token.toUpperCase();
    if (/^IC(?:=|$)/i.test(token)) {
      const invalid = () => new ParseError(`Invalid IC vector on '${tokens[0]}'`, lineNumber, context);
      let first = name === 'IC' ? tokens[++index] : token.slice(3);
      if (first === '' && tokens[index + 1] === '(') first = tokens[++index];
      const parenthesized = first === '(';
      if (parenthesized) first = tokens[++index];
      const number = (value: string | undefined): number => {
        if (!value || value.includes('=')) throw invalid();
        try {
          const parsed = parseMOSInstanceParams([tokens[0], '', '', '', '', `ICVDS=${value}`], 5).ICVDS;
          if (!Number.isFinite(parsed)) throw invalid();
          return parsed;
        } catch { throw invalid(); }
      };
      const vds = number(first);
      const second = tokens[index + 1];
      const vgs = /^[+-]?(?:\d|\.\d)/.test(second ?? '') ? number(tokens[++index]) : undefined;
      if (parenthesized && tokens[++index] !== ')') throw invalid();
      ic = { ...ic, ICVDS: vds, ...(vgs === undefined ? {} : { ICVGS: vgs }) };
    } else if (name === 'OFF') {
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
    } else if (token.includes('=') || token === '(' || token === ')' ||
      (index === 5 && /^[+-]?(?:\d|\.\d)/.test(token))) {
      normalized.push(token);
    } else {
      throw new ParseError(`Unsupported Z-card instance parameter: '${token}' on '${tokens[0]}'`, lineNumber, context);
    }
  }
  let params: Record<string, number>;
  try {
    params = parseMOSInstanceParams(normalized, 5);
  } catch (error) {
    throw new ParseError(error instanceof Error ? error.message : String(error), lineNumber, context);
  }
  for (const name of Object.keys(params)) {
    if (!Z_INSTANCE_PARAMETERS.has(name)) {
      throw new ParseError(`Unsupported Z-card instance parameter: '${name}'`, lineNumber, context);
    }
  }
  if (off) params.OFF = 1;
  if (ic) Object.assign(params, ic);
  return {
    nodes: [tokens[1], tokens[2], tokens[3]],
    modelName: tokens[4],
    params,
  };
}
