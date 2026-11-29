import type { SParameterResult } from '@spice-ts/core';
import type { JsonObject, SimulationRequestV1 } from '@spice-ts/core/protocol';
import { commonSchemaV1 } from '@spice-ts/core/protocol';

// Only this tool accepts native SP analyses on circuit-json inputs.
export const sparamsRequestDefs = structuredClone(commonSchemaV1.$defs);
const sparamsSimulationInput = sparamsRequestDefs.simulationInput as { oneOf: { properties: Record<string, unknown> }[] };
sparamsSimulationInput.oneOf[2].properties.analyses = { type: 'array', items: { $ref: '#/$defs/nativeAnalysis' } };

function isObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Validate original input before schema/conversion can obscure its JSON pointers. */
export function validateSparamsPorts(request: SimulationRequestV1): void {
  const input = request.input;
  if (input.format === 'spice') return;
  const native = input.format === 'spice-ts';
  const document: unknown = native ? input.document : undefined;
  const circuit = isObject(document) ? document.circuit : undefined;
  const components: unknown = native ? (isObject(circuit) ? circuit.components : undefined) : input.circuit;
  if (!Array.isArray(components)) return; // Let the request schema report malformed containers.
  const base = native ? '/input/document/circuit/components' : '/input/circuit';
  const ports: { number: number; path: string }[] = [];
  const seen = new Set<number>();
  components.forEach((component: unknown, index: number) => {
    if (!isObject(component) || (native ? typeof component.type !== 'string' || component.type.toUpperCase() !== 'V'
      : component.type !== 'source_component' || component.ftype !== 'simple_voltage_source')) return;
    const metadata = native ? component.params : component;
    if (!isObject(metadata)) return;
    const path = `${base}/${index}${native ? '/params' : ''}`;
    if ('portnum' in metadata && (typeof metadata.portnum !== 'number' || !Number.isFinite(metadata.portnum)
      || !Number.isInteger(metadata.portnum) || metadata.portnum <= 0)) {
      sparamsInvalid('portnum must be a positive finite integer', `${path}/portnum`);
    }
    if ('z0' in metadata) {
      if (typeof metadata.z0 !== 'number' || !Number.isFinite(metadata.z0) || metadata.z0 <= 0) {
        sparamsInvalid('z0 must be a positive finite number', `${path}/z0`);
      }
      if (!('portnum' in metadata)) sparamsInvalid('z0 requires portnum', `${path}/z0`);
    }
    if (typeof metadata.portnum === 'number') {
      if (seen.has(metadata.portnum)) sparamsInvalid('Duplicate RF port number', `${path}/portnum`);
      seen.add(metadata.portnum);
      ports.push({ number: metadata.portnum, path: `${path}/portnum` });
    }
  });
  // Native instances may contain additional ports. Check the aggregate in the
  // bounded worker after compilation rather than expanding an untrusted graph here.
  if (native && components.some(component => isObject(component) && typeof component.type === 'string'
    && component.type.toUpperCase() === 'X')) return;
  if (ports.length < 2) sparamsInvalid('S-parameters require at least two RF ports', base);
  ports.sort((a, b) => a.number - b.number).forEach((port, index) => {
    if (port.number !== index + 1) sparamsInvalid('RF port numbers must be contiguous starting at 1', port.path);
  });
}

/** RF metadata is an MCP S-parameter extension, not a shared circuit-json contract. */
export function prepareSparamsRequest(request: SimulationRequestV1): SimulationRequestV1 {
  if (request.input.format !== 'circuit-json' || !Array.isArray(request.input.circuit)) return request;
  return { ...request, input: { ...request.input, circuit: request.input.circuit.map(element => {
    if (!isObject(element) || element.type !== 'source_component'
      || element.ftype !== 'simple_voltage_source') return element;
    const { portnum: _portnum, z0: _z0, ...rest } = element;
    return rest;
  }) } };
}

export function mapSparamsPorts(original: SimulationRequestV1, converted: SimulationRequestV1): SimulationRequestV1 {
  if (original.input.format !== 'circuit-json' || converted.input.format !== 'spice-ts') return converted;
  const metadata = new Map(original.input.circuit.filter(isObject).filter(element => element.type === 'source_component'
    && element.ftype === 'simple_voltage_source').map(element => [element.source_component_id, element]));
  const document = converted.input.document;
  return { ...converted, input: { ...converted.input, document: { ...document, circuit: { ...document.circuit,
    components: document.circuit.components.map(component => {
      const source = metadata.get(component.id);
      return source ? { ...component, params: { ...component.params,
        ...(source.portnum !== undefined ? { portnum: source.portnum } : {}),
        ...(source.z0 !== undefined ? { z0: source.z0 } : {}),
      } } : component;
    }),
  } } } };
}

type Reflection = { real: number; imaginary: number };
type Terminations = { source: Reflection; load: Reflection };

export interface SparamsArgs {
  netlist: string;
  /** One-based [output port, input port]. Omit to return the full matrix. */
  portPair?: [number, number];
  frequenciesHz?: number[];
  includeGroupDelay?: boolean;
  includeReciprocity?: boolean;
  includeStability?: boolean;
  includeGain?: boolean;
  transducerGain?: Terminations;
  terminatedReflections?: Terminations;
}
export const sparamsInputSchema = {
  type: 'object', additionalProperties: false, required: ['netlist'],
  properties: {
    netlist: { type: 'string', minLength: 1 },
    portPair: { type: 'array', minItems: 2, maxItems: 2, items: { type: 'integer', minimum: 1 } },
    frequenciesHz: { type: 'array', minItems: 1, items: { type: 'number', exclusiveMinimum: 0 } },
    includeGroupDelay: { type: 'boolean', description: 'Include backward sampled phase-secant group delay in seconds. Phase wrapping can alias delay; this is not a continuous or alias-free estimate. Explicit frequencies are separate one-point segments and produce null delays.' },
    includeReciprocity: { type: 'boolean', description: 'Include the absolute dimensionless complex difference |Sij - Sji| at each sample. It depends on reference normalization; unequal-reference matrices cannot generally be judged reciprocal from this metric. This is not a dB ratio, passivity test or categorical verdict.' },
    includeStability: { type: 'boolean', description: 'Include sampled two-port Rollett stability metrics for equal positive real references. Not a global stability guarantee.' },
    transducerGain: { type: 'object', additionalProperties: false, required: ['source', 'load'], properties: Object.fromEntries(['source', 'load'].map(key => [key, { type: 'object', additionalProperties: false, required: ['real', 'imaginary'], properties: { real: { type: 'number' }, imaginary: { type: 'number' } } }])), description: 'Sampled transducer power gain for passive source and load reflection coefficients (magnitude < 1), relative to equal real port references.' },
    terminatedReflections: { type: 'object', additionalProperties: false, required: ['source', 'load'], properties: Object.fromEntries(['source', 'load'].map(key => [key, { type: 'object', additionalProperties: false, required: ['real', 'imaginary'], properties: { real: { type: 'number' }, imaginary: { type: 'number' } } }])), description: 'Sampled input and output reflections with finite source and load gamma of magnitude < 1, referenced to equal positive real ports. Not a stability guarantee.' },
    includeGain: { type: 'boolean', description: 'Include sampled two-port MAG or potentially unstable MSG for equal positive real references. Not a global stability guarantee or a synthesis.' },
  },
};
const nullable = { type: ['number', 'null'] };
export const sparamsOutputSchema = {
  type: 'object', additionalProperties: false, required: ['ports', 'referenceImpedancesOhm', 'points'],
  properties: {
    ports: { type: 'array', items: { type: 'string' } },
    referenceImpedancesOhm: { type: 'array', items: { type: 'number' } },
    points: { type: 'array', items: {
      type: 'object', additionalProperties: false, required: ['frequencyHz', 'parameters'],
      properties: {
        frequencyHz: { type: 'number' },
        terminatedReflections: { type: 'object', additionalProperties: false, required: ['input', 'output'], description: 'Loaded port reflections. Components are null with reason for a singular, denominator magnitude at most 32 machine epsilons times max(1, |Sii*gamma|), or nonrepresentable calculation.', properties: Object.fromEntries(['input', 'output'].map(key => [key, { type: 'object', additionalProperties: false, required: ['real', 'imaginary', 'reason'], properties: { real: nullable, imaginary: nullable, reason: { type: ['string', 'null'] } } }])) },
        transducerGain: { type: 'object', additionalProperties: false, required: ['linear', 'reason'], properties: { linear: nullable, reason: { type: ['string', 'null'] } }, description: 'Sampled transducer power gain, or null with reason if unavailable. Not a stability guarantee.' },
        gain: {
          type: 'object', additionalProperties: false, required: ['kind', 'linear', 'db', 'reason'],
          description: 'Sampled MAG or potentially unstable MSG, not a global stability guarantee.',
          properties: { kind: { enum: ['MAG', 'MSG', null] }, linear: nullable, db: nullable, reason: { type: ['string', 'null'] } },
        },
        stability: {
          type: 'object', additionalProperties: false, required: ['delta', 'deltaMagnitude', 'rollettK', 'reason'],
          description: 'Sampled two-port criterion only. Null K means undefined or nonrepresentable, not unstable.',
          properties: {
            delta: { anyOf: [{ type: 'object', additionalProperties: false, required: ['real', 'imaginary'], properties: { real: { type: 'number' }, imaginary: { type: 'number' } } }, { type: 'null' }] },
            deltaMagnitude: nullable, rollettK: nullable,
            reason: { type: ['string', 'null'], description: 'Why K or delta is null, if applicable.' },
          },
        },
        parameters: { type: 'object', additionalProperties: {
          type: 'object', additionalProperties: false, required: ['real', 'imaginary', 'magnitude', 'magnitudeDb', 'phaseDeg'],
          properties: { real: { type: 'number' }, imaginary: { type: 'number' }, magnitude: { type: 'number' }, magnitudeDb: nullable, phaseDeg: nullable,
            returnLossDb: nullable, insertionLossDb: nullable, vswr: nullable, groupDelaySeconds: nullable,
            reciprocityDifferenceMagnitude: { ...nullable, description: 'Absolute complex difference |Sij - Sji|, dimensionless. Null when the reverse sample is missing or nonfinite, or subtraction or magnitude is not representable as a finite number. Depends on reference normalization.' } },
        } },
      },
    } },
  },
};
export function sparamsInvalid(message: string, path?: string): never {
  throw { code: 'INVALID_REQUEST', message, phase: 'validation', retryable: false, details: path ? { path } : {} };
}
export function sparamsArgs(args: unknown): SparamsArgs {
  if (!args || typeof args !== 'object' || Array.isArray(args)) sparamsInvalid('Expected S-parameter arguments');
  const a = args as Record<string, unknown>;
  if (Object.keys(a).some(k => !['netlist', 'portPair', 'frequenciesHz', 'includeGroupDelay', 'includeReciprocity', 'includeStability', 'includeGain', 'transducerGain', 'terminatedReflections'].includes(k))
    || typeof a.netlist !== 'string' || !a.netlist.trim()
    || (a.includeGroupDelay !== undefined && typeof a.includeGroupDelay !== 'boolean')
    || (a.includeReciprocity !== undefined && typeof a.includeReciprocity !== 'boolean')
    || (a.includeStability !== undefined && typeof a.includeStability !== 'boolean')
    || (a.includeGain !== undefined && typeof a.includeGain !== 'boolean')
    || (a.portPair !== undefined && (!Array.isArray(a.portPair) || a.portPair.length !== 2
      || !a.portPair.every(p => Number.isInteger(p) && p > 0)))
    || (a.frequenciesHz !== undefined && (!Array.isArray(a.frequenciesHz) || !a.frequenciesHz.length
      || !a.frequenciesHz.every(f => typeof f === 'number' && Number.isFinite(f) && f > 0)))) {
    sparamsInvalid('Expected netlist, optional one-based portPair [output,input], and positive finite frequenciesHz');
  }
  for (const key of ['transducerGain', 'terminatedReflections']) {
    if (a[key] === undefined) continue;
    const t = a[key];
    if (!t || typeof t !== 'object' || Array.isArray(t) || Object.keys(t).length !== 2
      || !['source', 'load'].every(key => {
        const c = (t as Record<string, unknown>)[key];
        if (!c || typeof c !== 'object' || Array.isArray(c) || Object.keys(c).length !== 2) return false;
        const { real, imaginary } = c as Record<string, unknown>;
        return typeof real === 'number' && Number.isFinite(real) && typeof imaginary === 'number'
          && Number.isFinite(imaginary) && Math.hypot(real, imaginary) < 1;
      })) sparamsInvalid(`${key === 'transducerGain' ? 'Transducer gain' : 'Terminated reflections'} requires passive finite complex source and load reflection coefficients`);
  }
  return a as unknown as SparamsArgs;
}
function sampledStability(result: SParameterResult, index: number, uncertainty?: { k: number }) {
  const [a, b, c, d] = ['S_1_1', 'S_1_2', 'S_2_1', 'S_2_2'].map(key => result.vectors.get(key)![index]);
  let real = (a.real * d.real - a.imaginary * d.imaginary) - (b.real * c.real - b.imaginary * c.imaginary);
  let imaginary = (a.real * d.imaginary + a.imaginary * d.real) - (b.real * c.imaginary + b.imaginary * c.real);
  if (!Number.isFinite(real) || !Number.isFinite(imaginary)) {
    // Scale before multiplying to permit cancellation of otherwise overflowing products.
    const scale = Math.max(...[a, b, c, d].flatMap(v => [Math.abs(v.real), Math.abs(v.imaginary)]));
    const [x, y, z, w] = [a, b, c, d].map(v => ({ real: v.real / scale, imaginary: v.imaginary / scale }));
    // Never overwrite a directly representable component with a lossy scaled one.
    // If a nonzero product vanishes under scaling, report an unrepresentable
    // determinant rather than silently dropping a term after cancellation.
    const lost = (p: number, q: number, sp: number, sq: number) => p !== 0 && q !== 0 && sp * sq === 0;
    if (!Number.isFinite(real)) {
      real = lost(a.real, d.real, x.real, w.real) || lost(a.imaginary, d.imaginary, x.imaginary, w.imaginary)
        || lost(b.real, c.real, y.real, z.real) || lost(b.imaginary, c.imaginary, y.imaginary, z.imaginary)
        ? NaN : ((x.real * w.real - x.imaginary * w.imaginary) - (y.real * z.real - y.imaginary * z.imaginary)) * scale * scale;
    }
    if (!Number.isFinite(imaginary)) {
      imaginary = lost(a.real, d.imaginary, x.real, w.imaginary) || lost(a.imaginary, d.real, x.imaginary, w.real)
        || lost(b.real, c.imaginary, y.real, z.imaginary) || lost(b.imaginary, c.real, y.imaginary, z.real)
        ? NaN : ((x.real * w.imaginary + x.imaginary * w.real) - (y.real * z.imaginary + y.imaginary * z.real)) * scale * scale;
    }
  }
  // Detect cancellation of rounded products, including products that round to
  // the same value despite having different exact factors. Identical factor
  // pairs with opposite signs cancel exactly and need no warning.
  const unreliable = (terms: [number, number, number][], component: number) => {
    const remaining = terms.filter(([p, q]) => p !== 0 && q !== 0);
    for (let i = remaining.length - 1; i >= 0; i--) {
      const [p, q, sign] = remaining[i];
      const j = remaining.findIndex(([r, s, other], n) => n < i && sign === -other
        && ((p === r && q === s) || (p === s && q === r)));
      if (j >= 0) { remaining.splice(i, 1); remaining.splice(j, 1); i--; }
    }
    // Individually rounded subnormal products (including underflow to zero)
    // can corrupt even an exactly representable final difference.
    if (remaining.some(([p, q]) => Math.abs(p * q) < 2 ** -1022)) return true;
    if (remaining.length < 2) return false;
    const scale = Math.max(...remaining.flatMap(([p, q]) => [Math.abs(p), Math.abs(q)]));
    const sum = remaining.reduce((v, [p, q]) => v + Math.abs((p / scale) * (q / scale)), 0);
    return Math.abs((component / scale) / scale) <= 8 * Number.EPSILON * sum;
  };
  if (unreliable([[a.real, d.real, 1], [a.imaginary, d.imaginary, -1], [b.real, c.real, -1], [b.imaginary, c.imaginary, 1]], real)
    || unreliable([[a.real, d.imaginary, 1], [a.imaginary, d.real, 1], [b.real, c.imaginary, -1], [b.imaginary, c.real, -1]], imaginary)) {
    return { delta: null, deltaMagnitude: null, rollettK: null, reason: 'Delta could not be computed reliably due to cancellation or products too small to be representable at full precision.' };
  }
  const deltaMagnitude = Math.hypot(real, imaginary);
  if (!Number.isFinite(real) || !Number.isFinite(imaginary) || !Number.isFinite(deltaMagnitude)) {
    return { delta: null, deltaMagnitude: null, rollettK: null, reason: 'Delta calculation overflowed or could not be computed reliably as a finite number.' };
  }
  const delta = { real, imaginary };
  const bMag = Math.hypot(b.real, b.imaginary), cMag = Math.hypot(c.real, c.imaginary);
  if (bMag === 0 || cMag === 0) return { delta, deltaMagnitude, rollettK: null, reason: 'Zero transmission makes K undefined.' };
  const scale = Math.max(1, Math.hypot(a.real, a.imaginary), Math.hypot(d.real, d.imaginary), deltaMagnitude);
  const numerator = (1 / scale) ** 2 - (Math.hypot(a.real, a.imaginary) / scale) ** 2
    - (Math.hypot(d.real, d.imaginary) / scale) ** 2 + (deltaMagnitude / scale) ** 2;
  // Cancellation can erase the determinant's contribution before division by a
  // very small transmission product. Do not report a precise-looking K when
  // the numerator is within the floating-point error of its contributing terms.
  const aScaled = Math.hypot(a.real, a.imaginary) / scale;
  const dScaled = Math.hypot(d.real, d.imaginary) / scale;
  const deltaScaled = deltaMagnitude / scale;
  const errorScale = (1 / scale) ** 2 + aScaled ** 2 + dScaled ** 2 + deltaScaled ** 2
    + 2 * deltaScaled * (aScaled * dScaled + (bMag / scale) * (cMag / scale));
  if (Math.abs(numerator) <= 16 * Number.EPSILON * errorScale) {
    return { delta, deltaMagnitude, rollettK: null, reason: 'K numerator could not be computed reliably due to cancellation.' };
  }
  const denominator = 2 * ((bMag / scale) * (cMag / scale));
  // Subnormal division can lose most of the denominator's significant bits.
  if (denominator > 0 && denominator < 2 ** -1021) {
    return { delta, deltaMagnitude, rollettK: null, reason: 'K denominator could not be computed reliably at subnormal precision.' };
  }
  let k = numerator / denominator;
  if (!Number.isFinite(k) || !Number.isFinite(denominator) || denominator === 0 || (k === 0 && numerator !== 0)) {
    // Avoid under/overflow in the denominator when K itself remains representable.
    k = numerator === 0 ? 0 : Math.sign(numerator) * Math.exp(Math.log(Math.abs(numerator)) + 2 * Math.log(scale) - Math.log(2) - Math.log(bMag) - Math.log(cMag));
  }
  // Propagate the numerator's cancellation bound to K, with a further
  // relative allowance for the transmission magnitudes and division. Only
  // needed near one; elsewhere no boundary decision depends on this bound.
  if (uncertainty && Math.abs(k - 1) < 0.5) {
    uncertainty.k = 16 * Number.EPSILON * (errorScale / Math.abs(numerator) + 1) * Math.abs(k);
  }
  return Number.isFinite(k) && (k !== 0 || numerator === 0)
    ? { delta, deltaMagnitude, rollettK: k, reason: null }
    : { delta, deltaMagnitude, rollettK: null, reason: 'K is not representable as a finite number.' };
}

function sampledGain(result: SParameterResult, index: number) {
  const uncertainty = { k: 0 };
  const stability = sampledStability(result, index, uncertainty);
  const unavailable = (reason: string) => ({ kind: null, linear: null, db: null, reason });
  const { rollettK: k, deltaMagnitude } = stability;
  if (k === null || deltaMagnitude === null) return unavailable(stability.reason ?? 'Stability could not be determined reliably.');
  if (Math.abs(k - 1) <= uncertainty.k) return unavailable('K is within numerical uncertainty of the stability boundary.');
  if (k > 1 && deltaMagnitude >= 1) return unavailable('K exceeds 1 but |Delta| is not less than 1.');
  const b = result.vectors.get('S_1_2')![index], c = result.vectors.get('S_2_1')![index];
  const reverse = Math.hypot(b.real, b.imaginary), forward = Math.hypot(c.real, c.imaginary);
  if (!Number.isFinite(reverse) || !Number.isFinite(forward) || reverse === 0 || forward === 0) return unavailable('Transmission magnitude is zero or not representable.');
  const kind = k > 1 ? 'MAG' : 'MSG';
  // The reciprocal form avoids overflow in K*K and K+sqrt(K*K-1).
  const factor = k > 1 ? (1 / k) / (1 + Math.sqrt((1 - 1 / k) * (1 + 1 / k))) : 1;
  let linear = (forward / reverse) * factor;
  if (!Number.isFinite(linear) || linear === 0) {
    linear = Math.exp(Math.log(forward) - Math.log(reverse) + Math.log(factor));
  }
  if (!Number.isFinite(linear) || linear === 0) return unavailable('Gain is not representable as a positive finite number.');
  return { kind, linear, db: 10 * Math.log10(linear), reason: kind === 'MSG' ? 'Potentially unstable at this sample.' : null };
}

function sampledTerminatedReflections(result: SParameterResult, index: number, { source, load }: Terminations) {
  const [s11, s12, s21, s22] = ['S_1_1', 'S_1_2', 'S_2_1', 'S_2_2'].map(key => result.vectors.get(key)![index]);
  const calculate = (direct: Reflection, opposite: Reflection, gamma: Reflection) => {
    const unavailable = () => ({ real: null, imaginary: null, reason: 'Singular, near-singular or nonrepresentable terminated reflection at this sample.' });
    if (gamma.real === 0 && gamma.imaginary === 0) return { ...direct, reason: null };
    let unsafe = false;
    const times = (a: number, b: number) => {
      const value = a * b;
      if (!Number.isFinite(value) || (a !== 0 && b !== 0 && Math.abs(value) < 2 ** -1022)) unsafe = true;
      return value;
    };
    const mul = (a: Reflection, b: Reflection): Reflection => ({ real: times(a.real, b.real) - times(a.imaginary, b.imaginary), imaginary: times(a.real, b.imaginary) + times(a.imaginary, b.real) });
    const product = mul(opposite, gamma);
    const denominator = { real: 1 - product.real, imaginary: -product.imaginary };
    const magnitude = Math.hypot(denominator.real, denominator.imaginary);
    if (!Number.isFinite(magnitude) || magnitude <= 32 * Number.EPSILON * Math.max(1, Math.hypot(product.real, product.imaginary))) return unavailable();
    const numerator = mul(mul(s12, gamma), s21);
    // Divide by a normalized denominator to avoid squaring a large magnitude.
    const divide = (value: number) => {
      const quotient = value / magnitude;
      if (value !== 0 && Math.abs(quotient) < 2 ** -1022) unsafe = true;
      return quotient;
    };
    const dr = divide(denominator.real), di = divide(denominator.imaginary);
    const nr = divide(numerator.real), ni = divide(numerator.imaginary);
    const real = direct.real + (times(nr, dr) + times(ni, di));
    const imaginary = direct.imaginary + (times(ni, dr) - times(nr, di));
    return !unsafe && Number.isFinite(real) && Number.isFinite(imaginary) ? { real, imaginary, reason: null } : unavailable();
  };
  return { input: calculate(s11, s22, load), output: calculate(s22, s11, source) };
}

function sampledTransducerGain(result: SParameterResult, index: number, { source, load }: Terminations) {
  const unavailable = () => ({ linear: null, reason: 'Singular or nonrepresentable transducer gain at this sample.' });
  let underflowed = false;
  const multiply = (a: number, b: number) => {
    const value = a * b;
    if (a !== 0 && b !== 0 && Math.abs(value) < 2 ** -1022) underflowed = true;
    return value;
  };
  const mul = (a: Reflection, b: Reflection): Reflection => ({ real: multiply(a.real, b.real) - multiply(a.imaginary, b.imaginary), imaginary: multiply(a.real, b.imaginary) + multiply(a.imaginary, b.real) });
  const sub = (a: Reflection, b: Reflection): Reflection => ({ real: a.real - b.real, imaginary: a.imaginary - b.imaginary });
  const [s11, s12, s21, s22] = ['S_1_1', 'S_1_2', 'S_2_1', 'S_2_2'].map(key => result.vectors.get(key)![index]);
  const one = { real: 1, imaginary: 0 };
  // Pair large and small factors before multiplying, so a finite bilateral
  // feedback term does not overflow (or encounter Infinity * 0) prematurely.
  const factors = [s12, s21, source, load].sort((a, b) => Math.max(Math.abs(a.real), Math.abs(a.imaginary)) - Math.max(Math.abs(b.real), Math.abs(b.imaginary)));
  const feedback = factors[0].real === 0 && factors[0].imaginary === 0
    ? { real: 0, imaginary: 0 }
    : mul(mul(factors[0], factors[3]), mul(factors[1], factors[2]));
  const input = sub(one, mul(s11, source)), output = sub(one, mul(s22, load));
  const denominator = sub(mul(input, output), feedback);
  const magnitude = Math.hypot(denominator.real, denominator.imaginary);
  if (underflowed || !Number.isFinite(magnitude) || magnitude === 0) {
    // Carry powers of two separately through every complex product, including
    // the feedback itself; scaling only after it overflows loses its value.
    type Scaled = { value: Reflection; exponent: number };
    const normalize = (value: Reflection, exponent = 0): Scaled => {
      const size = Math.max(Math.abs(value.real), Math.abs(value.imaginary));
      if (size === 0) return { value, exponent: 0 };
      const shift = Math.max(-1022, Math.min(1023, Math.floor(Math.log2(size))));
      const divisor = 2 ** shift;
      return { value: { real: value.real / divisor, imaginary: value.imaginary / divisor }, exponent: exponent + shift };
    };
    const product = (a: Scaled, b: Scaled) => normalize(mul(a.value, b.value), a.exponent + b.exponent);
    const difference = (a: Scaled, b: Scaled): Scaled => {
      // Zero has no meaningful exponent and must not erase a tiny nonzero term.
      if (a.value.real === 0 && a.value.imaginary === 0) return { value: { real: -b.value.real, imaginary: -b.value.imaginary }, exponent: b.exponent };
      if (b.value.real === 0 && b.value.imaginary === 0) return a;
      const exponent = Math.max(a.exponent, b.exponent);
      const x = 2 ** (a.exponent - exponent), y = 2 ** (b.exponent - exponent);
      return normalize(sub({ real: a.value.real * x, imaginary: a.value.imaginary * x }, { real: b.value.real * y, imaginary: b.value.imaginary * y }), exponent);
    };
    const scaledOne = normalize(one);
    // Keep real and imaginary terms separate until after subtracting from one:
    // normalizing a complex number with a huge dynamic range can otherwise
    // round away significant bits of a subnormal component before cancellation.
    const oneMinusProduct = (a: Reflection, b: Reflection) => {
      const scalar = (x: number) => normalize({ real: x, imaginary: 0 });
      const term = (x: number, y: number) => product(scalar(x), scalar(y));
      const negate = (x: Scaled): Scaled => ({ value: { real: -x.value.real, imaginary: -x.value.imaginary }, exponent: x.exponent });
      const real = difference(difference(scaledOne, term(a.real, b.real)), negate(term(a.imaginary, b.imaginary)));
      const imaginary = difference(negate(term(a.real, b.imaginary)), term(a.imaginary, b.real));
      return difference(real, { value: { real: 0, imaginary: -imaginary.value.real }, exponent: imaginary.exponent });
    };
    const scaledInput = oneMinusProduct(s11, source);
    const scaledOutput = oneMinusProduct(s22, load);
    const scaledFeedback = factors.map(v => normalize(v)).reduce(product);
    const scaledDenominator = difference(product(scaledInput, scaledOutput), scaledFeedback);
    const norm = Math.hypot(scaledDenominator.value.real, scaledDenominator.value.imaginary);
    const forward = Math.hypot(s21.real, s21.imaginary);
    if (!Number.isFinite(forward) || norm === 0) return unavailable();
    if (forward === 0) return { linear: 0, reason: null };
    const factor = (1 - Math.hypot(source.real, source.imaginary) ** 2) * (1 - Math.hypot(load.real, load.imaginary) ** 2);
    const linear = Math.exp(2 * (Math.log(forward) - scaledDenominator.exponent * Math.LN2 - Math.log(norm)) + Math.log(factor));
    return Number.isFinite(linear) && linear !== 0 ? { linear, reason: null } : unavailable();
  }
  if (!Number.isFinite(magnitude) || magnitude === 0) return unavailable();
  const forward = Math.hypot(s21.real, s21.imaginary);
  if (!Number.isFinite(forward)) return unavailable();
  if (forward === 0) return { linear: 0, reason: null };
  const factor = (1 - Math.hypot(source.real, source.imaginary) ** 2) * (1 - Math.hypot(load.real, load.imaginary) ** 2);
  const ratio = forward / magnitude;
  let linear = ratio * ratio * factor;
  if (!Number.isFinite(linear) || linear === 0) {
    const scaled = (forward * Math.sqrt(factor)) / magnitude;
    linear = scaled * scaled;
    if (!Number.isFinite(linear) || linear === 0) {
      linear = Math.exp(2 * (Math.log(forward) - Math.log(magnitude)) + Math.log(factor));
    }
  }
  if (!Number.isFinite(linear) || linear === 0) return unavailable();
  return { linear, reason: null };
}

export function sparamsReport(results: SParameterResult[], args: SparamsArgs) {
  const { ports, referenceImpedances } = results[0];
  if (args.includeStability || args.includeGain || args.transducerGain || args.terminatedReflections) {
    for (const result of results) {
      if (result.ports.length !== 2 || result.referenceImpedances.length !== 2
        || !Number.isFinite(result.referenceImpedances[0]) || result.referenceImpedances[0] <= 0
        || result.referenceImpedances[0] !== result.referenceImpedances[1]) {
        sparamsInvalid('Stability requires two ports with equal positive finite real references');
      }
      for (const key of ['S_1_1', 'S_1_2', 'S_2_1', 'S_2_2']) {
        const vector = result.vectors.get(key);
        if (!vector || result.frequencies.some((_, i) => !vector[i] || !Number.isFinite(vector[i].real) || !Number.isFinite(vector[i].imaginary))) {
          sparamsInvalid('Stability requires all four finite complex S-parameters at every sample');
        }
      }
    }
  }
  if (args.portPair?.some(p => p > ports.length)) sparamsInvalid('Port index exceeds the number of RF ports');
  const pairs = args.portPair ? [args.portPair] : ports.flatMap((_, i) => ports.map((__, j) => [i + 1, j + 1]));
  return {
    ports, referenceImpedancesOhm: referenceImpedances,
    points: results.flatMap(result => result.frequencies.map((frequencyHz, index) => ({
      frequencyHz,
      ...(args.includeStability ? { stability: sampledStability(result, index) } : {}),
      ...(args.includeGain ? { gain: sampledGain(result, index) } : {}),
      ...(args.transducerGain ? { transducerGain: sampledTransducerGain(result, index, args.transducerGain) } : {}),
      ...(args.terminatedReflections ? { terminatedReflections: sampledTerminatedReflections(result, index, args.terminatedReflections) } : {}),
      parameters: Object.fromEntries(pairs.map(([i, j]) => {
        const vector = result.vectors.get(`S_${i}_${j}`)?.[index];
        if (!vector || !Number.isFinite(vector.real) || !Number.isFinite(vector.imaginary)) {
          throw new Error('Invalid S-parameter vector');
        }
        const { real, imaginary } = vector;
        const magnitude = Math.hypot(real, imaginary);
        if (!Number.isFinite(magnitude)) throw new Error('Invalid S-parameter magnitude');
        const magnitudeDb = magnitude === 0 ? null : 20 * Math.log10(magnitude);
        // Keep conventional two-digit names, but delimit multi-digit indices to avoid collisions.
        const key = i >= 10 || j >= 10 ? `S_${i}_${j}` : `S${i}${j}`;
        let reciprocityDifferenceMagnitude: number | null = null;
        if (args.includeReciprocity) {
          const reverse = result.vectors.get(`S_${j}_${i}`)?.[index];
          if (reverse && Number.isFinite(reverse.real) && Number.isFinite(reverse.imaginary)) {
            const difference = Math.hypot(real - reverse.real, imaginary - reverse.imaginary);
            if (Number.isFinite(difference)) reciprocityDifferenceMagnitude = difference;
          }
        }
        let groupDelaySeconds: number | null = null;
        if (args.includeGroupDelay && index > 0 && magnitude !== 0) {
          const previous = result.vectors.get(`S_${i}_${j}`)?.[index - 1];
          const spacing = frequencyHz - result.frequencies[index - 1];
          if (previous && (previous.real !== 0 || previous.imaginary !== 0) && Number.isFinite(spacing) && spacing > 0) {
            let phase = Math.atan2(imaginary, real) - Math.atan2(previous.imaginary, previous.real);
            if (phase > Math.PI) phase -= 2 * Math.PI;
            if (phase < -Math.PI) phase += 2 * Math.PI;
            if (Math.abs(phase) !== Math.PI) {
              const delay = (-phase / (2 * Math.PI)) / spacing;
              if (Number.isFinite(delay)) groupDelaySeconds = delay;
            }
          }
        }
        return [key, {
          real, imaginary, magnitude, magnitudeDb, phaseDeg: magnitude === 0 ? null : Math.atan2(imaginary, real) * 180 / Math.PI,
          ...(args.includeGroupDelay ? { groupDelaySeconds } : {}),
          ...(args.includeReciprocity ? { reciprocityDifferenceMagnitude } : {}),
          ...(i === j ? { returnLossDb: magnitudeDb === null ? null : -magnitudeDb,
            vswr: magnitude < 1 ? (1 + magnitude) / (1 - magnitude) : null }
            : { insertionLossDb: magnitudeDb === null ? null : -magnitudeDb }),
        }];
      })),
    }))),
  };
}
