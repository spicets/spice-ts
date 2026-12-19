import { ParseError } from '../errors.js';
import { parseNumber } from './tokenizer.js';
import { parseControlledGain } from './controlled-gain.js';

/** Per-instance BJT scaling; ngspice-47 bjtsetup.c/vbicsetup.c default AREA and M to 1. */
export interface BJTInstanceParams {
  /** Emitter area factor (ngspice `area`, positional or keyword). */
  AREA?: number;
  /** Base area factor (ngspice `areab`); bjtsetup.c defaults it to AREA. */
  AREAB?: number;
  /** Collector area factor (ngspice `areac`); bjtsetup.c defaults it to AREA. */
  AREAC?: number;
  /** Parallel multiplier (ngspice `m`). */
  M?: number;
  /** Absolute Celsius temperature, overriding circuit TEMP and DTEMP. */
  TEMP?: number;
  /** Celsius offset from circuit temperature when TEMP is absent. */
  DTEMP?: number;
  /** Initial physical base-emitter voltage, used only with transient UIC. */
  ICVBE?: number;
  /** Initial physical collector-emitter voltage, used only with transient UIC. */
  ICVCE?: number;
}

export interface ParsedBJTInstance {
  collector: string;
  base: string;
  emitter: string;
  modelName: string;
  /** Fourth terminal; absent for the three-terminal card. */
  substrate?: string;
  /** Fifth (thermal) terminal; only VBIC/HICUM accept it in ngspice-47. */
  thermal?: string;
  /** Instance scaling; absent when the card gives neither AREA nor M. */
  params?: BJTInstanceParams;
}

/**
 * A complete SPICE number with an optional scale/unit suffix. Trailing digits
 * after letters are not a number, so `2N3904` stays a model name.
 */
const STRICT_NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?[a-z]*$/i;
const KEYWORD_SCALE_NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[ed][+-]?\d+)?[a-z]*$/i;

// INPevaluate consumes the tail after the first scale suffix, unlike RKM.
const instanceNumber = (value: string): string =>
  /^([+-]?(?:\d+\.?\d*|\.\d+)(?:meg|mil|[tgkmunpfa]))\d+[a-z]*$/i.exec(value)?.[1] ?? value;

const INSTANCE_KEYWORDS: readonly (keyof BJTInstanceParams)[] = ['AREA', 'AREAB', 'AREAC', 'M', 'TEMP', 'DTEMP'];

const areaMultiplierNumber = (value: string): number =>
  /d[+-]?\d+|e[+-]?\d+(?:meg|mil|[tgkmunpfa])/i.test(value) ? parseControlledGain(value) : parseNumber(value);

const isKeywordOrFlag = (token: string): boolean =>
  token.includes('=') || token.toUpperCase() === 'OFF';

/**
 * Parse the ngspice-47 Q-card forms used by the public benchmark corpora:
 *
 *   Qname c b e [s [t]] model [area] [AREA=val] [AREAB=val] [AREAC=val] [M=val] [OFF]
 *
 * After an assigned parameter, supported scalar keywords may also use a
 * separate value token, for example `AREA=2 M 3`.
 *
 * As in ngspice-47, a grounded substrate (`Qx c b e 0 MODEL`) is a node like
 * any other: the model is the last positional token (before an optional
 * positional area), never the substrate itself. A positional area is
 * recognised only when it is a complete number following a non-numeric model
 * name, so `Q1 c b e QMOD 2` is area 2 while `Q1 c b e 0 2` keeps model `2`.
 *
 * AREA, AREAB, AREAC and M are returned in `params`; the circuit scales the
 * device exactly as ngspice bjttemp.c/bjtload.c and vbicload.c (SCALE = area
 * * m) do. AREAB/AREAC are Gummel-Poon only (bjt.c); VBIC rejects them. OFF
 * (or OFF=0/1) is consumed as an initial-state hint: the solver already starts
 * nonlinear devices from its zero solution, so it must not disable the
 * transistor at the converged operating point. Every other instance keyword
 * is rejected rather than ignored. TEMP/DTEMP select instance temperature. IC=vbe[,vce] is
 * returned separately from scaling and used only with transient UIC.
 *
 * The substrate and thermal terminals are returned to the circuit, which
 * knows the model: bounded VBIC (LEVEL=4) stamps the substrate, the bounded
 * Gummel-Poon BJT has no substrate-junction parameters (such parameters remain
 * explicit model errors), and a thermal terminal is rejected with a typed
 * error until self-heating exists.
 */
export function parseBJTInstance(
  tokens: string[],
  lineNumber: number,
  raw?: string,
): ParsedBJTInstance {
  const line = tokens.join(' ');
  const fail = (message: string): never => {
    throw new ParseError(message, lineNumber, line);
  };
  const unsupported = (): never => fail(`Unsupported BJT Q-card form: '${line}'`);

  let firstTrailing = tokens.findIndex((token, index) => index > 0 && isKeywordOrFlag(token));
  if (firstTrailing < 0) firstTrailing = tokens.length;
  const positional = tokens.slice(1, firstTrailing);

  const params: BJTInstanceParams = {};
  const last = positional[positional.length - 1];
  const beforeLast = positional[positional.length - 2];
  let hasPositionalArea = false;
  if (
    positional.length >= 5
    && STRICT_NUMBER.test(last)
    && !STRICT_NUMBER.test(beforeLast)
  ) {
    params.AREA = areaMultiplierNumber(last);
    hasPositionalArea = true;
    positional.pop();
  }
  // c b e model | c b e s model | c b e s t model
  if (positional.length < 4 || positional.length > 6) unsupported();

  const trailing = tokens.slice(firstTrailing);
  let hasAssigned = false;
  let invalidJunctionArea: string | undefined;
  for (let index = 0; index < trailing.length; index++) {
    const token = trailing[index];
    const eqIdx = token.indexOf('=');
    const key = (eqIdx < 0 ? token : token.slice(0, eqIdx)).toUpperCase();
    let value = eqIdx < 0 ? undefined : token.slice(eqIdx + 1);
    if (key === 'OFF') {
      if (value !== undefined && value !== '0' && value !== '1') unsupported();
      continue;
    }
    if (eqIdx >= 0) hasAssigned = true;
    if (value === undefined && hasAssigned && (key === 'IC' || INSTANCE_KEYWORDS.includes(key as keyof BJTInstanceParams))) {
      value = trailing[++index];
    }
    if (value === undefined) {
      fail(`Unsupported BJT instance token after the model: '${token}' in '${line}'`);
    }
    if (key === 'IC') {
      if (params.ICVBE !== undefined) fail(`Duplicate BJT instance parameter: 'IC' in '${line}'`);
      // Commas normally disappear during tokenization; retain empty-field errors.
      if (eqIdx < 0 && raw !== undefined) {
        let depth = 0;
        let delimiters = '';
        for (const char of raw) {
          if (char === '{') depth++;
          delimiters += depth > 0 ? 'x' : char;
          if (char === '}') depth--;
        }
        if (/(?:^|\s)IC\s+(?:,|[^\s,]+\s*,\s*(?:,|[^\s,]+\s*,))/i.test(delimiters)) {
          throw new ParseError(`Invalid BJT instance IC: '${raw}'`, lineNumber, raw);
        }
      }
      const values = value!.split(',');
      // The netlist tokenizer splits commas; direct parser callers may not.
      if (values.length === 1 && STRICT_NUMBER.test(instanceNumber(trailing[index + 1] ?? ''))) {
        values.push(trailing[++index]);
      }
      for (let i = 0; i < values.length; i++) values[i] = instanceNumber(values[i]);
      if ((eqIdx < 0 && values.length !== 2) || values.length > 2 || values.some(v => !STRICT_NUMBER.test(v))) {
        fail(`Invalid BJT instance IC: '${line}'`);
      }
      let numbers: number[];
      try {
        numbers = values.map(v => parseNumber(v));
      } catch {
        throw new ParseError(`Invalid BJT instance IC: '${raw ?? line}'`, lineNumber, raw ?? line);
      }
      if (numbers.some(v => !Number.isFinite(v))) fail(`Invalid BJT instance IC: '${line}'`);
      params.ICVBE = numbers[0];
      if (numbers.length === 2) params.ICVCE = numbers[1];
      continue;
    }
    if (!INSTANCE_KEYWORDS.includes(key as keyof BJTInstanceParams)) {
      fail(`Unsupported BJT instance parameter: '${token}' in '${line}'`);
    }
    const name = key as keyof BJTInstanceParams;
    const numeric = instanceNumber(value!);
    if (!(name === 'AREA' || name === 'M' ? KEYWORD_SCALE_NUMBER : STRICT_NUMBER).test(numeric)) {
      fail(`Invalid BJT instance parameter value: '${token}' in '${line}'`);
    }
    let parsed: number;
    try {
      parsed = name === 'AREA' || name === 'M' ? areaMultiplierNumber(numeric) : parseNumber(numeric);
    } catch {
      return fail(`Invalid BJT instance parameter value: '${token}' in '${line}'`);
    }
    if (name === 'TEMP' || name === 'DTEMP') {
      if (!Number.isFinite(parsed)) fail(`BJT ${name} must be finite: '${line}'`);
      if (name === 'TEMP' && parsed <= -273.15) fail(`BJT TEMP must be above absolute zero: '${line}'`);
    } else if ((name === 'AREA' || name === 'M') && !(parsed > 0 && Number.isFinite(parsed))) {
      fail(`BJT ${name} must be a finite number greater than zero: '${line}'`);
    } else if ((name === 'AREAB' || name === 'AREAC') && !(parsed > 0 && Number.isFinite(parsed))) {
      invalidJunctionArea ??= name;
    }
    if (name !== 'AREA' || !hasPositionalArea) params[name] = parsed;
  }
  if (invalidJunctionArea !== undefined) {
    fail(`BJT ${invalidJunctionArea} must be a finite number greater than zero: '${line}'`);
  }
  for (const name of INSTANCE_KEYWORDS) {
    const value = params[name];
    if (name === 'TEMP' || name === 'DTEMP') {
      if (value !== undefined && !Number.isFinite(value)) fail(`BJT ${name} must be finite: '${line}'`);
      if (name === 'TEMP' && value !== undefined && value <= -273.15) {
        fail(`BJT TEMP must be above absolute zero: '${line}'`);
      }
      continue;
    }
    if (value !== undefined && !(value > 0 && Number.isFinite(value))) {
      fail(`BJT ${name} must be a finite number greater than zero: '${line}'`);
    }
  }

  const [collector, base, emitter] = positional;
  const modelName = positional[positional.length - 1];
  const substrate = positional.length >= 5 ? positional[3] : undefined;
  const thermal = positional.length === 6 ? positional[4] : undefined;

  return {
    collector,
    base,
    emitter,
    modelName,
    ...(substrate !== undefined ? { substrate } : {}),
    ...(thermal !== undefined ? { thermal } : {}),
    ...(Object.keys(params).length > 0 ? { params } : {}),
  };
}
