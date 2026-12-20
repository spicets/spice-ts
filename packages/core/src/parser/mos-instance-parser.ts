import { isEKV26Parameter } from '../devices/ekv.js';
import { accumulateDigits, parseNumber } from './tokenizer.js';

function parseMOSNumber(value: string): number {
  const match = /^([+-]?)(\d*)(?:\.(\d*))?(?:[ed]([+-]?\d*))?(meg|mil|[tgkmunpfa])?/i.exec(value);
  if (!match || (!match[2] && !match[3])) return parseNumber(value);
  const [, sign, integer, fraction = '', exponent, scale] = match;
  let mantissa = accumulateDigits(accumulateDigits(0, integer), fraction);
  const scales: Record<string, number> = { t: 12, g: 9, meg: 6, k: 3, m: -3, u: -6, n: -9, p: -12, f: -15, a: -18, mil: -6 };
  const suffix = scale?.toLowerCase();
  if (suffix === 'mil') mantissa *= 25.4;
  const power = -fraction.length + (Number(exponent) || 0) + (suffix ? scales[suffix] : 0);
  return (sign === '-' ? -1 : 1) * mantissa * Number(`1e${power}`);
}

export function isBareMOSIC(tokens: string[], index: number, hasModel: (name: string) => boolean): boolean {
  if (tokens[index]?.toUpperCase() !== 'IC') return false;
  if (index === 5 && tokens[index + 1] && hasModel(tokens[index + 1])) return false;
  if (hasModel(tokens[index]) && !/^[+-]?(?:\d|\.\d)/.test(tokens[index + 1] ?? '')) return false;
  if (tokens[index - 1] && hasModel(tokens[index - 1])) return true;
  if (hasModel(tokens[index]) || (tokens[index + 1] && hasModel(tokens[index + 1]))) return false;
  return /^[+-]?(?:\d|\.\d)/.test(tokens[index + 1] ?? '');
}

// Union of native input parameters across the supported MOS families. Family-specific
// validation remains downstream (including known but unsupported BSIM fields).
const MOS_INSTANCE_PARAMETERS = new Set([
  'ACNQSMOD', 'AD', 'AEBCP', 'AGBCP', 'AGBCP2', 'AGBCPD', 'AS', 'BJTOFF', 'CTH0',
  'DEBUG', 'DELVT0', 'DELVTO', 'DTEMP', 'FRBODY', 'GEO', 'GEOMOD', 'HDIF', 'IC', 'ICVBS',
  'ICVDS', 'ICVGS', 'L', 'M', 'MIN', 'MULT_FN', 'MULT_I', 'MULT_Q', 'MULU0',
  'NBC', 'NF', 'NGCON', 'NQSMOD', 'NRB', 'NRD', 'NRS', 'NS', 'NSEG', 'OFF', 'PD',
  'PDBCP', 'PS', 'PSBCP', 'RBDB', 'RBODYMOD', 'RBPB', 'RBPD', 'RBPS', 'RBSB',
  'RGATEMOD', 'RGEOMOD', 'RTH0', 'SA', 'SB', 'SC', 'SCA', 'SCB', 'SCC', 'SD',
  'SENS_L', 'SENS_W', 'SOIMOD', 'TEMP', 'THERMAL', 'TNODEOUT', 'TRNQSMOD',
  'VBS', 'VBSUSR', 'VDS', 'VGS', 'W', 'WNFLAG', 'XGW',
]);

// MOS instance values use ngspice INPevaluate, which consumes the scale
// suffix but ignores any remaining token text rather than interpreting RKM.
export function parseMOSInstanceParams(tokens: string[], start: number): Record<string, number> {
  const params: Record<string, number> = {};
  for (let index = start; index < tokens.length; index++) {
    const token = tokens[index];
    const eq = token.indexOf('=');
    // Z devices share numeric parsing but keep their existing token handling.
    if (eq < 0 && start === 5 && tokens[0][0].toUpperCase() === 'Z') continue;
    const bare = eq < 0 && /^(?:W|L|M|TEMP|DTEMP|AD|AS|PD|PS|NRD|NRS|IC)$/i.test(token);
    if (eq < 0 && /^(?:OFF|THERMAL)$/i.test(token)) continue;
    if (eq <= 0 && !bare) throw new Error(`Invalid MOS instance parameter '${token}' on '${tokens[0]}'`);
    const key = (bare ? token : token.slice(0, eq)).toUpperCase();
    if (start >= 5 && tokens[0][0].toUpperCase() === 'M' && key === 'OFF') {
      throw new Error(`Invalid assigned MOS OFF parameter on '${tokens[0]}'`);
    }
    if (start >= 5 && tokens[0][0].toUpperCase() === 'M' && !MOS_INSTANCE_PARAMETERS.has(key) && !isEKV26Parameter(key)) {
      throw new Error(`Unknown MOS instance parameter '${key}' on '${tokens[0]}'`);
    }
    const value = bare ? tokens[++index] : token.slice(eq + 1);
    if (value === undefined || value.includes('=')) {
      throw new Error(`Missing value for MOS instance parameter '${key}' on '${tokens[0]}'`);
    }
    params[key] = parseMOSNumber(value);
    // Preserve the existing treatment of MOS IC vectors split at commas.
    if (key === 'IC') {
      if (!Number.isFinite(params[key])) throw new Error(`Invalid MOS IC value on '${tokens[0]}'`);
      for (let count = 0; count < 2 && /^[+-]?(?:\d|\.\d)/.test(tokens[index + 1] ?? ''); count++) {
        if (!Number.isFinite(parseMOSNumber(tokens[++index]))) throw new Error(`Invalid MOS IC value on '${tokens[0]}'`);
      }
    }
  }
  return params;
}
